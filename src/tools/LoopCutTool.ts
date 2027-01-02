import { Vector3 } from 'three';
import type { Edge } from '../core/Edge';
import type { Entities } from '../core/Entities';
import type { Face } from '../core/Face';
import { pointSegment } from '../core/geometry';
import { faceSides } from '../core/ops/faceSides';
import {
  applyLoopCut,
  LOOP_CUT_MESSAGES,
  planCuts,
  planLoopCut,
  walkLoop,
  type Cut,
  type CutRequest,
  type LoopCutOutcome,
  type LoopWalk,
  type WalkOutcome,
} from '../core/ops/loopCut';
import { PLANE_EPS, POINT_EPS } from '../core/tolerance';
import type { Vertex } from '../core/Vertex';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import { lineRayClosest } from '../render/inferenceMath';
import type { PickFilter } from '../render/Picker';
import { parseArray } from '../units/parse';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';
import type { Tool, ToolContext } from './Tool';

const PICK: PickFilter = { vertices: false, edges: true, faces: true };
const LABEL = 'Loop Cut';

/** A cut chosen and not yet made. Edges are kept by id, so that an undo does not leave it behind. */
interface Pending {
  edge: number;
  /** Where the pointer is, as a distance along the edge from its start. */
  pointer: number | null;
  /** Where the cut goes, as a distance along the edge from its start. */
  at: number;
  /** Where the press was, in CSS px: until the pointer leaves it, the cut stays in the middle. */
  press: { x: number; y: number };
  moved: boolean;
}

/** What to cut, and the end of the edge that a distance is measured from. */
type Ask = { from: number } & ({ distance: number } | { cuts: number });

interface Last {
  /** The starting edge and the end distances were measured from, which an undo brings back. */
  edge: number;
  from: number;
  /** The edges of the cut, which are the selection until the person selects something else. */
  edges: number[];
  /** Where the history stood right after the cut. */
  step: object | null;
  /** What the status line says of it, while it can still be changed by typing. */
  report: string;
}

/** The face `edge` rounds off a corner of, if any. */
const cornerOf = (entities: Entities, edge: Edge): Face | undefined =>
  [...edge.faces].find((face) => faceSides(entities, face).corners.some((c) => c.edges.includes(edge)));

const distanceToEdge = (point: Vector3, edge: Edge) => pointSegment(point, edge.start.position, edge.end.position).dist;

const nearest = (point: Vector3, edges: readonly Edge[]): Edge | undefined =>
  edges.reduce<Edge | undefined>(
    (best, edge) => (!best || distanceToEdge(point, edge) < distanceToEdge(point, best) ? edge : best),
    undefined,
  );

/**
 * The edge a cut chosen at `edge` starts from. An edge of a rounded corner's outline stands for the
 * side of the strip next to it, so that the cut runs across the rounded edge.
 */
function startingEdge(entities: Entities, edge: Edge, near: Vector3): Edge {
  const corner = cornerOf(entities, edge);
  if (!corner) return edge;
  const strip = [...edge.faces].find((face) => face !== corner);
  if (!strip) return edge;
  const { fourSided, sides } = faceSides(entities, strip);
  const i = sides.findIndex((side) => side.edges.includes(edge));
  if (!fourSided || i < 0) return edge;
  return nearest(near, [...sides[(i + 1) % 4]!.edges, ...sides[(i + 3) % 4]!.edges]) ?? edge;
}

/** The side of `face` nearest `point`, which stands for the face: a cylinder's upright edges cannot be picked. */
function nearestSide(entities: Entities, face: Face, point: Vector3): Edge | undefined {
  const outline = face.outer.flatMap((v, i) => entities.edgeBetween(v, face.outer[(i + 1) % face.outer.length]!) ?? []);
  return nearest(point, outline);
}

const segmentsOf = (cuts: readonly Cut[]): [Vector3, Vector3][] =>
  cuts.flatMap((cut) => cut.segments.map((s): [Vector3, Vector3] => [s.from, s.to]));

/**
 * Loop Cut. Point at an edge or a face to see the loop, click, move along the edge to place it and
 * click again. The distance can be typed, `3x` makes three even cuts and `/4` four equal parts, and
 * typing right after a cut replaces it. With one edge selected, typing cuts from it with no pointer.
 */
export class LoopCutTool implements Tool {
  readonly id = 'loopCut';
  readonly label = LABEL;
  readonly shortcut = 'u';
  /** A box with a line cut round it. */
  readonly icon = '<path d="M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10"/><path d="M4 12l8 4 8-4"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = PICK;
  readonly touchToggles = ['noSnap'] as const;

  private ctx: ToolContext | null = null;
  private pending: Pending | null = null;
  private last: Last | null = null;
  /** The walk from the edge last looked at, until the model changes: sliding only places the cut on it. */
  private walked: { edge: Edge; revision: number; outcome: WalkOutcome } | null = null;
  /** How the last click or typed value came out. */
  private message: string | null = null;
  /** Why what is under the pointer cannot be cut. */
  private note: string | null = null;

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    this.message = null;
    this.note = null;
  }

  deactivate(): void {
    this.cancel();
    this.last = null;
    this.walked = null;
    this.ctx = null;
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    // The second press of a double click is a click too: two clicks without moving cut in the middle.
    if (this.pending) {
      this.slide(e);
      this.commit();
      return;
    }
    this.message = null;
    const edge = this.edgeUnder(e);
    if (!edge) return;
    const walk = this.walkFrom(edge);
    if (!walk.ok) {
      this.message = walk.reason;
      return;
    }
    const middle = edge.length() / 2;
    this.pending = {
      edge: edge.id,
      pointer: this.along(edge, e),
      at: middle,
      press: { x: e.x, y: e.y },
      moved: false,
    };
    this.preview(walk.walk, middle);
  }

  onPointerMove(e: ToolPointerEvent): void {
    if (this.pending) this.slide(e);
    else this.point(e);
  }

  /** Press–drag–release: releasing after a drag makes the cut there. */
  onPointerUp(e: ToolPointerEvent): void {
    if (!e.dragged || !this.pending) return;
    this.slide(e);
    this.commit();
  }

  onAction(a: ToolAction): boolean {
    if (a.type !== 'finish') return false;
    this.cancel();
    return true;
  }

  /**
   * A distance, or `3x` or `/4` for several cuts. It places the pending cut, or replaces the cut just
   * made while its loop is still the selection, or cuts from the one selected edge.
   */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const array = parseArray(text);
    const distance = array ? null : ctx.units.parse(text);
    const typed = array
      ? { cuts: array.divide ? array.count - 1 : array.count }
      : distance === null
        ? null
        : { distance };
    if (!typed) return false;
    this.message = null;
    this.note = null;

    const pending = this.pending;
    if (pending) {
      const edge = this.entities().edges.get(pending.edge);
      return !!edge && this.make(edge, { ...typed, from: this.nearerEnd(edge, pending.pointer).id });
    }
    const last = this.lastIfSelected();
    if (last) return this.replace(last, { ...typed, from: last.from });
    return this.cutSelected(typed);
  }

  cancel(): void {
    this.pending = null;
    this.note = null;
    this.clearPreview();
  }

  statusText(): string {
    if (this.pending)
      return (
        this.message ??
        `Move along the edge and click to cut, or type a distance, 3x or /4. ${NO_SNAP_HINT} Esc cancels.`
      );
    const said = this.note ?? this.message ?? this.lastIfSelected()?.report;
    if (said) return said;
    return this.ctx?.selection.edges.size === 1
      ? 'Type a distance, 3x or /4 to cut from the selected edge, or click an edge or a face.'
      : 'Click an edge or a face to cut a loop around it. To use the keyboard, select one edge and type a distance.';
  }

  vcbLabel(): string {
    return 'Distance';
  }

  vcbValue(): string {
    const pending = this.pending;
    const edge = pending && this.entities().edges.get(pending.edge);
    return edge ? this.ctx!.units.format(Math.min(pending.at, edge.length() - pending.at)) : '';
  }

  // ----------------------------------------------------------------- picking

  private entities(): Entities {
    return this.ctx!.model.activeEntities;
  }

  /** The edge a cut would start from for what is under the pointer; a closed group or component says so. */
  private edgeUnder(e: ToolPointerEvent): Edge | null {
    const pick = e.pick;
    this.note = null;
    if (pick?.kind === 'edge' && pick.edge) return startingEdge(this.entities(), pick.edge, pick.point!);
    const surface = this.ctx!.picker.surfaceAt(e.x, e.y);
    if (surface?.owner.kind === 'node') {
      this.note = surface.owner.pickable
        ? 'Open the group or component to cut it: double-click it with Select.'
        : 'This is locked: unlock it to cut it.';
      return null;
    }
    if (pick?.kind !== 'face' || !pick.face || !pick.point) return null;
    const side = nearestSide(this.entities(), pick.face, pick.point);
    return side ? startingEdge(this.entities(), side, pick.point) : null;
  }

  private walkFrom(edge: Edge): WalkOutcome {
    const entities = this.entities();
    const cached = this.walked;
    if (cached && cached.edge === edge && cached.revision === entities.revision) return cached.outcome;
    const outcome = walkLoop(entities, edge);
    this.walked = { edge, revision: entities.revision, outcome };
    return outcome;
  }

  /** Before a click: the loop in the middle for what is under the pointer. */
  private point(e: ToolPointerEvent): void {
    const edge = this.edgeUnder(e);
    const walk = edge && this.walkFrom(edge);
    if (walk?.ok) this.preview(walk.walk, edge!.length() / 2);
    else this.clearPreview();
  }

  // ----------------------------------------------------------------- sliding

  /** The closest point of the edge's line to the pointer's ray, as a distance from its start. */
  private along(edge: Edge, e: ToolPointerEvent): number | null {
    const start = edge.start.position;
    const dir = edge.directionFrom(edge.start);
    const closest = lineRayClosest(start, dir, this.ctx!.picker.ray(e.x, e.y));
    return closest && Math.max(0, Math.min(edge.length(), closest.sub(start).dot(dir)));
  }

  /** Whether two points of the edge are within the pick radius of each other on screen. */
  private closeOnScreen(edge: Edge, a: number, b: number, radius: number): boolean {
    const onScreen = (s: number) =>
      this.ctx!.picker.project(edge.start.position.clone().lerp(edge.end.position, s / edge.length()));
    const p = onScreen(a);
    const q = onScreen(b);
    return !!p && !!q && Math.hypot(p.x - q.x, p.y - q.y) <= radius;
  }

  private slide(e: ToolPointerEvent): void {
    const pending = this.pending!;
    pending.moved ||= Math.hypot(e.x - pending.press.x, e.y - pending.press.y) > e.thresholds.dragStart;
    if (!pending.moved) return;
    this.message = null;
    const edge = this.entities().edges.get(pending.edge);
    const walk = edge && this.walkFrom(edge);
    if (!edge || !walk?.ok) {
      this.cancel(); // the model changed under the cut
      return;
    }
    const pointer = this.along(edge, e);
    if (pointer === null) return;
    pending.pointer = pointer;
    const middle = edge.length() / 2;
    const snapped = !e.modifiers.noSnap && this.closeOnScreen(edge, pointer, middle, e.thresholds.pickRadius);
    // Short of the very ends, which `planCuts` refuses rather than moves.
    const margin = 2 * POINT_EPS;
    pending.at = Math.max(margin, Math.min(edge.length() - margin, snapped ? middle : pointer));
    const shown = this.preview(walk.walk, pending.at);
    this.ctx!.overlay.setTooltip(
      shown === null ? null : this.ctx!.units.format(Math.min(shown, edge.length() - shown)),
      e.x,
      e.y,
    );
  }

  /** Draws the cut at `at`, moved clear of the corners; returns where it was drawn. */
  private preview(walk: LoopWalk, at: number): number | null {
    const out = planCuts(this.entities(), walk, { distance: at, from: walk.edge.start });
    this.ctx!.overlay.setSegments(out.ok ? segmentsOf(out.plan.cuts) : [], 'ink');
    return out.ok ? out.plan.cuts[0]!.at : null;
  }

  private clearPreview(): void {
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setTooltip(null);
  }

  // ---------------------------------------------------------- planning and doing

  /** A point of the edited container as the person sees it, for "lower" and "nearer the origin". */
  private seen(v: Vertex): Vector3 {
    const { model } = this.ctx!;
    return model.activeContext.length ? v.position.clone().applyMatrix4(model.space.matrix) : v.position;
  }

  /** The lower end of the edge, or of a level one the end nearer the origin. */
  private defaultEnd(edge: Edge): Vertex {
    const a = this.seen(edge.start);
    const b = this.seen(edge.end);
    if (Math.abs(a.z - b.z) > PLANE_EPS) return a.z < b.z ? edge.start : edge.end;
    return b.lengthSq() < a.lengthSq() ? edge.end : edge.start;
  }

  private nearerEnd(edge: Edge, pointer: number | null): Vertex {
    const middle = edge.length() / 2;
    if (pointer === null || Math.abs(pointer - middle) < POINT_EPS) return this.defaultEnd(edge);
    return pointer < middle ? edge.start : edge.end;
  }

  /** Makes the pending cut where the pointer put it. */
  private commit(): void {
    const pending = this.pending;
    const edge = pending && this.entities().edges.get(pending.edge);
    if (!pending || !edge) {
      this.cancel();
      return;
    }
    const from = this.nearerEnd(edge, pending.pointer);
    const distance = from === edge.start ? pending.at : edge.length() - pending.at;
    this.make(edge, { from: from.id, distance });
  }

  /**
   * Makes the cut as the history step `step` runs (a new one, or one replacing the last) and reports
   * on it. The edge is read inside the step: before a replacement it is not whole.
   */
  private perform(edgeId: number, ask: Ask, step: (op: (entities: Entities) => void) => boolean): boolean {
    const ctx = this.ctx!;
    let outcome: LoopCutOutcome = { ok: false, reason: LOOP_CUT_MESSAGES.none };
    let edges: number[] = [];
    let length = 0;
    let fromStart = true;
    const ok = step((entities) => {
      const edge = entities.edges.get(edgeId);
      if (!edge) return;
      length = edge.length();
      fromStart = edge.start.id === ask.from;
      const request: CutRequest =
        'cuts' in ask ? { cuts: ask.cuts } : { distance: ask.distance, from: fromStart ? edge.start : edge.end };
      outcome = planLoopCut(entities, edge, request);
      if (outcome.ok) edges = applyLoopCut(entities, outcome.plan).edges.map((cut) => cut.id);
    });
    // Read through a widening, as the step assigns it where the type checker does not follow.
    const result = outcome as LoopCutOutcome;
    if (!ok || !result.ok) {
      this.message = result.ok ? null : result.reason;
      return false;
    }
    this.cancel();
    let report = 'Cut made. Type a distance, 3x or /4 to change it, or click an edge or a face to cut again.';
    if (result.plan.moved && 'distance' in ask) {
      const { at } = result.plan.cuts[0]!;
      // Measured from the end the distance was given from, which for a negative one is the other end.
      const used = fromStart === ask.distance > 0 ? at : length - at;
      report = `The cut was moved to ${ctx.units.format(used)}: it cannot go nearer a corner.`;
    }
    this.last = { edge: edgeId, from: ask.from, edges, step: ctx.history.position, report };
    ctx.selection.set(edges, []);
    return true;
  }

  private make(edge: Edge, ask: Ask): boolean {
    return this.perform(edge.id, ask, (op) => this.ctx!.history.run(LABEL, op));
  }

  /** The cut just made, while it is the last step and its edges are still what is selected. */
  private lastIfSelected(): Last | null {
    const last = this.last;
    if (!this.ctx || !last || this.ctx.history.position !== last.step) return null;
    const { selection } = this.ctx;
    if (selection.size !== last.edges.length || !last.edges.every((id) => selection.edges.has(id))) return null;
    return last;
  }

  private replace(last: Last, ask: Ask): boolean {
    const { history, selection } = this.ctx!;
    const ok = this.perform(last.edge, ask, (op) => history.replaceLast(LABEL, op));
    // Taking the cut back and putting it again emptied the selection.
    if (!ok) selection.set(last.edges, []);
    return ok;
  }

  private cutSelected(typed: { distance: number } | { cuts: number }): boolean {
    const ids = [...this.ctx!.selection.edges];
    if (ids.length !== 1) {
      this.message = ids.length
        ? 'Select one edge to cut from it, or click an edge or a face.'
        : 'Click an edge or a face first, or select one edge.';
      return false;
    }
    const selected = this.entities().edges.get(ids[0]!);
    if (!selected) return false;
    const middle = selected.start.position.clone().lerp(selected.end.position, 0.5);
    const edge = startingEdge(this.entities(), selected, middle);
    return this.make(edge, { ...typed, from: this.defaultEnd(edge).id });
  }
}
