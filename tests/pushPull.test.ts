import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { Model } from '../src/core/Model';
import { History } from '../src/commands/History';
import { snapshot } from '../src/core/serialize';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { offset } from '../src/core/ops/offset';
import { maxPushDistance, pushPull } from '../src/core/ops/pushPull';
import { triangulate } from '../src/core/ops/triangulate';
import { analyzeMesh, buildMesh, visitsForModel } from '../src/io/meshExport';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function draw(e: Entities, ...pts: Vector3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
}

/** An axis-aligned rectangle on the ground from (x, y), w × h. */
function rect(e: Entities, x: number, y: number, w: number, h = w): void {
  draw(e, P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h), P(x, y));
}

function report(model: Model) {
  return analyzeMesh(buildMesh(visitsForModel(model), model.registry.materials));
}

function faceWhere(e: Entities, test: (f: Face) => boolean): Face {
  const found = [...e.faces.values()].filter(test);
  expect(found).toHaveLength(1);
  return found[0]!;
}

const isTop = (z: number) => (f: Face) => f.normal.z > 0.99 && f.outer.every((v) => Math.abs(v.position.z - z) < 1e-6);

/** A 1 m box on the ground, from a pushed rectangle. */
function box(model: Model, height = 1000): Entities {
  const e = model.root;
  rect(e, 0, 0, 1000);
  pushPull(e, [...e.faces.values()][0]!, height);
  return e;
}

/** A 4 m × 0.2 m × 3 m wall with a 1 m × 1.5 m rectangle drawn on its y = 0 side. */
function wallWithWindow(model: Model): { e: Entities; window: Face } {
  const e = model.root;
  rect(e, 0, 0, 4000, 200);
  pushPull(e, [...e.faces.values()][0]!, 3000);
  draw(e, P(1000, 0, 500), P(2000, 0, 500), P(2000, 0, 2000), P(1000, 0, 2000), P(1000, 0, 500));
  const window = faceWhere(
    e,
    (f) =>
      f.normal.y < -0.99 && f.inner.length === 0 && f.outer.every((v) => v.position.x >= 999 && v.position.x <= 2001),
  );
  return { e, window };
}

/** A snapshot with every list in id order, so map insertion order does not matter. */
function sorted<T extends object>(snap: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(snap)) {
    out[k] = Array.isArray(v)
      ? [...v].sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }))
      : v;
  }
  return out as T;
}

function closedAndOutward(model: Model): void {
  expect(report(model)).toMatchObject({ closed: true, inverted: false, openEdges: 0, inconsistentEdges: 0 });
}

describe('pushPull: extrusion of a sheet (rule 4a)', () => {
  it('pushes a rectangle up 1 m into a closed, outward box of 6 faces and 12 edges', () => {
    const model = new Model();
    const e = box(model);
    expect(e.faces.size).toBe(6);
    expect(e.edges.size).toBe(12);
    closedAndOutward(model);
    expect(report(model).volume).toBeCloseTo(1e9, 0);
  });

  it('pushes a face with a hole into a tube whose inner walls face into the hole', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 3000);
    rect(e, 1000, 1000, 1000);
    e.removeFace(faceWhere(e, (f) => f.inner.length === 0));
    pushPull(
      e,
      faceWhere(e, (f) => f.inner.length === 1),
      1000,
    );
    expect(e.faces.size).toBe(10);
    closedAndOutward(model);
    const inner = [...e.faces.values()].filter(
      (f) =>
        Math.abs(f.normal.z) < 0.01 &&
        f.outer.every(
          (v) => v.position.x >= 1000 && v.position.x <= 2000 && v.position.y >= 1000 && v.position.y <= 2000,
        ),
    );
    expect(inner).toHaveLength(4);
    for (const wall of inner) {
      const centre = wall.outer.reduce((s, v) => s.add(v.position), new Vector3()).divideScalar(wall.outer.length);
      expect(wall.normal.dot(P(1500, 1500, centre.z).sub(centre))).toBeGreaterThan(0); // towards the hole's axis
    }
  });

  it('pushes a sheet by a negative distance into an outward box below it', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 1000);
    const sheet = [...e.faces.values()][0]!;
    expect(sheet.normal.z).toBeGreaterThan(0.99);
    pushPull(e, sheet, -1000);
    expect(e.faces.size).toBe(6);
    closedAndOutward(model);
    expect([...e.vertices.values()].every((v) => v.position.z <= 1e-9)).toBe(true);
  });

  it('keeps the base when a sheet is pushed with "new starting face"', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 1000);
    pushPull(e, [...e.faces.values()][0]!, 1000, { keepOriginal: true });
    expect(e.faces.size).toBe(6);
    closedAndOutward(model);
  });
});

describe('pushPull: faces of solids (rule 4b)', () => {
  it('extends the walls when the top of a box is pushed up again', () => {
    const model = new Model();
    const e = box(model);
    pushPull(e, faceWhere(e, isTop(1000)), 1000);
    expect(e.faces.size).toBe(6);
    expect(e.edges.size).toBe(12);
    closedAndOutward(model);
    expect(report(model).volume).toBeCloseTo(2e9, 0);
  });

  it('shrinks the walls when the top of a box is pushed down', () => {
    const model = new Model();
    const e = box(model);
    pushPull(e, faceWhere(e, isTop(1000)), -400);
    expect(e.faces.size).toBe(6);
    closedAndOutward(model);
    expect(report(model).volume).toBeCloseTo(0.6e9, 0);
  });

  it('pushes a rectangle on a wall out into a box joined to the wall', () => {
    const model = new Model();
    const { e, window } = wallWithWindow(model);
    pushPull(e, window, 500);
    closedAndOutward(model);
    expect(report(model).volume).toBeCloseTo(4000 * 200 * 3000 + 1000 * 1500 * 500, 0);
  });

  it('keeps the rectangle in the wall with "new starting face"', () => {
    const model = new Model();
    const { e, window } = wallWithWindow(model);
    const id = window.id;
    pushPull(e, window, 500, { keepOriginal: true });
    expect(e.faces.has(id)).toBe(true);
  });

  it('extends perpendicular sides and adds a side face along a slanted one', () => {
    const model = new Model();
    const e = model.root;
    draw(e, P(0, 0), P(2000, 0), P(1500, 1000), P(0, 1000), P(0, 0));
    pushPull(e, [...e.faces.values()][0]!, 1000);
    const front = faceWhere(e, (f) => f.normal.y < -0.99);
    pushPull(e, front, 500);
    closedAndOutward(model);
    expect(e.faces.size).toBe(7); // a new side face at x = 2 m
    const trapezoid = ((1500 + 2000) / 2) * 1000;
    expect(report(model).volume).toBeCloseTo((trapezoid + 2000 * 500) * 1000, 0);
  });
});

describe('pushPull: cut through (rule 4b)', () => {
  it('opens a wall when a rectangle is pushed through its thickness', () => {
    const model = new Model();
    const { e, window } = wallWithWindow(model);
    expect(maxPushDistance(window, -1)).toBeCloseTo(200, 6);
    pushPull(e, window, -200);
    closedAndOutward(model);
    expect(report(model).volume).toBeCloseTo(4000 * 200 * 3000 - 1000 * 1500 * 200, 0);
    const walls = [...e.faces.values()].filter(
      (f) => Math.abs(Math.abs(f.normal.y) - 1) < 1e-6 && f.outer.some((v) => v.position.x === 0),
    );
    expect(walls).toHaveLength(2);
    for (const wall of walls) expect(wall.inner).toHaveLength(1);
  });

  it('makes a round opening with soft walls when a circle is pushed through', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 4000, 200);
    pushPull(e, [...e.faces.values()][0]!, 3000);
    const points = Array.from({ length: 24 }, (_, i) => {
      const t = (i / 24) * Math.PI * 2;
      return P(2000 + 500 * Math.cos(t), 0, 1500 + 500 * Math.sin(t));
    });
    addPolyline(e, points, {
      closed: true,
      curve: { kind: 'circle', center: P(2000, 0, 1500), normal: P(0, -1, 0), radius: 500 },
    });
    const disc = faceWhere(e, (f) => f.outer.length === 24 && f.inner.length === 0);
    pushPull(e, disc, -200);
    closedAndOutward(model);
    const tunnelEdges = [...e.edges.values()].filter(
      (edge) =>
        Math.abs(edge.start.position.y - edge.end.position.y) > 100 &&
        edge.start.position.distanceTo(P(2000, edge.start.position.y, 1500)) < 501,
    );
    expect(tunnelEdges).toHaveLength(24);
    expect(tunnelEdges.every((edge) => edge.soft)).toBe(true);
  });

  it('undoes a cut-through in one step', () => {
    const model = new Model();
    const { e, window } = wallWithWindow(model);
    const before = snapshot(e);
    const history = new History(model);
    history.run('Push/Pull', (entities) => void pushPull(entities, entities.faces.get(window.id)!, -200));
    history.undo();
    expect(sorted(snapshot(e))).toEqual(sorted(before));
  });

  it('opens a pocket when its floor is pushed on through the bottom', () => {
    // The model from the report: a box, its top offset inward, the island pushed part-way, then the
    // pocket's floor (which slides along its walls) pushed on to the bottom.
    const model = new Model();
    const e = model.root;
    draw(e, P(-10.102, 35.269), P(1185.465, 35.269), P(1185.465, 1124.789), P(-10.102, 1124.789), P(-10.102, 35.269));
    pushPull(e, [...e.faces.values()][0]!, 321.703);
    offset(e, { kind: 'face', face: faceWhere(e, isTop(321.703)) }, -182.261);
    const island = faceWhere(e, (f) => isTop(321.703)(f) && f.inner.length === 0);
    pushPull(e, island, -180.167);
    const floor = faceWhere(e, isTop(141.536));
    expect(maxPushDistance(floor, -1)).toBeCloseTo(141.536, 6);
    pushPull(e, floor, -maxPushDistance(floor, -1));

    closedAndOutward(model);
    expect([...e.faces.values()].filter((f) => f.normal.z > 0.99 && f.inner.length === 0)).toHaveLength(0);
    const bottom = faceWhere(e, (f) => f.normal.z < -0.99);
    expect(bottom.inner).toHaveLength(1);
    const hole = (1003.204 - 172.159) * (942.527 - 217.53);
    expect(report(model).volume).toBeCloseTo((1195.567 * 1089.52 - hole) * 321.703, -3);
  });

  it('opens a notch on the edge of a box when its floor is pushed on through the bottom', () => {
    const model = new Model();
    const e = box(model);
    draw(e, P(300, 0, 1000), P(300, 400, 1000), P(700, 400, 1000), P(700, 0, 1000));
    const notch = faceWhere(e, (f) => isTop(1000)(f) && f.outer.every((v) => v.position.y <= 400));
    pushPull(e, notch, -500);
    const floor = faceWhere(e, isTop(500));
    pushPull(e, floor, -maxPushDistance(floor, -1));

    closedAndOutward(model);
    expect(report(model).volume).toBeCloseTo(1e9 - 400 * 400 * 1000, 0);
    expect(
      [...e.faces.values()].filter((f) => Math.abs(f.normal.z) > 0.99 && f.outer.every((v) => v.position.z === 0)),
    ).toHaveLength(1);
  });

  it('opens a notch on the corner of a box when its floor is pushed on through the bottom', () => {
    const model = new Model();
    const e = box(model);
    draw(e, P(700, 0, 1000), P(700, 400, 1000), P(1000, 400, 1000));
    const notch = faceWhere(e, (f) => isTop(1000)(f) && f.outer.every((v) => v.position.y <= 400));
    pushPull(e, notch, -500);
    const floor = faceWhere(e, isTop(500));
    pushPull(e, floor, -maxPushDistance(floor, -1));

    closedAndOutward(model);
    expect(report(model).volume).toBeCloseTo(1e9 - 300 * 400 * 1000, 0);
    // The walls the notch ran along are left with no spur, and no edge is there twice.
    expect(
      [...e.faces.values()].filter((f) => new Set(f.loops().flat()).size !== f.loops().flat().length),
    ).toHaveLength(0);
    const pairs = [...e.edges.values()].map((edge) => [edge.start.id, edge.end.id].sort((a, b) => a - b).join('-'));
    expect(new Set(pairs).size).toBe(pairs.length);
    expect([...e.vertices.values()].some((v) => v.position.distanceTo(P(1000, 0, 0)) < 1e-6)).toBe(false);
    expect([...e.vertices.values()].every((v) => v.edges.size >= 3)).toBe(true);
  });

  describe.each([
    ['corner', 700, 1000, 0, 400, 300 * 400],
    ['edge', 300, 700, 0, 400, 400 * 400],
  ])('a rectangle drawn on the %s of a box and pushed through in one go', (_name, x0, x1, y0, y1, area) => {
    it.each([
      ['top', 1000, -1],
      ['bottom', 0, 1],
    ])('from the %s leaves an open notch', (_side, z, sign) => {
      const model = new Model();
      const e = box(model);
      draw(e, P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z), P(x0, y0, z));
      const cut = faceWhere(
        e,
        (f) =>
          f.inner.length === 0 &&
          f.outer.length === 4 &&
          Math.abs(f.normal.z) > 0.99 &&
          f.outer.every((v) => v.position.z === z && v.position.x >= x0 && v.position.x <= x1 && v.position.y <= y1),
      );
      expect(maxPushDistance(cut, -1)).toBeCloseTo(1000, 6);
      pushPull(e, cut, -1000 * Math.abs(sign));

      closedAndOutward(model);
      expect(report(model).volume).toBeCloseTo(1e9 - area * 1000, 0);
      // No face is left over where the notch is open, none runs along an edge and back, no edge is there twice.
      expect(
        [...e.faces.values()].filter((f) =>
          f.outer.every((v) => v.position.x >= x0 && v.position.y <= y1 && v.position.z === (z ? 0 : 1000)),
        ),
      ).toHaveLength(0);
      expect(
        [...e.faces.values()].filter((f) => new Set(f.loops().flat()).size !== f.loops().flat().length),
      ).toHaveLength(0);
      const pairs = [...e.edges.values()].map((edge) => [edge.start.id, edge.end.id].sort((p, q) => p - q).join('-'));
      expect(new Set(pairs).size).toBe(pairs.length);
    });
  });

  it('does not limit pushes away from the solid', () => {
    const model = new Model();
    const { window } = wallWithWindow(model);
    expect(maxPushDistance(window, 1)).toBe(Infinity);
  });
});

/** The signed volume a container's faces enclose: positive when they are closed and face outward. */
function volumeOf(e: Entities): number {
  let sum = 0;
  for (const face of e.faces.values()) {
    const p: number[] = [];
    triangulate(face, p, []);
    for (let i = 0; i + 8 < p.length; i += 9) {
      const a = new Vector3(p[i], p[i + 1], p[i + 2]);
      const b = new Vector3(p[i + 3], p[i + 4], p[i + 5]);
      const c = new Vector3(p[i + 6], p[i + 7], p[i + 8]);
      sum += a.dot(b.cross(c)) / 6;
    }
  }
  return sum;
}

/** Every edge of the container has exactly two faces. */
function everyEdgeTwice(e: Entities): boolean {
  return [...e.edges.values()].every((edge) => edge.faces.size === 2);
}

function bounds(e: Entities): { min: Vector3; max: Vector3 } {
  const ps = [...e.vertices.values()].map((v) => v.position);
  return {
    min: new Vector3(Math.min(...ps.map((p) => p.x)), Math.min(...ps.map((p) => p.y)), Math.min(...ps.map((p) => p.z))),
    max: new Vector3(Math.max(...ps.map((p) => p.x)), Math.max(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.z))),
  };
}

/** A 1 m by 1 m plank 18 mm thick on the ground, with a 400 mm square drawn in the middle of its top. */
function plankWithSquare(model: Model): { e: Entities; square: Face } {
  const e = box(model, 18);
  draw(e, P(300, 300, 18), P(700, 300, 18), P(700, 700, 18), P(300, 700, 18), P(300, 300, 18));
  const square = faceWhere(e, (f) => isTop(18)(f) && f.inner.length === 0 && f.outer.every((v) => v.position.x >= 300));
  return { e, square };
}

describe('pushPull: past the far face', () => {
  it('cuts the opening and makes the rest a block in a new group, under the opening', () => {
    const model = new Model();
    const { e, square } = plankWithSquare(model);
    pushPull(e, square, -30);

    expect(e.groups.size).toBe(1);
    expect(everyEdgeTwice(e)).toBe(true);
    expect(volumeOf(e)).toBeCloseTo(1000 * 1000 * 18 - 400 * 400 * 18, 0);
    expect(faceWhere(e, (f) => f.normal.z < -0.99).inner).toHaveLength(1);
    const block = [...e.groups.values()][0]!.entities;
    expect(block.faces.size).toBe(6);
    expect(everyEdgeTwice(block)).toBe(true);
    expect(volumeOf(block)).toBeCloseTo(400 * 400 * 12, 0);
    const { min, max } = bounds(block);
    expect(min.toArray()).toEqual([300, 300, -12]);
    expect(max.toArray()).toEqual([700, 700, 0]);
    // Each container is closed on its own. Merged into one mesh, as an export does, the block's top
    // edges lie on the opening's: two solids touching along an edge, as any touching parts are.
    expect(report(model)).toMatchObject({ openEdges: 0, inverted: false, inconsistentEdges: 4 });
  });

  it('makes no group when the push stops exactly at the far face', () => {
    const model = new Model();
    const { e, square } = plankWithSquare(model);
    pushPull(e, square, -18);
    expect(e.groups.size).toBe(0);
    expect(volumeOf(e)).toBeCloseTo(1000 * 1000 * 18 - 400 * 400 * 18, 0);
  });

  it('makes a cylinder with soft sides from a circle pushed past a wall', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 4000, 200);
    pushPull(e, [...e.faces.values()][0]!, 3000);
    const points = Array.from({ length: 24 }, (_, i) => {
      const t = (i / 24) * Math.PI * 2;
      return P(2000 + 500 * Math.cos(t), 0, 1500 + 500 * Math.sin(t));
    });
    addPolyline(e, points, {
      closed: true,
      curve: { kind: 'circle', center: P(2000, 0, 1500), normal: P(0, -1, 0), radius: 500 },
    });
    pushPull(
      e,
      faceWhere(e, (f) => f.outer.length === 24 && f.inner.length === 0),
      -500,
    );

    expect(everyEdgeTwice(e)).toBe(true);
    const block = [...e.groups.values()][0]!.entities;
    expect(everyEdgeTwice(block)).toBe(true);
    expect(volumeOf(block)).toBeGreaterThan(0);
    const { min, max } = bounds(block);
    expect(min.y).toBeCloseTo(200, 6);
    expect(max.y).toBeCloseTo(500, 6);
    const sides = [...block.edges.values()].filter((edge) => Math.abs(edge.start.position.y - edge.end.position.y) > 1);
    expect(sides).toHaveLength(24);
    expect(sides.every((edge) => edge.soft)).toBe(true);
  });

  it('makes a tube from a face with a hole', () => {
    const model = new Model();
    const { e } = plankWithSquare(model);
    draw(e, P(450, 450, 18), P(550, 450, 18), P(550, 550, 18), P(450, 550, 18), P(450, 450, 18));
    const ring = faceWhere(e, (f) => isTop(18)(f) && f.inner.length === 1 && f.outer.every((v) => v.position.x >= 300));
    pushPull(e, ring, -30);

    const block = [...e.groups.values()][0]!.entities;
    expect(block.faces.size).toBe(10);
    expect(everyEdgeTwice(block)).toBe(true);
    expect(volumeOf(block)).toBeCloseTo((400 * 400 - 100 * 100) * 12, 0);
  });

  it('keeps the starting face with "new starting face" and still makes the block', () => {
    const model = new Model();
    const { e, square } = plankWithSquare(model);
    pushPull(e, square, -30, { keepOriginal: true });
    expect(e.faces.has(square.id)).toBe(true);
    const block = [...e.groups.values()][0]!.entities;
    expect(volumeOf(block)).toBeCloseTo(400 * 400 * 12, 0);
  });

  it('undoes the opening and the block in one step, and redoes them', () => {
    const model = new Model();
    const { e, square } = plankWithSquare(model);
    const before = snapshot(e);
    const history = new History(model);
    history.run('Push/Pull', (entities) => void pushPull(entities, entities.faces.get(square.id)!, -30));
    const after = snapshot(e);
    const blockAfter = snapshot([...e.groups.values()][0]!.entities);
    history.undo();
    expect(sorted(snapshot(e))).toEqual(sorted(before));
    expect(e.groups.size).toBe(0);
    history.redo();
    expect(sorted(snapshot(e))).toEqual(sorted(after));
    expect(sorted(snapshot([...e.groups.values()][0]!.entities))).toEqual(sorted(blockAfter));
  });

  it('shares no vertex between the block and the body', () => {
    const model = new Model();
    const { e, square } = plankWithSquare(model);
    pushPull(e, square, -30);
    const block = [...e.groups.values()][0]!.entities;
    const body = new Set(e.vertices.values());
    expect([...block.vertices.values()].some((v) => body.has(v))).toBe(false);
  });
});

describe('pushPull: zero thickness (rule 4c)', () => {
  it('pushes a raised step back down into the single face it stood on', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 3000);
    rect(e, 1000, 1000, 1000);
    const step = faceWhere(
      e,
      (f) => f.inner.length === 0 && f.outer.every((v) => v.position.x >= 1000 && v.position.x <= 2000),
    );
    pushPull(e, step, 300);
    pushPull(e, faceWhere(e, isTop(300)), -300);
    expect(e.faces.size).toBe(1);
    const [ground] = [...e.faces.values()];
    expect(ground!.inner).toHaveLength(0);
    expect(ground!.outer).toHaveLength(4);
    expect(e.edges.size).toBe(4);
  });

  it('pushes the top of a box down to its base, leaving the base rectangle', () => {
    const model = new Model();
    const e = box(model);
    const top = faceWhere(e, isTop(1000));
    expect(maxPushDistance(top, -1)).toBeCloseTo(1000, 6);
    pushPull(e, top, -1000);
    expect(e.faces.size).toBe(1);
    expect(e.edges.size).toBe(4);
    expect([...e.faces.values()][0]!.normal.z).toBeGreaterThan(0.99);
  });
});

describe('pushPull: stickiness and curves', () => {
  it('reuses an existing edge where the cap lands on it', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 1000);
    draw(e, P(0, 0, 1000), P(1000, 0, 1000)); // a loose line where one cap edge goes
    const sheet = faceWhere(e, () => true);
    pushPull(e, sheet, 1000);
    expect(e.faces.size).toBe(6);
    expect(e.edges.size).toBe(12);
    expect(e.vertices.size).toBe(8);
    closedAndOutward(model);
  });

  it('pushes a circle into a cylinder with soft sides and a round cap', () => {
    const model = new Model();
    const e = model.root;
    const points = Array.from({ length: 24 }, (_, i) => {
      const t = (i / 24) * Math.PI * 2;
      return P(500 * Math.cos(t), 500 * Math.sin(t));
    });
    addPolyline(e, points, {
      closed: true,
      curve: { kind: 'circle', center: P(0, 0), normal: P(0, 0, 1), radius: 500 },
    });
    pushPull(e, [...e.faces.values()][0]!, 1000);
    expect(e.faces.size).toBe(26);
    closedAndOutward(model);
    const vertical = [...e.edges.values()].filter((edge) => Math.abs(edge.start.position.z - edge.end.position.z) > 1);
    expect(vertical).toHaveLength(24);
    expect(vertical.every((edge) => edge.soft)).toBe(true);
    const capEdges = [...e.edges.values()].filter(
      (edge) => edge.start.position.z === 1000 && edge.end.position.z === 1000,
    );
    expect(new Set(capEdges.map((edge) => edge.curveId)).size).toBe(1);
    expect(capEdges[0]!.curveId).toBeDefined();
  });
});
