import { describe, expect, it } from 'vitest';
import type { Edge } from '../src/core/Edge';
import type { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { Model } from '../src/core/Model';
import { addPolyline } from '../src/core/ops/addPolyline';
import { eraseEdges } from '../src/core/ops/erase';
import {
  applyLoopCut,
  LOOP_CUT_MESSAGES,
  planCuts,
  planLoopCut,
  walkLoop,
  type CutRequest,
  type LoopCutPlan,
} from '../src/core/ops/loopCut';
import { pushPull } from '../src/core/ops/pushPull';
import { curveEdges } from '../src/core/ops/query';
import {
  box,
  draw,
  edgeAt,
  expectSolid,
  expectTwoFaces,
  facesWhere,
  fillet,
  P,
  polygon,
  snapshotOf,
} from './filletHelpers';

function vertexAt(e: Entities, p: ReturnType<typeof P>) {
  const v = [...e.vertices.values()].find((x) => x.position.distanceTo(p) < 1e-6);
  if (!v) throw new Error(`no vertex at ${p.toArray()}`);
  return v;
}

/** The request for one cut `distance` from the end of the edge at `from`. */
const at = (e: Entities, distance: number, from: ReturnType<typeof P>): CutRequest => ({
  distance,
  from: vertexAt(e, from),
});

function planned(e: Entities, edge: Edge, request: CutRequest): LoopCutPlan {
  const out = planLoopCut(e, edge, request);
  if (!out.ok) throw new Error(out.reason);
  return out.plan;
}

function cut(e: Entities, edge: Edge, request: CutRequest): Edge[] {
  return applyLoopCut(e, planned(e, edge, request)).edges;
}

/** The reason a cut is refused, checking that nothing changed. */
function refusal(e: Entities, edge: Edge, request: CutRequest): string {
  const before = snapshotOf(e);
  const out = planLoopCut(e, edge, request);
  expect(snapshotOf(e)).toBe(before);
  expect(out.ok).toBe(false);
  return out.ok ? '' : out.reason;
}

/** The upright edge of a 1 m box (or of the solid) at x, y. */
const upright = (e: Entities, x = 0, y = 0, h = 1000) => edgeAt(e, P(x, y, 0), P(x, y, h));

/** Every point of the plan is at one of these heights. */
function heights(plan: LoopCutPlan): number[][] {
  return plan.cuts.map((c) => [
    ...new Set(c.segments.flatMap((s) => [s.from.z, s.to.z]).map((z) => Math.round(z * 1000) / 1000)),
  ]);
}

const lShape = (model: Model) => {
  const e = model.root;
  polygon(e, [P(0, 0), P(2000, 0), P(2000, 1000), P(1000, 1000), P(1000, 2000), P(0, 2000)]);
  pushPull(e, [...e.faces.values()][0]!, 1000);
  return e;
};

const circlePoints = (radius: number, segments: number, z = 0) =>
  Array.from({ length: segments }, (_, i) => {
    const a = (i * 2 * Math.PI) / segments;
    return P(radius * Math.cos(a), radius * Math.sin(a), z);
  });

function cylinder(model: Model, segments = 24, radius = 500, h = 1000): Entities {
  const e = model.root;
  const curve = { kind: 'circle' as const, center: P(0, 0), normal: P(0, 0, 1), radius };
  addPolyline(e, circlePoints(radius, segments), { closed: true, curve });
  pushPull(e, [...e.faces.values()][0]!, h);
  return e;
}

/** A solid whose 500 mm top sits in the middle over its 1 m base. */
function tapered(model: Model): Entities {
  const e = model.root;
  const base = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
  const top = [P(250, 250, 1000), P(750, 250, 1000), P(750, 750, 1000), P(250, 750, 1000)];
  polygon(e, base);
  polygon(e, top);
  for (let i = 0; i < 4; i++) draw(e, base[i]!, top[i]!);
  expect(e.faces.size).toBe(6);
  return e;
}

const frontFace = (e: Entities): Face => facesWhere(e, (f) => f.normal.y < -0.999)[0]!;

describe('loop cut: planning', () => {
  it('goes round a box and closes', () => {
    const e = box(new Model());
    const before = snapshotOf(e);
    const plan = planned(e, upright(e), at(e, 300, P(0, 0, 0)));
    expect(plan.moved).toBe(false);
    expect(plan.cuts).toHaveLength(1);
    expect(plan.cuts[0]!.closed).toBe(true);
    expect(plan.cuts[0]!.segments).toHaveLength(4);
    expect(new Set(plan.cuts[0]!.segments.map((s) => s.face)).size).toBe(4);
    expect(heights(plan)).toEqual([[300]]);
    expect(snapshotOf(e)).toBe(before);
  });

  it('measures a negative distance from the other end', () => {
    const e = box(new Model());
    expect(heights(planned(e, upright(e), at(e, -250, P(0, 0, 0))))).toEqual([[750]]);
    expect(heights(planned(e, upright(e), at(e, 250, P(0, 0, 1000))))).toEqual([[750]]);
    expect(heights(planned(e, upright(e), at(e, -250, P(0, 0, 1000))))).toEqual([[250]]);
  });

  it('goes all round an L-shaped solid from an upright edge', () => {
    const e = lShape(new Model());
    const plan = planned(e, upright(e), { cuts: 1 });
    expect(plan.cuts[0]!.segments).toHaveLength(6);
    expect(plan.cuts[0]!.closed).toBe(true);
    expect(heights(plan)).toEqual([[500]]);
  });

  it('stops at the six-sided top and bottom of an L-shaped solid from a level edge', () => {
    const e = lShape(new Model());
    const plan = planned(e, edgeAt(e, P(0, 0, 0), P(2000, 0, 0)), { cuts: 1 });
    expect(plan.cuts[0]!.segments).toHaveLength(1);
    expect(plan.cuts[0]!.closed).toBe(false);
  });

  it('goes round a cylinder from an upright edge, and one face along it from its rim', () => {
    const e = cylinder(new Model());
    const [a, b] = circlePoints(500, 24);
    const round = planned(e, upright(e, a!.x, a!.y), { cuts: 1 });
    expect(round.cuts[0]!.segments).toHaveLength(24);
    expect(round.cuts[0]!.closed).toBe(true);

    const along = planned(e, edgeAt(e, a!, b!), { cuts: 1 });
    expect(along.cuts[0]!.segments).toHaveLength(1);
    expect(along.cuts[0]!.closed).toBe(false);
    expect(along.cuts[0]!.circle).toBeUndefined();
  });

  it('keeps the proportion on a tapered solid', () => {
    const e = tapered(new Model());
    const plan = planned(e, edgeAt(e, P(0, 0, 0), P(1000, 0, 0)), { cuts: 1 });
    expect(plan.cuts[0]!.closed).toBe(true);
    expect(plan.cuts[0]!.segments).toHaveLength(4);
    // Through the middle of every side it reaches: up the front, over the top, down the back and under.
    for (const s of plan.cuts[0]!.segments) {
      expect(s.from.x).toBeCloseTo(500, 6);
      expect(s.to.x).toBeCloseTo(500, 6);
    }
  });

  it('splits an open sheet', () => {
    const e = new Model().root;
    polygon(e, [P(0, 0), P(1000, 0), P(1000, 600), P(0, 600)]);
    const edge = edgeAt(e, P(0, 0), P(1000, 0));
    const plan = planned(e, edge, { cuts: 1 });
    expect(plan.cuts[0]!.segments).toHaveLength(1);
    expect(plan.cuts[0]!.closed).toBe(false);
    cut(e, edge, { cuts: 1 });
    expect(e.faces.size).toBe(2);
    expect(e.edges.size).toBe(7);
  });

  it('stops at a side shared with two faces', () => {
    const e = box(new Model());
    draw(e, P(500, 0, 1000), P(500, 1000, 1000));
    // Up the front and under the bottom to the back, both stopping at the divided side of the top.
    const plan = planned(e, edgeAt(e, P(0, 0, 0), P(1000, 0, 0)), { cuts: 1 });
    expect(plan.cuts[0]!.segments).toHaveLength(3);
    expect(plan.cuts[0]!.closed).toBe(false);
  });

  it('still closes from one half of that side, where both ways end at the same point', () => {
    const e = box(new Model());
    draw(e, P(500, 0, 1000), P(500, 1000, 1000));
    const plan = planned(e, edgeAt(e, P(0, 0, 1000), P(500, 0, 1000)), at(e, 100, P(0, 0, 1000)));
    expect(plan.cuts[0]!.segments).toHaveLength(4);
    expect(plan.cuts[0]!.closed).toBe(true);
    cut(e, edgeAt(e, P(0, 0, 1000), P(500, 0, 1000)), at(e, 100, P(0, 0, 1000)));
    expectTwoFaces(e);
  });

  it('does not start on an edge with three faces, and stops at one', () => {
    const e = box(new Model());
    // A fin standing on the front top edge, in the plane of the front.
    draw(e, P(0, 0, 1000), P(0, 0, 1500), P(1000, 0, 1500), P(1000, 0, 1000));
    const shared = edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000));
    expect(shared.faces.size).toBe(3);
    expect(refusal(e, shared, { cuts: 1 })).toBe(LOOP_CUT_MESSAGES.manyFaces);

    // Up the front and under the bottom: both ways end at the shared edge, at the same point.
    const plan = planned(e, edgeAt(e, P(0, 0, 0), P(1000, 0, 0)), { cuts: 1 });
    expect(plan.cuts[0]!.segments).toHaveLength(4);
    expect(plan.cuts[0]!.closed).toBe(true);
    // Nothing goes on into the fin.
    expect(plan.cuts[0]!.segments.every((s) => Math.max(s.from.z, s.to.z) <= 1000)).toBe(true);
  });

  it('stops at a wall with a window and leaves the window alone', () => {
    const e = box(new Model());
    polygon(e, [P(300, 0, 300), P(700, 0, 300), P(700, 0, 700), P(300, 0, 700)]);
    const holed = facesWhere(e, (f) => f.inner.length === 1);
    expect(holed).toHaveLength(1);
    const plan = planned(e, upright(e, 0, 1000), { cuts: 1 });
    expect(plan.cuts[0]!.closed).toBe(false);
    expect(plan.cuts[0]!.segments).toHaveLength(3);
    expect(plan.cuts[0]!.segments.map((s) => s.face)).not.toContain(holed[0]);
  });

  it('leaves out a face the cut would run outside of', () => {
    const e = new Model().root;
    // A four-sided face with an inward corner: its middle line from the top side leaves it.
    polygon(e, [P(0, 0), P(500, 800), P(1000, 0), P(500, 1000)]);
    const plan = planLoopCut(e, edgeAt(e, P(0, 0), P(500, 800)), { cuts: 1 });
    expect(plan).toEqual({ ok: false, reason: LOOP_CUT_MESSAGES.outside });
  });

  it('goes the other way round a loop that stops partway', () => {
    const e = new Model().root;
    // A flat ring of three faces, one of them bent inwards: its middle line falls in the notch.
    const [d0, d1, d2, d3, inner, outer] = [
      P(0, 0),
      P(500, 800),
      P(1000, 0),
      P(500, 1000),
      P(600, 250),
      P(1600, -600),
    ] as const;
    draw(e, d0, d1, d2, d3, d0);
    draw(e, d2, inner, d1);
    draw(e, d3, outer, d0);
    draw(e, inner, outer);
    const spoke = edgeAt(e, inner, outer);
    const bent = [...edgeAt(e, d0, d1).faces].find((f) => f.vertexSet().has(vertexAt(e, d3)))!;
    const plan = planned(e, spoke, { cuts: 1 });
    expect(plan.cuts[0]!.closed).toBe(false);
    expect(plan.cuts[0]!.segments).toHaveLength(2);
    expect(plan.cuts[0]!.segments.map((x) => x.face)).not.toContain(bent);
  });

  it('says why it cannot cut, changing nothing', () => {
    const e = box(new Model());
    const edge = upright(e);
    expect(refusal(e, edge, at(e, 0, P(0, 0, 0)))).toBe(LOOP_CUT_MESSAGES.zero);
    expect(refusal(e, edge, at(e, 1000, P(0, 0, 0)))).toBe(LOOP_CUT_MESSAGES.long);
    expect(refusal(e, edge, at(e, 2000, P(0, 0, 0)))).toBe(LOOP_CUT_MESSAGES.long);
    expect(refusal(e, edge, at(e, -1000, P(0, 0, 0)))).toBe(LOOP_CUT_MESSAGES.long);
    for (const cuts of [0, 100, 2.5]) expect(refusal(e, edge, { cuts })).toBe(LOOP_CUT_MESSAGES.count);

    draw(e, P(0, 0, 2000), P(1000, 0, 2000));
    expect(refusal(e, edgeAt(e, P(0, 0, 2000), P(1000, 0, 2000)), { cuts: 1 })).toBe(LOOP_CUT_MESSAGES.noFace);

    const other = box(new Model());
    expect(refusal(e, upright(other), { cuts: 1 })).toBe(LOOP_CUT_MESSAGES.none);

    const l = new Model().root;
    polygon(l, [P(0, 0), P(2000, 0), P(2000, 1000), P(1000, 1000), P(1000, 2000), P(0, 2000)]);
    expect(refusal(l, edgeAt(l, P(0, 0), P(2000, 0)), { cuts: 1 })).toBe(LOOP_CUT_MESSAGES.sides);
  });
});

describe('loop cut: applying', () => {
  it('splits the four sides of a box and adds no face inside', () => {
    const model = new Model();
    const e = box(model);
    const edges = cut(e, upright(e), at(e, 300, P(0, 0, 0)));
    expect(e.faces.size).toBe(10);
    expect(edges).toHaveLength(4);
    for (const x of edges) {
      expect(x.visible).toBe(true);
      expect(x.curveId).toBeUndefined();
      expect([x.start.position.z, x.end.position.z]).toEqual([300, 300]);
    }
    expectTwoFaces(e);
    expectSolid(model, 1e9);
  });

  it.each([
    ['an L-shaped solid', lShape, 3e9],
    ['a cylinder', cylinder, (24 / 2) * 500 * 500 * Math.sin((2 * Math.PI) / 24) * 1000],
  ] as const)('keeps %s closed', (_, make, volume) => {
    const model = new Model();
    const e = make(model);
    const faces = e.faces.size;
    const edge = [...e.edges.values()].find((x) => x.start.position.x === x.end.position.x && x.length() === 1000)!;
    const edges = cut(e, edge, { cuts: 1 });
    expect(e.faces.size).toBe(faces + edges.length);
    expectTwoFaces(e);
    expectSolid(model, volume);
  });

  it('gives both parts of a face its materials, front and back', () => {
    const e = box(new Model());
    e.setFaceMaterials(frontFace(e), 'red', 'blue');
    cut(e, upright(e), { cuts: 1 });
    const front = facesWhere(e, (f) => f.normal.y < -0.999);
    expect(front).toHaveLength(2);
    for (const f of front) expect([f.frontMaterial, f.backMaterial]).toEqual(['red', 'blue']);
    for (const f of facesWhere(e, (x) => !front.includes(x))) {
      expect([f.frontMaterial, f.backMaterial]).toEqual([undefined, undefined]);
    }
  });

  /** The faces lying flat at half height. */
  const middle = (e: Entities) => facesWhere(e, (f) => f.outer.every((v) => v.position.z === 500));

  it('keeps a wall that was already inside', () => {
    const e = box(new Model());
    // Drawing a ring round the middle leaves a wall inside.
    polygon(e, [P(0, 0, 500), P(1000, 0, 500), P(1000, 1000, 500), P(0, 1000, 500)]);
    const wall = middle(e).map((f) => f.id);
    expect(wall).toHaveLength(1);
    cut(e, edgeAt(e, P(0, 0, 0), P(0, 0, 500)), at(e, 300, P(0, 0, 0)));
    expect(middle(e).map((f) => f.id)).toEqual(wall);
    expect(e.faces.size).toBe(15);
  });

  it('keeps a wall inside that lies in the plane of the cut', () => {
    const e = box(new Model());
    polygon(e, [P(200, 200, 500), P(800, 200, 500), P(800, 800, 500), P(200, 800, 500)]);
    const wall = middle(e)[0]!;
    e.setFaceMaterials(wall, 'red', undefined);
    cut(e, upright(e), { cuts: 1 });
    expect(middle(e).map((f) => [f.id, f.frontMaterial])).toEqual([[wall.id, 'red']]);
    expect(e.faces.size).toBe(11);
  });

  it('splits a loose line on a face it crosses', () => {
    const e = box(new Model());
    draw(e, P(500, 0, 200), P(500, 0, 800));
    cut(e, upright(e), { cuts: 1 });
    expect(edgeAt(e, P(500, 0, 200), P(500, 0, 500)).faces.size).toBe(0);
    expect(edgeAt(e, P(500, 0, 500), P(500, 0, 800)).faces.size).toBe(0);
    expect(e.faces.size).toBe(10);
  });

  it('goes round a flat frame and leaves its hole open', () => {
    const e = new Model().root;
    const outer = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
    const inner = [P(300, 300), P(700, 300), P(700, 700), P(300, 700)];
    polygon(e, outer);
    polygon(e, inner);
    for (let i = 0; i < 4; i++) draw(e, outer[i]!, inner[i]!);
    const window = [...e.faces.values()].find((f) => f.outer.every((v) => inner.some((p) => p.equals(v.position))))!;
    e.removeFace(window);
    expect(e.faces.size).toBe(4);
    expect(cut(e, edgeAt(e, outer[0]!, inner[0]!), { cuts: 1 })).toHaveLength(4);
    expect(e.faces.size).toBe(8);
  });

  it('gives the faces back when the loop is erased', () => {
    const model = new Model();
    const e = box(model);
    eraseEdges(e, cut(e, upright(e), { cuts: 1 }));
    expect([e.faces.size, e.edges.size, e.vertices.size]).toEqual([6, 12, 8]);
    expectSolid(model, 1e9);
  });
});

describe('loop cut: limits and several cuts', () => {
  it('stays a millimetre clear of the ends and moves a position that is nearer', () => {
    const e = box(new Model());
    const walked = walkLoop(e, upright(e));
    expect(walked.ok && [walked.walk.min, walked.walk.max]).toEqual([1, 999]);
    const low = planned(e, upright(e), at(e, 0.5, P(0, 0, 0)));
    expect([low.moved, low.cuts[0]!.at]).toEqual([true, 1]);
    const high = planned(e, upright(e), at(e, 999.5, P(0, 0, 0)));
    expect([high.moved, high.cuts[0]!.at]).toEqual([true, 999]);
    expect(planned(e, upright(e), at(e, 1, P(0, 0, 0))).moved).toBe(false);
  });

  it('places cuts on one walk', () => {
    const e = box(new Model());
    const walked = walkLoop(e, upright(e));
    if (!walked.ok) throw new Error(walked.reason);
    for (const distance of [100, 200]) {
      const out = planCuts(e, walked.walk, at(e, distance, P(0, 0, 0)));
      expect(out.ok && heights(out.plan)).toEqual([[distance]]);
    }
  });

  it('refuses when there is no room anywhere', () => {
    const e = box(new Model(), 1000, 1000, 1.5);
    expect(refusal(e, upright(e, 0, 0, 1.5), { cuts: 1 })).toBe(LOOP_CUT_MESSAGES.noRoom);
  });

  it('refuses even cuts that would run too near the ends', () => {
    const e = box(new Model(), 1000, 1000, 50);
    expect(refusal(e, upright(e, 0, 0, 50), { cuts: 50 })).toBe(LOOP_CUT_MESSAGES.crowded);
  });

  it('makes three even cuts', () => {
    const model = new Model();
    const e = box(model);
    const plan = planned(e, upright(e), { cuts: 3 });
    expect(heights(plan)).toEqual([[250], [500], [750]]);
    expect(plan.cuts.every((c) => c.closed)).toBe(true);
    expect(applyLoopCut(e, plan).edges).toHaveLength(12);
    expect(e.faces.size).toBe(18);
    expectSolid(model, 1e9);
  });

  it('makes 99 cuts', () => {
    const model = new Model();
    const e = box(model);
    cut(e, upright(e), { cuts: 99 });
    expect(e.faces.size).toBe(2 + 4 * 100);
    expectTwoFaces(e);
    expectSolid(model, 1e9);
  });

  // The largest ring the tool offers on a finely divided solid. Drawing it takes most of a minute and
  // starves the other tests, so it runs only on request: set LOOP_CUT_TIMING=1.
  it.runIf(process.env.LOOP_CUT_TIMING)(
    'makes 99 cuts around a 99-segment cylinder',
    () => {
      const model = new Model();
      const e = cylinder(model, 99);
      const edge = [...e.edges.values()].find((x) => x.soft && x.length() === 1000)!;
      const plan = planned(e, edge, { cuts: 99 });
      expect(plan.cuts.every((c) => c.closed && c.segments.length === 99)).toBe(true);
      expect(applyLoopCut(e, plan).edges).toHaveLength(99 * 99);
      expect(e.faces.size).toBe(2 + 99 * 100);
      expectTwoFaces(e);
    },
    180_000,
  );

  it('cuts again across the first cut, going round over its points', () => {
    const model = new Model();
    const e = box(model);
    cut(e, upright(e), { cuts: 1 });
    const plan = planned(e, edgeAt(e, P(0, 0, 0), P(1000, 0, 0)), { cuts: 1 });
    expect(plan.cuts[0]!.closed).toBe(true);
    expect(plan.cuts[0]!.segments).toHaveLength(6);
    applyLoopCut(e, plan);
    expect(e.faces.size).toBe(16);
    expectTwoFaces(e);
    expectSolid(model, 1e9);
  });

  it('cuts again beside the first cut', () => {
    const model = new Model();
    const e = box(model);
    cut(e, upright(e), { cuts: 1 });
    const plan = planned(e, edgeAt(e, P(0, 0, 0), P(0, 0, 500)), { cuts: 1 });
    expect(heights(plan)).toEqual([[250]]);
    expect(plan.cuts[0]!.segments).toHaveLength(4);
    applyLoopCut(e, plan);
    expect(e.faces.size).toBe(14);
    expectSolid(model, 1e9);
  });
});

describe('loop cut: circles', () => {
  const cone = (model: Model) => {
    const e = model.root;
    const base = circlePoints(500, 24);
    const top = circlePoints(200, 24, 1000);
    const curve = (z: number, radius: number) => ({
      kind: 'circle' as const,
      center: P(0, 0, z),
      normal: P(0, 0, 1),
      radius,
    });
    addPolyline(e, base, { closed: true, curve: curve(0, 500) });
    addPolyline(e, top, { closed: true, curve: curve(1000, 200) });
    for (let i = 0; i < 24; i++) {
      draw(e, base[i]!, top[i]!);
      e.setEdgeFlags(edgeAt(e, base[i]!, top[i]!), true, false);
    }
    expect(e.faces.size).toBe(26);
    return e;
  };

  it.each([
    ['a cylinder', cylinder, 500],
    ['a cone with its point cut off', cone, 350],
  ] as const)('is one circle around %s', (_, make, radius) => {
    const model = new Model();
    const e = make(model);
    const [a] = circlePoints(500, 24);
    const edge = [...e.edges.values()].find((x) => x.soft && x.has(vertexAt(e, a!)))!;
    const curves = e.curves.size;
    const edges = cut(e, edge, { cuts: 1 });
    expect(edges).toHaveLength(24);
    expect(e.curves.size).toBe(curves + 1);
    const curve = e.curves.get(edges[0]!.curveId!)!;
    expect(curve.kind).toBe('circle');
    expect(curve.radius).toBeCloseTo(radius, 6);
    expect(curve.center.distanceTo(P(0, 0, 500))).toBeLessThan(1e-6);
    expect(curve.normal.distanceTo(P(0, 0, 1))).toBeLessThan(1e-6);
    // One segment selects the whole of it, and erasing it takes the whole of it.
    expect(new Set(curveEdges(e, curve.id))).toEqual(new Set(edges));
    eraseEdges(e, curveEdges(e, curve.id));
    expect(e.curves.size).toBe(curves);
    expectTwoFaces(e);
  });

  it('gives each of several cuts its own circle', () => {
    const e = cylinder(new Model());
    const [a] = circlePoints(500, 24);
    const edges = cut(e, upright(e, a!.x, a!.y), { cuts: 2 });
    expect(new Set(edges.map((x) => x.curveId)).size).toBe(2);
  });

  it('is not a circle around a box with rounded upright edges', () => {
    const model = new Model();
    const e = box(model);
    const corners = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
    fillet(
      e,
      corners.map((p) => upright(e, p.x, p.y)),
      100,
    );
    const edge = edgeAt(e, P(0, 100, 0), P(0, 100, 1000));
    const plan = planned(e, edge, { cuts: 1 });
    // Four sides and the eight strips of each corner.
    expect(plan.cuts[0]!.segments).toHaveLength(36);
    expect(plan.cuts[0]!.closed).toBe(true);
    const edges = applyLoopCut(e, plan).edges;
    expect(edges.every((x) => x.curveId === undefined)).toBe(true);
    expect(e.curves.size).toBe(0);
    expectSolid(model);
  });

  it.each([
    ['a box', (m: Model) => box(m)],
    [
      'a square prism',
      (m: Model) => {
        const curve = { kind: 'polygon' as const, center: P(0, 0), normal: P(0, 0, 1), radius: 500 };
        addPolyline(m.root, circlePoints(500, 4), { closed: true, curve });
        pushPull(m.root, [...m.root.faces.values()][0]!, 1000);
        return m.root;
      },
    ],
  ] as const)('is not a circle around %s', (_, make) => {
    const e = make(new Model());
    const edge = [...e.edges.values()].find((x) => x.start.position.z !== x.end.position.z)!;
    const edges = cut(e, edge, { cuts: 1 });
    expect(edges.every((x) => x.curveId === undefined)).toBe(true);
  });
});
