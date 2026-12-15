import type { Face } from '../core/Face';
import {
  type Side,
  connectedFaces,
  connectedSameMaterial,
  materialOf,
  paintFaces,
  repaintGroup,
  replaceMaterial,
} from '../core/ops/paint';
import type { ModifierState, ToolPointerEvent } from '../input/types';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { iconCursor } from './iconCursor';

const FACES_AND_NODES: PickFilter = { vertices: false, edges: false, faces: true, nodes: true };

type Mode = 'paint' | 'sample' | 'fill' | 'replace' | 'replaceConnected';

/**
 * Paint Bucket. A click paints the side of the face the camera sees with the current material (the
 * whole selection if the face is in it); a click on a group or instance paints the container.
 *
 * - **Alt**: sample the clicked material and make it current.
 * - **Ctrl**: fill the connected faces that have the same material as the clicked one.
 * - **Shift**: replace the clicked material everywhere in the edited container. On a group it paints
 *   the group and removes the paint of everything inside it, so all of it shows the new material.
 * - **Ctrl + Shift**: replace it on the connected geometry only.
 */
export class PaintTool implements Tool {
  readonly id = 'paint';
  readonly touchToggles = ['paintModes'] as const;
  readonly label = 'Paint Bucket';
  readonly shortcut = 'b';
  readonly icon =
    '<path d="M5 12l7-7 7 7-6 6a2 2 0 0 1-3 0z"/><path d="M12 5l-2-2M19 15c1 1.5 2 2.5 2 3.5a2 2 0 0 1-4 0c0-1 1-2 2-3.5z"/>';
  readonly pickFilter = FACES_AND_NODES;

  private ctx: ToolContext | null = null;
  private mode: Mode = 'paint';
  /** Whether the pointer was last over a group, so the status text can say what a click on it will do. */
  private overGroup = false;

  private readonly iconPointer = iconCursor(this.icon, 'cell');

  /** The cursor shows the mode that a click would use: the icon to paint, else a system pointer. */
  get cursor(): string {
    return {
      paint: this.iconPointer,
      sample: 'crosshair',
      fill: 'copy',
      replace: 'alias',
      replaceConnected: 'alias',
    }[this.mode];
  }

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    this.mode = 'paint';
    this.overGroup = false;
  }

  deactivate(): void {
    this.ctx = null;
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.mode = modeOf(e.modifiers);
    const pick = e.pick;
    if (!pick) return;

    if (pick.kind === 'node' && pick.node) {
      this.paintNode(ctx, pick.node);
      return;
    }
    if (pick.kind !== 'face' || !pick.face) return;
    const face = pick.face;
    const ray = ctx.picker.ray(e.x, e.y);
    const side = seenSide(ray.direction.dot(face.normal));

    if (this.mode === 'sample') {
      const material = materialOf(face, side);
      if (material && ctx.model.registry.materials.has(material)) ctx.paint.current = material;
      return;
    }

    const entities = ctx.model.activeEntities;
    const current = this.current(ctx);
    const faceIds = (faces: Iterable<Face>) => [...faces].map((f) => f.id);
    const live = (en: typeof entities, ids: number[]) => ids.flatMap((id) => en.faces.get(id) ?? []);

    if (this.mode === 'replace' || this.mode === 'replaceConnected') {
      const from = materialOf(face, side);
      // Ctrl + Shift: only the faces connected to the clicked one (either side of them).
      const ids = this.mode === 'replaceConnected' ? faceIds(connectedFaces(face)) : null;
      ctx.history.run(
        'Replace Material',
        (en) => void replaceMaterial(en, from, current, ids ? live(en, ids) : undefined),
      );
      return;
    }

    if (this.mode === 'fill') {
      const ids = faceIds(connectedSameMaterial(face, side));
      ctx.history.run('Paint', (en) => void paintFaces(en, live(en, ids), current, side));
      return;
    }

    // A face in the selection paints the whole selection, each on the side the camera sees.
    if (ctx.selection.faces.has(face.id) && ctx.selection.faces.size > 1) {
      const ids = [...ctx.selection.faces];
      const sides = new Map(
        ids.map((id) => {
          const f = entities.faces.get(id);
          return [id, f ? seenSide(ray.direction.dot(f.normal)) : 'front'] as const;
        }),
      );
      ctx.history.run('Paint', (en) => {
        for (const f of live(en, ids)) paintFaces(en, [f], current, sides.get(f.id)!);
      });
      return;
    }
    ctx.history.run('Paint', (en) => void paintFaces(en, live(en, [face.id]), current, side));
  }

  onPointerMove(e: ToolPointerEvent): void {
    this.mode = modeOf(e.modifiers);
    this.overGroup = e.pick?.kind === 'node' && e.pick.node?.kind === 'group';
  }

  onPointerUp(): void {}

  cancel(): void {}

  statusText(): string {
    // Over a group, say what a click on it does: Shift is the one mode that reaches into it.
    if (this.overGroup && this.mode === 'paint')
      return 'Click to paint this group; faces inside with their own paint keep it. Shift: paint everything inside too.';
    if (this.overGroup && this.mode === 'replace') return 'Click to paint this group and everything inside it.';
    const text: Record<Mode, string> = {
      paint:
        'Click a face to paint the side you see (the selection if it is selected), or a group to paint it. Alt: sample. Ctrl: fill connected. Shift: replace.',
      sample: 'Click to pick up the material under the cursor.',
      fill: 'Click to paint every connected face that has the same material.',
      replace: 'Click to replace this material everywhere you are editing.',
      replaceConnected: 'Click to replace this material on the connected faces only.',
    };
    return text[this.mode];
  }

  vcbLabel(): string {
    return '';
  }

  // ----------------------------------------------------------------- helpers

  /** The current material, or undefined (paint removed) when none is set or it no longer exists. */
  private current(ctx: ToolContext): string | undefined {
    const id = ctx.paint.current;
    return id && ctx.model.registry.materials.has(id) ? id : undefined;
  }

  private paintNode(ctx: ToolContext, node: { kind: 'group' | 'instance'; id: number }): void {
    const entities = ctx.model.activeEntities;
    const item = node.kind === 'group' ? entities.groups.get(node.id) : entities.instances.get(node.id);
    if (!item) return;
    if (this.mode === 'sample') {
      if (item.material && ctx.model.registry.materials.has(item.material)) ctx.paint.current = item.material;
      return;
    }
    const material = this.current(ctx);
    // A selected container paints every selected container.
    const selected = node.kind === 'group' ? ctx.selection.groups : ctx.selection.instances;
    const ids = selected.has(node.id) ? [...selected] : [node.id];
    // Shift on a group paints everything inside it too; an instance shares its definition's faces, so it is painted as usual.
    const inside = node.kind === 'group' && this.mode === 'replace';
    ctx.history.run('Paint', (en) => {
      for (const id of ids) {
        if (inside) repaintGroup(en, id, material);
        else if (node.kind === 'group') en.updateGroup(id, { material });
        else en.updateInstance(id, { material });
      }
    });
  }
}

function modeOf(m: Readonly<ModifierState>): Mode {
  if (m.sample) return 'sample';
  if (m.fill && m.replace) return 'replaceConnected';
  if (m.replace) return 'replace';
  if (m.fill) return 'fill';
  return 'paint';
}

/** The side of a face the camera sees: the front when its normal points back along the view ray. */
function seenSide(rayDotNormal: number): Side {
  return rayDotNormal < 0 ? 'front' : 'back';
}
