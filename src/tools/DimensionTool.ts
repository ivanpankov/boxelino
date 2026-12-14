import { Vector3 } from 'three';
import { type Anchor, resolveAnchor } from '../core/Annotation';
import { POINT_EPS } from '../core/tolerance';
import type { ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';

const ALL: PickFilter = { vertices: true, edges: true, faces: true };

/**
 * Dimension. Click two points, or one edge, then move to set how far the dimension line sits from
 * them and click. Points that land on a vertex or an edge midpoint are attached, so the dimension
 * follows the geometry. Edit the text later by double-clicking the label.
 */
export class DimensionTool implements Tool {
  readonly id = 'dimension';
  readonly touchToggles = ['lockInference', 'noSnap'] as const;
  readonly label = 'Dimension';
  readonly shortcut = 'd';
  readonly icon = '<path d="M4 8v8M20 8v8M4 12h16"/><path d="m7 10-3 2 3 2M17 10l3 2-3 2"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private a: Anchor | null = null;
  private b: Anchor | null = null;
  private offset = new Vector3();

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.cancel();
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    const a = this.a && this.ctx ? resolveAnchor(this.ctx.model.activeEntities, this.a) : null;
    return { start: a };
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const point = e.inference?.point;
    if (!ctx || !point) return;
    if (!this.a) {
      const edge = e.inference?.kind === 'onEdge' ? e.pick?.edge : undefined;
      if (edge) {
        // One click on an edge dimensions it.
        this.a = { kind: 'vertex', id: edge.start.id };
        this.b = { kind: 'vertex', id: edge.end.id };
        this.show(point, e);
        return;
      }
      this.a = this.anchorAt(e, point);
      return;
    }
    if (!this.b) {
      const anchor = this.anchorAt(e, point);
      const a = resolveAnchor(ctx.model.activeEntities, this.a);
      if (!a || a.distanceTo(point) < POINT_EPS) return;
      this.b = anchor;
      this.show(point, e);
      return;
    }
    this.show(point, e);
    this.commit();
  }

  onPointerMove(e: ToolPointerEvent): void {
    const point = e.inference?.point;
    if (point && this.a) this.show(point, e);
  }

  /** Press–drag–release: releasing after a drag is the next click, at the release point. */
  onPointerUp(e: ToolPointerEvent): void {
    if (e.dragged && this.a) this.onPointerDown(e);
  }

  /** A distance: how far the dimension line sits from the measured points. */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx || !this.a || !this.b) return false;
    const length = ctx.units.parse(text);
    if (length === null || length === 0) return false;
    const direction = this.offset.lengthSq() > 0 ? this.offset.clone().normalize() : this.defaultDirection();
    if (!direction) return false;
    this.offset.copy(direction).multiplyScalar(length);
    return this.commit();
  }

  cancel(): void {
    this.a = null;
    this.b = null;
    this.offset.set(0, 0, 0);
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setRubberBand(null);
    this.ctx?.overlay.setTooltip(null);
  }

  statusText(): string {
    if (!this.a) {
      return `Click the first point, or click an edge. Points on vertices and midpoints stay attached. ${NO_SNAP_HINT}`;
    }
    if (!this.b) return `Click the second point. ${NO_SNAP_HINT}`;
    return 'Move to set the dimension line and click, or type its distance. Esc cancels.';
  }

  vcbLabel(): string {
    return this.b ? 'Offset' : 'Length';
  }

  vcbValue(): string {
    const ctx = this.ctx;
    if (!ctx || !this.a || !this.b) return '';
    return ctx.units.format(this.offset.length());
  }

  // ----------------------------------------------------------------- helpers

  private anchorAt(e: ToolPointerEvent, point: Vector3): Anchor {
    const kind = e.inference?.kind;
    if (kind === 'endpoint' && e.pick?.vertex) return { kind: 'vertex', id: e.pick.vertex.id };
    if (kind === 'midpoint' && e.pick?.edge) return { kind: 'edgeMid', id: e.pick.edge.id };
    return { kind: 'point', position: point.toArray() };
  }

  private ends(): [Vector3, Vector3] | null {
    const root = this.ctx?.model.activeEntities;
    if (!root || !this.a || !this.b) return null;
    const a = resolveAnchor(root, this.a);
    const b = resolveAnchor(root, this.b);
    return a && b ? [a, b] : null;
  }

  private defaultDirection(): Vector3 | null {
    const ends = this.ctx && this.ends();
    if (!ends) return null;
    const along = ends[1].clone().sub(ends[0]).normalize();
    const up = Math.abs(along.z) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
    return new Vector3().crossVectors(along, up).normalize();
  }

  /** Previews the rubber band (second point) or the whole dimension (offset). */
  private show(point: Vector3, e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx || !this.a) return;
    const root = ctx.model.activeEntities;
    if (!this.b) {
      const a = resolveAnchor(root, this.a);
      if (!a) return;
      ctx.overlay.setRubberBand(a, point, 'ink');
      ctx.overlay.setTooltip(ctx.units.format(a.distanceTo(point)), e.x, e.y);
      return;
    }
    const ends = this.ends();
    if (!ends) return;
    const [a, b] = ends;
    const along = b.clone().sub(a).normalize();
    const delta = point.clone().sub(a);
    this.offset.copy(delta.addScaledVector(along, -delta.dot(along)));
    ctx.overlay.setRubberBand(null);
    ctx.overlay.setSegments(
      [
        [a, a.clone().add(this.offset)],
        [b, b.clone().add(this.offset)],
        [a.clone().add(this.offset), b.clone().add(this.offset)],
      ],
      'ink',
    );
    ctx.overlay.setTooltip(ctx.units.format(a.distanceTo(b)), e.x, e.y);
  }

  private commit(): boolean {
    const ctx = this.ctx;
    const { a, b } = this;
    if (!ctx || !a || !b) return false;
    const offset = this.offset.toArray();
    const ok = ctx.history.run('Dimension', (entities) => {
      entities.addDimension(a, b, offset);
    });
    this.cancel();
    return ok;
  }
}
