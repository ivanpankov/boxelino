import { Vector3 } from 'three';
import type { Edge } from '../core/Edge';
import { resizeContainer } from '../core/ops/resize';
import { POINT_EPS } from '../core/tolerance';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';

const ALL: PickFilter = { vertices: true, edges: true, faces: true };

/**
 * Tape Measure. Click two points to measure. With guide creation on (the default; Ctrl toggles it),
 * starting on an edge and moving away makes a parallel guide line at that distance, and starting
 * anywhere else leaves a guide point at the end. After measuring between two points, typing a length
 * offers to resize the whole model so the measured distance becomes that length.
 */
export class TapeTool implements Tool {
  readonly id = 'tape';
  readonly touchToggles = ['axisLocks', 'parallelLock', 'lockInference', 'noSnap'] as const;
  readonly label = 'Tape Measure';
  readonly shortcut = 't';
  readonly icon = '<rect x="3" y="8" width="18" height="8" rx="1.5"/><path d="M7 8v3M11 8v4M15 8v3M19 8v4"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private start: Vector3 | null = null;
  /** The edge the measurement started on, for a parallel guide. */
  private startEdge: Edge | null = null;
  private current: Vector3 | null = null;
  private lastDir: Vector3 | null = null;
  private pressedStart = false;
  private createGuides = true;
  /** The last finished point-to-point measurement: what a typed length resizes. */
  private measured: { a: Vector3; b: Vector3 } | null = null;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.cancel();
    this.measured = null;
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    return { start: this.start };
  }

  onPointerDown(e: ToolPointerEvent): void {
    const point = e.inference?.point;
    if (!point || !this.ctx) return;
    if (!this.start) {
      this.begin(point, e);
      this.pressedStart = true;
    } else {
      this.update(point, e);
      this.finish(this.endPoint(point));
    }
  }

  onPointerMove(e: ToolPointerEvent): void {
    const point = e.inference?.point;
    if (this.start && point) this.update(point, e);
  }

  onPointerUp(e: ToolPointerEvent): void {
    if (!this.pressedStart) return;
    this.pressedStart = false;
    const point = e.inference?.point;
    if (e.dragged && point && this.start) {
      this.update(point, e);
      this.finish(this.endPoint(point));
    }
  }

  onAction(a: ToolAction): boolean {
    if (a.type === 'lockAxis' && this.start && this.ctx) {
      this.ctx.inference.lockAxis(a.axis, this.start);
      return true;
    }
    if (a.type === 'toggleCopy') {
      this.createGuides = !this.createGuides;
      return true;
    }
    return false;
  }

  /** A length: the distance of the guide being made, or the new size of the measured distance. */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const length = ctx.units.parse(text);
    if (length === null || length <= 0) return false;

    if (this.start) {
      const dir = this.typedDirection();
      return dir ? this.finish(this.start.clone().addScaledVector(dir, length)) : false;
    }
    const m = this.measured;
    if (!m) return false;
    const factor = length / m.a.distanceTo(m.b);
    if (!Number.isFinite(factor) || Math.abs(factor - 1) < 1e-9) return false;
    ctx.confirm('Resize the model?', () => {
      ctx.history.run('Resize Model', (entities) => resizeContainer(entities, factor));
      this.measured = { a: m.a.clone().multiplyScalar(factor), b: m.b.clone().multiplyScalar(factor) };
    });
    return true;
  }

  cancel(): void {
    this.start = null;
    this.startEdge = null;
    this.current = null;
    this.lastDir = null;
    this.pressedStart = false;
    this.ctx?.overlay.setRubberBand(null);
    this.ctx?.overlay.setTooltip(null);
    this.ctx?.inference.clearLocks();
  }

  statusText(): string {
    const guides = this.createGuides ? 'Guides on' : 'Guides off';
    return this.start
      ? `Click the second point, or type a distance. ${guides} (Ctrl toggles). ${NO_SNAP_HINT} Esc cancels.`
      : `Click the first point. Start on an edge to make a parallel guide. Type a length after measuring to resize the model. ${guides} (Ctrl toggles). ${NO_SNAP_HINT}`;
  }

  vcbLabel(): string {
    return 'Distance';
  }

  vcbValue(): string {
    if (!this.ctx) return '';
    if (this.start && this.current) return this.ctx.units.format(this.measure(this.current));
    if (!this.start && this.measured) return this.ctx.units.format(this.measured.a.distanceTo(this.measured.b));
    return '';
  }

  // ----------------------------------------------------------------- helpers

  private begin(point: Vector3, e: ToolPointerEvent): void {
    const edge = e.inference?.kind === 'onEdge' ? e.pick?.edge : undefined;
    this.start = point.clone();
    this.startEdge = edge ?? null;
    this.current = null;
    this.lastDir = null;
    this.measured = null;
    this.ctx?.inference.clearLocks();
  }

  private get edgeMode(): boolean {
    return this.createGuides && this.startEdge !== null;
  }

  /** The part of `p - start` perpendicular to the start edge. */
  private perpendicular(p: Vector3): Vector3 {
    const edge = this.startEdge!;
    const along = edge.directionFrom(edge.start);
    const delta = p.clone().sub(this.start!);
    return delta.addScaledVector(along, -delta.dot(along));
  }

  /** The distance the display shows: perpendicular to the edge in edge mode, else straight. */
  private measure(p: Vector3): number {
    return this.edgeMode ? this.perpendicular(p).length() : p.distanceTo(this.start!);
  }

  private update(point: Vector3, e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const start = this.start;
    if (!ctx || !start) return;
    this.current = point.clone();
    const dir = this.edgeMode ? this.perpendicular(point) : point.clone().sub(start);
    if (!e.replay && dir.length() > POINT_EPS) this.lastDir = dir.normalize();
    const end = this.endPoint(point);
    ctx.overlay.setRubberBand(start, end, 'guide');
    ctx.overlay.setTooltip(ctx.units.format(this.measure(point)), e.x, e.y);
  }

  /** Where the rubber band ends: on the guide line to be made, in edge mode. */
  private endPoint(point: Vector3): Vector3 {
    return this.edgeMode ? this.start!.clone().add(this.perpendicular(point)) : point;
  }

  private typedDirection(): Vector3 | null {
    const lock = this.ctx?.inference.lockedLine;
    if (lock && !this.edgeMode) {
      const dir = lock.dir.clone();
      if (this.lastDir && dir.dot(this.lastDir) < 0) dir.negate();
      return dir;
    }
    return this.lastDir?.clone() ?? null;
  }

  /** Completes the measurement at `end` (for an edge start: the point offset from the edge). */
  private finish(end: Vector3): boolean {
    const ctx = this.ctx;
    const start = this.start;
    if (!ctx || !start || end.distanceTo(start) < POINT_EPS) return false;
    const edge = this.startEdge;
    if (this.createGuides && edge) {
      const along = edge.directionFrom(edge.start);
      ctx.history.run('Guide', (entities) => entities.addGuideLine(end, along));
      this.measured = null;
    } else {
      if (this.createGuides) ctx.history.run('Guide', (entities) => entities.addGuidePoint(end, start));
      this.measured = { a: start.clone(), b: end.clone() };
    }
    this.cancel();
    return true;
  }
}
