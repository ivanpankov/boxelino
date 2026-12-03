import { Plane, Vector3 } from 'three';
import type { Edge } from '../core/Edge';
import { offset, offsetDistanceTo, orderChain, planOffset, type OffsetSource } from '../core/ops/offset';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { iconCursor } from './iconCursor';

const FACES: PickFilter = { vertices: false, edges: false, faces: true };
const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const;

interface Last {
  source: OffsetSource;
  distance: number;
}

/**
 * Offset. Click a face (or start with coplanar connected edges selected), move in or out, click. The
 * distance can be typed, and typed again right after the commit to replace it; a double click repeats
 * the last distance on another face. Positive offsets grow the shape, negative ones shrink it; typing
 * a plain number keeps the side the pointer was last on (inward before it has moved).
 */
export class OffsetTool implements Tool {
  readonly id = 'offset';
  readonly label = 'Offset';
  readonly shortcut = 'f';
  readonly icon =
    '<rect x="4" y="4" width="16" height="16" rx="1.5"/><rect x="8.5" y="8.5" width="7" height="7" rx="0.5"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = FACES;

  private ctx: ToolContext | null = null;
  private source: OffsetSource | null = null;
  private distance = 0;
  /** The side the pointer was last on: -1 inward, 1 outward. */
  private side: 1 | -1 = -1;
  private last: Last | null = null;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }

  deactivate(): void {
    this.cancel();
    this.last = null;
    this.ctx = null;
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.source) {
      const source = this.sourceFor(e);
      if (!source) return;
      this.source = source;
      this.distance = 0;
      return;
    }
    if (e.clickCount >= 2) return; // the second press of a double click: onDoubleClick handles it
    this.track(e);
    this.commit(this.distance);
  }

  onPointerMove(e: ToolPointerEvent): void {
    if (!this.source) return;
    this.track(e);
  }

  /** Press–drag–release: releasing after a drag sets the distance there. */
  onPointerUp(e: ToolPointerEvent): void {
    if (!e.dragged || !this.source) return;
    this.track(e);
    this.commit(this.distance);
  }

  onDoubleClick(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const previous = this.last;
    if (!ctx || !previous) return;
    const source = this.source ?? this.sourceFor(e);
    if (!source) return;
    this.source = source;
    this.commit(previous.distance);
  }

  onAction(a: ToolAction): boolean {
    if (a.type === 'finish') {
      this.cancel();
      return true;
    }
    return false;
  }

  /** A distance. Active: applied to the pending offset. Right after a commit: replaces it. */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const parsed = ctx.units.parse(text);
    if (parsed === null || parsed === 0) return false;
    // An explicit minus sign flips the side; otherwise the pointer's side is kept.
    const negative = text.trim().startsWith('-');
    if (this.source) return this.commit(negative ? -Math.abs(parsed) : this.side * Math.abs(parsed));
    const last = this.last;
    if (!last || ctx.history.undoLabel !== 'Offset') return false;
    const side = Math.sign(last.distance) || -1;
    const distance = negative ? -Math.abs(parsed) : side * Math.abs(parsed);
    const source = last.source;
    const ok = ctx.history.replaceLast('Offset', (entities) => {
      offset(entities, this.resolve(entities, source), distance);
    });
    if (ok) this.last = { source, distance };
    return ok;
  }

  cancel(): void {
    this.source = null;
    this.distance = 0;
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setTooltip(null);
  }

  statusText(): string {
    return this.source
      ? 'Move in or out and click, or type a distance. Esc cancels.'
      : 'Click a face to offset its edges, or select connected edges first. Double-click repeats the last distance.';
  }

  vcbLabel(): string {
    return 'Offset';
  }

  vcbValue(): string {
    if (!this.ctx) return '';
    if (this.source && this.distance) return this.ctx.units.format(Math.abs(this.distance));
    return '';
  }

  // ----------------------------------------------------------------- helpers

  private sourceFor(e: ToolPointerEvent): OffsetSource | null {
    const ctx = this.ctx!;
    const entities = ctx.model.activeEntities;
    const { selection } = ctx;
    if (selection.size) {
      if (selection.faces.size === 1 && selection.edges.size === 0) {
        const face = entities.faces.get([...selection.faces][0]!);
        return face ? { kind: 'face', face } : null;
      }
      if (selection.faces.size === 0) {
        const edges = [...selection.edges].flatMap((id) => entities.edges.get(id) ?? []);
        return this.chainSource(edges, e);
      }
      return null;
    }
    const face = e.pick?.kind === 'face' ? e.pick.face : undefined;
    return face ? { kind: 'face', face } : null;
  }

  private chainSource(edges: Edge[], e: ToolPointerEvent): OffsetSource | null {
    const chain = orderChain(edges);
    if (!chain || chain.points.length < 2) return null;
    // The plane of the chain: its own when it is not a straight line, else the face under the
    // cursor, else the axis plane the camera looks at most squarely.
    const normal = new Vector3();
    for (let i = 0; i < chain.points.length; i++) {
      normal.add(new Vector3().crossVectors(chain.points[i]!, chain.points[(i + 1) % chain.points.length]!));
    }
    if (normal.length() < 1e-6) {
      const faceNormal = e.pick?.faceHit?.face.normal;
      if (faceNormal) normal.copy(faceNormal);
      else {
        const { forward } = this.ctx!.camera.basis();
        const dir = chain.points[1]!.clone().sub(chain.points[0]!).normalize();
        const best = [...AXES]
          .filter((a) => Math.abs(a.dot(dir)) < 0.99)
          .sort((a, b) => Math.abs(b.dot(forward)) - Math.abs(a.dot(forward)))[0]!;
        normal.copy(best);
      }
    }
    return { kind: 'chain', edges, normal: normal.normalize() };
  }

  /** Looks the source up again in `entities`, which after an undo holds the same ids. */
  private resolve(entities: ToolContext['model']['root'], source: OffsetSource): OffsetSource {
    if (source.kind === 'face') return { kind: 'face', face: entities.faces.get(source.face.id) ?? source.face };
    return { ...source, edges: source.edges.map((edge) => entities.edges.get(edge.id) ?? edge) };
  }

  private planeOf(source: OffsetSource): Plane {
    if (source.kind === 'face') return new Plane(source.face.normal, -source.face.d);
    return new Plane(source.normal, -source.normal.dot(source.edges[0]!.start.position));
  }

  /** Updates the pending distance and the preview from the pointer. */
  private track(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const source = this.source;
    if (!ctx || !source) return;
    const point = ctx.picker.ray(e.x, e.y).intersectPlane(this.planeOf(source), new Vector3());
    if (!point) return;
    const d = offsetDistanceTo(ctx.model.activeEntities, source, point);
    if (d === null) return;
    const plan = planOffset(ctx.model.activeEntities, source, d);
    this.distance = plan?.distance ?? 0;
    if (d !== 0) this.side = d > 0 ? 1 : -1;
    const segments: [Vector3, Vector3][] = [];
    for (const loop of plan?.loops ?? []) {
      const n = loop.points.length;
      for (let i = 0; i < (loop.closed ? n : n - 1); i++) segments.push([loop.points[i]!, loop.points[(i + 1) % n]!]);
    }
    ctx.overlay.setSegments(segments, 'ink');
    ctx.overlay.setTooltip(plan ? ctx.units.format(Math.abs(plan.distance)) : null, e.x, e.y);
  }

  private commit(distance: number): boolean {
    const ctx = this.ctx;
    const source = this.source;
    if (!ctx || !source || Math.abs(distance) < 1e-6) return false;
    const live = { source, distance };
    const ok = ctx.history.run('Offset', (entities) => {
      offset(entities, this.resolve(entities, source), distance);
    });
    if (ok) this.last = live;
    this.cancel();
    ctx.selection.clear();
    return ok;
  }
}
