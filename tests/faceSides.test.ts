import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { Model } from '../src/core/Model';
import { addPolyline } from '../src/core/ops/addPolyline';
import { setEdgeFlags } from '../src/core/ops/edgeFlags';
import { faceSides } from '../src/core/ops/faceSides';
import { applyCorner, planCorner } from '../src/core/ops/filletCorner';
import { pushPull } from '../src/core/ops/pushPull';
import { box, draw, edgeAt, facesWhere, fillet, P, polygon } from './filletHelpers';

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);

/** The lengths of a face's straight sides, shortest first. */
function sideLengths(e: Entities, face: Face): number[] {
  return sorted(faceSides(e, face).sides.map((s) => s.edges.reduce((sum, edge) => sum + edge.length(), 0)));
}

/** The number of edges in each rounded corner of a face. */
function cornerSizes(e: Entities, face: Face): number[] {
  return faceSides(e, face).corners.map((c) => c.edges.length);
}

const fourSided = (e: Entities, face: Face) => faceSides(e, face).fourSided;

/** The flat face with the given normal. */
function facing(e: Entities, x: number, y: number, z: number): Face {
  const found = facesWhere(e, (f) => f.normal.distanceTo(P(x, y, z)) < 1e-6);
  expect(found).toHaveLength(1);
  return found[0]!;
}

const topFace = (e: Entities) => facing(e, 0, 0, 1);
const ends = (e: Entities) => [facing(e, -1, 0, 0), facing(e, 1, 0, 0)];

/** The top edges of a 1 m box: the two along x, and the one along y at x = 0. */
const front = (e: Entities) => edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000));
const back = (e: Entities) => edgeAt(e, P(0, 1000, 1000), P(1000, 1000, 1000));
const left = (e: Entities) => edgeAt(e, P(0, 0, 1000), P(0, 1000, 1000));
const uprights = (e: Entities) =>
  [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)].map((p) => edgeAt(e, p, P(p.x, p.y, 1000)));

function circle(e: Entities, radius: number, segments: number): Face {
  const points = Array.from({ length: segments }, (_, i) => {
    const a = (i * 2 * Math.PI) / segments;
    return P(radius * Math.cos(a), radius * Math.sin(a));
  });
  const curve = { kind: 'circle' as const, center: P(0, 0), normal: P(0, 0, 1), radius };
  addPolyline(e, points, { closed: true, curve });
  return [...e.faces.values()][0]!;
}

/** A 1 m × 0.6 m rectangle with its four corners rounded. */
function roundedRectangle(e: Entities, radius: number, segments: number): Face {
  polygon(e, [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)]);
  for (const p of [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)]) {
    const vertex = [...e.vertices.values()].find((v) => v.position.distanceTo(p) < 1e-6)!;
    const face = [...e.faces.values()][0]!;
    const out = planCorner(e, face, vertex, radius, segments);
    if (!out.ok) throw new Error(out.reason);
    applyCorner(e, out.plan);
  }
  return [...e.faces.values()][0]!;
}

describe('face sides: straight sides', () => {
  it('finds the four sides of a rectangle, in order', () => {
    const e = new Model().root;
    polygon(e, [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)]);
    const face = [...e.faces.values()][0]!;
    const { fourSided, sides, corners } = faceSides(e, face);
    expect(fourSided).toBe(true);
    expect(corners).toEqual([]);
    expect(sides).toHaveLength(4);
    // Each side ends where the next one starts, and opposite sides are two apart.
    sides.forEach((s, i) => expect(s.vertices.at(-1)).toBe(sides[(i + 1) % 4]!.vertices[0]));
    const lengths = sides.map((s) => s.edges[0]!.length());
    expect(lengths[0]).toBeCloseTo(lengths[2]!, 6);
    expect(lengths[1]).toBeCloseTo(lengths[3]!, 6);
  });

  it('does not count points along a side as corners', () => {
    const e = new Model().root;
    polygon(e, [P(0, 0), P(300, 0), P(700, 0), P(1000, 0), P(1000, 600), P(500, 600), P(0, 600)]);
    const face = [...e.faces.values()][0]!;
    expect(face.outer).toHaveLength(7);
    const { fourSided, sides } = faceSides(e, face);
    expect(fourSided).toBe(true);
    expect(sorted(sides.map((s) => s.edges.length))).toEqual([1, 1, 2, 3]);
    for (const s of sides) expect(s.vertices).toHaveLength(s.edges.length + 1);
    expect(sideLengths(e, face).map(Math.round)).toEqual([600, 600, 1000, 1000]);
  });

  it('is not four-sided for an L', () => {
    const e = new Model().root;
    polygon(e, [P(0, 0), P(2000, 0), P(2000, 1000), P(1000, 1000), P(1000, 2000), P(0, 2000)]);
    const { fourSided, sides, corners } = faceSides(e, [...e.faces.values()][0]!);
    expect(fourSided).toBe(false);
    expect(sides).toHaveLength(6);
    expect(corners).toEqual([]);
  });

  it('is not four-sided with a hole', () => {
    const e = new Model().root;
    polygon(e, [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)]);
    polygon(e, [P(300, 300), P(700, 300), P(700, 700), P(300, 700)]);
    const holed = facesWhere(e, (f) => f.inner.length === 1)[0]!;
    const { fourSided, sides } = faceSides(e, holed);
    expect(fourSided).toBe(false);
    expect(sides).toHaveLength(4);
  });

  it('has four sides along a cylinder and none of four at its ends', () => {
    const e = new Model().root;
    pushPull(e, circle(e, 500, 24), 1000);
    const ends = facesWhere(e, (f) => Math.abs(f.normal.z) > 0.9);
    const around = facesWhere(e, (f) => Math.abs(f.normal.z) < 0.1);
    expect(ends).toHaveLength(2);
    expect(around).toHaveLength(24);
    for (const f of around) expect(fourSided(e, f)).toBe(true);
    for (const f of ends) {
      expect(fourSided(e, f)).toBe(false);
      expect(faceSides(e, f).corners).toEqual([]);
    }
  });
});

describe('face sides: rounded corners', () => {
  it.each([1, 3, 8])('is four-sided at the ends of one rounded edge, %i segments', (segments) => {
    const e = box(new Model());
    fillet(e, [front(e)], 100, segments);
    for (const f of ends(e)) {
      expect(fourSided(e, f)).toBe(true);
      expect(cornerSizes(e, f)).toEqual([segments]);
      expect(sideLengths(e, f).map(Math.round)).toEqual([900, 900, 1000, 1000]);
    }
    for (const f of e.faces.values()) expect(fourSided(e, f), `face ${f.id}`).toBe(true);
  });

  it.each([1, 3, 8])('keeps the flat top between two opposite rounded edges a side, %i segments', (segments) => {
    const e = box(new Model());
    fillet(e, [front(e), back(e)], 100, segments);
    for (const f of ends(e)) {
      expect(fourSided(e, f)).toBe(true);
      expect(cornerSizes(e, f)).toEqual([segments, segments]);
      expect(sideLengths(e, f).map(Math.round)).toEqual([800, 900, 900, 1000]);
    }
    for (const f of e.faces.values()) expect(fourSided(e, f), `face ${f.id}`).toBe(true);
  });

  it('keeps it a side between wide bevels too, where it is the shorter', () => {
    const e = box(new Model());
    fillet(e, [front(e), back(e)], 450, 1);
    for (const f of ends(e)) {
      expect(fourSided(e, f)).toBe(true);
      expect(sideLengths(e, f).map(Math.round)).toEqual([100, 550, 550, 1000]);
    }
  });

  it.each([1, 3, 8])('is four-sided everywhere with two rounded edges that mitre, %i segments', (segments) => {
    const e = box(new Model());
    fillet(e, [front(e), left(e)], 100, segments);
    for (const f of e.faces.values()) expect(fourSided(e, f), `face ${f.id}`).toBe(true);
  });

  it.each([1, 8])('is four-sided everywhere with all four top edges rounded, %i segments', (segments) => {
    const e = box(new Model());
    const right = edgeAt(e, P(1000, 0, 1000), P(1000, 1000, 1000));
    fillet(e, [front(e), back(e), left(e), right], 100, segments);
    for (const f of e.faces.values()) expect(fourSided(e, f), `face ${f.id}`).toBe(true);
  });

  it.each([1, 8])('takes the top of a box with rounded upright edges as four-sided, %i segments', (segments) => {
    const e = box(new Model());
    fillet(e, uprights(e), 100, segments);
    for (const f of [topFace(e), facing(e, 0, 0, -1)]) {
      expect(fourSided(e, f)).toBe(true);
      expect(cornerSizes(e, f)).toEqual([segments, segments, segments, segments]);
      expect(sideLengths(e, f).map(Math.round)).toEqual([800, 800, 800, 800]);
    }
    for (const f of e.faces.values()) expect(fourSided(e, f), `face ${f.id}`).toBe(true);
  });

  it('rounds off a rectangle with four rounded corners, flat and as a plate', () => {
    const e = new Model().root;
    const face = roundedRectangle(e, 100, 8);
    expect(fourSided(e, face)).toBe(true);
    expect(cornerSizes(e, face)).toEqual([8, 8, 8, 8]);
    expect(sideLengths(e, face).map(Math.round)).toEqual([400, 400, 800, 800]);

    pushPull(e, face, 50);
    for (const f of facesWhere(e, (x) => Math.abs(x.normal.z) > 0.9)) {
      expect(fourSided(e, f)).toBe(true);
      expect(cornerSizes(e, f)).toEqual([8, 8, 8, 8]);
    }
  });

  it('is four-sided on a box whose edges were softened by hand', () => {
    const e = box(new Model());
    setEdgeFlags(e, e.edges.values(), { soft: true });
    for (const f of e.faces.values()) {
      expect(fourSided(e, f)).toBe(true);
      expect(faceSides(e, f).corners).toEqual([]);
    }
  });

  it('is not four-sided at a half-round end', () => {
    const e = new Model().root;
    // A rectangle 1 m wide whose top is a half circle.
    const arc = Array.from({ length: 13 }, (_, i) => {
      const a = (i * Math.PI) / 12;
      return P(500 + 500 * Math.cos(a), 600 + 500 * Math.sin(a));
    });
    const curve = { kind: 'arc' as const, center: P(500, 600), normal: P(0, 0, 1), radius: 500 };
    addPolyline(e, arc, { closed: false, curve });
    draw(e, P(0, 600), P(0, 0), P(1000, 0), P(1000, 600));
    expect(e.faces.size).toBe(1);
    const face = [...e.faces.values()][0]!;
    const { fourSided, sides, corners } = faceSides(e, face);
    expect(fourSided).toBe(false);
    expect(sides).toHaveLength(3);
    expect(corners.map((c) => c.edges.length)).toEqual([12]);
  });

  it('is not four-sided at the end of a hexagonal prism, whose upright edges are soft', () => {
    const e = new Model().root;
    const corners = Array.from({ length: 6 }, (_, i) =>
      P(500 * Math.cos((i * Math.PI) / 3), 500 * Math.sin((i * Math.PI) / 3)),
    );
    const curve = { kind: 'polygon' as const, center: P(0, 0), normal: P(0, 0, 1), radius: 500 };
    addPolyline(e, corners, { closed: true, curve });
    pushPull(e, [...e.faces.values()][0]!, 1000);
    for (const f of facesWhere(e, (x) => Math.abs(x.normal.z) > 0.9)) {
      expect(fourSided(e, f)).toBe(false);
      expect(faceSides(e, f).corners).toEqual([]);
    }
  });
});
