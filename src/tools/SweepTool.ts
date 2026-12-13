import { sweep } from '../core/ops/sweep';
import type { ToolPointerEvent } from '../input/types';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { iconCursor } from './iconCursor';

const FACES: PickFilter = { vertices: false, edges: false, faces: true };

/**
 * Sweep: select the path edges first, then click the profile face. One click, one undo step.
 * There is no drag mode in v1. A profile that is not perpendicular to the path where it touches it,
 * or a path that is not one chain, changes nothing.
 */
export class SweepTool implements Tool {
  /** The id is stored in saved keys (`tool:followMe`) and hidden buttons, so it keeps the tool's earlier name. */
  readonly id = 'followMe';
  readonly label = 'Sweep';
  readonly shortcut = 'w';
  readonly icon = '<circle cx="6" cy="18" r="2"/><path d="M6 16c0-8 12 0 12-8"/><path d="M15 8h6M18 5v6"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = FACES;

  private ctx: ToolContext | null = null;
  private rejected = false;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    this.rejected = false;
  }

  deactivate(): void {
    this.ctx?.hover.clear();
    this.ctx = null;
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const face = e.pick?.kind === 'face' ? e.pick.face : undefined;
    if (!ctx || !face) return;
    const entities = ctx.model.activeEntities;
    const path = [...ctx.selection.edges].flatMap((id) => entities.edges.get(id) ?? []);
    if (!path.length) {
      this.rejected = true;
      return;
    }
    const faceId = face.id;
    const pathIds = path.map((edge) => edge.id);
    const ok = ctx.history.run('Sweep', (en) => {
      const profile = en.faces.get(faceId);
      const edges = pathIds.flatMap((id) => en.edges.get(id) ?? []);
      if (profile) sweep(en, profile, edges);
    });
    this.rejected = !ok;
    if (ok) ctx.selection.clear();
  }

  onPointerMove(e: ToolPointerEvent): void {
    const face = e.pick?.kind === 'face' ? e.pick.face : undefined;
    this.ctx?.hover.set([], face ? [face.id] : []);
  }

  onPointerUp(): void {}

  cancel(): void {
    this.ctx?.hover.clear();
  }

  statusText(): string {
    if (this.rejected)
      return 'Nothing to sweep: select the path edges first, and click a profile that is perpendicular to the path where they meet.';
    return 'Select the path edges, then click the profile face.';
  }

  vcbLabel(): string {
    return '';
  }
}
