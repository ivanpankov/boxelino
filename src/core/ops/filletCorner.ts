import { Vector3 } from 'three';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { makeBasis, signedArea, to2D } from '../geometry';
import { POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { arcOffsets, wedgeAngle, wedgeKind } from './filletMath';
import { crosses, DEFAULT_SEGMENTS, MAX_SEGMENTS, MESSAGES, MIN_EDGE, refuse, type Refused } from './fillet';

/**
 * Rounding a corner of a flat face: the vertex where two edges of one face meet, with nothing else
 * attached, is replaced by an arc tangent to both edges (a chamfer with one segment).
 */

export interface CornerPlan {
  face: Face;
  vertex: Vertex;
  requested: number;
  radius: number;
  segments: number;
  /** `segments + 1` points from the tangent point on the edge before the corner to the one after it. */
  points: Vector3[];
  /** The loop of the face the corner is on, and its place in it. */
  loop: number;
  index: number;
  centre: Vector3;
}

export type CornerOutcome = { ok: true; plan: CornerPlan } | Refused;

interface Corner {
  loop: number;
  index: number;
  prev: Vertex;
  next: Vertex;
  edgePrev: Edge;
  edgeNext: Edge;
  /** Unit directions from the corner to its neighbours. */
  u1: Vector3;
  u2: Vector3;
}

function cornerOf(entities: Entities, face: Face, vertex: Vertex): Corner | Refused {
  if (entities.vertices.get(vertex.id) !== vertex || entities.faces.get(face.id) !== face)
    return refuse(MESSAGES.cornerNone);
  const places: { loop: number; index: number }[] = [];
  face.loops().forEach((loop, l) => loop.forEach((v, i) => v === vertex && places.push({ loop: l, index: i })));
  if (places.length !== 1) return refuse(MESSAGES.cornerSolid);
  if (vertex.edges.size !== 2) return refuse(MESSAGES.cornerSolid);
  const { loop: l, index } = places[0]!;
  const loop = face.loops()[l]!;
  const prev = loop[(index + loop.length - 1) % loop.length]!;
  const next = loop[(index + 1) % loop.length]!;
  const edgePrev = entities.edgeBetween(prev, vertex)!;
  const edgeNext = entities.edgeBetween(vertex, next)!;
  if (!edgePrev || !edgeNext || edgePrev === edgeNext) return refuse(MESSAGES.cornerSolid);
  if (edgePrev.faces.size !== 1 || edgeNext.faces.size !== 1) return refuse(MESSAGES.cornerSolid);
  for (const e of [edgePrev, edgeNext]) {
    const curve = e.curveId ? entities.curves.get(e.curveId) : undefined;
    if (curve && curve.kind !== 'polygon') return refuse(MESSAGES.curve);
  }
  const u1 = prev.position.clone().sub(vertex.position).normalize();
  const u2 = next.position.clone().sub(vertex.position).normalize();
  const kind = wedgeKind(wedgeAngle(u1, u2));
  if (kind === 'flat') return refuse(MESSAGES.cornerStraight);
  if (kind === 'sharp') return refuse(MESSAGES.cornerSharp);
  return { loop: l, index, prev, next, edgePrev, edgeNext, u1, u2 };
}

/** The face's new loop (as positions) with the corner replaced by `points`. */
function newLoop(face: Face, corner: Corner, points: readonly Vector3[]): Vector3[] {
  const loop = face.loops()[corner.loop]!;
  const out: Vector3[] = [];
  loop.forEach((v, i) => {
    if (i === corner.index) out.push(...points);
    else out.push(v.position);
  });
  return out;
}

function validCorner(face: Face, corner: Corner, points: readonly Vector3[]): boolean {
  const basis = makeBasis(face.normal, face.outer[0]!.position);
  const before = signedArea(face.loops()[corner.loop]!.map((v) => to2D(basis, v.position)));
  const loop = newLoop(face, corner, points);
  const pts = loop.map((p) => to2D(basis, p));
  const after = signedArea(pts);
  if (after * before <= 0) return false;
  const m = loop.length;
  const first = corner.index;
  const last = corner.index + points.length - 1;
  // The two cut-back edges stay at least a millimetre long.
  const cutA = loop[first - 1 < 0 ? m - 1 : first - 1]!.distanceTo(loop[first]!);
  const cutB = loop[(last + 1) % m]!.distanceTo(loop[last]!);
  if (cutA < MIN_EDGE || cutB < MIN_EDGE) return false;
  for (let i = 0; i < m; i++) {
    if (loop[i]!.distanceTo(loop[(i + 1) % m]!) < POINT_EPS) return false;
    const isNew = (k: number) => k >= first && k <= last;
    if (!isNew(i) && !isNew((i + 1) % m)) continue;
    for (let j = 0; j < m; j++) {
      if (j === i || (j + 1) % m === i || (i + 1) % m === j) continue;
      if (crosses(pts[i]!, pts[(i + 1) % m]!, pts[j]!, pts[(j + 1) % m]!)) return false;
    }
  }
  return true;
}

/**
 * Plans the rounding of `vertex` on `face` with `radius` and `segments` (1 makes a chamfer), or says
 * why it cannot. A radius the face cannot take is reduced to the largest it can.
 */
export function planCorner(
  entities: Entities,
  face: Face,
  vertex: Vertex,
  radius: number,
  segments = DEFAULT_SEGMENTS,
): CornerOutcome {
  if (!(radius > POINT_EPS)) return refuse(MESSAGES.radius);
  const n = Math.max(1, Math.min(MAX_SEGMENTS, Math.round(segments)));
  const corner = cornerOf(entities, face, vertex);
  if ('ok' in corner) return corner;

  const pointsFor = (r: number) => arcOffsets(corner.u1, corner.u2, r, n).map((o) => vertex.position.clone().add(o));
  const at = (r: number): CornerPlan => {
    const points = pointsFor(r);
    const bisector = corner.u1.clone().add(corner.u2).normalize();
    const half = wedgeAngle(corner.u1, corner.u2) / 2;
    const centre = vertex.position.clone().addScaledVector(bisector, r / Math.sin(half));
    return {
      face,
      vertex,
      requested: radius,
      radius: r,
      segments: n,
      points,
      loop: corner.loop,
      index: corner.index,
      centre,
    };
  };
  if (validCorner(face, corner, pointsFor(radius))) return { ok: true, plan: at(radius) };
  let lo = 0;
  let hi = radius;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (validCorner(face, corner, pointsFor(mid))) lo = mid;
    else hi = mid;
  }
  if (lo < POINT_EPS * 10) return refuse(MESSAGES.noRoom);
  return { ok: true, plan: at(lo) };
}

export interface CornerResult {
  face: Face;
  edges: Edge[];
  removedFaces: number[];
  removedEdges: number[];
  removedVertices: number[];
}

/** Makes what `planCorner` worked out. The model must not have changed since. */
export function applyCorner(entities: Entities, plan: CornerPlan): CornerResult {
  const { face, vertex } = plan;
  const corner = cornerOf(entities, face, vertex) as Corner;
  const loops = face.loops().map((loop) => [...loop]);
  const { prev, next, edgePrev, edgeNext } = corner;
  const kept = [edgePrev, edgeNext].map((e) => ({ soft: e.soft, hidden: e.hidden, curveId: e.curveId }));
  const dissolve = new Set([edgePrev.curveId, edgeNext.curveId].filter((id): id is string => id !== undefined));
  const normal = face.normal.clone();
  const front = face.frontMaterial;
  const back = face.backMaterial;
  const result: CornerResult = {
    face,
    edges: [],
    removedFaces: [face.id],
    removedEdges: [edgePrev.id, edgeNext.id],
    removedVertices: [vertex.id],
  };

  entities.removeFace(face);
  entities.removeEdge(edgePrev);
  entities.removeEdge(edgeNext);
  entities.removeVertex(vertex);

  const made = plan.points.map((p) => entities.addVertex(p));
  const join = (
    a: Vertex,
    b: Vertex,
    flags?: { soft: boolean; hidden: boolean; curveId: string | undefined },
  ): Edge => {
    const e = entities.addEdge(a, b);
    if (flags) {
      entities.setEdgeFlags(e, flags.soft, flags.hidden);
      if (flags.curveId) entities.setEdgeCurveId(e, flags.curveId);
    }
    result.edges.push(e);
    return e;
  };
  join(prev, made[0]!, kept[0]);
  join(made[made.length - 1]!, next, kept[1]);
  const arc: Edge[] = [];
  for (let i = 0; i + 1 < made.length; i++) arc.push(join(made[i]!, made[i + 1]!));
  // A rounded corner is one curve that selects and erases as a whole; a chamfer is a plain edge.
  if (arc.length > 1) {
    const curve = entities.addCurve('arc', plan.centre, normal, plan.radius);
    for (const e of arc) entities.setEdgeCurveId(e, curve.id);
  }

  loops[corner.loop]!.splice(corner.index, 1, ...made);
  const [outer, ...inner] = loops as [Vertex[], ...Vertex[][]];
  const replaced = entities.addFace(outer, inner, normal);
  entities.setFaceMaterials(replaced, front, back);
  result.face = replaced;

  for (const id of dissolve) {
    for (const e of entities.edges.values()) if (e.curveId === id) entities.setEdgeCurveId(e, undefined);
    if (entities.curves.has(id)) entities.removeCurve(id);
  }
  return result;
}

/** The outline of a corner plan for a preview: the arc, from tangent point to tangent point. */
export function cornerOutline(plan: CornerPlan): [Vector3, Vector3][] {
  const out: [Vector3, Vector3][] = [];
  for (let i = 0; i + 1 < plan.points.length; i++) out.push([plan.points[i]!, plan.points[i + 1]!]);
  return out;
}
