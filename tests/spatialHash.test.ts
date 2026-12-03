import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { eraseEdges } from '../src/core/ops/erase';
import { restore, snapshot } from '../src/core/serialize';

const rng = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** Brute-force check that the index agrees with a full scan, for every vertex (as a
 * point query) and every edge (as a segment query matched against itself). */
function checkConsistent(e: Entities): void {
  for (const v of e.vertices.values()) {
    const near = new Set(e.spatialHash.verticesNear(v.position, 1e-3));
    expect(near.has(v)).toBe(true);
  }
  for (const edge of e.edges.values()) {
    const near = new Set(e.spatialHash.edgesNear(edge.start.position, edge.end.position, 1e-3));
    expect(near.has(edge)).toBe(true);
  }
}

describe('SpatialHash', () => {
  it('stays consistent after random add, erase and undo', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed * 7919);
      const e = new Entities();
      const snapshots = [snapshot(e)];
      const count = 4 + Math.floor(r() * 10);
      for (let i = 0; i < count; i++) {
        const [x1, y1, x2, y2] = [0, 0, 0, 0].map(() => Math.floor(r() * 5) * 100);
        addEdge(e, new Vector3(x1, y1, 0), new Vector3(x2, y2, 0));
        snapshots.push(snapshot(e));
      }
      checkConsistent(e);

      eraseEdges(
        e,
        [...e.edges.values()].filter(() => r() < 0.3),
      );
      checkConsistent(e);

      // Undo: restore an earlier snapshot (as History does) and check the index rebuilt.
      restore(e, snapshots[Math.floor(r() * snapshots.length)]!);
      checkConsistent(e);
    }
  });

  it('finds vertices and edges that are far apart in id order but close in space', () => {
    const e = new Entities();
    const a = e.addVertex(new Vector3(0, 0, 0));
    for (let i = 0; i < 50; i++) e.addVertex(new Vector3(10000 + i, 0, 0)); // far away, different cells
    const b = e.addVertex(new Vector3(0.0001, 0, 0)); // same cell as `a`
    expect(new Set(e.spatialHash.verticesNear(a.position, 1e-3)).has(b)).toBe(true);
  });
});

describe('SpatialHash levels', () => {
  type Box = { min: Vector3; max: Vector3 };
  const boxOf = (points: Vector3[]): Box => ({
    min: points.reduce((m, p) => m.clone().min(p), points[0]!.clone()),
    max: points.reduce((m, p) => m.clone().max(p), points[0]!.clone()),
  });
  const overlaps = (a: Box, b: Box, margin: number) =>
    a.min.x <= b.max.x + margin &&
    a.max.x >= b.min.x - margin &&
    a.min.y <= b.max.y + margin &&
    a.max.y >= b.min.y - margin &&
    a.min.z <= b.max.z + margin &&
    a.max.z >= b.min.z - margin;

  /** Triangles from a millimetre to tens of kilometres across, some beyond the keyed range (±16 km). */
  function randomTriangles(seed: number, count: number): Entities {
    const r = rng(seed);
    const e = new Entities();
    for (let i = 0; i < count; i++) {
      const size = 10 ** (r() * 7.7); // 1 mm .. 50 km
      const far = r() < 0.1 ? 40_000_000 : 3_000_000;
      const c = new Vector3((r() - 0.5) * far, (r() - 0.5) * far, (r() - 0.5) * 20_000);
      const pts = [0, 1, 2].map(() =>
        c.clone().add(new Vector3((r() - 0.5) * size, (r() - 0.5) * size, (r() - 0.5) * size)),
      );
      const [a, b, d] = pts.map((p) => e.addVertex(p));
      e.addEdge(a!, b!);
      e.addEdge(b!, d!);
      e.addEdge(d!, a!);
      const normal = pts[1]!.clone().sub(pts[0]!).cross(pts[2]!.clone().sub(pts[0]!));
      if (normal.length() > 1e-9) e.addFace([a!, b!, d!], [], normal);
    }
    return e;
  }

  /** Every query returns at least the entities that a full scan says it must. */
  function checkQueries(e: Entities, r: () => number): void {
    for (let q = 0; q < 40; q++) {
      const size = 10 ** (r() * 7.5);
      const c = new Vector3((r() - 0.5) * 3_000_000, (r() - 0.5) * 3_000_000, (r() - 0.5) * 20_000);
      const query = boxOf([c, c.clone().add(new Vector3(r() * size, r() * size, r() * size))]);
      const margin = r() < 0.5 ? 1e-3 : 100;
      const edges = new Set(e.spatialHash.edgesNear(query.min, query.max, margin));
      for (const edge of e.edges.values())
        if (overlaps(boxOf([edge.start.position, edge.end.position]), query, margin))
          expect(edges.has(edge)).toBe(true);
      const faces = new Set(e.spatialHash.facesNear(query.min, query.max, margin));
      for (const face of e.faces.values())
        if (overlaps(boxOf(face.outer.map((v) => v.position)), query, margin)) expect(faces.has(face)).toBe(true);
      const vertices = new Set(e.spatialHash.verticesInBox(query.min, query.max, margin));
      for (const v of e.vertices.values())
        if (overlaps(boxOf([v.position]), query, margin)) expect(vertices.has(v)).toBe(true);

      const normal = new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      const d = normal.dot(c);
      const crossing = new Set(e.spatialHash.facesCrossingPlane(normal, d));
      for (const face of e.faces.values()) {
        const sides = face.outer.map((v) => normal.dot(v.position) - d);
        if (Math.min(...sides) <= 0 && Math.max(...sides) >= 0) expect(crossing.has(face)).toBe(true);
      }
    }
  }

  it('finds every edge, face and vertex a query must return, at any size and distance, through moves and removals', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed * 104729);
      const e = randomTriangles(seed, 150);
      checkQueries(e, r);
      // Move vertices (growing and shrinking their edges and faces, across levels) and remove some faces and edges.
      for (const v of [...e.vertices.values()].filter(() => r() < 0.3))
        e.moveVertex(v, v.position.clone().add(new Vector3((r() - 0.5) * 10 ** (r() * 7), 0, 0)));
      for (const f of [...e.faces.values()].filter(() => r() < 0.3)) e.removeFace(f);
      for (const edge of [...e.edges.values()].filter((x) => x.faces.size === 0 && r() < 0.5)) e.removeEdge(edge);
      checkQueries(e, r);
    }
  });
});

describe('SpatialHash after loading a whole container', () => {
  it('is filled in slices after a load, and any edit or query in between still sees a complete index', () => {
    const e = new Entities();
    for (let i = 0; i < 1500; i++) addEdge(e, new Vector3(i * 700, 0, 0), new Vector3(i * 700, 300, 0)); // 4,500 entities: more than one slice
    const copy = new Entities();
    restore(copy, snapshot(e));
    // A deadline already passed: one slice (a few thousand entities at most) and not done.
    expect(copy.indexSome(performance.now() - 1)).toBe(false);
    // Edits part-way: a new edge, and an erased one.
    addEdge(copy, new Vector3(100, 5000, 0), new Vector3(900, 5000, 0));
    eraseEdges(copy, [...copy.edges.values()].slice(10, 20));
    checkConsistent(copy);
    expect(copy.indexSome(performance.now() + 1000)).toBe(true);
    checkConsistent(copy);
  });
});
