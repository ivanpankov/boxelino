import { Plane, Vector3 } from 'three';
import type { Edge } from '../core/Edge';
import type { Entities } from '../core/Entities';
import type { Face } from '../core/Face';
import { applyFillet, DEFAULT_SEGMENTS, MAX_SEGMENTS, MESSAGES, planFillet, planOutline } from '../core/ops/fillet';
import { applyCorner, cornerOutline, planCorner } from '../core/ops/filletCorner';
import { distanceToLine } from '../core/ops/filletMath';
import type { Vertex } from '../core/Vertex';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { PickFilter } from '../render/Picker';
import { parseSegments } from '../units/parse';
import { iconCursor } from './iconCursor';
import type { Tool, ToolContext } from './Tool';

const PICK: PickFilter = { vertices: true, edges: true, faces: false };
const EDGES: PickFilter = { vertices: false, edges: true, faces: false };

interface EdgesSource {
  kind: 'edges';
  ids: number[];
  /** The edge the radius is measured from. */
  lead: number;
}

/** What a fillet acts on, by id so it survives an undo. */
type Source = EdgesSource | { kind: 'corner'; face: number; vertex: number };

interface Last {
  source: Source;
  radius: number;
}

/** A radius typed or sized, with how it came out. */
interface Outcome {
  ok: boolean;
  /** The radius the faces allowed, which is less than asked when they could not take it. */
  used: number;
  reason?: string;
  outline?: [Vector3, Vector3][];
}

/**
 * Fillet. Click an edge (or a corner of a flat face), move away from it to set the radius, and click:
 * the edge is rounded by an arc of that radius, or a corner of a flat face by an arc tangent to both
 * its edges. Select edges first to round several at once. The radius can be typed, `8s` sets the
 * segments (1 makes a chamfer), typing right after a fillet replaces it, and a double click repeats
 * the last radius on another edge.
 */
export class FilletTool implements Tool {
  readonly id = 'fillet';
  readonly label = 'Fillet';
  readonly shortcut = 'i';
  /** A corner with a rounded inside. */
  readonly icon = '<path d="M4 4v16h16"/><path d="M4 9.5C11 9.5 14.5 13 14.5 20"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = PICK;

  private ctx: ToolContext | null = null;
  private source: Source | null = null;
  private radius = 0;
  private segments = DEFAULT_SEGMENTS;
  private last: Last | null = null;
  /** The status line's news: a refusal, or that the radius was reduced. */
  private message: string | null = null;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    this.message = null;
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
      this.message = null;
      const source = this.sourceFor(e);
      if (!source) return;
      this.source = source;
      this.radius = 0;
      return;
    }
    if (e.clickCount >= 2) return; // the second press of a double click: onDoubleClick handles it
    this.track(e);
    this.commit(this.radius);
  }

  onPointerMove(e: ToolPointerEvent): void {
    if (this.source) this.track(e);
    else this.hover(e);
  }

  /** Press–drag–release: releasing after a drag sets the radius there. */
  onPointerUp(e: ToolPointerEvent): void {
    if (!e.dragged || !this.source) return;
    this.track(e);
    this.commit(this.radius);
  }

  onDoubleClick(e: ToolPointerEvent): void {
    const previous = this.last;
    if (!this.ctx || !previous) return;
    const source = this.source ?? this.sourceFor(e);
    if (!source) return;
    this.source = source;
    this.commit(previous.radius);
  }

  onAction(a: ToolAction): boolean {
    if (a.type === 'finish') {
      this.cancel();
      return true;
    }
    return false;
  }

  /**
   * `8s` sets the segments for this and the next fillets. A radius rounds the pending edge, or the
   * selected edges at once, or replaces the fillet just made.
   */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const tokens = text.split(/[\s,;]+/).filter(Boolean);
    let radius: number | null = null;
    let touched = false;
    for (const token of tokens) {
      const segments = parseSegments(token);
      if (segments !== null) {
        this.segments = Math.max(1, Math.min(MAX_SEGMENTS, segments));
        touched = true;
        continue;
      }
      const value = ctx.units.parse(token);
      if (value === null) return false;
      if (!(value > 0)) {
        this.message = MESSAGES.radius;
        return false;
      }
      radius = value;
    }
    if (radius === null) return touched;
    this.message = null;

    if (this.source) return this.commit(radius);
    const selected = this.selectedSource();
    if (selected) {
      this.source = selected;
      return this.commit(radius);
    }
    const last = this.last;
    if (!last || ctx.history.undoLabel !== 'Fillet') return false;
    const { source } = last;
    let outcome: Outcome = { ok: false, used: 0 };
    const ok = ctx.history.replaceLast('Fillet', (entities) => {
      outcome = this.run(entities, source, radius);
    });
    if (!ok) {
      this.message = outcome.reason ?? null;
      return false;
    }
    this.last = { source, radius: outcome.used };
    this.reduced(radius, outcome.used);
    return true;
  }

  cancel(): void {
    this.source = null;
    this.radius = 0;
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setTooltip(null);
    this.ctx?.hover.clear();
  }

  statusText(): string {
    if (this.source) return 'Move away from the edge and click to set the radius, or type it. Esc cancels.';
    return (
      this.message ??
      'Click an edge, or a corner of a flat face, to round it. Select edges first to round several. Type Ns for the segments (1 makes a chamfer). Double-click repeats the last radius.'
    );
  }

  vcbLabel(): string {
    return 'Radius';
  }

  vcbValue(): string {
    if (!this.ctx) return '';
    return this.source && this.radius ? this.ctx.units.format(this.radius) : '';
  }

  // ----------------------------------------------------------------- picking

  private entities(): Entities {
    return this.ctx!.model.activeEntities;
  }

  /** A vertex with two edges that meet in one face and nothing else: a corner of a flat face. */
  private cornerFace(vertex: Vertex): Face | null {
    if (vertex.edges.size !== 2) return null;
    const faces = new Set<Face>();
    for (const edge of vertex.edges) {
      if (edge.faces.size !== 1) return null;
      for (const f of edge.faces) faces.add(f);
    }
    return faces.size === 1 ? [...faces][0]! : null;
  }

  /** What is under the pointer: an edge, or the corner of a flat face. */
  private target(e: ToolPointerEvent): { edge: Edge } | { vertex: Vertex; face: Face } | null {
    const pick = e.pick;
    if (!pick) return null;
    if (pick.kind === 'vertex' && pick.vertex) {
      const face = this.cornerFace(pick.vertex);
      if (face) return { vertex: pick.vertex, face };
      // A corner of a solid: round the edge nearest the pointer instead.
      const near = this.ctx!.picker.pick(e.x, e.y, e.thresholds.pickRadius, EDGES);
      return near.edge ? { edge: near.edge } : null;
    }
    return pick.kind === 'edge' && pick.edge ? { edge: pick.edge } : null;
  }

  private selectedSource(): EdgesSource | null {
    const { selection } = this.ctx!;
    if (!selection.edges.size) return null;
    const entities = this.entities();
    const ids = [...selection.edges].filter((id) => entities.edges.has(id));
    return ids.length ? { kind: 'edges', ids, lead: ids[0]! } : null;
  }

  private sourceFor(e: ToolPointerEvent): Source | null {
    const selected = this.selectedSource();
    if (selected) {
      const under = this.target(e);
      if (under && 'edge' in under && selected.ids.includes(under.edge.id)) return { ...selected, lead: under.edge.id };
      return selected;
    }
    const under = this.target(e);
    if (!under) {
      this.explainMiss(e);
      return null;
    }
    if ('edge' in under) return { kind: 'edges', ids: [under.edge.id], lead: under.edge.id };
    return { kind: 'corner', face: under.face.id, vertex: under.vertex.id };
  }

  /** A click on a group the edges of which are out of reach says why. */
  private explainMiss(e: ToolPointerEvent): void {
    const surface = this.ctx!.picker.surfaceAt(e.x, e.y);
    if (surface?.owner.kind === 'node') {
      this.message = surface.owner.pickable
        ? 'Open the group or component to round its edges: double-click it.'
        : 'This is locked: unlock it to round its edges.';
    }
  }

  private hover(e: ToolPointerEvent): void {
    const ctx = this.ctx!;
    if (ctx.selection.edges.size) {
      ctx.hover.clear();
      return;
    }
    const under = this.target(e);
    if (!under) ctx.hover.clear();
    else if ('edge' in under) ctx.hover.set([under.edge.id], []);
    else
      ctx.hover.set(
        [...under.vertex.edges].map((edge) => edge.id),
        [],
      );
  }

  // ------------------------------------------------------------------ sizing

  /**
   * Where the pointer is, as a radius: its distance from the edge on the plane of the face it is over, or
   * if it is over neither of the edge's faces, on the one of them that faces the camera most.
   */
  private radiusAt(e: ToolPointerEvent, source: Source): number | null {
    const ctx = this.ctx!;
    const entities = this.entities();
    const ray = ctx.picker.ray(e.x, e.y);
    if (source.kind === 'corner') {
      const face = entities.faces.get(source.face);
      const vertex = entities.vertices.get(source.vertex);
      if (!face || !vertex) return null;
      const point = ray.intersectPlane(new Plane(face.normal, -face.d), new Vector3());
      return point ? point.distanceTo(vertex.position) : null;
    }
    const edge = entities.edges.get(source.lead);
    if (!edge) return null;
    const dir = edge.directionFrom(edge.start);
    const under = e.pick?.faceHit?.face;
    let normal: Vector3 | undefined = under && edge.faces.has(under) ? under.normal : undefined;
    if (!normal) {
      const { forward } = ctx.camera.basis();
      // The faces' planes, or for a loose edge the axis planes it lies in.
      const candidates = edge.faces.size
        ? [...edge.faces].map((f) => f.normal)
        : [new Vector3(0, 0, 1), new Vector3(0, 1, 0), new Vector3(1, 0, 0)].filter((n) => Math.abs(n.dot(dir)) < 0.99);
      normal = [...candidates].sort((a, b) => Math.abs(b.dot(forward)) - Math.abs(a.dot(forward)))[0];
    }
    if (!normal) return null;
    const point = ray.intersectPlane(new Plane(normal, -normal.dot(edge.start.position)), new Vector3());
    return point ? distanceToLine(point, { point: edge.start.position, dir }) : null;
  }

  /** Updates the pending radius and the preview from the pointer. */
  private track(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const source = this.source;
    if (!ctx || !source) return;
    const asked = this.radiusAt(e, source);
    if (asked === null) return;
    const outcome = this.plan(this.entities(), source, asked);
    this.radius = outcome.ok ? outcome.used : 0;
    this.message = outcome.ok ? null : (outcome.reason ?? null);
    ctx.overlay.setSegments(outcome.outline ?? [], 'ink');
    ctx.overlay.setTooltip(outcome.ok ? ctx.units.format(outcome.used) : null, e.x, e.y);
  }

  // ---------------------------------------------------------- planning and doing

  /** Resolves a source's ids in `entities` (the same after an undo) and plans the fillet without changing anything. */
  private plan(entities: Entities, source: Source, radius: number): Outcome {
    if (source.kind === 'corner') {
      const face = entities.faces.get(source.face);
      const vertex = entities.vertices.get(source.vertex);
      if (!face || !vertex) return { ok: false, used: 0, reason: MESSAGES.cornerNone };
      const out = planCorner(entities, face, vertex, radius, this.segments);
      return out.ok
        ? { ok: true, used: out.plan.radius, outline: cornerOutline(out.plan) }
        : { ok: false, used: 0, reason: out.reason };
    }
    const edges = source.ids.flatMap((id) => entities.edges.get(id) ?? []);
    const out = planFillet(entities, edges, radius, this.segments);
    return out.ok
      ? { ok: true, used: out.plan.radius, outline: planOutline(out.plan) }
      : { ok: false, used: 0, reason: out.reason };
  }

  /** Plans and applies in `entities`, for use inside a history step. */
  private run(entities: Entities, source: Source, radius: number): Outcome {
    if (source.kind === 'corner') {
      const face = entities.faces.get(source.face);
      const vertex = entities.vertices.get(source.vertex);
      if (!face || !vertex) return { ok: false, used: 0, reason: MESSAGES.cornerNone };
      const out = planCorner(entities, face, vertex, radius, this.segments);
      if (!out.ok) return { ok: false, used: 0, reason: out.reason };
      applyCorner(entities, out.plan);
      return { ok: true, used: out.plan.radius };
    }
    const edges = source.ids.flatMap((id) => entities.edges.get(id) ?? []);
    const out = planFillet(entities, edges, radius, this.segments);
    if (!out.ok) return { ok: false, used: 0, reason: out.reason };
    applyFillet(entities, out.plan);
    return { ok: true, used: out.plan.radius };
  }

  private reduced(asked: number, used: number): void {
    const units = this.ctx!.units;
    this.message =
      used < asked - 1e-6
        ? `The radius was reduced to ${units.format(used)}: the faces could not take ${units.format(asked)}.`
        : null;
  }

  private commit(radius: number): boolean {
    const ctx = this.ctx;
    const source = this.source;
    if (!ctx || !source) return false;
    if (!(radius > 0)) {
      // The pointer's own refusal, if it had one, says more than that the radius is zero.
      this.message ??= MESSAGES.radius;
      return false;
    }
    let outcome: Outcome = { ok: false, used: 0 };
    const ok = ctx.history.run('Fillet', (entities) => {
      outcome = this.run(entities, source, radius);
    });
    this.cancel();
    if (!ok) {
      this.message = outcome.reason ?? null;
      return false;
    }
    this.last = { source, radius: outcome.used };
    this.reduced(radius, outcome.used);
    ctx.selection.clear();
    return true;
  }
}
