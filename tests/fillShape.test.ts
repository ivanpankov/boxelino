import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addPolyline } from '../src/core/ops/addPolyline';
import { pushPull } from '../src/core/ops/pushPull';
import { LineTool } from '../src/tools/LineTool';
import { RectangleTool } from '../src/tools/RectangleTool';
import { box, draw, expectSolid, P, polygon } from './filletHelpers';
import { World } from './helpers';

const TOP = [P(0, 0, 1000), P(1000, 0, 1000), P(1000, 1000, 1000), P(0, 1000, 1000)];
const topFaces = (e: Entities) => [...e.faces.values()].filter((f) => f.outer.every((v) => v.position.z === 1000));

/** A 1 m box without its top face: all the edges are there. */
function openBox(model: Model): Entities {
  const e = box(model);
  e.removeFace(topFaces(e)[0]!);
  expect(e.faces.size).toBe(5);
  return e;
}

const rectangle = (e: Entities, points = TOP) => addPolyline(e, points, { closed: true });

/** A 1 m square with a 400 mm window in the middle, all in one plane. */
const OUTER = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
const WINDOW = [P(300, 300), P(700, 300), P(700, 700), P(300, 700)];
function frame(): Entities {
  const e = new Model().root;
  polygon(e, OUTER);
  polygon(e, WINDOW);
  return e;
}
const faceAt = (e: Entities, corners: number, holes: number) =>
  [...e.faces.values()].filter((f) => f.outer.length === corners && f.inner.length === holes);

describe('a closed shape drawn over existing edges', () => {
  it('closes an open box', () => {
    const model = new Model();
    const e = openBox(model);
    const edges = e.edges.size;
    expect(rectangle(e).faces).toHaveLength(1);
    expect([e.faces.size, e.edges.size]).toEqual([6, edges]);
    expect(topFaces(e)[0]!.normal.z).toBeCloseTo(1);
    expectSolid(model, 1e9);
  });

  it('includes the points part-way along a side', () => {
    const model = new Model();
    const e = openBox(model);
    draw(e, P(500, 0, 1000), P(500, 0, 400)); // splits a rim edge
    expect(rectangle(e).faces).toHaveLength(1);
    expect(topFaces(e)[0]!.outer).toHaveLength(5);
  });

  it('gives each side of a line across the opening its face', () => {
    const e = openBox(new Model());
    draw(e, TOP[0]!, TOP[2]!);
    for (const f of topFaces(e)) e.removeFace(f);
    expect(rectangle(e).faces).toHaveLength(2);
    expect(e.faces.size).toBe(7);
  });

  it('works on a circle', () => {
    const e = new Model().root;
    const points = Array.from({ length: 24 }, (_, i) => {
      const a = (i * Math.PI) / 12;
      return P(500 * Math.cos(a), 500 * Math.sin(a));
    });
    rectangle(e, points);
    pushPull(e, [...e.faces.values()][0]!, 300);
    const lid = points.map((p) => P(p.x, p.y, 300));
    e.removeFace([...e.faces.values()].find((f) => f.outer.every((v) => v.position.z === 300))!);
    expect(rectangle(e, lid).faces).toHaveLength(1);
    expect(e.faces.size).toBe(26);
  });

  it('leaves a face that is there as it is', () => {
    const e = box(new Model());
    const before = [...e.faces.keys()].sort((a, b) => a - b);
    expect(rectangle(e).faces).toEqual([]);
    expect([...e.faces.keys()].sort((a, b) => a - b)).toEqual(before);
  });

  it('fills a window when drawn over its outline', () => {
    const e = frame();
    e.removeFace(faceAt(e, 4, 0)[0]!);
    expect(rectangle(e, WINDOW).faces).toHaveLength(1);
    expect(e.faces.size).toBe(2);
  });

  it('leaves the window open when drawn over the outline of the frame', () => {
    const e = frame();
    e.removeFace(faceAt(e, 4, 0)[0]!);
    expect(rectangle(e, OUTER).faces).toEqual([]);
    expect(e.faces.size).toBe(1);
  });

  it('makes nothing of a loop that is not flat', () => {
    const e = openBox(new Model());
    const bent = [TOP[0]!, TOP[1]!, TOP[2]!, P(1000, 1000, 0), P(0, 1000, 0), P(0, 0, 0)];
    expect(rectangle(e, bent).faces).toEqual([]);
    expect(e.faces.size).toBe(5);
  });

  it('makes nothing of a chain that is not closed', () => {
    const e = openBox(new Model());
    addPolyline(e, [...TOP, TOP[0]!], { closed: false });
    expect(e.faces.size).toBe(5);
  });
});

describe('the Rectangle tool from corner to corner', () => {
  // In this view the plane guessed for a first point on a corner is upright.
  it('closes an open box, the plane turning to hold both corners', () => {
    const w = new World('iso');
    const e = openBox(w.model);
    w.use(new RectangleTool());
    w.click(TOP[0]!);
    w.hoverAt(TOP[2]!);
    expect(w.tool!.vcbValue!()).toBe(`${w.units.format(1000)}, ${w.units.format(1000)}`);
    w.click(TOP[2]!);
    expect(e.faces.size).toBe(6);
    expectSolid(w.model, 1e9);
  });

  it('stays on the ground when it starts there, whatever corner it snaps to', () => {
    const w = new World('iso');
    const e = box(w.model);
    w.use(new RectangleTool());
    w.click(P(2000, 0));
    w.click(TOP[2]!);
    const ground = [...e.faces.values()].filter((f) => f.outer.every((v) => v.position.z === 0));
    expect(ground).toHaveLength(2);
  });
});

describe('the Line tool round an opening', () => {
  it('makes the face when the chain returns to its start, in one undo step', () => {
    const w = new World('top');
    const e = w.model.root;
    const corners = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
    w.draw(...corners, corners[0]!);
    e.removeFace([...e.faces.values()][0]!);
    w.use(new LineTool());
    for (const p of corners) w.click(p);
    expect(e.faces.size).toBe(0);
    w.click(corners[0]!);
    expect(e.faces.size).toBe(1);
    w.history.undo();
    expect(e.faces.size).toBe(0);
  });
});
