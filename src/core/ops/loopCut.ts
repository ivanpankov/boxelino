import { Vector3 } from 'three';
import type { Curve } from '../Curve';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import {
  faceInPlane,
  interiorPoint,
  loopTo2D,
  makeBasis,
  pointInPolygon,
  pointSegment,
  to2D,
  type PlaneDef,
} from '../geometry';
import { PARALLEL_EPS, PLANE_EPS, POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { addEdge } from './addEdge';
import { faceSides, type OutlineRun } from './faceSides';
import { crosses, MIN_EDGE, refuse, type Refused } from './fillet';

/**
 * Loop cut: from one edge, a cut across each four-sided face to the opposite side, on from there until
 * it closes into a loop or has to stop.
 *
 * `walkLoop` finds the faces from an edge, `planCuts` places one or more cuts on them and
 * `applyLoopCut` draws them; only the last changes the model. A position is a distance along the
 * starting edge from its start, and every straight side the walk crosses maps it linearly onto itself,
 * so the walk is done once per edge and moving a cut only evaluates the maps.
 *
 * A cut keeps its proportion from side to side. Across a fillet, and across a face with rounded
 * corners, it runs square to parallel sides instead, so that it does not bend or lean there; unless
 * it would then not meet itself again, in which case it keeps its proportion everywhere.
 */

export const MAX_CUTS = 99;

export const LOOP_CUT_MESSAGES = {
  none: 'Click an edge of a four-sided face to cut.',
  noFace: 'This edge has no face to cut.',
  manyFaces: 'More than two faces meet at this edge, so a cut cannot start there.',
  corner: 'This edge is part of a rounded corner. Start from a straight edge beside it.',
  sides: 'The faces there do not have four sides, so there is nothing to cut.',
  zero: 'The distance must be above zero.',
  long: 'The distance must be shorter than the edge.',
  count: `The number of cuts must be from 1 to ${MAX_CUTS}.`,
  noRoom: 'There is no room to cut here: the faces are too narrow.',
  crowded: 'These cuts would run into a corner or too near the end of a side. Make fewer cuts.',
  outside: 'The cut would run outside the face next to this edge.',
} as const;

/** A straight side the cut crosses, directed so that its `from` end matches the starting edge's start. */
interface Rung {
  from: Vertex;
  to: Vertex;
  edges: readonly Edge[];
  length: number;
}

/** Where the cut is on a rung: `offset + scale·s` from its `from` end, for a position `s`. */
interface Place {
  offset: number;
  scale: number;
}

/** One face crossed, from one side to the opposite one. */
interface Step {
  face: Face;
  enter: Rung;
  enterAt: Place;
  leave: Rung;
  leaveAt: Place;
}

/** The faces crossed from one edge: one chain for each way that can be taken. */
interface Route {
  chains: Step[][];
  /** The one chain came back to the starting edge, so it can be followed either way round. */
  ring: boolean;
}

export interface LoopWalk extends Route {
  edge: Edge;
  /** The positions that keep every cut clear of the ends of the sides it crosses. */
  min: number;
  max: number;
}

export type WalkOutcome = { ok: true; walk: LoopWalk } | Refused;

/** What to cut: one cut at a distance, or several evenly spaced ones. */
export type CutRequest =
  /** `distance` from the end `from` of the starting edge; a negative distance from its other end. */
  { distance: number; from: Vertex } | { cuts: number };

/** The line of a cut across one face. */
export interface CutSegment {
  face: Face;
  from: Vector3;
  to: Vector3;
}

export interface Circle {
  center: Vector3;
  normal: Vector3;
  radius: number;
}

export interface Cut {
  /** Its position: the distance from the start of the starting edge. */
  at: number;
  /** Whether it meets itself again. */
  closed: boolean;
  segments: CutSegment[];
  /** Set when the cut is a circle, as around a cylinder. */
  circle?: Circle;
}

export interface LoopCutPlan {
  cuts: Cut[];
  /** The distance asked for was too near the end of a side, and the cut was moved. */
  moved: boolean;
}

export type LoopCutOutcome = { ok: true; plan: LoopCutPlan } | Refused;

// ---------------------------------------------------------------------------
// The walk

/** A four-sided face as the walk sees it from one of its sides: that side and the opposite one. */
interface Crossing {
  enter: OutlineRun;
  leave: OutlineRun;
  /** The face has rounded or bevelled corners. */
  rounded: boolean;
}

/** How `face` is crossed from the side that `edge` is on, or null when it cannot be. */
function across(entities: Entities, face: Face, edge: Edge): Crossing | null {
  const { fourSided, sides, corners } = faceSides(entities, face);
  if (!fourSided) return null;
  const i = sides.findIndex((s) => s.edges.includes(edge));
  return i < 0 ? null : { enter: sides[i]!, leave: sides[(i + 2) % 4]!, rounded: corners.length > 0 };
}

function rungOf(run: OutlineRun, reversed: boolean): Rung {
  const first = run.vertices[0]!;
  const last = run.vertices[run.vertices.length - 1]!;
  const [from, to] = reversed ? [last, first] : [first, last];
  return { from, to, edges: run.edges, length: from.position.distanceTo(to.position) };
}

/** A side that is not drawn, as the rails and seams of a fillet are. */
const undrawn = (rung: Rung) => rung.edges.every((e) => !e.visible);

const direction = (rung: Rung) => rung.to.position.clone().sub(rung.from.position).divideScalar(rung.length);

/** The place on `leave` that is square across from `at` on `enter`, or null when the sides are not parallel. */
function squareAcross(enter: Rung, at: Place, leave: Rung): Place | null {
  const along = direction(leave);
  const d = direction(enter);
  if (d.dot(along) < 0 || d.cross(along).length() > PARALLEL_EPS) return null;
  const shift = enter.from.position.clone().sub(leave.from.position).dot(along);
  return { offset: shift + at.offset, scale: at.scale };
}

/** The place on `leave` at the same proportion of its length. */
function inProportion(enter: Rung, at: Place, leave: Rung): Place {
  const ratio = leave.length / enter.length;
  return { offset: at.offset * ratio, scale: at.scale * ratio };
}

/**
 * The step across `face` from the side `enter` of it. The two other sides join the ends of `enter` to
 * the ends of `leave`: the start of one side to the end of the opposite one, in outline order. With
 * `square`, a face of a fillet or with rounded corners is crossed at right angles to its sides.
 */
function stepAcross(face: Face, crossing: Crossing, reversed: boolean, enterAt: Place, square: boolean): Step {
  const enter = rungOf(crossing.enter, reversed);
  const leave = rungOf(crossing.leave, !reversed);
  const straight = square && (crossing.rounded || undrawn(enter) || undrawn(leave));
  const leaveAt = (straight && squareAcross(enter, enterAt, leave)) || inProportion(enter, enterAt, leave);
  return { face, enter, enterAt, leave, leaveAt };
}

/** The one other face that every edge of `rung` joins to `face`, or null. */
function beyond(face: Face, rung: Rung): Face | null {
  let next: Face | null = null;
  for (const edge of rung.edges) {
    if (edge.faces.size !== 2) return null;
    const other = [...edge.faces].find((f) => f !== face);
    if (!other || (next && other !== next)) return null;
    next = other;
  }
  return next;
}

/** The step after `step`, into the face on the other side of where it leaves, or null where the cut stops. */
function nextStep(entities: Entities, step: Step, crossed: ReadonlySet<Face>, square: boolean): Step | null {
  const rung = step.leave;
  const face = beyond(step.face, rung);
  if (!face || crossed.has(face)) return null;
  const crossing = across(entities, face, rung.edges[0]!);
  if (!crossing) return null;
  const { enter } = crossing;
  // The whole side, seen from this face too: a longer one is shared with another face.
  if (enter.edges.length !== rung.edges.length || !rung.edges.every((e) => enter.edges.includes(e))) return null;
  return stepAcross(face, crossing, enter.vertices[0] !== rung.from, step.leaveAt, square);
}

/** The step across one of the starting edge's own faces, or null when it cannot be crossed from there. */
function firstStep(entities: Entities, face: Face, edge: Edge, square: boolean): Step | null {
  const crossing = across(entities, face, edge);
  if (!crossing) return null;
  const { enter } = crossing;
  const at = enter.vertices[enter.edges.indexOf(edge)]!;
  const reversed = at !== edge.start;
  const from = rungOf(enter, reversed).from;
  const offset = from.position.distanceTo(edge.start.position);
  return stepAcross(face, crossing, reversed, { offset, scale: 1 }, square);
}

function follow(entities: Entities, edge: Edge, square: boolean): Route {
  const crossed = new Set<Face>();
  const chains: Step[][] = [];
  let ring = false;
  for (const face of edge.faces) {
    if (crossed.has(face)) continue;
    let step = firstStep(entities, face, edge, square);
    const chain: Step[] = [];
    while (step) {
      chain.push(step);
      crossed.add(step.face);
      if (step.leave.edges.includes(edge)) {
        ring = chains.length === 0;
        break;
      }
      step = nextStep(entities, step, crossed, square);
    }
    if (chain.length) chains.push(chain);
  }
  return { chains, ring };
}

/**
 * Whether a route that comes to one side from both directions also comes to one point on it, wherever
 * on the starting edge the cut is. A route that does not come back has nothing to meet.
 */
function meets({ chains, ring }: Route, length: number): boolean {
  const [one, other] = chains;
  const end = one![one!.length - 1]!;
  let a: [Rung, Place];
  let b: [Rung, Place];
  if (ring) {
    a = [one![0]!.enter, one![0]!.enterAt];
    b = [end.leave, end.leaveAt];
  } else {
    const otherEnd = other?.[other.length - 1];
    if (!otherEnd || !end.leave.edges.some((e) => otherEnd.leave.edges.includes(e))) return true;
    a = [end.leave, end.leaveAt];
    b = [otherEnd.leave, otherEnd.leaveAt];
  }
  // The places move linearly with the position, so agreeing at both ends is agreeing everywhere.
  return [0, length].every((s) => pointOn(...a, s).distanceTo(pointOn(...b, s)) < POINT_EPS);
}

/** The faces a cut from `edge` crosses, or why there is none. */
export function walkLoop(entities: Entities, edge: Edge): WalkOutcome {
  if (entities.edges.get(edge.id) !== edge) return refuse(LOOP_CUT_MESSAGES.none);
  if (edge.faces.size === 0) return refuse(LOOP_CUT_MESSAGES.noFace);
  if (edge.faces.size > 2) return refuse(LOOP_CUT_MESSAGES.manyFaces);
  const onCorner = [...edge.faces].some((face) =>
    faceSides(entities, face).corners.some((c) => c.edges.includes(edge)),
  );
  if (onCorner) return refuse(LOOP_CUT_MESSAGES.corner);

  let route = follow(entities, edge, true);
  if (!route.chains.length) return refuse(LOOP_CUT_MESSAGES.sides);
  if (!meets(route, edge.length())) route = follow(entities, edge, false);
  const { chains, ring } = route;

  let min = 0;
  let max = edge.length();
  for (const step of chains.flat()) {
    for (const [rung, place] of [
      [step.enter, step.enterAt],
      [step.leave, step.leaveAt],
    ] as const) {
      min = Math.max(min, (MIN_EDGE - place.offset) / place.scale);
      max = Math.min(max, (rung.length - MIN_EDGE - place.offset) / place.scale);
    }
  }
  if (min > max + POINT_EPS) return refuse(LOOP_CUT_MESSAGES.noRoom);
  return { ok: true, walk: { edge, min, max, chains, ring } };
}

// ---------------------------------------------------------------------------
// Placing cuts

function pointOn(rung: Rung, place: Place, s: number): Vector3 {
  return rung.from.position.clone().lerp(rung.to.position, (place.offset + place.scale * s) / rung.length);
}

/** Whether the segment between two points on a face's outline runs inside the face. */
function runsInside(face: Face, from: Vector3, to: Vector3): boolean {
  const basis = makeBasis(face.normal, face.outer[0]!.position);
  const a = to2D(basis, from);
  const b = to2D(basis, to);
  const outline = loopTo2D(basis, face.outer);
  if (!pointInPolygon({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, outline)) return false;
  const apart = (p: Vector3) => p.distanceTo(from) > POINT_EPS && p.distanceTo(to) > POINT_EPS;
  return face.outer.every((v, i) => {
    const next = (i + 1) % face.outer.length;
    const p = v.position;
    const q = face.outer[next]!.position;
    if (apart(p) && pointSegment(p, from, to).dist < POINT_EPS) return false;
    // The sides the segment starts and ends on touch it, and do not count as crossed.
    if (pointSegment(from, p, q).dist < POINT_EPS || pointSegment(to, p, q).dist < POINT_EPS) return true;
    return !crosses(a, b, outline[i]!, outline[next]!);
  });
}

function segmentAt(step: Step, s: number): CutSegment | null {
  const from = pointOn(step.enter, step.enterAt, s);
  const to = pointOn(step.leave, step.leaveAt, s);
  return runsInside(step.face, from, to) ? { face: step.face, from, to } : null;
}

/** The segments of `steps` from the first on, up to the first face the cut would leave. */
function segmentsAlong(steps: readonly Step[], s: number): CutSegment[] {
  const out: CutSegment[] = [];
  for (const step of steps) {
    const segment = segmentAt(step, s);
    if (!segment) break;
    out.push(segment);
  }
  return out;
}

function cutAt(entities: Entities, walk: LoopWalk, s: number): Cut {
  const chains = walk.chains.map((chain) => segmentsAlong(chain, s));
  let closed: boolean;
  if (walk.ring) {
    const chain = walk.chains[0]!;
    const forward = chains[0]!;
    if (forward.length < chain.length) {
      // Stopped on the way: what can be reached going round the other way is still cut.
      chains.push(segmentsAlong(chain.slice(forward.length + 1).reverse(), s));
      closed = false;
    } else {
      closed = forward[forward.length - 1]!.to.distanceTo(forward[0]!.from) < POINT_EPS;
    }
  } else {
    // Two ways that end at the same point make a loop as well.
    const [a, b] = chains.map((c) => c[c.length - 1]?.to);
    closed = !!a && !!b && a.distanceTo(b) < POINT_EPS;
  }
  const segments = chains.flat();
  const circle = closed ? circleOf(entities, segments) : undefined;
  return { at: s, closed, segments, ...(circle && { circle }) };
}

/** Places the cut or cuts asked for on a walk, or says why they cannot be made. */
export function planCuts(entities: Entities, walk: LoopWalk, request: CutRequest): LoopCutOutcome {
  const length = walk.edge.length();
  const allowed = (s: number) => s >= walk.min - POINT_EPS && s <= walk.max + POINT_EPS;
  let positions: number[];
  let moved = false;
  if ('cuts' in request) {
    const n = request.cuts;
    if (!Number.isInteger(n) || n < 1 || n > MAX_CUTS) return refuse(LOOP_CUT_MESSAGES.count);
    positions = Array.from({ length: n }, (_, i) => (length * (i + 1)) / (n + 1));
    if (!positions.every(allowed)) return refuse(LOOP_CUT_MESSAGES.crowded);
  } else {
    const distance = Math.abs(request.distance);
    if (!(distance >= POINT_EPS)) return refuse(LOOP_CUT_MESSAGES.zero);
    if (distance > length - POINT_EPS) return refuse(LOOP_CUT_MESSAGES.long);
    const fromStart = (request.from === walk.edge.start) === request.distance > 0;
    const asked = fromStart ? distance : length - distance;
    const s = Math.min(walk.max, Math.max(walk.min, asked));
    moved = Math.abs(s - asked) > POINT_EPS;
    positions = [s];
  }
  const cuts = positions.map((s) => cutAt(entities, walk, s));
  if (cuts.some((c) => !c.segments.length)) return refuse(LOOP_CUT_MESSAGES.outside);
  return { ok: true, plan: { cuts, moved } };
}

/** `walkLoop` and `planCuts` in one: what a cut from `edge` would do. */
export function planLoopCut(entities: Entities, edge: Edge, request: CutRequest): LoopCutOutcome {
  const walked = walkLoop(entities, edge);
  return walked.ok ? planCuts(entities, walked.walk, request) : walked;
}

// ---------------------------------------------------------------------------
// Circles

/** The circle curves that an edge of the face's outline belongs to. */
function circlesAround(entities: Entities, face: Face): Curve[] {
  const out: Curve[] = [];
  face.outer.forEach((v, i) => {
    const id = entities.edgeBetween(v, face.outer[(i + 1) % face.outer.length]!)?.curveId;
    const curve = id ? entities.curves.get(id) : undefined;
    if (curve?.kind === 'circle') out.push(curve);
  });
  return out;
}

/**
 * The circle a closed cut makes, when every face it crosses has an edge of one and the same circle and
 * its points really are on one: the ring around a cylinder, or around a cone with its point cut off.
 */
function circleOf(entities: Entities, segments: readonly CutSegment[]): Circle | undefined {
  let shared: Curve[] | null = null;
  for (const { face } of segments) {
    const here = circlesAround(entities, face);
    shared = shared ? shared.filter((c) => here.includes(c)) : here;
    if (!shared.length) return undefined;
  }
  const points = segments.flatMap((s) => [s.from, s.to]);
  const a = points[0]!;
  const farthest = (distance: (p: Vector3) => number) =>
    points.reduce((best, p) => (distance(p) > distance(best) ? p : best), a);
  const b = farthest((p) => p.distanceTo(a));
  const c = farthest((p) => pointSegment(p, a, b).dist);
  const ab = b.clone().sub(a);
  const ac = c.clone().sub(a);
  const n = new Vector3().crossVectors(ab, ac);
  const area = n.lengthSq();
  if (!(area > 0)) return undefined;
  const center = new Vector3()
    .crossVectors(n, ab)
    .multiplyScalar(ac.lengthSq())
    .addScaledVector(new Vector3().crossVectors(ac, n), ab.lengthSq())
    .divideScalar(2 * area)
    .add(a);
  const radius = center.distanceTo(a);
  n.normalize();
  if (n.dot(shared![0]!.normal) < 0) n.negate();
  const onIt = points.every(
    (p) => Math.abs(n.dot(p) - n.dot(a)) < PLANE_EPS && Math.abs(p.distanceTo(center) - radius) < POINT_EPS,
  );
  return onIt ? { center, normal: n, radius } : undefined;
}

// ---------------------------------------------------------------------------
// Applying

export interface LoopCutResult {
  /** The edges of the cut or cuts. */
  edges: Edge[];
}

/**
 * Draws what `planCuts` worked out. The model must not have changed since. Drawing a ring also closes
 * a flat loop through the solid, which `addEdge` makes a face of: every face the drawing made that is
 * not part of a crossed face goes again. Faces that were there before stay, wherever they are.
 */
export function applyLoopCut(entities: Entities, plan: LoopCutPlan): LoopCutResult {
  const crossed = [...new Set(plan.cuts.flatMap((c) => c.segments.map((s) => s.face)))].map((face) => {
    const plane: PlaneDef = { n: face.normal.clone(), d: face.d };
    const basis = makeBasis(face.normal, face.outer[0]!.position);
    return { plane, basis, outline: loopTo2D(basis, face.outer) };
  });
  const before = new Set(entities.faces.keys());

  const edges: Edge[] = [];
  for (const cut of plan.cuts) {
    const drawn = cut.segments.flatMap((s) => addEdge(entities, s.from, s.to).edges);
    if (cut.circle) {
      const { center, normal, radius } = cut.circle;
      const curve = entities.addCurve('circle', center, normal, radius);
      for (const e of drawn) if (!e.curveId) entities.setEdgeCurveId(e, curve.id);
    }
    edges.push(...drawn);
  }

  for (const face of [...entities.faces.values()]) {
    if (before.has(face.id)) continue;
    const part = crossed.some(
      (c) => faceInPlane(face, c.plane) && pointInPolygon(interiorPoint(loopTo2D(c.basis, face.outer)), c.outline),
    );
    if (!part) entities.removeFace(face);
  }
  return { edges: edges.filter((e) => entities.edges.get(e.id) === e) };
}
