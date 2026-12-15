import { deselect } from '../app/deselect';
import type { SetMode } from '../app/EntitySet';
import type { Edge } from '../core/Edge';
import type { Face } from '../core/Face';
import { connectedGeometry, curveEdges } from '../core/ops/query';
import type { ModifierState, ToolPointerEvent } from '../input/types';
import type { PickFilter, PickResult } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';

const EDGES_AND_FACES: PickFilter = { vertices: false, edges: true, faces: true, nodes: true, sections: true };

/**
 * Selects edges and faces.
 *
 * - Click selects; Ctrl adds, Shift toggles, Ctrl+Shift subtracts.
 * - Double-click a face: the face and its edges. Double-click an edge: the edge and
 *   its faces. Triple-click: everything connected.
 * - Drag left→right (solid rectangle) selects what is fully inside; drag right→left
 *   (dashed rectangle) selects whatever the rectangle touches.
 * - Esc deselects, and leaves the group being edited once nothing is selected. Double-click a group or
 *   component to edit it; a click on nothing leaves again. Delete and Ctrl+A are handled by the app for every tool.
 */
export class SelectTool implements Tool {
  readonly id = 'select';
  readonly touchToggles = ['selectModes'] as const;
  readonly label = 'Select';
  readonly shortcut = ' ';
  readonly cursor = 'default';
  /** A finger drags the window and crossing selection. */
  readonly touchStyle = 'drag';
  /** A long-press opens a menu for what is under the finger. */
  readonly contextMenu = true;
  readonly icon = '<path d="M5 3l14 8-6.2 2L9.5 19.5z"/>';
  readonly pickFilter = EDGES_AND_FACES;

  private ctx: ToolContext | null = null;
  private down: { x: number; y: number; clickCount: number } | null = null;
  private marquee = false;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    ctx.hover.style = 'select';
  }

  deactivate(): void {
    this.endMarquee();
    this.ctx?.hover.clear();
    this.ctx = null;
  }

  onPointerDown(e: ToolPointerEvent): void {
    this.down = { x: e.x, y: e.y, clickCount: e.clickCount };
  }

  onPointerMove(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (e.pressed && e.dragged && this.down) {
      this.marquee = true;
      ctx.hover.clear();
      ctx.overlay.setMarquee({ x0: this.down.x, y0: this.down.y, x1: e.x, y1: e.y }, e.x < this.down.x);
      return;
    }
    if (!e.pressed) this.setHover(e.pick);
  }

  onPointerUp(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const down = this.down;
    this.down = null;
    if (!ctx || !down) return;

    const mode = selectMode(e.modifiers);
    if (this.marquee) {
      this.endMarquee();
      const crossing = e.x < down.x;
      const { edges, faces, nodes } = ctx.picker.entitiesInRect(down.x, down.y, e.x, e.y, crossing);
      ctx.selection.apply(
        mode,
        edges.map((x) => x.id),
        faces.map((x) => x.id),
        nodes.filter((n) => n.kind === 'group').map((n) => n.id),
        nodes.filter((n) => n.kind === 'instance').map((n) => n.id),
      );
      return;
    }
    if (e.dragged) return;
    this.click(e.pick, down.clickCount, mode);
  }

  cancel(): void {
    const ctx = this.ctx;
    if (this.marquee) {
      this.endMarquee();
      this.down = null;
    } else if (ctx) {
      // Esc clears the selection; with nothing selected it leaves the group being edited.
      deselect(ctx.selection, ctx.model);
    }
  }

  /** Only a window or crossing drag is an operation in progress (and a press that rests is no click); the selection and context stay. */
  abandon(): void {
    this.down = null; // a finger that rests is no click either
    if (this.marquee) this.endMarquee();
  }

  statusText(): string {
    return 'Click to select. Ctrl: add. Shift: toggle. Drag for a window (left→right) or crossing (right→left) select. Delete erases.';
  }

  vcbLabel(): string {
    return '';
  }

  // ----------------------------------------------------------------- helpers

  private setHover(pick: PickResult | null): void {
    const hover = this.ctx?.hover;
    if (!hover) return;
    // A face under the pointer is not pre-highlighted: only a click tints it.
    if (pick?.kind === 'edge' && pick.edge) hover.set([pick.edge.id], []);
    else if (pick?.kind === 'node' && pick.node)
      hover.set(
        [],
        [],
        pick.node.kind === 'group' ? [pick.node.id] : [],
        pick.node.kind === 'instance' ? [pick.node.id] : [],
      );
    else if (pick?.kind === 'section' && pick.section) hover.set([], [], [], [], [pick.section.id]);
    else hover.clear();
  }

  private click(pick: PickResult | null, clickCount: number, mode: SetMode): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!pick || pick.kind === 'none') {
      if (mode === 'replace') {
        // A click on nothing deselects; once nothing is selected it leaves the group being edited.
        const hadSelection = ctx.selection.size > 0;
        ctx.selection.clear();
        if (!hadSelection) ctx.model.leave();
      }
      return;
    }
    if (pick.kind === 'section' && pick.section) {
      ctx.selection.apply(mode, [], [], [], [], [pick.section.id]);
      return;
    }
    if (pick.kind === 'node' && pick.node) {
      const { kind, id } = pick.node;
      if (clickCount === 2 && mode === 'replace') {
        ctx.hover.clear();
        ctx.model.enter(id); // double-click enters the group or component
        return;
      }
      ctx.selection.apply(mode, [], [], kind === 'group' ? [id] : [], kind === 'instance' ? [id] : []);
      return;
    }
    const edge = pick.kind === 'edge' ? pick.edge : undefined;
    const face = pick.kind === 'face' ? pick.face : undefined;
    let edges: Edge[] = edge ? (edge.curveId ? curveEdges(ctx.model.activeEntities, edge.curveId) : [edge]) : [];
    let faces: Face[] = face ? [face] : [];

    if (clickCount === 2) {
      if (face) edges = ctx.picker.edgesOfFace(face);
      if (edge) faces = ctx.picker.facesOfEdge(edge);
    } else if (clickCount >= 3) {
      const all = connectedGeometry(edges, faces);
      edges = [...all.edges].filter((e) => e.visible);
      faces = [...all.faces];
    }
    // Repeated clicks refine the same selection, so they replace rather than toggle.
    const effective = clickCount > 1 && mode === 'toggle' ? 'add' : mode;
    ctx.selection.apply(
      effective,
      edges.map((x) => x.id),
      faces.map((x) => x.id),
    );
  }

  private endMarquee(): void {
    this.marquee = false;
    this.ctx?.overlay.setMarquee(null);
  }
}

export function selectMode(m: Readonly<ModifierState>): SetMode {
  if (m.selectSubtract) return 'subtract';
  if (m.selectAdd) return 'add';
  if (m.selectToggle) return 'toggle';
  return 'replace';
}
