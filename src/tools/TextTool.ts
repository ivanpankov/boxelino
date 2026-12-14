import { Vector3 } from 'three';
import { type Anchor, resolveAnchor } from '../core/Annotation';
import { faceArea } from '../core/ops/query';
import type { ToolPointerEvent } from '../input/types';
import type { InferenceContext } from '../render/InferenceEngine';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';

const ALL: PickFilter = { vertices: true, edges: true, faces: true };
const PLACEHOLDER = 'Text';

/**
 * Text. Click a vertex, an edge or a face, then click where the text goes: a leader with an arrow
 * joins them, and the text starts as the entity's value (an edge's length, a face's area, a point's
 * coordinates). A click in empty space places plain text there. Double-click the text to change it.
 */
export class TextTool implements Tool {
  readonly id = 'text';
  readonly touchToggles = ['lockInference', 'noSnap'] as const;
  readonly label = 'Text';
  readonly shortcut = 'x';
  readonly icon = '<path d="M6 6h12M12 6v13M9 19h6"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private target: { anchor: Anchor; text: string } | null = null;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.cancel();
    this.ctx = null;
  }

  inferenceContext(): InferenceContext {
    const start = this.target && this.ctx ? resolveAnchor(this.ctx.model.activeEntities, this.target.anchor) : null;
    return { start };
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const point = e.inference?.point;
    if (!ctx || !point) return;
    if (this.target) {
      this.commit(this.target.anchor, point, this.target.text);
      return;
    }
    const target = this.targetAt(e, point);
    if (target) this.target = target;
    else this.commit(undefined, point, PLACEHOLDER);
  }

  onPointerMove(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const point = e.inference?.point;
    if (!ctx || !this.target || !point) return;
    const from = resolveAnchor(ctx.model.activeEntities, this.target.anchor);
    if (from) ctx.overlay.setRubberBand(from, point, 'ink');
  }

  /** Press–drag–release: dragging from the target and releasing places the text there. */
  onPointerUp(e: ToolPointerEvent): void {
    if (e.dragged && this.target) this.onPointerDown(e);
  }

  cancel(): void {
    this.target = null;
    this.ctx?.overlay.setRubberBand(null);
  }

  statusText(): string {
    return this.target
      ? `Click where the text goes. ${NO_SNAP_HINT} Esc cancels.`
      : `Click a vertex, edge or face to label it, or click empty space for plain text. ${NO_SNAP_HINT} Double-click text to edit.`;
  }

  vcbLabel(): string {
    return '';
  }

  // ----------------------------------------------------------------- helpers

  /** What was clicked, as an anchor and the text it starts with. Null in empty space. */
  private targetAt(e: ToolPointerEvent, point: Vector3): { anchor: Anchor; text: string } | null {
    const ctx = this.ctx!;
    const units = ctx.units;
    const kind = e.inference?.kind;
    const pick = e.pick;
    if (kind === 'endpoint' && pick?.vertex) {
      const p = pick.vertex.position;
      return {
        anchor: { kind: 'vertex', id: pick.vertex.id },
        text: [p.x, p.y, p.z].map((v) => units.format(v)).join(', '),
      };
    }
    if ((kind === 'midpoint' || kind === 'onEdge') && pick?.edge) {
      const anchor: Anchor =
        kind === 'midpoint' ? { kind: 'edgeMid', id: pick.edge.id } : { kind: 'point', position: point.toArray() };
      return { anchor, text: units.format(pick.edge.length()) };
    }
    if (kind === 'onFace' && pick?.face) {
      return { anchor: { kind: 'point', position: point.toArray() }, text: units.formatArea(faceArea(pick.face)) };
    }
    return null;
  }

  private commit(anchor: Anchor | undefined, position: Vector3, text: string): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const at = position.toArray();
    ctx.history.run('Text', (entities) => {
      entities.addNote(anchor, at, text);
    });
    this.cancel();
  }
}
