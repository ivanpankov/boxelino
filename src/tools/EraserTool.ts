import type { Edge } from '../core/Edge';
import { setEdgeFlags } from '../core/ops/edgeFlags';
import { eraseEdges } from '../core/ops/erase';
import { curveEdges } from '../core/ops/query';
import type { ModifierState, ToolPointerEvent } from '../input/types';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { iconCursor } from './iconCursor';

const EDGES_ONLY: PickFilter = { vertices: false, edges: true, faces: false, guides: true, nodes: true };
/** While dragging, the path between two pointer events is sampled this often (CSS px). */
const SAMPLE_STEP = 4;
const MAX_SAMPLES = 24;

/**
 * Erases edges. Click an edge, or drag across several and release. The faces on an erased edge go
 * with it, except that coplanar neighbours merge. Shift hides edges, Ctrl softens them, Ctrl+Shift
 * unsoftens them. Faces cannot be erased here: select them and press Delete.
 */
export class EraserTool implements Tool {
  readonly id = 'eraser';
  readonly touchToggles = ['eraserModes'] as const;
  readonly label = 'Eraser';
  readonly shortcut = 'e';
  readonly icon = '<path d="M3.5 16.5l9-9 6 6-6 6H7.5z"/><path d="M14 20.5h7"/>';
  readonly cursor = iconCursor(this.icon, 'not-allowed');
  /** A finger swipes across the edges to erase. */
  readonly touchStyle = 'drag';
  readonly pickFilter = EDGES_ONLY;

  private ctx: ToolContext | null = null;
  private dragging = false;
  private last: { x: number; y: number } | null = null;
  private readonly marked = new Map<number, Edge>();

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    ctx.hover.style = 'erase';
  }

  deactivate(): void {
    this.reset();
    this.ctx?.hover.clear();
    if (this.ctx) this.ctx.hover.style = 'select';
    this.ctx = null;
  }

  onPointerDown(e: ToolPointerEvent): void {
    this.dragging = true;
    this.last = { x: e.x, y: e.y };
    this.marked.clear();
    const node = e.pick?.kind === 'node' ? e.pick.node : undefined;
    if (node) {
      this.dragging = false;
      this.ctx?.history.run('Erase', (en) =>
        node.kind === 'group' ? en.removeGroup(node.id) : en.removeInstance(node.id),
      );
      return;
    }
    const guide = e.pick?.guide;
    if (guide && !e.pick?.edge) {
      this.dragging = false;
      this.ctx?.history.run('Erase Guide', (en) => en.removeGuide(guide.id));
      return;
    }
    this.mark(e.pick?.edge);
    this.showMarked();
  }

  onPointerMove(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.dragging) {
      const edge = e.pick?.edge;
      ctx.hover.set(edge ? [edge.id] : [], []);
      return;
    }
    // Sample along the path so a fast drag does not skip over thin edges.
    const from = this.last ?? { x: e.x, y: e.y };
    const steps = Math.min(MAX_SAMPLES, Math.ceil(Math.hypot(e.x - from.x, e.y - from.y) / SAMPLE_STEP));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const pick = ctx.picker.pick(
        from.x + (e.x - from.x) * t,
        from.y + (e.y - from.y) * t,
        e.thresholds.pickRadius,
        EDGES_ONLY,
      );
      this.mark(pick.edge);
    }
    this.mark(e.pick?.edge);
    this.last = { x: e.x, y: e.y };
    this.showMarked();
  }

  onPointerUp(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx || !this.dragging) return;
    this.mark(e.pick?.edge);
    const edges = [...this.marked.values()];
    this.reset();
    ctx.hover.clear();
    if (edges.length === 0) return;
    this.apply(ctx, edges, e.modifiers);
  }

  cancel(): void {
    this.reset();
    this.ctx?.hover.clear();
  }

  statusText(): string {
    return 'Click or drag across edges to erase them. Shift: hide. Ctrl: soften. Ctrl+Shift: unsoften.';
  }

  vcbLabel(): string {
    return '';
  }

  private apply(ctx: ToolContext, edges: Edge[], m: Readonly<ModifierState>): void {
    const ids = edges.map((e) => e.id);
    const live = (entities: { edges: Map<number, Edge> }) =>
      ids.map((id) => entities.edges.get(id)).filter((e): e is Edge => !!e);
    if (m.unsoften) ctx.history.run('Unsoften', (en) => setEdgeFlags(en, live(en), { soft: false, hidden: false }));
    else if (m.soften) ctx.history.run('Soften', (en) => setEdgeFlags(en, live(en), { soft: true }));
    else if (m.hide) ctx.history.run('Hide', (en) => setEdgeFlags(en, live(en), { hidden: true }));
    // A whole curve erases as one, even if only one of its segments was marked.
    else
      ctx.history.run('Erase', (en) =>
        eraseEdges(
          en,
          live(en).flatMap((e) => (e.curveId ? curveEdges(en, e.curveId) : [e])),
        ),
      );
  }

  private mark(edge: Edge | undefined): void {
    if (edge) this.marked.set(edge.id, edge);
  }

  private showMarked(): void {
    this.ctx?.hover.set(this.marked.keys(), []);
  }

  private reset(): void {
    this.dragging = false;
    this.last = null;
    this.marked.clear();
  }
}
