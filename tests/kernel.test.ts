import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { eraseEdges, eraseFaces } from '../src/core/ops/erase';
import { setEdgeFlags } from '../src/core/ops/edgeFlags';
import { pushPull } from '../src/core/ops/pushPull';
import { connectedGeometry, curveEdges } from '../src/core/ops/query';
import { restore, snapshot } from '../src/core/serialize';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

/** Draws a chain of lines like the Line tool does. */
function draw(e: Entities, ...pts: Vector3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
}

function square(e: Entities, size = 1000, z = 0, x0 = 0, y0 = 0): void {
  draw(e, P(x0, y0, z), P(x0 + size, y0, z), P(x0 + size, y0 + size, z), P(x0, y0 + size, z), P(x0, y0, z));
}

const area = (f: Face): number => {
  let s = 0;
  const l = f.outer;
  for (let i = 0; i < l.length; i++) {
    const c = new Vector3().crossVectors(l[i]!.position, l[(i + 1) % l.length]!.position);
    s += c.dot(f.normal);
  }
  return Math.abs(s) / 2;
};

/** Every face loop edge must list the face, and every edge's faces must really use it. */
function expectConsistent(e: Entities): void {
  for (const f of e.faces.values()) {
    for (const loop of f.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const edge = e.edgeBetween(loop[i]!, loop[(i + 1) % loop.length]!);
        expect(edge, 'face loop edge exists').toBeDefined();
        expect(edge!.faces.has(f)).toBe(true);
      }
    }
  }
  for (const edge of e.edges.values()) {
    expect(e.vertices.get(edge.start.id)).toBe(edge.start);
    for (const f of edge.faces) expect(e.faces.get(f.id)).toBe(f);
  }
  for (const v of e.vertices.values()) expect(v.edges.size).toBeGreaterThan(0);
}

describe('addEdge / findFaces', () => {
  it('a single line makes one edge and no face', () => {
    const e = new Entities();
    addEdge(e, P(0, 0), P(1000, 0));
    expect(e.edges.size).toBe(1);
    expect(e.vertices.size).toBe(2);
    expect(e.faces.size).toBe(0);
  });

  it('ignores zero-length lines', () => {
    const e = new Entities();
    expect(addEdge(e, P(5, 5), P(5, 5)).edges).toHaveLength(0);
    expect(e.vertices.size).toBe(0);
  });

  it('four lines closing a loop on the ground make exactly one face (acceptance)', () => {
    const e = new Entities();
    square(e);
    expect(e.edges.size).toBe(4);
    expect(e.faces.size).toBe(1);
    const f = [...e.faces.values()][0]!;
    expect(f.normal.z).toBeCloseTo(1, 9); // front faces up
    expect(area(f)).toBeCloseTo(1e6, 3);
    expectConsistent(e);
  });

  it('does not make a face until the loop is closed', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000));
    expect(e.faces.size).toBe(0);
    addEdge(e, P(0, 1000), P(0, 0));
    expect(e.faces.size).toBe(1);
  });

  it('draws the same face whichever way round the loop is drawn', () => {
    const cw = new Entities();
    draw(cw, P(0, 0), P(0, 1000), P(1000, 1000), P(1000, 0), P(0, 0));
    const f = [...cw.faces.values()][0]!;
    expect(f.normal.z).toBeCloseTo(1, 9);
    // Stored counter-clockwise about the normal.
    expect(
      f.outer.reduce(
        (s, v, i) =>
          s + v.position.x * f.outer[(i + 1) % 4]!.position.y - f.outer[(i + 1) % 4]!.position.x * v.position.y,
        0,
      ),
    ).toBeGreaterThan(0);
  });

  it('makes a triangle face', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(1000, 0), P(0, 1000), P(0, 0));
    expect(e.faces.size).toBe(1);
  });

  it('a diagonal across a face leaves exactly two faces (acceptance)', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(0, 0), P(1000, 1000));
    expect(e.faces.size).toBe(2);
    expect([...e.faces.values()].map(area).sort()).toEqual([5e5, 5e5].map((a) => expect.closeTo(a, 3)));
    expect(e.edges.size).toBe(5);
    expectConsistent(e);
  });

  it('a line between edge midpoints splits the face and cuts both edges', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(500, 0), P(500, 1000));
    expect(e.vertices.size).toBe(6);
    expect(e.edges.size).toBe(7);
    expect(e.faces.size).toBe(2);
    for (const f of e.faces.values()) {
      expect(f.outer).toHaveLength(4);
      expect(area(f)).toBeCloseTo(5e5, 3);
    }
    expectConsistent(e);
  });

  it('a line that starts outside and runs across the face splits it', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(-500, 500), P(1500, 500));
    expect(e.faces.size).toBe(2);
    expect(e.edges.size).toBe(4 + 2 + 3); // two sides cut + three pieces of the line
    expectConsistent(e);
  });

  it('two crossing lines split the face into four', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(0, 0), P(1000, 1000));
    addEdge(e, P(1000, 0), P(0, 1000));
    expect(e.faces.size).toBe(4);
    expect(e.vertices.size).toBe(5); // four corners and the crossing
    expectConsistent(e);
  });

  it('crossing lines make faces even when drawn on empty ground', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0)); // face
    e.faces.clear(); // forget the face; only the edges remain
    for (const edge of e.edges.values()) edge.faces.clear();
    addEdge(e, P(0, 0), P(1000, 1000));
    expect(e.faces.size).toBe(2);
  });

  it('reuses existing edges when a new line overlaps them', () => {
    const e = new Entities();
    draw(e, P(0, 0), P(500, 0));
    addEdge(e, P(0, 0), P(1000, 0));
    expect(e.edges.size).toBe(2);
    expect(e.vertices.size).toBe(3);
  });

  it('splits an existing edge when a line ends on it (T junction)', () => {
    const e = new Entities();
    addEdge(e, P(0, 0), P(1000, 0));
    addEdge(e, P(400, 0), P(400, 500));
    expect(e.vertices.size).toBe(4);
    expect(e.edges.size).toBe(3);
  });

  it('merges endpoints that are within tolerance', () => {
    const e = new Entities();
    addEdge(e, P(0, 0), P(1000, 0));
    addEdge(e, P(1000.0004, 0), P(1000, 500));
    expect(e.vertices.size).toBe(3);
  });

  it('draws a closed loop around a dangling spike without including it', () => {
    const e = new Entities();
    addEdge(e, P(500, 500), P(500, 0)); // will touch the loop's interior later
    square(e);
    expect(e.faces.size).toBe(1);
    const f = [...e.faces.values()][0]!;
    expect(f.outer.length).toBe(5); // four corners plus the vertex where the spike meets the bottom edge
    expectConsistent(e);
  });

  it('puts a closed loop drawn inside a face in a hole, and the loop becomes its own face', () => {
    const e = new Entities();
    square(e, 1000);
    draw(e, P(300, 300), P(600, 300), P(450, 600), P(300, 300));
    expect(e.faces.size).toBe(2);
    const host = [...e.faces.values()].find((f) => f.outer.length === 4)!;
    expect(host.inner).toHaveLength(1);
    expect(host.inner[0]).toHaveLength(3);
    const island = [...e.faces.values()].find((f) => f.outer.length === 3)!;
    expect(island.inner).toHaveLength(0);
    expect(island.normal.z).toBeCloseTo(1, 9);
    expectConsistent(e);
  });

  it('draws a loop around an existing face and cuts that face out of it', () => {
    const e = new Entities();
    square(e, 400, 0, 300, 300);
    square(e, 1000);
    expect(e.faces.size).toBe(2);
    const big = [...e.faces.values()].find((f) => f.outer.length === 4 && area(f) > 9e5)!;
    expect(big.inner).toHaveLength(1);
    expectConsistent(e);
  });

  it('makes faces on walls and floors: a box drawn with 12 lines has 6 faces', () => {
    const e = new Entities();
    const s = 1000;
    square(e, s, 0);
    for (const [x, y] of [
      [0, 0],
      [s, 0],
      [s, s],
      [0, s],
    ] as const)
      addEdge(e, P(x, y, 0), P(x, y, s));
    expect(e.faces.size).toBe(1); // only the floor so far
    square(e, s, s);
    expect(e.faces.size).toBe(6);
    expect(e.edges.size).toBe(12);
    expect(e.vertices.size).toBe(8);
    for (const f of e.faces.values()) expect(area(f)).toBeCloseTo(1e6, 3);
    for (const edge of e.edges.values()) expect(edge.faces.size).toBe(2);
    expectConsistent(e);
  });

  it('closes a loop on a tilted plane', () => {
    const e = new Entities();
    draw(e, P(0, 0, 0), P(1000, 0, 500), P(1000, 1000, 500), P(0, 1000, 0), P(0, 0, 0));
    expect(e.faces.size).toBe(1);
    const f = [...e.faces.values()][0]!;
    expect(f.normal.z).toBeGreaterThan(0);
  });

  it('does not make a face from a non-planar loop', () => {
    const e = new Entities();
    draw(e, P(0, 0, 0), P(1000, 0, 0), P(1000, 1000, 300), P(0, 1000, 0), P(0, 0, 0));
    expect(e.faces.size).toBe(0);
  });

  it('does not make a face when a line only touches a loop from outside', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(1000, 500), P(2000, 500));
    expect(e.faces.size).toBe(1);
  });

  it('makes a second face next to the first when they share an edge', () => {
    const e = new Entities();
    square(e, 1000);
    draw(e, P(1000, 0), P(2000, 0), P(2000, 1000), P(1000, 1000));
    expect(e.faces.size).toBe(2);
    expectConsistent(e);
  });
});

describe('erase', () => {
  it('erasing an edge of a face removes the face', () => {
    const e = new Entities();
    square(e);
    eraseEdges(e, [[...e.edges.values()][0]!]);
    expect(e.faces.size).toBe(0);
    expect(e.edges.size).toBe(3);
    expectConsistent(e);
  });

  it('removes vertices that lose their last edge', () => {
    const e = new Entities();
    addEdge(e, P(0, 0), P(1000, 0));
    eraseEdges(e, e.edges.values());
    expect(e.vertices.size).toBe(0);
    expect(e.edges.size).toBe(0);
  });

  it('erasing the diagonal merges the two faces back into one', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(0, 0), P(1000, 1000));
    const diagonal = [...e.edges.values()].find((x) => x.faces.size === 2)!;
    eraseEdges(e, [diagonal]);
    expect(e.faces.size).toBe(1);
    expect(e.edges.size).toBe(4);
    expect(area([...e.faces.values()][0]!)).toBeCloseTo(1e6, 3);
    expectConsistent(e);
  });

  it('erasing a split through two midpoints merges the collinear vertices away', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(500, 0), P(500, 1000));
    eraseEdges(e, [[...e.edges.values()].find((x) => x.faces.size === 2)!]);
    expect(e.faces.size).toBe(1);
    expect(e.edges.size).toBe(4);
    expect(e.vertices.size).toBe(4);
    expectConsistent(e);
  });

  it('erasing a box edge removes both faces that used it', () => {
    const e = new Entities();
    const s = 1000;
    square(e, s, 0);
    for (const [x, y] of [
      [0, 0],
      [s, 0],
      [s, s],
      [0, s],
    ] as const)
      addEdge(e, P(x, y, 0), P(x, y, s));
    square(e, s, s);
    eraseEdges(e, [
      e.edgeBetween(
        [...e.vertices.values()].find((v) => v.position.equals(P(0, 0, 0)))!,
        [...e.vertices.values()].find((v) => v.position.equals(P(s, 0, 0)))!,
      )!,
    ]);
    expect(e.faces.size).toBe(4);
    expectConsistent(e);
  });

  it('erasing an island edge heals the hole in the host face', () => {
    const e = new Entities();
    square(e, 1000);
    draw(e, P(300, 300), P(600, 300), P(450, 600), P(300, 300));
    const islandEdge = [...e.edges.values()].find(
      (x) => x.start.position.equals(P(300, 300)) && x.end.position.equals(P(600, 300)),
    )!;
    eraseEdges(e, [islandEdge]);
    expect(e.faces.size).toBe(1);
    expect([...e.faces.values()][0]!.inner).toHaveLength(0);
    expect(e.edges.size).toBe(4 + 2); // the other two island edges are left dangling
    expectConsistent(e);
  });

  it('erasing faces keeps their edges', () => {
    const e = new Entities();
    square(e);
    eraseFaces(e, e.faces.values());
    expect(e.faces.size).toBe(0);
    expect(e.edges.size).toBe(4);
    expectConsistent(e);
  });

  it('a loop closed over the edges of a deleted face makes no face by itself', () => {
    const e = new Entities();
    square(e);
    eraseFaces(e, e.faces.values());
    addEdge(e, P(1000, 500), P(2000, 500)); // unrelated dangling edge touching the loop
    expect(e.faces.size).toBe(0);
  });
});

describe('edge flags and queries', () => {
  it('hides and softens edges and records the change', () => {
    const e = new Entities();
    addEdge(e, P(0, 0), P(1000, 0));
    e.takeChanges();
    const edge = [...e.edges.values()][0]!;
    setEdgeFlags(e, [edge], { hidden: true });
    expect(edge.visible).toBe(false);
    expect(e.takeChanges().modified.edges.has(edge.id)).toBe(true);
    setEdgeFlags(e, [edge], { hidden: true }); // no change
    expect(e.takeChanges().isEmpty).toBe(true);
  });

  it('finds everything connected to a seed', () => {
    const e = new Entities();
    square(e);
    square(e, 1000, 0, 5000, 5000);
    const seed = [...e.edges.values()][0]!;
    const { edges, faces } = connectedGeometry([seed], []);
    expect(edges.size).toBe(4);
    expect(faces.size).toBe(1);
  });
});

describe('connected geometry through holes', () => {
  /** A square with a square hole: the face inside the hole is erased, so it stays a ring. */
  function ring(e: Entities): Face {
    square(e, 100);
    square(e, 60, 0, 20, 20);
    const [inner, outer] = [...e.faces.values()].sort((a, b) => area(a) - area(b));
    eraseFaces(e, [inner!]);
    expect(e.faces.size).toBe(1);
    expect(outer!.inner).toHaveLength(1);
    return outer!;
  }

  it('reaches the edges of a hole, from the outside and from the inside', () => {
    const e = new Entities();
    ring(e);
    for (const seed of e.edges.values()) {
      const all = connectedGeometry([seed], []);
      expect(all.edges.size).toBe(8);
      expect(all.faces.size).toBe(1);
    }
  });

  it('takes the whole of a hollow tube, its inner walls too, from any of its faces or edges', () => {
    const e = new Entities();
    const face = ring(e);
    pushPull(e, face, face.normal.z > 0 ? 500 : -500);
    expect(e.faces.size).toBe(10); // 4 outer walls, 4 inner walls and the 2 ring ends
    for (const seed of e.faces.values()) {
      const all = connectedGeometry([], [seed]);
      expect(all.faces.size).toBe(10);
      expect(all.edges.size).toBe(e.edges.size);
    }
    for (const seed of e.edges.values()) expect(connectedGeometry([seed], []).faces.size).toBe(10);
  });

  it('still leaves out geometry that only floats inside a hole', () => {
    const e = new Entities();
    ring(e);
    square(e, 20, 0, 40, 40); // inside the hole, touching nothing
    const seed = [...e.edges.values()][0]!;
    expect(connectedGeometry([seed], []).edges.size).toBe(8);
  });
});

describe('curves', () => {
  it('tags every segment of a polyline with one new curve, closing it when asked', () => {
    const e = new Entities();
    const pts = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
    const { curve } = addPolyline(e, pts, {
      closed: true,
      curve: { kind: 'polygon', center: P(500, 500), normal: new Vector3(0, 0, 1), radius: 500 },
    });
    expect(curve).toBeDefined();
    expect(e.curves.get(curve!.id)).toBe(curve);
    const edges = curveEdges(e, curve!.id);
    expect(edges).toHaveLength(4);
    expect(e.faces.size).toBe(1);
  });

  it('a curve left without a host is a hole until a line closes it', () => {
    const e = new Entities();
    square(e, 1000);
    const pts = [P(300, 300), P(700, 300), P(700, 700), P(300, 700)];
    const { curve } = addPolyline(e, pts, {
      closed: true,
      curve: { kind: 'circle', center: P(500, 500), normal: new Vector3(0, 0, 1), radius: 200 },
    });
    expect(e.faces.size).toBe(2);
    const host = [...e.faces.values()].find((f) => f.inner.length > 0)!;
    expect(host.inner[0]).toHaveLength(4);
    eraseEdges(e, curveEdges(e, curve!.id));
    expect(e.curves.has(curve!.id)).toBe(false);
    expect(e.faces.size).toBe(1);
    expect([...e.faces.values()][0]!.inner).toHaveLength(0);
  });
});

describe('change sets and snapshots', () => {
  it('records what an operation added and removed', () => {
    const e = new Entities();
    square(e);
    const cs = e.takeChanges();
    expect(cs.added.faces.size).toBe(1);
    expect(cs.added.edges.size).toBe(4);
    expect(cs.added.vertices.size).toBe(4);
    addEdge(e, P(0, 0), P(1000, 1000));
    const cs2 = e.takeChanges();
    expect(cs2.removed.faces.size).toBe(1);
    expect(cs2.added.faces.size).toBe(2);
  });

  it('round-trips through a snapshot with ids intact', () => {
    const e = new Entities();
    square(e);
    addEdge(e, P(0, 0), P(1000, 1000));
    [...e.edges.values()][0]!.soft = true;
    const s = snapshot(e);
    const copy = new Entities();
    restore(copy, JSON.parse(JSON.stringify(s)));
    expect(JSON.stringify(snapshot(copy))).toBe(JSON.stringify(s));
    expect(copy.takeChanges().reset).toBe(true);
    expectConsistent(copy);
    // New ids after a restore do not collide with restored ones.
    const v = copy.addVertex(P(1, 2, 3));
    expect(e.vertices.has(v.id)).toBe(false);
  });
});
