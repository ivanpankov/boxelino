import { Vector3 } from 'three';
import type { Entities } from '../Entities';
import { Edge } from '../Edge';
import type { Face } from '../Face';
import {
  type Basis,
  type PlaneDef,
  type Vec2,
  canonicalFront,
  faceInPlane,
  interiorPoint,
  loopTo2D,
  onPlane,
  pointInPolygon,
  sameVertexCycle,
  signedArea,
  to2D,
} from '../geometry';
import { PLANE_EPS, POINT_EPS } from '../tolerance';
import type { Vertex } from '../Vertex';

export interface Footprint {
  outer: Vertex[];
  inner: Vertex[][];
}

/**
 * Rebuilds every face inside `footprint` (one plane, possibly several disjoint outer
 * loops with their own holes) after the edge graph there changed. Replaces the old
 * per-cycle `hostFace` / `addHole` / `splitFace` / `enclosedFaceLoops` logic with a full
 * decomposition of the sub-graph into its bounded regions, correctly nested, so faces
 * with holes and islands — including ones that only touch at a corner — are handled
 * uniformly, whether or not any of `footprint` is an existing face.
 *
 * A region whose vertex cycle matches an existing face keeps that face (id and
 * materials). A region that lay in a hole with no face of its own stays empty. Every
 * other bounded region becomes a new face, inheriting materials from `hosts[0]` when
 * there are hosts to replace, so splits and merges keep their look.
 */
export function rebuildRegions(
  entities: Entities,
  plane: PlaneDef,
  basis: Basis,
  footprint: Footprint[],
  hosts: Face[],
): Face[] {
  if (footprint.length === 0) return [];

  const polys = footprint.map((f) => ({
    outer: loopTo2D(basis, f.outer),
    inner: f.inner.map((loop) => loopTo2D(basis, loop)),
  }));
  const withinFootprint = (p: Vec2): boolean =>
    polys.some((f) => onOrInPolygon(p, f.outer) && !f.inner.some((h) => strictlyInPolygon(p, h)));

  // 1. Gather the candidate edges: every edge on plane Π with both endpoints inside or
  // on the footprint (its outer loop, holes, islands and loose edges), including
  // islands that share no vertex with the hosts at all. "Inside or on the footprint" is
  // a purely geometric test, so a spike leaving the footprint from a boundary vertex is
  // naturally left out: it would only ever collapse back out of the trace anyway.
  const core = new Set<Vertex>();
  for (const f of footprint) {
    for (const v of f.outer) core.add(v);
    for (const loop of f.inner) for (const v of loop) core.add(v);
  }
  // Any point inside the footprint lies within its own vertices' bounding box, so a
  // spatial-hash query over that box is a safe (if loose) superset — no need to scan
  // every vertex in the model.
  const bounds = boundsOfPoints([...core].map((v) => v.position));
  if (bounds) {
    for (const v of entities.spatialHash.verticesInBox(bounds.min, bounds.max, PLANE_EPS)) {
      if (!core.has(v) && onPlane(v.position, plane) && withinFootprint(to2D(basis, v.position))) core.add(v);
    }
  }

  // Every face touching a `core` vertex — the only faces a rebuilt region (whose own
  // vertices are all in `core`) could possibly match or need to remove.
  const facesAtCore = facesTouching(core);

  // Pre-existing empty holes: hole loops with no face occupying them. A rebuilt region
  // matching one of these by vertex set stays empty too.
  const emptyHoles: Vertex[][] = [];
  for (const f of footprint) {
    for (const hole of f.inner) {
      const occupied = [...facesAtCore].some((face) => sameVertexCycle(face.outer, hole));
      if (!occupied) emptyHoles.push(hole);
    }
  }

  // Preserve existing faces/materials by vertex-cycle signature before we remove hosts.
  const existingBySignature = new Map<string, Face>();
  for (const f of facesAtCore) existingBySignature.set(signature(f.outer), f);

  const adjacency = new Map<Vertex, Edge[]>();
  const edges = new Set<Edge>();
  for (const v of core) {
    for (const x of v.edges) {
      if (edges.has(x) || !core.has(x.other(v))) continue;
      edges.add(x);
      link(adjacency, x.start, x);
      link(adjacency, x.end, x);
    }
  }

  // 2. Remove the hosts (and any other face fully inside the footprint, e.g. islands
  // already represented as holes, or ones that merely touch it at a corner) so the
  // rebuilt faces can take their place.
  for (const f of new Set([...hosts, ...facesAtCore])) {
    if (hosts.includes(f) || (faceInPlane(f, plane) && faceInSet(f, core))) entities.removeFace(f);
  }

  // 3. Trace every directed edge once to decompose the sub-graph into loops.
  const totalEdgeUses = edges.size * 2 + 8;
  const loops = traceLoops(adjacency, basis, totalEdgeUses);

  // 4. Classify: positive-area loops are bounded regions. A region is a hole of the
  // smallest other bounded region that contains it — whether or not they share a
  // vertex, so an island that merely touches its host at a corner still carves a hole
  // there instead of overlapping it.
  const bounded = loops.filter((l) => l.area > 1e-9);
  const parentOf = nestBounded(bounded, basis);

  const created: Face[] = [];
  const like = hosts[0];
  const baseNormal = like ? like.normal : canonicalFront(plane.n);
  for (const region of bounded) {
    const sig = signature(region.loop);
    if (emptyHoles.some((h) => sameVertexCycle(h, region.loop))) continue; // stays empty

    const holes = bounded.filter((r) => parentOf.get(r) === region).map((r) => [...r.loop].reverse());
    const existing = existingBySignature.get(sig);
    const normal = existing?.normal ?? baseNormal;
    const oriented = orient(region, normal, basis);
    const face = entities.addFace(oriented, holes, normal, existing?.id);
    const materialsFrom = existing ?? like;
    if (materialsFrom) {
      face.frontMaterial = materialsFrom.frontMaterial;
      face.backMaterial = materialsFrom.backMaterial;
    }
    created.push(face);
  }
  return created;
}

// ------------------------------------------------------------------- helpers

function boundsOfPoints(points: Vector3[]): { min: Vector3; max: Vector3 } | null {
  if (points.length === 0) return null;
  const min = points[0]!.clone();
  const max = points[0]!.clone();
  for (const p of points) {
    min.min(p);
    max.max(p);
  }
  return { min, max };
}

function facesTouching(vertices: Iterable<Vertex>): Set<Face> {
  const out = new Set<Face>();
  for (const v of vertices) for (const e of v.edges) for (const f of e.faces) out.add(f);
  return out;
}

function link(adj: Map<Vertex, Edge[]>, v: Vertex, e: Edge): void {
  const list = adj.get(v);
  if (list) list.push(e);
  else adj.set(v, [e]);
}

function faceInSet(f: Face, vertices: Set<Vertex>): boolean {
  return f.outer.every((v) => vertices.has(v));
}

function signature(loop: Vertex[]): string {
  return [...loop]
    .map((v) => v.id)
    .sort((a, b) => a - b)
    .join(',');
}

function onOrInPolygon(p: Vec2, poly: Vec2[]): boolean {
  if (pointInPolygon(p, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    if (distToSegment2D(p, poly[i]!, poly[(i + 1) % poly.length]!) < POINT_EPS) return true;
  }
  return false;
}

function strictlyInPolygon(p: Vec2, poly: Vec2[]): boolean {
  return onOrInPolygon(p, poly);
}

function distToSegment2D(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  return Math.hypot(p.x - cx, p.y - cy);
}

function angleOf(basis: Basis, from: Vertex, to: Vertex): number {
  const dx = to.position.x - from.position.x;
  const dy = to.position.y - from.position.y;
  const dz = to.position.z - from.position.z;
  return Math.atan2(dx * basis.v.x + dy * basis.v.y + dz * basis.v.z, dx * basis.u.x + dy * basis.u.y + dz * basis.u.z);
}

const TWO_PI = Math.PI * 2;

/** The next vertex continuing a→b with the face kept on the left: the sharpest left turn. */
function nextInSet(adj: Map<Vertex, Edge[]>, a: Vertex, b: Vertex, basis: Basis): Vertex {
  const back = angleOf(basis, b, a);
  let best: Vertex | null = null;
  let bestTurn = Infinity;
  for (const x of adj.get(b) ?? []) {
    const w = x.other(b);
    if (w === a) continue;
    let turn = (((back - angleOf(basis, b, w)) % TWO_PI) + TWO_PI) % TWO_PI;
    if (turn < 1e-12) turn = TWO_PI;
    if (turn < bestTurn) {
      bestTurn = turn;
      best = w;
    }
  }
  return best ?? a; // dead end: turn around
}

function dirKey(a: Vertex, b: Vertex): string {
  return `${a.id}>${b.id}`;
}

interface Loop {
  loop: Vertex[];
  area: number;
}

function traceLoops(adj: Map<Vertex, Edge[]>, basis: Basis, limit: number): Loop[] {
  const visited = new Set<string>();
  const loops: Loop[] = [];
  for (const [v, list] of adj) {
    for (const x of list) {
      const start = v;
      const second = x.other(v);
      if (visited.has(dirKey(start, second))) continue;
      const raw = walk(adj, basis, start, second, visited, limit);
      for (const loop of splitPinches(collapseSpikes(raw))) {
        if (loop.length < 3) continue;
        loops.push({ loop, area: signedArea(loopTo2D(basis, loop)) });
      }
    }
  }
  return loops;
}

function walk(
  adj: Map<Vertex, Edge[]>,
  basis: Basis,
  start: Vertex,
  second: Vertex,
  visited: Set<string>,
  limit: number,
): Vertex[] {
  const seq: Vertex[] = [];
  let a = start;
  let b = second;
  for (let i = 0; i < limit; i++) {
    visited.add(dirKey(a, b));
    seq.push(a);
    const next = nextInSet(adj, a, b, basis);
    a = b;
    b = next;
    if (a === start && b === second) break;
  }
  return seq;
}

/** Collapses dead-end spikes (…, x, y, x, …), including ones spanning the wrap seam. */
function collapseSpikes(raw: Vertex[]): Vertex[] {
  let arr = raw.slice();
  for (;;) {
    const n = arr.length;
    if (n < 2) return arr;
    let i = -1;
    for (let k = 0; k < n; k++) {
      if (arr[(k - 1 + n) % n] === arr[(k + 1) % n]) {
        i = k;
        break;
      }
    }
    if (i < 0) return n > 1 && arr[0] === arr[n - 1] ? arr.slice(0, -1) : arr;
    arr = arr.filter((_, k) => k !== i);
  }
}

/**
 * A traced boundary can touch itself at a vertex (a figure-eight), which the
 * sharpest-turn walk follows as one loop. Splits it into its separate simple loops at
 * every repeated vertex.
 */
function splitPinches(seq: Vertex[]): Vertex[][] {
  const at = new Map<Vertex, number>();
  for (let j = 0; j < seq.length; j++) {
    const v = seq[j]!;
    const i = at.get(v);
    if (i !== undefined) {
      const lobe = seq.slice(i, j);
      const rest = [...seq.slice(0, i), ...seq.slice(j)];
      return [...splitPinches(lobe), ...splitPinches(rest)];
    }
    at.set(v, j);
  }
  return [seq];
}

/**
 * Nests bounded regions purely by geometry: a region is a hole of the smallest other
 * region that contains it, whether or not they share a vertex. This is what makes an
 * island that only touches its host at a corner carve a hole there instead of
 * overlapping it, without needing to know about connected components at all.
 */
function nestBounded(bounded: Loop[], basis: Basis): Map<Loop, Loop> {
  const parent = new Map<Loop, Loop>();
  const info = bounded.map((r) => {
    const poly = loopTo2D(basis, r.loop);
    return { r, poly, pt: interiorPoint(poly) };
  });
  for (const a of info) {
    let best: (typeof info)[number] | null = null;
    for (const b of info) {
      // A container must be strictly bigger: besides being obviously true, it keeps a
      // coincidence where both interior points land near a shared edge (as happens
      // when one polygon's centroid sits exactly on another's boundary) from reading
      // as mutual containment.
      if (a.r === b.r || Math.abs(b.r.area) <= Math.abs(a.r.area)) continue;
      if (pointInPolygon(a.pt, b.poly) && (!best || Math.abs(b.r.area) < Math.abs(best.r.area))) best = b;
    }
    if (best) parent.set(a.r, best.r);
  }
  return parent;
}

function orient(region: Loop, normal: Vector3, basis: Basis): Vertex[] {
  // `region.area` is signed using `basis`, which is built from the host's own normal;
  // `region.loop` runs CCW about `basis.n`, so flip it when the target normal differs.
  return normal.dot(basis.n) >= 0 ? region.loop : [...region.loop].reverse();
}
