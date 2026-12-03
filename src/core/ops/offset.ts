import { Vector3 } from 'three';
import type { Curve } from '../Curve';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import { POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { addPolyline } from './addPolyline';

/** An offset edge is never shorter than this (mm), or half its original length if that is smaller. */
const MIN_EDGE = 1;

export type OffsetSource =
  | { kind: 'face'; face: Face }
  /** Connected coplanar edges forming one path or loop. `normal` defines "right of travel" for an open path. */
  | { kind: 'chain'; edges: Edge[]; normal: Vector3 };

export interface OffsetLoop {
  points: Vector3[];
  closed: boolean;
  /** Set when the whole loop is one circle/polygon: the offset result stays one with this radius. */
  curve?: Pick<Curve, 'kind' | 'center' | 'normal' | 'radius'>;
}

export interface OffsetPlan {
  loops: OffsetLoop[];
  /** The distance actually used: the request, clamped where the result would collapse. Positive grows a face or loop, negative shrinks it. */
  distance: number;
  /** The plane normal. */
  normal: Vector3;
}

interface RawLoop {
  points: Vector3[];
  closed: boolean;
  curveEdges?: Edge[];
  /** Sign that turns the shape's growth (positive = bigger) into a shift to the right of travel. */
  grows: 1 | -1;
  /** A hole in a face: growing the face shrinks the loop. */
  hole?: boolean;
}

// ---------------------------------------------------------------------------
// Pure geometry

/** Offsets a polyline to the right of its direction of travel (about `normal`) by `distance`, with mitred corners. */
export function offsetPolyline(
  points: readonly Vector3[],
  normal: Vector3,
  distance: number,
  closed: boolean,
): Vector3[] {
  const n = points.length;
  const dirs: Vector3[] = [];
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) dirs.push(points[(i + 1) % n]!.clone().sub(points[i]!).normalize());
  const right = dirs.map((d) => new Vector3().crossVectors(d, normal).normalize());

  return points.map((p, i) => {
    const prev = closed ? right[(i - 1 + count) % count]! : right[i - 1];
    const next = closed ? right[i % count]! : right[i];
    const a = prev ?? next!;
    const b = next ?? prev!;
    const denom = 1 + a.dot(b);
    // A hairpin (180° turn) has no mitre: fall back to the plain offset.
    if (denom < 1e-6) return p.clone().addScaledVector(a, distance);
    return p.clone().addScaledVector(a.clone().add(b), distance / denom);
  });
}

/** True when no edge of the offset result is inverted or shorter than the minimum. */
function validOffset(points: readonly Vector3[], normal: Vector3, distance: number, closed: boolean): boolean {
  const moved = offsetPolyline(points, normal, distance, closed);
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const dir = b.clone().sub(a);
    const len = dir.length();
    const along = moved[(i + 1) % points.length]!.clone().sub(moved[i]!).dot(dir.divideScalar(len));
    if (along < Math.min(MIN_EDGE, len / 2)) return false;
  }
  return true;
}

/** The largest distance (in magnitude, same sign) up to `distance` at which the polyline does not collapse. 0 if none. */
function clampDistance(points: readonly Vector3[], normal: Vector3, distance: number, closed: boolean): number {
  if (validOffset(points, normal, distance, closed)) return distance;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (validOffset(points, normal, distance * mid, closed)) lo = mid;
    else hi = mid;
  }
  return distance * lo;
}

/** Signed area about `normal`: positive for counter-clockwise loops. */
function areaAbout(points: readonly Vector3[], normal: Vector3): number {
  const sum = new Vector3();
  for (let i = 0; i < points.length; i++) {
    sum.add(new Vector3().crossVectors(points[i]!, points[(i + 1) % points.length]!));
  }
  return sum.dot(normal) / 2;
}

/**
 * Orders connected edges into one path or loop. Null for branches, gaps or several pieces.
 */
export function orderChain(edges: readonly Edge[]): { points: Vector3[]; vertices: Vertex[]; closed: boolean } | null {
  if (!edges.length) return null;
  const adjacency = new Map<Vertex, Edge[]>();
  for (const e of edges) {
    for (const v of [e.start, e.end]) {
      const list = adjacency.get(v) ?? [];
      list.push(e);
      adjacency.set(v, list);
    }
  }
  if ([...adjacency.values()].some((l) => l.length > 2)) return null;
  const ends = [...adjacency.entries()].filter(([, l]) => l.length === 1).map(([v]) => v);
  if (ends.length !== 0 && ends.length !== 2) return null;
  const closed = ends.length === 0;
  const first = closed ? edges[0]!.start : ends[0]!;
  const vertices: Vertex[] = [first];
  const used = new Set<Edge>();
  let at = first;
  for (;;) {
    const next = (adjacency.get(at) ?? []).find((e) => !used.has(e));
    if (!next) break;
    used.add(next);
    at = next.other(at);
    if (at === first) break;
    vertices.push(at);
  }
  if (used.size !== edges.length) return null;
  return { points: vertices.map((v) => v.position.clone()), vertices, closed };
}

// ---------------------------------------------------------------------------
// Planning

function rawLoops(entities: Entities, source: OffsetSource): { loops: RawLoop[]; normal: Vector3 } | null {
  if (source.kind === 'face') {
    const normal = source.face.normal.clone();
    const loops = source.face.loops().map((loop, index): RawLoop => {
      const points = loop.map((v) => v.position.clone());
      const edges: Edge[] = [];
      for (let i = 0; i < loop.length; i++) {
        const edge = entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        if (edge) edges.push(edge);
      }
      // The face lies to the left of every loop, so "to the right" grows the face.
      return { points, closed: true, curveEdges: edges, grows: 1, hole: index > 0 };
    });
    return { loops, normal };
  }
  const chain = orderChain(source.edges);
  if (!chain) return null;
  const normal = source.normal.clone().normalize();
  if (chain.closed) {
    // Positive means outward: right of travel for a counter-clockwise loop, left otherwise.
    const ccw = areaAbout(chain.points, normal) >= 0;
    return {
      loops: [{ points: chain.points, closed: true, curveEdges: [...source.edges], grows: ccw ? 1 : -1 }],
      normal,
    };
  }
  return { loops: [{ points: chain.points, closed: false, grows: 1 }], normal };
}

/**
 * Computes the offset polygons without touching the model. For a face and a closed
 * chain, a positive distance grows the shape and a negative one shrinks it; for an open
 * chain, positive is to the right of its direction of travel. The distance is clamped
 * where an edge would invert. Returns null when nothing can be offset.
 */
export function planOffset(entities: Entities, source: OffsetSource, distance: number): OffsetPlan | null {
  const raw = rawLoops(entities, source);
  if (!raw || Math.abs(distance) < POINT_EPS) return null;
  const { loops, normal } = raw;

  // Every loop uses the same distance, so a hole and its outline stay concentric.
  let used = distance;
  for (const loop of loops) {
    const signed = distance * loop.grows;
    const clamped = clampDistance(loop.points, normal, signed, loop.closed);
    if (Math.abs(clamped) < Math.abs(used)) used = Math.sign(distance) * Math.abs(clamped);
  }
  if (Math.abs(used) < POINT_EPS) return null;

  const out: OffsetLoop[] = loops.map((loop) => {
    const points = offsetPolyline(loop.points, normal, used * loop.grows, loop.closed);
    return { points, closed: loop.closed, ...curveOf(entities, loop, normal, used) };
  });
  return { loops: out, distance: used, normal };
}

/** Curve data for a loop that is one whole circle or polygon. */
function curveOf(
  entities: Entities,
  loop: RawLoop,
  normal: Vector3,
  distance: number,
): { curve?: OffsetLoop['curve'] } {
  const edges = loop.curveEdges;
  const id = edges?.[0]?.curveId;
  if (!edges || !id || !edges.every((e) => e.curveId === id)) return {};
  const curve = entities.curves.get(id);
  if (!curve) return {};
  // Vertices move radially by distance / cos(π/n) for a regular n-gon.
  const radius = curve.radius + (loop.hole ? -distance : distance) / Math.cos(Math.PI / edges.length);
  if (radius < POINT_EPS) return {};
  return { curve: { kind: curve.kind, center: curve.center.clone(), normal: normal.clone(), radius } };
}

// ---------------------------------------------------------------------------
// Applying

export interface OffsetResult {
  edges: Edge[];
  faces: Face[];
}

/**
 * Draws the offset of a face or edge chain with `addPolyline`, so the new loop splits the face it
 * lies on: an inward offset of a square makes an island and a ring. Returns what was created; empty
 * when nothing could be offset.
 */
export function offset(entities: Entities, source: OffsetSource, distance: number): OffsetResult {
  const result: OffsetResult = { edges: [], faces: [] };
  const plan = planOffset(entities, source, distance);
  if (!plan) return result;
  for (const loop of plan.loops) {
    const r = addPolyline(entities, loop.points, { closed: loop.closed, ...(loop.curve && { curve: loop.curve }) });
    result.edges.push(...r.edges);
    result.faces.push(...r.faces);
  }
  return result;
}

/**
 * The signed offset distance that would pass through `point` (in the same convention as
 * `planOffset`): the distance to the nearest edge, negative when the point is inside a
 * face or closed loop. For an open chain, positive is to the right of travel.
 */
export function offsetDistanceTo(entities: Entities, source: OffsetSource, point: Vector3): number | null {
  const raw = rawLoops(entities, source);
  if (!raw) return null;
  const { loops, normal } = raw;
  let best = Infinity;
  let sign = 1;
  for (const loop of loops) {
    const n = loop.points.length;
    const count = loop.closed ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const a = loop.points[i]!;
      const b = loop.points[(i + 1) % n]!;
      const ab = b.clone().sub(a);
      const t = Math.max(0, Math.min(1, point.clone().sub(a).dot(ab) / ab.lengthSq()));
      const closest = a.clone().addScaledVector(ab, t);
      const d = closest.distanceTo(point);
      if (d < best) {
        best = d;
        const right = new Vector3().crossVectors(ab, normal);
        sign = point.clone().sub(closest).dot(right) >= 0 ? 1 : -1;
        sign *= loop.grows;
      }
    }
  }
  return best === Infinity ? null : sign * best;
}
