import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import { Entities } from '../src/core/Entities';
import { interiorPoint } from '../src/core/geometry';
import type { Face } from '../src/core/Face';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { autoFold } from '../src/core/ops/autoFold';
import { copyGeometry } from '../src/core/ops/copy';
import { insertGeometry } from '../src/core/ops/insertGeometry';
import { pushPull } from '../src/core/ops/pushPull';
import { refitPlane } from '../src/core/ops/refitPlane';
import { reverseFace } from '../src/core/ops/reverseFace';
import { transformVertices } from '../src/core/ops/transform';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function draw(e: Entities, ...pts: Vector3[]): void {
  for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
}

function square(e: Entities): Face {
  draw(e, P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
  return [...e.faces.values()][0]!;
}

describe('reverseFace', () => {
  it('flips the loops and negates the normal', () => {
    const e = new Entities();
    const f = square(e);
    const outerBefore = [...f.outer];
    const normalBefore = f.normal.clone();
    reverseFace(e, f);
    expect(f.outer).toEqual([...outerBefore].reverse());
    expect(f.normal.dot(normalBefore)).toBeCloseTo(-1, 6);
  });
});

describe('refitPlane', () => {
  it('recomputes the normal from the current vertex positions', () => {
    const e = new Entities();
    draw(e, P(0, 0, 0), P(1000, 0, 0), P(1000, 1000, 0), P(0, 1000, 0), P(0, 0, 0));
    const f = [...e.faces.values()][0]!;
    expect(f.normal.z).toBeCloseTo(1, 6);
    const corner = f.outer.find((v) => v.position.distanceTo(P(1000, 1000, 0)) < 1)!;

    // Tilt one corner up, as an op moving a vertex would, then re-fit.
    e.moveVertex(corner, P(1000, 1000, 500));
    refitPlane(e, f);
    expect(f.normal.length()).toBeCloseTo(1, 6);
    expect(f.normal.z).toBeGreaterThan(0.5);
    expect(f.normal.x).not.toBeCloseTo(0, 3);
  });

  it('leaves a degenerate (zero-area) face alone', () => {
    const e = new Entities();
    draw(e, P(0, 0, 0), P(1000, 0, 0), P(1000, 1000, 0), P(0, 1000, 0), P(0, 0, 0));
    const f = [...e.faces.values()][0]!;
    const before = f.normal.clone();
    const origin = f.outer.find((v) => v.position.distanceTo(P(0, 0, 0)) < 1)!.position.clone();
    // Collapse every corner onto one point: Newell's method gives (near) zero.
    for (const v of [...f.outer]) e.moveVertex(v, origin);
    refitPlane(e, f);
    expect(f.normal.equals(before)).toBe(true);
  });
});

describe('pushPull', () => {
  it('extrudes a free sheet into a box-like solid', () => {
    const e = new Entities();
    const f = square(e);
    pushPull(e, f, 1000);
    expect(e.faces.size).toBe(6);
    expect(e.edges.size).toBe(12);
  });

  it('extends the neighbour wall when the top face is pushed again', () => {
    const e = new Entities();
    const bottom = square(e);
    pushPull(e, bottom, 1000);
    const top = [...e.faces.values()].find(
      (face) => face.normal.z > 0.9 && face.outer.some((v) => v.position.z > 100),
    )!;
    pushPull(e, top, 1000);
    expect(e.faces.size).toBe(6);
    expect(e.edges.size).toBe(12);
  });
});

describe('transformVertices', () => {
  it('moves selected vertices and refits adjacent planar faces', () => {
    const e = new Entities();
    const face = square(e);
    const matrix = new Matrix4().makeTranslation(0, 0, 1000);
    const touched = transformVertices(e, face.outer, matrix);
    expect(touched).toEqual([]);
    expect(face.outer.every((v) => v.position.z > 0)).toBe(true);
    expect(face.normal.z).toBeGreaterThan(0.9);
  });

  it('reports and folds a face that becomes non-planar', () => {
    const e = new Entities();
    const face = square(e);
    const corner = face.outer[2]!;
    const nonPlanar = transformVertices(e, [corner], new Matrix4().makeTranslation(0, 0, 500));
    expect(nonPlanar).toContain(face);
    expect(autoFold(e, nonPlanar)).toHaveLength(2);
    expect(e.faces.size).toBe(2);
    expect([...e.edges.values()].filter((edge) => edge.soft && edge.hidden)).toHaveLength(1);
  });

  it('moves a box ridge into planar roof slopes and pentagonal gable walls', () => {
    const e = new Entities();
    const bottom = square(e);
    pushPull(e, bottom, 1000);
    addEdge(e, P(0, 500, 1000), P(1000, 500, 1000));
    const ridge = [...e.edges.values()].find(
      (edge) =>
        edge.start.position.y === 500 &&
        edge.end.position.y === 500 &&
        edge.start.position.z === 1000 &&
        edge.end.position.z === 1000,
    )!;

    const nonPlanar = transformVertices(e, [ridge.start, ridge.end], new Matrix4().makeTranslation(0, 0, 500));
    expect(autoFold(e, nonPlanar)).toEqual([]);
    expect(e.faces.size).toBe(7);
    expect([...e.faces.values()].filter((face) => face.outer.length === 5)).toHaveLength(2);
    for (const face of e.faces.values()) {
      const origin = face.outer[0]!.position;
      const distance = face.normal.dot(origin);
      expect(
        face
          .loops()
          .every((loop) => loop.every((vertex) => Math.abs(face.normal.dot(vertex.position) - distance) < 1e-3)),
      ).toBe(true);
    }
  });

  it('gives each folded triangle its own plane, facing out, when a box top is turned', () => {
    const e = new Entities();
    pushPull(e, square(e), 1000);
    const top = [...e.faces.values()].find((f) => f.normal.z > 0.5)!;
    const turn = new Matrix4()
      .makeTranslation(500, 500, 0)
      .multiply(new Matrix4().makeRotationZ(Math.PI / 4))
      .multiply(new Matrix4().makeTranslation(-500, -500, 0));
    const folded = autoFold(e, transformVertices(e, top.outer, turn));
    expect(folded).toHaveLength(8); // each twisted side, in two triangles
    const centre = P(500, 500, 500);
    for (const face of e.faces.values()) {
      const d = face.normal.dot(face.outer[0]!.position);
      // Every corner lies in the face's plane: the display and export draw it in that plane.
      for (const v of face.outer) expect(Math.abs(face.normal.dot(v.position) - d)).toBeLessThan(1e-6);
      // Counter-clockwise about the normal, which points out of the solid.
      const [a, b, c] = face.outer.map((v) => v.position);
      expect(b!.clone().sub(a!).cross(c!.clone().sub(a!)).dot(face.normal)).toBeGreaterThan(0);
      const middle = face.outer.reduce((sum, v) => sum.add(v.position), P(0, 0)).divideScalar(face.outer.length);
      expect(middle.sub(centre).dot(face.normal)).toBeGreaterThan(0);
    }
  });

  it('merges a moved vertex that lands on another vertex', () => {
    const e = new Entities();
    const face = square(e);
    const [a, b, c, d] = face.outer;
    transformVertices(
      e,
      [a!],
      new Matrix4().makeTranslation(b!.position.x - a!.position.x, b!.position.y - a!.position.y, 0),
    );
    expect(e.vertices.size).toBe(3);
    expect(e.edges.size).toBe(3);
    expect(e.faces.size).toBe(1);
    expect([...e.faces.values()][0]!.outer).toHaveLength(3);
    expect(e.vertices.has(d!.id)).toBe(true);
    expect(e.vertices.has(c!.id)).toBe(true);
  });

  it('transforms complete curve metadata and detaches curves under non-uniform scaling', () => {
    const e = new Entities();
    const { curve } = addPolyline(e, [P(0, 0), P(100, 0), P(100, 100), P(0, 100)], {
      closed: true,
      curve: { kind: 'polygon', center: P(50, 50), normal: P(0, 0, 1), radius: 100 },
    });
    const vertices = [...e.vertices.values()];

    transformVertices(e, vertices, new Matrix4().makeTranslation(200, 300, 0));
    expect(e.curves.get(curve!.id)!.center).toEqual(P(250, 350));

    transformVertices(e, vertices, new Matrix4().makeScale(2, 1, 1));
    expect(e.curves.has(curve!.id)).toBe(false);
    expect([...e.edges.values()].every((edge) => edge.curveId === undefined)).toBe(true);
  });

  it('copies a loose block and inserts it back into a new container', () => {
    const source = new Entities();
    const face = square(source);
    const copy = copyGeometry(source, [...source.edges.values()], [face], new Matrix4().makeTranslation(200, 0, 0));
    expect(copy.vertices.length).toBe(4);
    expect(copy.faces.length).toBe(1);

    const target = new Entities();
    insertGeometry(target, copy);
    expect(target.faces.size).toBe(1);
    expect(target.edges.size).toBe(4);
    expect([...target.faces.values()][0]!.outer.every((v) => v.position.x >= 200)).toBe(true);
  });

  it('scales copied curve metadata only when the transformed curve remains circular', () => {
    const source = new Entities();
    addPolyline(source, [P(0, 0), P(100, 0), P(100, 100), P(0, 100)], {
      closed: true,
      curve: { kind: 'polygon', center: P(50, 50), normal: P(0, 0, 1), radius: 100 },
    });
    const edges = [...source.edges.values()];
    const uniform = copyGeometry(source, edges, [], new Matrix4().makeScale(2, 2, 1));
    expect(uniform.curves[0]!.radius).toBeCloseTo(200);
    expect(uniform.edges.every((edge) => edge.curveId)).toBe(true);

    const nonUniform = copyGeometry(source, edges, [], new Matrix4().makeScale(2, 1, 1));
    expect(nonUniform.curves).toHaveLength(0);
    expect(nonUniform.edges.every((edge) => edge.curveId === undefined)).toBe(true);
  });

  it('inserts a touching copy with shared boundary edges and no duplicate faces', () => {
    const source = new Entities();
    const face = square(source);
    const copy = copyGeometry(source, [...source.edges.values()], [face], new Matrix4().makeTranslation(1000, 0, 0));
    const target = new Entities();
    insertGeometry(target, copyGeometry(source, [...source.edges.values()], [face], new Matrix4()));
    insertGeometry(target, copy);
    expect(target.edges.size).toBe(7);
    expect(target.faces.size).toBe(2);
  });
});

describe('interiorPoint', () => {
  it('stays off the outline when two corners are level but for rounding', () => {
    // A slanted quad in its own plane: both ends of its long sides differ by about 1e-14.
    const poly = [
      { x: 0, y: 0 },
      { x: 61.72605695288222, y: -2.6645352591003757e-15 },
      { x: 61.726056952882146, y: 18.75024093805401 },
      { x: -2.111941824396774, y: 18.750240938054006 },
    ];
    const { y } = interiorPoint(poly);
    expect(y).toBeGreaterThan(1);
    expect(y).toBeLessThan(17);
  });
});

describe('History.replaceLast', () => {
  it('undoes the last command and replaces it with one undo step', () => {
    const model = new Model();
    const history = new History(model);
    history.run('first', (e) => draw(e, P(0, 0), P(1000, 0)));
    expect(model.root.edges.size).toBe(1);

    const ok = history.replaceLast('second', (e) => draw(e, P(0, 0), P(2000, 0)));
    expect(ok).toBe(true);
    expect(model.root.edges.size).toBe(1);
    expect([...model.root.edges.values()][0]!.length()).toBe(2000);

    // One undo step: back to nothing, not back to the first edge.
    history.undo();
    expect(model.root.edges.size).toBe(0);
    expect(history.canUndo).toBe(false);
  });

  it('leaves the previous command in place when the replacement changes nothing', () => {
    const model = new Model();
    const history = new History(model);
    history.run('first', (e) => draw(e, P(0, 0), P(1000, 0)));
    const before = [...model.root.edges.values()][0]!.id;

    const ok = history.replaceLast('noop', () => {});
    expect(ok).toBe(false);
    expect(model.root.edges.size).toBe(1);
    expect(model.root.edges.has(before)).toBe(true);
    expect(history.undoLabel).toBe('first');
  });

  it('runs as a plain command when there is nothing to replace', () => {
    const model = new Model();
    const history = new History(model);
    const ok = history.replaceLast('only', (e) => draw(e, P(0, 0), P(1000, 0)));
    expect(ok).toBe(true);
    expect(model.root.edges.size).toBe(1);
  });
});
