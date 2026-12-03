import { Vector3 } from 'three';
import type { Edge } from '../Edge';
import type { Entities } from '../Entities';
import type { Face } from '../Face';
import {
  type Basis,
  type PlaneDef,
  faceInPlane,
  interiorPoint,
  loopTo2D,
  makeBasis,
  onPlane,
  pointInPolygon,
  samePlane,
  sameVertexCycle,
  signedArea,
} from '../geometry';
import { PARALLEL_EPS, PLANE_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';
import { rebuildRegions } from './regions';

interface Cycle {
  /** Counter-clockwise about `plane.n`. */
  loop: Vertex[];
  plane: PlaneDef;
  basis: Basis;
}

const TWO_PI = Math.PI * 2;

/**
 * Creates the faces that a new edge closes or splits.
 *
 * For every plane through the edge and one of its neighbours it walks the planar
 * graph on each side of the edge, always taking the sharpest turn, to find the
 * smallest closed cycle containing the edge. When that cycle lies inside (or touches)
 * an existing face, the face's whole region is rebuilt from scratch (`regions.ts`);
 * otherwise the cycle becomes a new region of its own, absorbing any existing faces
 * that sit inside it as holes or islands.
 */
export function findFaces(entities: Entities, edge: Edge): Face[] {
  const created: Face[] = [];
  const seen: Cycle[] = [];

  for (const plane of candidatePlanes(edge)) {
    const basis = makeBasis(plane.n, edge.start.position);
    for (const [from, to] of [
      [edge.start, edge.end],
      [edge.end, edge.start],
    ] as const) {
      const loop = boundedCycleThrough(entities, edge, from, to, plane, basis);
      if (!loop) continue;
      if (seen.some((c) => sameVertexCycle(c.loop, loop))) continue;
      seen.push({ loop, plane, basis });
    }
  }

  const fresh = seen.filter((c) => !faceExists(entities, c.loop, edge));

  // Cycles that lie inside (or touch) an existing face are handled by a full rebuild of
  // that face's region; group them per host so each host is rebuilt once.
  const byHost = new Map<Face, Cycle[]>();
  const plain: Cycle[] = [];
  for (const c of fresh) {
    const host = hostFace(entities, c);
    if (!host) plain.push(c);
    else byHost.set(host, [...(byHost.get(host) ?? []), c]);
  }

  for (const [host, cycles] of byHost) {
    const c = cycles[0]!;
    created.push(...rebuildRegions(entities, c.plane, c.basis, [{ outer: host.outer, inner: host.inner }], [host]));
  }
  for (const c of plain) {
    created.push(...rebuildRegions(entities, c.plane, c.basis, [{ outer: c.loop, inner: [] }], []));
  }
  return created;
}

// ------------------------------------------------------------- cycle search

function candidatePlanes(edge: Edge): PlaneDef[] {
  const dir = edge.directionFrom(edge.start);
  const planes: PlaneDef[] = [];
  for (const v of [edge.start, edge.end]) {
    for (const x of v.edges) {
      if (x === edge) continue;
      const n = new Vector3().crossVectors(dir, x.directionFrom(v));
      const len = n.length();
      if (len < PARALLEL_EPS) continue;
      n.divideScalar(len);
      const plane = { n, d: n.dot(edge.start.position) };
      if (!planes.some((p) => samePlane(p, plane))) planes.push(plane);
    }
  }
  return planes;
}

function angleOf(basis: Basis, from: Vertex, to: Vertex): number {
  const dx = to.position.x - from.position.x;
  const dy = to.position.y - from.position.y;
  const dz = to.position.z - from.position.z;
  return Math.atan2(dx * basis.v.x + dy * basis.v.y + dz * basis.v.z, dx * basis.u.x + dy * basis.u.y + dz * basis.u.z);
}

/** The next vertex when walking a→b with the face kept on the left: the sharpest left turn. */
function nextVertex(a: Vertex, b: Vertex, plane: PlaneDef, basis: Basis): Vertex {
  const back = angleOf(basis, b, a);
  let best: Vertex | null = null;
  let bestTurn = Infinity;
  for (const x of b.edges) {
    const w = x.other(b);
    if (w === a || !onPlane(w.position, plane)) continue;
    let turn = (((back - angleOf(basis, b, w)) % TWO_PI) + TWO_PI) % TWO_PI;
    if (turn < 1e-12) turn = TWO_PI;
    if (turn < bestTurn) {
      bestTurn = turn;
      best = w;
    }
  }
  return best ?? a; // dead end: turn around
}

/** The bounded cycle on the left of from→to that contains the edge, or null. */
function boundedCycleThrough(
  entities: Entities,
  edge: Edge,
  from: Vertex,
  to: Vertex,
  plane: PlaneDef,
  basis: Basis,
): Vertex[] | null {
  const seq: Vertex[] = [];
  const limit = entities.edges.size * 2 + 4;
  let a = from;
  let b = to;
  let closed = false;
  for (let i = 0; i < limit; i++) {
    seq.push(a);
    const next = nextVertex(a, b, plane, basis);
    a = b;
    b = next;
    if (a === from && b === to) {
      closed = true;
      break;
    }
  }
  if (!closed) return null;

  // Remove dead-end spikes (x, y, x → x).
  const stack: Vertex[] = [];
  for (const v of seq) {
    if (stack.length >= 2 && stack[stack.length - 2] === v) stack.pop();
    else stack.push(v);
  }
  if (stack.length < 3 || stack[0] !== from || stack[1] !== to || stack[stack.length - 1] === to) return null;

  let loop = stack;
  for (;;) {
    const dup = firstRepeat(loop);
    if (!dup) break;
    const [i, j] = dup;
    // Pinched cycle: keep the part that holds the edge (positions 0 and 1).
    loop = i === 0 ? loop.slice(0, j) : [...loop.slice(0, i), ...loop.slice(j)];
    if (loop.length < 3 || loop[0] !== from || loop[1] !== to) return null;
  }

  if (!loopHasDirectedEdge(loop, edge)) return null;
  return signedArea(loopTo2D(basis, loop)) > 1e-9 ? loop : null;
}

function firstRepeat(loop: Vertex[]): [number, number] | null {
  const index = new Map<Vertex, number>();
  for (let j = 0; j < loop.length; j++) {
    const i = index.get(loop[j]!);
    if (i !== undefined) return [i, j];
    index.set(loop[j]!, j);
  }
  return null;
}

function loopHasDirectedEdge(loop: Vertex[], edge: Edge): boolean {
  return edge.has(loop[0]!) && edge.has(loop[1]!);
}

// ------------------------------------------------------ reconcile with faces

function faceExists(entities: Entities, loop: Vertex[], edge: Edge): boolean {
  for (let i = 0; i < loop.length; i++) {
    const e = entities.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
    if (!e || e === edge) continue;
    for (const f of e.faces) if (sameVertexCycle(f.outer, loop)) return true;
  }
  return false;
}

/** The coplanar face whose surface contains the whole cycle, if any. */
function hostFace(entities: Entities, c: Cycle): Face | null {
  const q = interiorPoint(loopTo2D(c.basis, c.loop));
  const min = c.loop[0]!.position.clone();
  const max = c.loop[0]!.position.clone();
  for (const v of c.loop) {
    min.min(v.position);
    max.max(v.position);
  }
  for (const f of entities.spatialHash.facesNear(min, max, PLANE_EPS)) {
    if (!faceInPlane(f, c.plane)) continue;
    const outer = loopTo2D(c.basis, f.outer);
    if (!pointInPolygon(q, outer)) continue;
    if (f.inner.some((h) => pointInPolygon(q, loopTo2D(c.basis, h)))) continue;
    // Every vertex must be on the face's boundary or inside it. Otherwise the cycle only
    // overlaps the face (for example it surrounds it) and the face is not its host.
    const boundary = f.vertexSet();
    const inside = c.loop.every((v) => boundary.has(v) || pointInPolygon(loopTo2D(c.basis, [v])[0]!, outer));
    if (inside) return f;
  }
  return null;
}
