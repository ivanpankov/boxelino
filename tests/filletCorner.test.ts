import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { eraseEdges, eraseFaces } from '../src/core/ops/erase';
import { applyCorner, planCorner } from '../src/core/ops/filletCorner';
import { box, P, polygon, snapshotOf } from './filletHelpers';

function vertexAt(e: Entities, p: ReturnType<typeof P>) {
  const v = [...e.vertices.values()].find((x) => x.position.distanceTo(p) < 1e-6);
  if (!v) throw new Error(`no vertex at ${p.toArray()}`);
  return v;
}

function round(e: Entities, p: ReturnType<typeof P>, radius: number, segments = 8) {
  const v = vertexAt(e, p);
  const face = [...[...v.edges][0]!.faces][0]!;
  const out = planCorner(e, face, v, radius, segments);
  if (!out.ok) throw new Error(out.reason);
  return applyCorner(e, out.plan);
}

const rectangle = (model: Model, w = 1000, h = 600) => {
  polygon(model.root, [P(0, 0), P(w, 0), P(w, h), P(0, h)]);
  return model.root;
};

describe('fillet: the corner of a flat face', () => {
  it('rounds the four corners of a rectangle: four arcs of 100 mm and sides 200 mm shorter', () => {
    const model = new Model();
    const e = rectangle(model);
    for (const p of [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)]) round(e, p, 100);
    expect(e.faces.size).toBe(1);
    const arcs = [...e.curves.values()];
    expect(arcs).toHaveLength(4);
    for (const c of arcs) {
      expect(c.kind).toBe('arc');
      expect(c.radius).toBe(100);
      expect([...e.edges.values()].filter((x) => x.curveId === c.id)).toHaveLength(8);
    }
    const straight = [...e.edges.values()]
      .filter((x) => !x.curveId)
      .map((x) => x.length())
      .sort((a, b) => a - b);
    expect(straight[0]).toBeCloseTo(400, 6);
    expect(straight[3]).toBeCloseTo(800, 6);
    // Each arc point is one radius from its centre.
    for (const c of arcs) {
      for (const x of [...e.edges.values()].filter((y) => y.curveId === c.id)) {
        expect(x.start.position.distanceTo(c.center)).toBeCloseTo(100, 6);
      }
    }
    expect([...e.faces.values()][0]!.outer).toHaveLength(4 * 9);
  });

  it('selects and erases an arc as one curve', () => {
    const model = new Model();
    const e = rectangle(model);
    round(e, P(0, 0), 100);
    const arc = [...e.edges.values()].filter((x) => x.curveId);
    expect(arc).toHaveLength(8);
    eraseEdges(e, arc);
    expect(e.curves.size).toBe(0);
    expect(e.faces.size).toBe(0);
  });

  it('is a chamfer with one segment, and not a curve', () => {
    const model = new Model();
    const e = rectangle(model);
    round(e, P(0, 0), 100, 1);
    expect(e.curves.size).toBe(0);
    expect([...e.edges.values()]).toHaveLength(5);
    expect([...e.faces.values()][0]!.outer).toHaveLength(5);
  });

  it('rounds the inside corner of an L the other way, and the corner of a hole', () => {
    const model = new Model();
    const e = model.root;
    polygon(e, [P(0, 0), P(2000, 0), P(2000, 1000), P(1000, 1000), P(1000, 2000), P(0, 2000)]);
    const before = [...e.faces.values()][0]!.outer.length;
    round(e, P(1000, 1000), 100);
    const face = [...e.faces.values()][0]!;
    expect(face.outer).toHaveLength(before - 1 + 9);
    // The arc bulges into the face: its centre is outside, towards (1100, 1100).
    const arc = [...e.curves.values()][0]!;
    expect(arc.center.distanceTo(P(1100, 1100))).toBeLessThan(1e-6);

    const m2 = new Model();
    const h = m2.root;
    polygon(h, [P(0, 0), P(2000, 0), P(2000, 2000), P(0, 2000)]);
    polygon(h, [P(500, 500), P(1500, 500), P(1500, 1500), P(500, 1500)]);
    // The inner square is a face of its own: erase it to leave a hole.
    eraseFaces(h, [[...h.faces.values()].find((f) => f.inner.length === 0)!]);
    expect([...h.faces.values()].find((f) => f.inner.length === 1)).toBeDefined();
    round(h, P(500, 500), 100);
    const after = [...h.faces.values()].find((f) => f.inner.length === 1)!;
    expect(after.inner[0]).toHaveLength(4 - 1 + 9);
    const c = [...h.curves.values()][0]!;
    // The hole's corner is rounded towards the inside of the hole.
    expect(c.center.distanceTo(P(600, 600))).toBeLessThan(1e-6);
  });

  it('refuses the corner of a box with nothing changed, and reduces a radius that is too large', () => {
    const model = new Model();
    const b = box(model);
    const v = vertexAt(b, P(0, 0, 1000));
    const face = [...b.faces.values()].find((f) => f.outer.includes(v))!;
    const before = snapshotOf(b);
    const out = planCorner(b, face, v, 50);
    expect(out.ok).toBe(false);
    expect(out.ok ? '' : out.reason).toMatch(/Round an edge/);
    expect(snapshotOf(b)).toBe(before);

    const m2 = new Model();
    const e = rectangle(m2, 1000, 100);
    const big = planCorner(e, [...e.faces.values()][0]!, vertexAt(e, P(0, 0)), 400);
    expect(big.ok).toBe(true);
    if (big.ok) {
      expect(big.plan.radius).toBeLessThan(400);
      expect(big.plan.requested).toBe(400);
    }
    expect(planCorner(e, [...e.faces.values()][0]!, vertexAt(e, P(0, 0)), 0).ok).toBe(false);
  });
});
