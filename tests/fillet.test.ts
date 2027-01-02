import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { setEdgeFlags } from '../src/core/ops/edgeFlags';
import { eraseEdges } from '../src/core/ops/erase';
import { planFillet } from '../src/core/ops/fillet';
import { makeGroup } from '../src/core/ops/group';
import { pushPull } from '../src/core/ops/pushPull';
import { smoothNormal } from '../src/core/ops/smooth';
import {
  box,
  draw,
  edgeAt,
  expectSolid,
  expectTwoFaces,
  facesWhere,
  fillet,
  P,
  plan,
  polygon,
  report,
  snapshotOf,
} from './filletHelpers';
import { analyzeMesh, buildMesh, visitsForModel } from '../src/io/meshExport';
import { World } from './helpers';

describe('fillet: one edge of a box', () => {
  it('rounds a top edge: top narrower, side lower, 8 strips, closed, volume matches', () => {
    const model = new Model();
    const e = box(model);
    const edge = edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000));
    const result = fillet(e, [edge], 100);
    expect(result.faces.filter((f) => f.normal.z < 0.99 && f.normal.z > -0.99 && f.normal.y < 0)).toBeDefined();
    expectTwoFaces(e);
    // Top: now 900 wide in y (from y = 100 to 1000); side y = 0 now 900 high.
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    const ys = top.outer.map((v) => v.position.y);
    expect(Math.min(...ys)).toBeCloseTo(100, 6);
    const front = facesWhere(e, (f) => f.normal.y < -0.999)[0]!;
    expect(Math.max(...front.outer.map((v) => v.position.z))).toBeCloseTo(900, 6);
    // 6 original faces + 8 strips.
    expect(e.faces.size).toBe(14);
    const removed = (1 - Math.PI / 4) * 100 * 100 * 1000;
    expectSolid(model, 1e9 - removed, 1e-3);
  });

  it('is a chamfer with one segment: one flat face 100 by 100', () => {
    const model = new Model();
    const e = box(model);
    fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100, 1);
    expect(e.faces.size).toBe(7);
    const chamfer = facesWhere(e, (f) => f.normal.y < -0.5 && f.normal.z > 0.5)[0]!;
    expect(chamfer.outer).toHaveLength(4);
    const lens = chamfer.outer
      .map((v, i) => v.position.distanceTo(chamfer.outer[(i + 1) % 4]!.position))
      .sort((a, b) => a - b);
    expect(lens[0]).toBeCloseTo(100 * Math.SQRT2, 6);
    expect(lens[3]).toBeCloseTo(1000, 6);
    expectSolid(model, 1e9 - 0.5 * 100 * 100 * 1000);
  });
});

const hexagon = (r: number) =>
  Array.from({ length: 6 }, (_, i) => P(r * Math.cos((i * Math.PI) / 3), r * Math.sin((i * Math.PI) / 3)));

function prism(model: Model, base: ReturnType<typeof hexagon>, h: number) {
  const e = model.root;
  polygon(e, base);
  pushPull(e, [...e.faces.values()][0]!, h);
  return e;
}

describe('fillet: runs, angles and inside edges', () => {
  it('rounds a top edge split by a line across the top, from either half', () => {
    for (const half of [0, 1]) {
      const model = new Model();
      const e = box(model);
      addEdge(e, P(500, 0, 1000), P(500, 1000, 1000));
      expect(facesWhere(e, (f) => f.normal.z > 0.999)).toHaveLength(2);
      const edge =
        half === 0 ? edgeAt(e, P(0, 0, 1000), P(500, 0, 1000)) : edgeAt(e, P(500, 0, 1000), P(1000, 0, 1000));
      const result = fillet(e, [edge], 100);
      expect(facesWhere(e, (f) => f.normal.z > 0.999)).toHaveLength(2);
      // The strip is continuous: 8 quads for each of the two halves.
      expect(result.faces.filter((f) => f.outer.length === 4 && f.normal.y < -0.01 && f.normal.z > 0.01)).toHaveLength(
        16,
      );
      expectTwoFaces(e);
      expectSolid(model, 1e9 - (1 - Math.PI / 4) * 1e4 * 1000, 1e-3);
    }
  });

  it('rounds the inside edge of an L: a concave arc of radius r, and the solid grows', () => {
    const model = new Model();
    const e = prism(model, [P(0, 0), P(2000, 0), P(2000, 1000), P(1000, 1000), P(1000, 2000), P(0, 2000)], 500);
    expectSolid(model, 3e6 * 500);
    const edge = edgeAt(e, P(1000, 1000, 0), P(1000, 1000, 500));
    const p = plan(e, [edge], 50);
    const strip = p.faces.filter((f) => f.strip);
    expect(strip).toHaveLength(8);
    const arc = new Set(strip.flatMap((f) => f.outer).filter((id) => Math.abs(p.nodes[id]!.pos.z - 500) < 1e-9));
    // Ball centre: out from the corner into the void, r√2 along the bisector.
    const centre = P(1000 + 50, 1000 + 50, 500);
    for (const id of arc) expect(p.nodes[id]!.pos.distanceTo(centre)).toBeCloseTo(50, 6);
    expect(arc.size).toBe(9);
    fillet(e, [edge], 50);
    expectTwoFaces(e);
    expectSolid(model, 3e6 * 500 + (1 - Math.PI / 4) * 2500 * 500, 1e-3);
  });

  it.each([
    [120, 0],
    [60, 1],
  ])('rounds a %i° vertical edge: tangent to both faces, closed, volume shrinks', (angle, which) => {
    const model = new Model();
    const base = angle === 120 ? hexagon(1000) : [P(0, 0), P(2000, 0), P(1000, 1000 * Math.sqrt(3))];
    const e = prism(model, base, 500);
    const before = report0(model);
    const edge = [...e.edges.values()].find(
      (x) => Math.abs(x.start.position.z - x.end.position.z) > 1 && x.start.position.x === base[which]!.x,
    )!;
    const p = plan(e, [edge], 100);
    const t = 100 / Math.tan((angle * Math.PI) / 360);
    const strip = p.faces.filter((f) => f.strip);
    expect(strip).toHaveLength(8);
    // The arc's end points lie t from the edge along each face.
    const top = new Set(strip.flatMap((f) => f.outer).filter((id) => Math.abs(p.nodes[id]!.pos.z - 500) < 1e-9));
    const corner = edge.start.position.clone().setZ(500);
    const dists = [...top].map((id) => p.nodes[id]!.pos.distanceTo(corner)).sort((a, b) => a - b);
    expect(dists[dists.length - 1]).toBeCloseTo(t, 6);
    fillet(e, [edge], 100);
    expectTwoFaces(e);
    expect(report0(model)).toBeLessThan(before);
    expectSolid(model);
  });
});

function report0(model: Model): number {
  return report(model).volume;
}

describe('fillet: several edges and corners', () => {
  it('rounds the four top edges of a box with mitres: a 800 mm square top, closed', () => {
    const model = new Model();
    const e = box(model);
    const edges = [
      edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000)),
      edgeAt(e, P(1000, 0, 1000), P(1000, 1000, 1000)),
      edgeAt(e, P(1000, 1000, 1000), P(0, 1000, 1000)),
      edgeAt(e, P(0, 1000, 1000), P(0, 0, 1000)),
    ];
    fillet(e, edges, 100);
    expectTwoFaces(e);
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    const xs = top.outer.map((v) => v.position.x);
    const ys = top.outer.map((v) => v.position.y);
    const bounds = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    bounds.forEach((b, i) => expect(b).toBeCloseTo([100, 900, 100, 900][i]!, 6));
    expect(top.outer).toHaveLength(4);
    // Vertical edges are untouched.
    expect(edgeAt(e, P(0, 0, 0), P(0, 0, 900))).toBeDefined();
    // Volume: the integral of the drop over the top, min distance to a side.
    let removed = 0;
    const steps = 4000;
    for (let i = 0; i < steps; i++) {
      const delta = ((i + 0.5) * 100) / steps;
      const drop = 100 - Math.sqrt(100 * 100 - (100 - delta) ** 2);
      removed += drop * 4 * (1000 - 2 * delta) * (100 / steps);
    }
    expectSolid(model, 1e9 - removed, 1e-3);
  });

  it('rounds the six top edges of a hexagonal prism: the top is the inset hexagon', () => {
    const model = new Model();
    const e = prism(model, hexagon(1000), 500);
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    const edges = top.outer.map((v, i) => e.edgeBetween(v, top.outer[(i + 1) % 6]!)!);
    fillet(e, edges, 50);
    expectTwoFaces(e);
    const inset = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    const apothem = 1000 * Math.cos(Math.PI / 6) - 50;
    for (const v of inset.outer)
      expect(Math.hypot(v.position.x, v.position.y)).toBeCloseTo(apothem / Math.cos(Math.PI / 6), 6);
    expectSolid(model);
  });

  it('rounds the four vertical edges of a plate: a rounded rectangle outline', () => {
    const model = new Model();
    const e = box(model, 1000, 600, 20);
    const edges = [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)].map((p) => edgeAt(e, p, p.clone().setZ(20)));
    fillet(e, edges, 100);
    expectTwoFaces(e);
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    expect(top.outer).toHaveLength(4 * 9);
    expectSolid(model, 1000 * 600 * 20 - 4 * (1 - Math.PI / 4) * 1e4 * 20, 2e-3);
  });

  it('refuses the three edges of one corner, with nothing changed', () => {
    const model = new Model();
    const e = box(model);
    const before = snapshotOf(e);
    const v = P(0, 0, 1000);
    const edges = [...e.vertices.values()].find((x) => x.position.equals(v))!.edges;
    const out = planFillet(e, [...edges], 100);
    expect(out).toMatchObject({ ok: false });
    expect(out.ok ? '' : out.reason).toMatch(/fewer/);
    expect(snapshotOf(e)).toBe(before);
  });

  it('refuses 90° and 120° edges at one corner, and a slanted prism', () => {
    const model = new Model();
    const e = prism(model, hexagon(1000), 500);
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    const topEdge = e.edgeBetween(top.outer[0]!, top.outer[1]!)!;
    const vertical = [...top.outer[0]!.edges].find(
      (x) => x !== topEdge && Math.abs(x.start.position.z - x.end.position.z) > 1,
    )!;
    const out = planFillet(e, [topEdge, vertical], 50);
    expect(out.ok).toBe(false);
    expect(out.ok ? '' : out.reason).toMatch(/different angles/);

    const m2 = new Model();
    const b = box(m2);
    for (const v of [...b.vertices.values()].filter((x) => x.position.z === 1000))
      b.moveVertex(v, v.position.clone().add(P(300, 0, 0)));
    const left = edgeAt(b, P(300, 0, 1000), P(300, 1000, 1000));
    const front = edgeAt(b, P(300, 0, 1000), P(1300, 0, 1000));
    const slanted = planFillet(b, [left, front], 50);
    expect(slanted.ok).toBe(false);
  });
});

describe('fillet: refusals change nothing', () => {
  const reasonOf = (e: Parameters<typeof planFillet>[0], edges: Parameters<typeof planFillet>[1], r = 50) => {
    const out = planFillet(e, edges, r);
    return out.ok ? null : out.reason;
  };

  it('refuses an edge with one face or with three', () => {
    const model = new Model();
    const e = model.root;
    polygon(e, [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)]);
    const sheet = edgeAt(e, P(0, 0), P(1000, 0));
    expect(reasonOf(e, [sheet])).toMatch(/exactly two faces/);
    polygon(e, [P(0, 0), P(1000, 0), P(1000, 0, 500), P(0, 0, 500)]);
    polygon(e, [P(0, 0), P(1000, 0), P(1000, -500, 500), P(0, -500, 500)]);
    expect(sheet.faces.size).toBe(3);
    const before = snapshotOf(e);
    expect(reasonOf(e, [sheet])).toMatch(/exactly two faces/);
    expect(snapshotOf(e)).toBe(before);
  });

  it('refuses two coplanar faces, a soft edge, an edge of a circle and a face that is not flat', () => {
    const model = new Model();
    const e = box(model);
    addEdge(e, P(500, 0, 1000), P(500, 1000, 1000));
    expect(reasonOf(e, [edgeAt(e, P(500, 0, 1000), P(500, 1000, 1000))])).toMatch(/one plane/);

    const soft = edgeAt(e, P(0, 0, 0), P(0, 0, 1000));
    e.setEdgeFlags(soft, true, false);
    expect(reasonOf(e, [soft])).toMatch(/Soft/);

    const m2 = new Model();
    const disc = m2.root;
    const pts = Array.from({ length: 24 }, (_, i) =>
      P(500 * Math.cos((i * Math.PI) / 12), 500 * Math.sin((i * Math.PI) / 12)),
    );
    addPolyline(disc, pts, {
      closed: true,
      curve: { kind: 'circle', center: P(0, 0), normal: P(0, 0, 1), radius: 500 },
    });
    pushPull(disc, [...disc.faces.values()][0]!, 300);
    const rim = [...disc.edges.values()].find((x) => x.curveId && x.start.position.z === 300)!;
    expect(reasonOf(disc, [rim])).toMatch(/circles and arcs/);

    const m3 = new Model();
    const b = box(m3);
    const corner = [...b.vertices.values()].find((v) => v.position.equals(P(1000, 1000, 1000)))!;
    b.moveVertex(corner, P(1000, 1000, 1100));
    expect(reasonOf(b, [edgeAt(b, P(0, 0, 1000), P(1000, 0, 1000))])).toMatch(/not flat/);
  });

  it('refuses an open end, more than three faces at an end and a radius of zero', () => {
    const model = new Model();
    const e = model.root;
    polygon(e, [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)]);
    polygon(e, [P(0, 0), P(1000, 0), P(1000, 0, 500), P(0, 0, 500)]);
    expect(reasonOf(e, [edgeAt(e, P(0, 0), P(1000, 0))])).toMatch(/no other face/);

    const m2 = new Model();
    const b = box(m2);
    addEdge(b, P(0, 0, 1000), P(1000, 1000, 1000));
    expect(reasonOf(b, [edgeAt(b, P(0, 0, 0), P(0, 0, 1000))])).toMatch(/More than three faces/);

    const m3 = new Model();
    const c = box(m3);
    expect(reasonOf(c, [edgeAt(c, P(0, 0, 0), P(0, 0, 1000))], 0)).toMatch(/above zero/);
    expect(reasonOf(c, [edgeAt(c, P(0, 0, 0), P(0, 0, 1000))], -5)).toMatch(/above zero/);
  });

  it('applies nothing when one edge of the selection is refused', () => {
    const model = new Model();
    const e = box(model);
    const soft = edgeAt(e, P(0, 0, 0), P(0, 0, 1000));
    e.setEdgeFlags(soft, true, false);
    const before = snapshotOf(e);
    const out = planFillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000)), soft], 50);
    expect(out.ok).toBe(false);
    expect(snapshotOf(e)).toBe(before);
  });
});

describe('fillet: lines across a rounded edge', () => {
  /** The edges lying in the plane x = 300: a line there, over whatever it crosses. */
  const line = (e: Entities) =>
    [...e.edges.values()].filter((x) => [x.start, x.end].every((v) => Math.abs(v.position.x - 300) < 1e-6));
  /** The edges of that line over the rounding of the front top edge. */
  const across = (e: Entities) =>
    line(e).filter((x) => [x.start, x.end].every((v) => v.position.z >= 900 - 1e-6 && v.position.y <= 100 + 1e-6));

  const onTop = (e: Entities) => draw(e, P(300, 0, 1000), P(300, 1000, 1000));
  const onFront = (e: Entities) => draw(e, P(300, 0, 0), P(300, 0, 1000));

  /** A box with the given lines drawn on it, its front top edge then rounded. */
  function roundedWith(lines: ((e: Entities) => void)[], segments = 8): Model {
    const model = new Model();
    const e = box(model);
    for (const l of lines) l(e);
    const half = [...e.edges.values()].find((x) =>
      [x.start, x.end].every((v) => v.position.y === 0 && v.position.z === 1000),
    )!;
    fillet(e, [half], 100, segments);
    expectTwoFaces(e);
    expectSolid(model);
    return model;
  }

  it.each([1, 8])('stays visible over the strips, %i segments', (segments) => {
    const e = roundedWith([onTop, onFront], segments).root;
    expect(across(e)).toHaveLength(segments);
    for (const x of across(e)) expect(x.visible).toBe(true);
    // The top, the strips and the front: drawn from end to end.
    expect(line(e).filter((x) => x.visible)).toHaveLength(segments + 2);
  });

  it('leaves the shading of the strips as it is', () => {
    const e = roundedWith([onTop, onFront]).root;
    for (const edge of across(e)) {
      const [a, b] = [...edge.faces];
      for (const v of [edge.start, edge.end]) {
        expect(smoothNormal(a!, v).distanceTo(smoothNormal(b!, v))).toBeLessThan(1e-9);
      }
    }
  });

  it.each([
    ['the top', onTop],
    ['the front', onFront],
  ])('ends where it did with a line on %s only', (_, draws) => {
    const e = roundedWith([draws]).root;
    const over = across(e);
    expect(over).toHaveLength(8);
    for (const x of over) expect([x.soft, x.visible]).toEqual([true, false]);
  });

  it('stays soft when one of the two lines is not drawn', () => {
    const e = roundedWith([
      onTop,
      onFront,
      (x) => setEdgeFlags(x, [edgeAt(x, P(300, 0, 1000), P(300, 1000, 1000))], { hidden: true }),
    ]).root;
    for (const x of across(e)) expect(x.visible).toBe(false);
  });

  it('can be erased afterwards, giving back the faces', () => {
    const model = roundedWith([onTop, onFront]);
    const e = model.root;
    const volume = report(model).volume;
    eraseEdges(e, line(e));
    expect(e.faces.size).toBe(14);
    expectSolid(model, volume);
  });

  it('stays visible across mitred and inside edges', () => {
    const model = new Model();
    const e = box(model);
    onTop(e);
    onFront(e);
    const top = [...e.edges.values()].filter((x) =>
      [x.start, x.end].every((v) => v.position.z === 1000 && (v.position.y === 0 || v.position.x === 0)),
    );
    fillet(e, top, 100);
    expectSolid(model);
    const strips = line(e).filter((x) =>
      [x.start, x.end].every((v) => v.position.z >= 900 - 1e-6 && v.position.y <= 100 + 1e-6),
    );
    expect(strips).toHaveLength(8);
    for (const x of strips) expect(x.visible).toBe(true);

    const other = new Model();
    const l = other.root;
    polygon(l, [P(0, 0), P(2000, 0), P(2000, 1000), P(1000, 1000), P(1000, 2000), P(0, 2000)]);
    pushPull(l, [...l.faces.values()][0]!, 1000);
    draw(l, P(2000, 1000, 500), P(1000, 1000, 500), P(1000, 2000, 500));
    const inside = [...l.edges.values()].filter((x) =>
      [x.start, x.end].every((v) => v.position.x === 1000 && v.position.y === 1000),
    );
    expect(inside).toHaveLength(2);
    fillet(l, [inside[0]!], 100);
    expectSolid(other);
    const level = [...l.edges.values()].filter(
      (x) => [x.start, x.end].every((v) => v.position.z === 500) && x.length() < 50,
    );
    expect(level).toHaveLength(8);
    for (const x of level) expect(x.visible).toBe(true);
  });
});

describe('fillet: flags, seams and materials', () => {
  it('softens the strip, hides the seams and leaves the arcs on the end faces visible', () => {
    const model = new Model();
    const e = box(model);
    fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100);
    const isStrip = (f: { outer: unknown[]; normal: { y: number; z: number } }) =>
      f.outer.length === 4 && f.normal.y < -0.01 && f.normal.z > 0.01;
    let soft = 0;
    let seams = 0;
    let arcs = 0;
    for (const edge of e.edges.values()) {
      const faces = [...edge.faces];
      const strips = faces.filter(isStrip).length;
      if (strips === 2) {
        expect(edge.soft).toBe(true);
        soft++;
      } else if (strips === 1 && faces.some((f) => f.normal.z > 0.999 || f.normal.y < -0.999)) {
        expect(edge.hidden).toBe(true);
        expect(edge.visible).toBe(false);
        seams++;
      } else if (strips === 1) {
        expect(edge.visible).toBe(true);
        arcs++;
      }
    }
    expect([soft, seams, arcs]).toEqual([7, 2, 16]);
  });

  it('gives the half of the strip nearer each face that face’s material', () => {
    const model = new Model();
    const e = box(model);
    const red = e.addMaterial('Red', '#ff0000');
    const blue = e.addMaterial('Blue', '#0000ff');
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    const front = facesWhere(e, (f) => f.normal.y < -0.999)[0]!;
    e.setFaceMaterials(top, red.id, blue.id);
    e.setFaceMaterials(front, blue.id, red.id);
    const result = fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100);
    const strip = result.faces.filter((f) => f.outer.length === 4 && f.normal.y < -0.01 && f.normal.z > 0.01);
    const nearTop = strip.filter((f) => f.normal.z > -f.normal.y);
    const nearSide = strip.filter((f) => f.normal.z < -f.normal.y);
    expect([nearTop.length, nearSide.length]).toEqual([4, 4]);
    for (const f of nearTop) expect([f.frontMaterial, f.backMaterial]).toEqual([red.id, blue.id]);
    for (const f of nearSide) expect([f.frontMaterial, f.backMaterial]).toEqual([blue.id, red.id]);
    // The cut faces keep their own.
    expect(facesWhere(e, (f) => f.normal.z > 0.999)[0]!.frontMaterial).toBe(red.id);
  });

  it('dissolves the polygon curve of a rounded polygon edge', () => {
    const model = new Model();
    const e = model.root;
    addPolyline(e, hexagon(1000), {
      closed: true,
      curve: { kind: 'polygon', center: P(0, 0), normal: P(0, 0, 1), radius: 1000 },
    });
    pushPull(e, [...e.faces.values()][0]!, 500);
    expect(e.curves.size).toBeGreaterThan(0);
    const top = facesWhere(e, (f) => f.normal.z > 0.999)[0]!;
    const edge = e.edgeBetween(top.outer[0]!, top.outer[1]!)!;
    fillet(e, [edge], 50);
    expectTwoFaces(e);
    expect([...e.edges.values()].some((x) => x.curveId && !e.curves.has(x.curveId))).toBe(false);
  });
});

describe('fillet: the radius limit', () => {
  it('reduces a radius the plate cannot take to just under its thickness', () => {
    const model = new Model();
    const e = box(model, 1000, 1000, 50);
    const edge = edgeAt(e, P(0, 0, 50), P(1000, 0, 50));
    const p = plan(e, [edge], 200);
    expect(p.requested).toBe(200);
    expect(p.radius).toBeLessThan(50);
    expect(p.radius).toBeGreaterThan(48);
    fillet(e, [edge], 200);
    expectTwoFaces(e);
    expectSolid(model);
  });

  it('stops where cuts from opposite sides of a face meet', () => {
    const model = new Model();
    const e = box(model, 1000, 100, 500);
    const edges = [edgeAt(e, P(0, 0, 500), P(1000, 0, 500)), edgeAt(e, P(0, 100, 500), P(1000, 100, 500))];
    const p = plan(e, edges, 80);
    expect(p.radius).toBeLessThan(50);
    expect(p.radius).toBeGreaterThan(48);
    fillet(e, edges, 80);
    expectSolid(model);
  });

  it('refuses a radius where nothing fits', () => {
    const model = new Model();
    const e = box(model, 1000, 1000, 1);
    const out = planFillet(e, [edgeAt(e, P(0, 0, 1), P(1000, 0, 1))], 50);
    expect(out.ok).toBe(false);
  });
});

describe('fillet: picking', () => {
  it('does not pick the hidden seams or the soft strip edges, but does pick visible edges', () => {
    const w = new World('top');
    let seam = P(0, 0);
    w.history.run('Box', (e) => {
      polygon(e, [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)]);
      pushPull(e, [...e.faces.values()][0]!, 1000);
      fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100);
      seam = P(500, 100, 1000);
    });
    const edgesOnly = { vertices: false, edges: true, faces: false };
    const at = (p: ReturnType<typeof P>) => w.px(p);
    const seamPick = w.picker.pick(at(seam).x, at(seam).y, 3, edgesOnly);
    expect(seamPick.kind).toBe('none');
    const other = at(P(500, 1000, 1000));
    expect(w.picker.pick(other.x, other.y, 3, edgesOnly).kind).toBe('edge');
  });
});

describe('fillet: the solid in a group', () => {
  it('keeps the rings of strip edges from becoming faces inside the solid when it is grouped or copied', () => {
    const model = new Model();
    const e = box(model, 1800, 900, 40);
    const top = [...e.edges.values()].filter((x) => x.start.position.z === 40 && x.end.position.z === 40);
    fillet(e, top, 15);
    const faces = e.faces.size;
    const group = makeGroup(e, e.edges.values(), e.faces.values())!;
    expect(group.entities.faces.size).toBe(faces);
    const mesh = buildMesh(visitsForModel(model), model.registry.materials);
    expect(analyzeMesh(mesh).closed).toBe(true);
  });
});
