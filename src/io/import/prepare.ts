import { Matrix4, Vector3 } from 'three';
import type { Entities } from '../../core/Entities';
import { type Vec2, makeBasis, pointInPolygon, to2D } from '../../core/geometry';
import type { Group } from '../../core/Group';
import type { SoupMaterial, TriangleSoup } from './soup';

/** Points closer than this (mm) are one vertex. */
const WELD = 0.01;
/** Two triangles are one flat face when their normals differ by less than this (cosine) and they lie within `PLANE_TOL`. */
const COPLANAR_COS = 1 - 2e-6;
const PLANE_TOL = 0.05;
/** Triangles smaller than this (mm²) are slivers and are dropped. */
const MIN_AREA = 1e-6;
/** How many items are processed before the importer lets the page breathe and checks for cancel. */
const STEP = 20_000;

export interface PreparedFace {
  /** Indices into `PreparedMesh.vertices` (three numbers each), counter-clockwise about `normal`. */
  outer: number[];
  /** Holes, clockwise about `normal`. */
  inner: number[][];
  normal: [number, number, number];
  /** An index into `materials`, or -1. */
  material: number;
}

/** An import ready to be added to the model: flat faces with holes, and which edges are smooth. */
export interface PreparedMesh {
  vertices: number[];
  faces: PreparedFace[];
  /** Every edge a face loop uses, once. */
  edges: { a: number; b: number; soft: boolean }[];
  materials: SoupMaterial[];
  stats: { triangles: number; faces: number; softEdges: number; dropped: number };
}

export interface PrepareOptions {
  /** Edges between faces that turn less than this many degrees are soft (smooth). Default 30. */
  creaseDegrees?: number;
  progress?: (message: string, fraction: number) => void;
  cancelled?: () => boolean;
  /** Lets the page run between steps. Defaults to a zero-delay timeout. */
  yieldToPage?: () => Promise<void>;
}

/** The colour a Boxelino export gives unpainted faces (see `DEFAULT_EXPORT_MATERIAL`). */
const DEFAULT_LOOK = '#f3f1ec';

const defaultYield = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Turns triangles into the flat faces the model uses: welds vertices, joins neighbouring
 * triangles that lie in one plane (and share a material) into one face with its holes,
 * and marks the edges between nearly flat faces as soft, so a tessellated cylinder is
 * smooth and a box has 6 faces. Works in steps, reporting progress and stopping when
 * `cancelled()` says so (then it returns null). Nothing here touches the model.
 */
export async function prepareImport(soup: TriangleSoup, options: PrepareOptions = {}): Promise<PreparedMesh | null> {
  const crease = Math.cos(((options.creaseDegrees ?? 30) * Math.PI) / 180);
  const pause = options.yieldToPage ?? defaultYield;
  let stopped = false;

  /** Runs `body(i)` for i in [0, count) in steps. False when cancelled. */
  const loop = async (message: string, count: number, body: (i: number) => void): Promise<boolean> => {
    for (let i = 0; i < count; i++) {
      body(i);
      if ((i + 1) % STEP === 0) {
        options.progress?.(message, (i + 1) / count);
        await pause();
        if (options.cancelled?.()) return ((stopped = true), false);
      }
    }
    options.progress?.(message, 1);
    if (options.cancelled?.()) return ((stopped = true), false);
    return true;
  };

  // 1. Weld.
  const welded: number[] = [];
  const remap = new Int32Array(soup.vertices.length / 3);
  const grid = new Map<string, number>();
  if (
    !(await loop('Joining vertices', remap.length, (i) => {
      const x = soup.vertices[i * 3]!;
      const y = soup.vertices[i * 3 + 1]!;
      const z = soup.vertices[i * 3 + 2]!;
      const key = `${Math.round(x / WELD)},${Math.round(y / WELD)},${Math.round(z / WELD)}`;
      let id = grid.get(key);
      if (id === undefined) {
        id = welded.length / 3;
        grid.set(key, id);
        welded.push(x, y, z);
      }
      remap[i] = id;
    }))
  )
    return null;
  grid.clear();
  const vertexCount = welded.length / 3;

  // 2. Triangles: drop slivers, compute normals.
  const tri: number[] = [];
  const normals: number[] = [];
  const areas: number[] = [];
  const materialOf: number[] = [];
  let dropped = 0;
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const total = soup.triangles.length / 3;
  if (
    !(await loop('Checking triangles', total, (t) => {
      const i = remap[soup.triangles[t * 3]!]!;
      const j = remap[soup.triangles[t * 3 + 1]!]!;
      const k = remap[soup.triangles[t * 3 + 2]!]!;
      if (i === j || j === k || i === k) return void dropped++;
      a.fromArray(welded, i * 3);
      b.fromArray(welded, j * 3);
      c.fromArray(welded, k * 3);
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      const area = n.length() / 2;
      if (area < MIN_AREA) return void dropped++;
      n.normalize();
      tri.push(i, j, k);
      normals.push(n.x, n.y, n.z);
      areas.push(area);
      materialOf.push(soup.triangleMaterial.length ? soup.triangleMaterial[t]! : -1);
    }))
  )
    return null;
  const count = tri.length / 3;

  // 3. Edges: which triangles use each, then join coplanar neighbours.
  const key = (p: number, q: number) => (p < q ? p * vertexCount + q : q * vertexCount + p);
  const byEdge = new Map<number, number[]>();
  if (
    !(await loop('Finding neighbours', count, (t) => {
      for (let e = 0; e < 3; e++) {
        const k = key(tri[t * 3 + e]!, tri[t * 3 + ((e + 1) % 3)]!);
        const list = byEdge.get(k);
        if (list) list.push(t);
        else byEdge.set(k, [t]);
      }
    }))
  )
    return null;

  const parent = new Int32Array(count).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const dot = (s: number, t: number) =>
    normals[s * 3]! * normals[t * 3]! +
    normals[s * 3 + 1]! * normals[t * 3 + 1]! +
    normals[s * 3 + 2]! * normals[t * 3 + 2]!;
  const edgeEntries = [...byEdge.entries()];
  if (
    !(await loop('Joining flat faces', edgeEntries.length, (e) => {
      const list = edgeEntries[e]![1];
      if (list.length !== 2) return;
      const [s, t] = list as [number, number];
      if (materialOf[s] !== materialOf[t] || dot(s, t) < COPLANAR_COS) return;
      // The far corner of t must lie in the plane of s.
      const origin = tri[s * 3]! * 3;
      for (let k = 0; k < 3; k++) {
        const v = tri[t * 3 + k]! * 3;
        const d =
          (welded[v]! - welded[origin]!) * normals[s * 3]! +
          (welded[v + 1]! - welded[origin + 1]!) * normals[s * 3 + 1]! +
          (welded[v + 2]! - welded[origin + 2]!) * normals[s * 3 + 2]!;
        if (Math.abs(d) > PLANE_TOL) return;
      }
      parent[find(s)] = find(t);
    }))
  )
    return null;

  // 4. One face per patch, with its holes.
  const patches = new Map<number, number[]>();
  for (let t = 0; t < count; t++) {
    const root = find(t);
    const list = patches.get(root);
    if (list) list.push(t);
    else patches.set(root, [t]);
  }
  const patchList = [...patches.values()];
  const patchOf = new Int32Array(count);
  const patchNormals: [number, number, number][] = [];
  const faces: PreparedFace[] = [];
  const used = new Map<number, number>(); // welded vertex → compact index
  const compact: number[] = [];
  const compactOf = (v: number): number => {
    let id = used.get(v);
    if (id === undefined) {
      id = compact.length / 3;
      used.set(v, id);
      compact.push(welded[v * 3]!, welded[v * 3 + 1]!, welded[v * 3 + 2]!);
    }
    return id;
  };
  const edgeSoft = new Map<number, { a: number; b: number; soft: boolean }>();

  if (
    !(await loop('Building faces', patchList.length, (p) => {
      const members = patchList[p]!;
      const n = new Vector3();
      for (const t of members) {
        patchOf[t] = p;
        n.add(new Vector3(normals[t * 3]!, normals[t * 3 + 1]!, normals[t * 3 + 2]!).multiplyScalar(areas[t]!));
      }
      n.normalize();
      patchNormals.push([n.x, n.y, n.z]);

      for (const loopOfVertices of traceLoops(members, tri, n, welded)) {
        // `loopOfVertices` is { outer, inner } in welded vertex ids.
        const face: PreparedFace = {
          outer: loopOfVertices.outer.map(compactOf),
          inner: loopOfVertices.inner.map((hole) => hole.map(compactOf)),
          normal: [n.x, n.y, n.z],
          material: materialOf[members[0]!]!,
        };
        faces.push(face);
        for (const ring of [loopOfVertices.outer, ...loopOfVertices.inner]) {
          for (let i = 0; i < ring.length; i++) {
            const from = ring[i]!;
            const to = ring[(i + 1) % ring.length]!;
            const k = key(from, to);
            if (!edgeSoft.has(k)) edgeSoft.set(k, { a: compactOf(from), b: compactOf(to), soft: false });
          }
        }
      }
    }))
  )
    return null;

  // 5. Soft edges: where two different flat faces meet at a shallow angle.
  let softEdges = 0;
  for (const [k, list] of byEdge) {
    if (list.length !== 2) continue;
    const [s, t] = list as [number, number];
    if (patchOf[s] === patchOf[t]) continue;
    const pn = patchNormals[patchOf[s]!]!;
    const qn = patchNormals[patchOf[t]!]!;
    if (pn[0] * qn[0] + pn[1] * qn[1] + pn[2] * qn[2] >= crease) {
      const entry = edgeSoft.get(k);
      if (entry) {
        entry.soft = true;
        softEdges++;
      }
    }
  }

  if (stopped) return null;
  return {
    vertices: compact,
    faces,
    edges: [...edgeSoft.values()],
    materials: soup.materials,
    stats: { triangles: count, faces: faces.length, softEdges, dropped },
  };
}

/**
 * The outline of a flat patch of triangles: the edges that only one of its triangles uses,
 * chained into loops. Loops that run counter-clockwise about `normal` are outlines and
 * clockwise ones are holes; each hole goes to the smallest outline that contains it.
 */
function traceLoops(
  members: number[],
  tri: number[],
  normal: Vector3,
  welded: number[],
): { outer: number[]; inner: number[][] }[] {
  const directed = new Set<string>();
  for (const t of members) {
    for (let e = 0; e < 3; e++) directed.add(`${tri[t * 3 + e]}>${tri[t * 3 + ((e + 1) % 3)]}`);
  }
  const outgoing = new Map<number, number[]>();
  for (const t of members) {
    for (let e = 0; e < 3; e++) {
      const from = tri[t * 3 + e]!;
      const to = tri[t * 3 + ((e + 1) % 3)]!;
      if (directed.has(`${to}>${from}`)) continue; // an inner edge: the neighbour runs it the other way
      const list = outgoing.get(from);
      if (list) list.push(to);
      else outgoing.set(from, [to]);
    }
  }

  const rings: number[][] = [];
  for (const [start, first] of outgoing) {
    while (first.length) {
      // Follow boundary edges until the ring closes; a vertex met twice closes a smaller ring first.
      const path: number[] = [start];
      let current = first.pop()!;
      let guard = 0;
      while (guard++ < 1e7) {
        const at = path.indexOf(current);
        if (at >= 0) {
          const ring = path.splice(at); // starts at `current`
          if (ring.length >= 3) rings.push(ring);
          if (path.length === 0) break;
          path.push(current); // the chain carries on from the vertex where the small ring closed
        } else path.push(current);
        const next = outgoing.get(current);
        if (!next?.length) break;
        current = next.pop()!;
      }
    }
  }

  const o = tri[members[0]! * 3]! * 3;
  const basis = makeBasis(normal, new Vector3(welded[o]!, welded[o + 1]!, welded[o + 2]!));
  const flat = (ring: number[]): Vec2[] =>
    ring.map((v) => to2D(basis, new Vector3(welded[v * 3]!, welded[v * 3 + 1]!, welded[v * 3 + 2]!)));
  const area = (poly: Vec2[]): number => {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      s += p.x * q.y - q.x * p.y;
    }
    return s / 2;
  };
  const outlines: { ring: number[]; poly: Vec2[]; area: number; holes: number[][] }[] = [];
  const holes: { ring: number[]; poly: Vec2[] }[] = [];
  for (const ring of rings) {
    const poly = flat(ring);
    const a = area(poly);
    if (a > 0) outlines.push({ ring, poly, area: a, holes: [] });
    else if (a < 0) holes.push({ ring, poly });
  }
  for (const hole of holes) {
    const inside = outlines.filter((o) => pointInPolygon(hole.poly[0]!, o.poly)).sort((x, y) => x.area - y.area)[0];
    inside?.holes.push(hole.ring);
  }
  return outlines.map((o) => ({ outer: o.ring, inner: o.holes }));
}

/**
 * Adds a prepared import to `entities` as a new group (so imported triangles never stick
 * to the model), with its materials added to the model. Returns the group. Run it inside
 * `history.run` so the whole import is one undo step.
 */
export function applyImport(entities: Entities, prepared: PreparedMesh, name: string): Group {
  const group = entities.addGroup(new Matrix4(), name);
  const target = group.entities;

  const materials = entities.registry.materials;
  const ids = prepared.materials.map((m) => {
    // Our own exports name the look of unpainted faces "Default": that is no material.
    if (m.name === 'Default' && m.color.toLowerCase() === DEFAULT_LOOK) return undefined;
    const existing = [...materials.values()].find(
      (x) => x.name === m.name && x.color.toLowerCase() === m.color.toLowerCase() && x.opacity === m.opacity,
    );
    return existing?.id ?? entities.addMaterial(m.name, m.color, m.opacity).id;
  });

  const vertices = Array.from({ length: prepared.vertices.length / 3 }, (_, i) =>
    target.addVertex(
      new Vector3(prepared.vertices[i * 3]!, prepared.vertices[i * 3 + 1]!, prepared.vertices[i * 3 + 2]!),
    ),
  );
  for (const e of prepared.edges) {
    const edge = target.addEdge(vertices[e.a]!, vertices[e.b]!);
    if (e.soft) target.setEdgeFlags(edge, true, false);
  }
  for (const f of prepared.faces) {
    const face = target.addFace(
      f.outer.map((i) => vertices[i]!),
      f.inner.map((hole) => hole.map((i) => vertices[i]!)),
      new Vector3(...f.normal),
    );
    if (f.material >= 0 && ids[f.material]) target.setFaceMaterials(face, ids[f.material], undefined);
  }
  return group;
}
