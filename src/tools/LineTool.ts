import { Vector3 } from 'three';
import { addEdge } from '../core/ops/addEdge';
import { fillShape } from '../core/ops/fillShape';
import { POINT_EPS } from '../core/tolerance';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import type { PickFilter } from '../render/Picker';
import { parseBracketed, parseLengthList } from '../units/parse';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';

const ALL: PickFilter = { vertices: true, edges: true, faces: true };

/**
 * Draws connected line segments. Click the start, then each next point; Esc or a click back on the
 * start ends the chain. Press–drag–release draws one segment. Closed coplanar loops become faces
 * automatically (see `addEdge`), also when the loop was drawn over existing edges (see `fillShape`).
 *
 * Without the mouse: arrow keys lock a direction, a typed length moves along it, and
 * `x,y,z` (absolute) or `[x,y,z]` (relative to the start) gives a point. Typing
 * `x,y,z` before the first click starts the line there. The rubber band takes the
 * colour of the inference it is on.
 */
export class LineTool implements Tool {
  readonly id = 'line';
  readonly touchToggles = ['axisLocks', 'parallelLock', 'lockInference', 'noSnap'] as const;
  readonly label = 'Line';
  readonly shortcut = 'l';
  readonly icon = '<path d="M5 19L19 5"/><circle cx="5" cy="19" r="1.8"/><circle cx="19" cy="5" r="1.8"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private start: Vector3 | null = null;
  /** The points of the chain so far, from its start. */
  private chain: Vector3[] = [];
  /** The point the rubber band currently ends at, and the direction towards it. */
  private lastPoint: Vector3 | null = null;
  private lastDir: Vector3 | null = null;
  /** True between the press that set the start point and its release. */
  private pressedStart = false;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.endChain();
    this.ctx?.inference.reset();
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    return { start: this.start };
  }

  // ----------------------------------------------------------------- pointer

  onPointerDown(e: ToolPointerEvent): void {
    const p = e.inference?.point;
    if (!p) return;
    if (this.start && p.distanceTo(this.start) < POINT_EPS) {
      // Clicking the last point again: a double click ends the line, a single one does nothing.
      if (e.clickCount >= 2) this.endChain();
      return;
    }
    if (!this.start) {
      this.begin(p);
      this.pressedStart = true;
    } else {
      this.commit(p);
    }
    this.showBand(e);
  }

  onPointerMove(e: ToolPointerEvent): void {
    this.showBand(e);
  }

  onPointerUp(e: ToolPointerEvent): void {
    if (!this.pressedStart) return;
    this.pressedStart = false;
    // Press–drag–release: the release is the end point. A plain click keeps the start.
    if (e.dragged && e.inference) this.commit(e.inference.point);
    this.showBand(e);
  }

  // ---------------------------------------------------------------- keyboard

  onAction(a: ToolAction): boolean {
    if (a.type !== 'lockAxis' || !this.ctx) return false;
    this.ctx.inference.lockAxis(a.axis, this.start);
    return true;
  }

  /** `3` (a length along the current direction), `x,y,z` (a point), `[x,y,z]` (relative to the start). */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const unit = ctx.units.unit;

    const relative = parseBracketed(text);
    if (relative !== null) {
      const v = parseLengthList(relative, unit);
      if (!this.start || !v || v.length > 3) return false;
      return this.commit(this.start.clone().add(new Vector3(v[0], v[1] ?? 0, v[2] ?? 0)));
    }

    const values = parseLengthList(text, unit);
    if (!values) return false;
    if (values.length === 3) {
      const point = new Vector3(values[0], values[1], values[2]);
      if (!this.start) {
        this.begin(point);
        return true;
      }
      return this.commit(point);
    }
    if (values.length === 1 && this.start && values[0] !== 0) {
      const dir = this.typedDirection();
      return dir ? this.commit(this.start.clone().addScaledVector(dir, values[0]!)) : false;
    }
    return false;
  }

  /**
   * The direction a typed length goes in: along the locked line if there is one (on the
   * side the pointer last moved to, else its positive direction), otherwise towards the
   * pointer.
   */
  private typedDirection(): Vector3 | null {
    const lock = this.ctx?.inference.lockedLine;
    if (lock) {
      const dir = lock.dir.clone();
      if (this.lastDir && dir.dot(this.lastDir) < 0) dir.negate();
      return dir;
    }
    return this.lastDir?.clone() ?? null;
  }

  cancel(): void {
    this.endChain();
    this.ctx?.inference.reset();
  }

  // -------------------------------------------------------------------- text

  statusText(): string {
    return this.start
      ? `Click the next point, or type a length and press Enter. Arrow keys lock an axis, Shift locks the current snap. ${NO_SNAP_HINT} Esc ends the line.`
      : `Click the start point, or type x,y,z. Snaps to endpoints, midpoints and edges; rest on a point to track from it. ${NO_SNAP_HINT}`;
  }

  vcbLabel(): string {
    return 'Length';
  }

  vcbValue(): string {
    if (!this.ctx || !this.start || !this.lastPoint) return '';
    return this.ctx.units.format(this.start.distanceTo(this.lastPoint));
  }

  // ----------------------------------------------------------------- helpers

  private begin(p: Vector3): void {
    this.start = p.clone();
    this.chain = [p.clone()];
    this.lastPoint = null;
    this.lastDir = null;
    this.ctx?.inference.clearLocks();
  }

  /** Adds the segment from the start to `end` and continues the chain from there. */
  private commit(end: Vector3): boolean {
    const ctx = this.ctx;
    const start = this.start;
    if (!ctx || !start || start.distanceTo(end) < POINT_EPS) return false;

    const closed = this.chain.length > 0 && end.distanceTo(this.chain[0]!) < POINT_EPS;
    ctx.history.run('Line', (entities) => {
      addEdge(entities, start, end);
      if (closed) fillShape(entities, this.chain);
    });
    ctx.inference.clearLocks();
    ctx.overlay.setRubberBand(null);

    if (closed) this.endChain();
    else {
      this.chain.push(end.clone());
      this.start = end.clone();
      this.lastPoint = null;
      this.lastDir = null;
    }
    return true;
  }

  private showBand(e: ToolPointerEvent): void {
    const overlay = this.ctx?.overlay;
    if (!overlay) return;
    const point = e.inference?.point;
    if (this.start && point) {
      this.lastPoint = point.clone();
      // Only real pointer movement sets the direction a typed length goes in. A re-check
      // by the app (after an arrow key, say) must not: with the mouse untouched, typed
      // lengths follow the positive direction of the locked axis.
      const delta = point.clone().sub(this.start);
      if (!e.replay && delta.length() > POINT_EPS) this.lastDir = delta.normalize();
      overlay.setRubberBand(this.start, point, e.inference?.lineRole ?? 'ink');
    } else {
      overlay.setRubberBand(null);
    }
  }

  /** Ends the current chain. Remembered points and the reference edge are kept. */
  private endChain(): void {
    this.start = null;
    this.chain = [];
    this.lastPoint = null;
    this.lastDir = null;
    this.pressedStart = false;
    this.ctx?.overlay.setRubberBand(null);
    this.ctx?.inference.clearLocks();
  }
}
