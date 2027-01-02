import { Vector3 } from 'three';
import type { Face } from '../core/Face';
import { drawingBasis, onPlane, type Basis, type PlaneDef } from '../core/geometry';
import type { TouchToggle } from '../input/touchToggles';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { pickDrawingPlane } from './drawingPlane';
import { iconCursor } from './iconCursor';

export const SHAPE_PICK_FILTER: PickFilter = { vertices: true, edges: true, faces: true };

/**
 * Two clicks or one drag, on a shared drawing plane: the first click picks any point and, from it,
 * the plane (see `pickDrawingPlane`); the second is constrained to that plane. Esc abandons the
 * shape in progress. A plane guessed from the view may turn to reach the second point (see
 * `turnedPlane`). Subclasses supply the preview and the commit; Rectangle, Circle, Polygon and Arc extend
 * this.
 */
export abstract class ShapeTool implements Tool {
  abstract readonly id: string;
  abstract readonly label: string;
  abstract readonly icon: string;
  shortcut?: string;
  readonly pickFilter = SHAPE_PICK_FILTER;
  readonly touchToggles: readonly TouchToggle[] = ['axisLocks', 'lockInference', 'noSnap'];
  private iconPointer: string | undefined;

  /** Made on first use: a subclass's icon is not there yet while this class is built. */
  get cursor(): string {
    return (this.iconPointer ??= iconCursor(this.icon, 'crosshair'));
  }

  protected ctx: ToolContext | null = null;
  protected start: Vector3 | null = null;
  protected current: Vector3 | null = null;
  protected plane: PlaneDef | null = null;
  protected basis: Basis | null = null;
  private faceAtFirstClick: Face | null = null;
  private startOnModel = false;
  private axisLock: 'x' | 'y' | 'z' | null = null;
  private pressedStart = false;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.reset();
    this.ctx?.inference.reset();
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    const plane = this.start && this.plane ? { normal: this.plane.n, d: this.plane.d } : null;
    return { start: this.start, plane };
  }

  onPointerDown(e: ToolPointerEvent): void {
    const p = e.inference?.point;
    if (!p) return;
    if (!this.start) {
      this.begin(p, e);
      this.pressedStart = true;
    } else {
      this.commitAt(p);
    }
    this.updatePreview(e);
  }

  onPointerMove(e: ToolPointerEvent): void {
    if (this.start) {
      this.current = e.inference?.point?.clone() ?? null;
      this.orient(this.current);
    }
    this.updatePreview(e);
  }

  onPointerUp(e: ToolPointerEvent): void {
    if (!this.pressedStart) return;
    this.pressedStart = false;
    if (e.dragged && e.inference) this.commitAt(e.inference.point);
  }

  onAction(a: ToolAction): boolean {
    if (a.type !== 'lockAxis' || a.axis === 'parallel') return false;
    this.axisLock = this.axisLock === a.axis ? null : a.axis;
    this.recomputePlane();
    return true;
  }

  cancel(): void {
    this.reset();
  }

  abstract statusText(): string;
  abstract vcbLabel(): string;

  /** The points of the preview/final shape for the current start/current/basis. */
  protected abstract shapePoints(start: Vector3, current: Vector3, basis: Basis): Vector3[] | null;
  /** Commits the shape (through `ctx.history.run`). `points` is `shapePoints(start, current, basis)`. */
  protected abstract commit(ctx: ToolContext, start: Vector3, current: Vector3, basis: Basis, points: Vector3[]): void;

  /** Another plane to draw on when the second point is off the guessed one, or null to keep it. */
  protected turnedPlane(_start: Vector3, _current: Vector3): PlaneDef | null {
    return null;
  }

  // ----------------------------------------------------------------- helpers

  /**
   * Sets the basis the shape is drawn in with the second point at `current`. Only a plane guessed
   * from the view, for a first point on a corner or edge, can turn: a face or an arrow-key lock is
   * a choice. The pointer is still inferred against the first plane.
   */
  private orient(current: Vector3 | null): void {
    if (!this.start || !this.plane) return;
    const guessed = this.startOnModel && !this.faceAtFirstClick && !this.axisLock;
    const turned = guessed && current && !onPlane(current, this.plane) ? this.turnedPlane(this.start, current) : null;
    this.basis = drawingBasis((turned ?? this.plane).n, this.start);
  }

  private begin(p: Vector3, e: ToolPointerEvent): void {
    this.start = p.clone();
    this.current = null;
    this.faceAtFirstClick = e.pick?.kind === 'face' ? (e.pick.face ?? null) : null;
    this.startOnModel = e.inference?.onModel ?? false;
    this.ctx?.inference.clearLocks();
    this.recomputePlane();
  }

  private recomputePlane(): void {
    if (!this.ctx) return;
    this.plane = pickDrawingPlane({
      axisLock: this.axisLock,
      firstPoint: this.start,
      faceAtFirstClick: this.faceAtFirstClick,
      onModel: this.startOnModel,
      forward: this.ctx.picker.localForward(),
    });
    this.basis = null;
    this.orient(this.current);
  }

  protected commitAt(p: Vector3): void {
    this.orient(p);
    const ctx = this.ctx;
    const start = this.start;
    const basis = this.basis;
    if (!ctx || !start || !basis) return;
    const points = this.shapePoints(start, p, basis);
    if (points && points.length >= 3) this.commit(ctx, start, p, basis, points);
    this.endShape();
  }

  private updatePreview(e: ToolPointerEvent | null): void {
    const overlay = this.ctx?.overlay;
    if (!overlay) return;
    const current = this.current ?? e?.inference?.point ?? null;
    if (this.start && current && this.basis) {
      const points = this.shapePoints(this.start, current, this.basis);
      overlay.setPreview(points ?? [], true, e?.inference?.lineRole ?? 'ink');
    } else {
      overlay.setPreview([], false);
    }
  }

  /** Redraws the preview from the last known pointer position, for example after a
   * subclass changes a setting (like a segment count) that reshapes it. */
  protected refreshPreview(): void {
    this.updatePreview(null);
  }

  private endShape(): void {
    this.start = null;
    this.current = null;
    this.plane = null;
    this.basis = null;
    this.faceAtFirstClick = null;
    this.startOnModel = false;
    this.axisLock = null;
    this.pressedStart = false;
    this.ctx?.overlay.setPreview([], false);
    this.ctx?.inference.clearLocks();
  }

  private reset(): void {
    this.endShape();
  }
}
