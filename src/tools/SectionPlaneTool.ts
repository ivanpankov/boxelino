import { Vector3 } from 'three';
import type { ToolPointerEvent } from '../input/types';
import { nextSectionName, sectionRectangle } from '../core/ops/section';
import type { SectionPlane } from '../core/Section';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { iconCursor } from './iconCursor';

/** Faces of the edited container, and of the groups and components in it. */
const SURFACES: PickFilter = { vertices: false, edges: false, faces: true, nodes: true, nodeFacesOnly: true };

type Placement = Pick<SectionPlane, 'origin' | 'normal'>;

/**
 * Section Plane: the plane lines up with the face under the pointer (one in a group or component too;
 * the plane goes in the edited container, so it cuts that) and is placed where the click (or a drag)
 * is released, as one undo step. It faces the viewer, so it cuts away the side you look from; move it
 * into the model with Move, or type how far. A new plane becomes the active one of the container
 * being edited.
 */
export class SectionPlaneTool implements Tool {
  readonly id = 'section';
  readonly label = 'Section Plane';
  readonly icon =
    '<path d="M4 8l8-4 8 4-8 4z" opacity=".5"/><path d="M4 8v8l8 4 8-4V8M12 12v8"/><path d="M12 12l5-6"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = SURFACES;

  private ctx: ToolContext | null = null;
  private candidate: Placement | null = null;
  /** The plane placed last, so a typed distance can move it in place of the placement. */
  private last: (Placement & { name: string }) | null = null;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.cancel();
    this.last = null;
    this.ctx = null;
  }

  onPointerDown(e: ToolPointerEvent): void {
    this.track(e);
  }

  onPointerMove(e: ToolPointerEvent): void {
    this.track(e);
  }

  onPointerUp(e: ToolPointerEvent): void {
    this.track(e);
    const ctx = this.ctx;
    const placement = this.candidate;
    if (!ctx || !placement) return;
    const name = nextSectionName(ctx.model.activeEntities);
    if (this.place(ctx, placement, name, false)) this.last = { ...placement, name };
  }

  /** A distance moves the plane just placed that far into the model (against its normal). */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    const last = this.last;
    if (!ctx || !last || ctx.history.undoLabel !== 'Section Plane') return false;
    const distance = ctx.units.parse(text);
    if (distance === null) return false;
    const normal = new Vector3(...last.normal);
    const origin = new Vector3(...last.origin).addScaledVector(normal, -distance);
    return this.place(ctx, { origin: origin.toArray(), normal: last.normal }, last.name, true);
  }

  cancel(): void {
    this.candidate = null;
    this.ctx?.overlay.setPreview([], true);
  }

  statusText(): string {
    return 'Click a face to place a section plane on it; it cuts away the side you look from. Type a distance to move it into the model.';
  }

  vcbLabel(): string {
    return 'Offset';
  }

  // ----------------------------------------------------------------- helpers

  private place(ctx: ToolContext, placement: Placement, name: string, replace: boolean): boolean {
    let id = 0;
    const op = (entities: ToolContext['model']['root']) => {
      id = entities.addSection(placement.origin, placement.normal, name, true).id;
    };
    const ok = replace ? ctx.history.replaceLast('Section Plane', op) : ctx.history.run('Section Plane', op);
    if (ok) ctx.selection.set([], [], [], [], [id]);
    return ok;
  }

  /** Lines a candidate plane up with the face under the pointer, facing the viewer, and shows it. */
  private track(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const pick = e.pick;
    const surface = pick?.kind === 'node' ? pick.surfaceNormal : pick?.faceHit?.face.normal;
    if (!pick?.point || !surface) {
      this.cancel();
      return;
    }
    const normal = surface.clone();
    if (normal.dot(ctx.picker.localForward()) > 0) normal.negate();
    this.candidate = { origin: pick.point.toArray(), normal: normal.toArray() };
    ctx.overlay.setPreview(sectionRectangle(ctx.model.activeEntities, this.candidate), true, 'sectionPlane');
  }
}
