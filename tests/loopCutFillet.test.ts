import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Edge } from '../src/core/Edge';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { eraseEdges } from '../src/core/ops/erase';
import { faceSides } from '../src/core/ops/faceSides';
import { explode, makeGroup } from '../src/core/ops/group';
import { copyGeometry } from '../src/core/ops/copy';
import { insertGeometry } from '../src/core/ops/insertGeometry';
import {
  applyLoopCut,
  LOOP_CUT_MESSAGES,
  planLoopCut,
  walkLoop,
  type CutRequest,
  type LoopCutPlan,
} from '../src/core/ops/loopCut';
import { pushPull } from '../src/core/ops/pushPull';
import { transformVertices } from '../src/core/ops/transform';
import { read, write, type ViewState } from '../src/io/format';
import {
  box,
  edgeAt,
  expectSolid,
  expectTwoFaces,
  facesWhere,
  fillet,
  P,
  polygon,
  report,
  roundedRectangle,
  snapshotOf,
} from './filletHelpers';

const VIEW: ViewState = {
  unit: 'm',
  precision: { mm: 0, cm: 1, m: 3 },
  camera: { target: [0, 0, 0], yaw: 0.5, elevation: 0.7, distance: 5000, mode: 'perspective' },
};

function vertexAt(e: Entities, p: Vector3) {
  const v = [...e.vertices.values()].find((x) => x.position.distanceTo(p) < 1e-6);
  if (!v) throw new Error(`no vertex at ${p.toArray()}`);
  return v;
}

/** The request for one cut `distance` from the end of the edge at `from`. */
const at = (e: Entities, distance: number, from: Vector3): CutRequest => ({ distance, from: vertexAt(e, from) });

function planned(e: Entities, edge: Edge, request: CutRequest): LoopCutPlan {
  const out = planLoopCut(e, edge, request);
  if (!out.ok) throw new Error(out.reason);
  return out.plan;
}

/** The reason a cut is refused, checking that nothing changed. */
function refusal(e: Entities, edge: Edge, request: CutRequest): string {
  const before = snapshotOf(e);
  const out = planLoopCut(e, edge, request);
  expect(snapshotOf(e)).toBe(before);
  expect(out.ok).toBe(false);
  return out.ok ? '' : out.reason;
}

const points = (plan: LoopCutPlan) => plan.cuts.flatMap((c) => c.segments.flatMap((s) => [s.from, s.to]));

/** Every point of the plan has the same value on one axis. */
function expectAt(plan: LoopCutPlan, axis: 'x' | 'y' | 'z', value: number): void {
  for (const p of points(plan)) expect(p[axis]).toBeCloseTo(value, 6);
}

const onSegment = (p: Vector3, a: Vector3, b: Vector3) =>
  Math.abs(a.distanceTo(p) + p.distanceTo(b) - a.distanceTo(b)) < 1e-6;

/**
 * Makes the planned cut on a closed solid and checks it: still closed with the same volume, the new
 * edges drawn, and every edge that was there keeping its flags, also where it was split.
 */
function apply(model: Model, plan: LoopCutPlan): Edge[] {
  const e = model.root;
  const volume = report(model).volume;
  const before = [...e.edges.values()].map((x) => ({
    a: x.start.position.clone(),
    b: x.end.position.clone(),
    flags: [x.soft, x.hidden],
  }));
  const edges = applyLoopCut(e, plan).edges;
  expectTwoFaces(e);
  expectSolid(model, volume);
  for (const x of edges) expect(x.visible, `new edge ${x.id}`).toBe(true);
  const drawn = new Set(edges);
  for (const x of e.edges.values()) {
    if (drawn.has(x)) continue;
    const was = before.find((o) => onSegment(x.start.position, o.a, o.b) && onSegment(x.end.position, o.a, o.b));
    expect(was, `edge ${x.id}`).toBeDefined();
    expect([x.soft, x.hidden], `flags of edge ${x.id}`).toEqual(was!.flags);
  }
  return edges;
}

/** The edges form closed loops: each of their ends joins exactly two of them. */
function expectLoop(edges: readonly Edge[]): void {
  const count = new Map<number, number>();
  for (const x of edges) for (const v of [x.start, x.end]) count.set(v.id, (count.get(v.id) ?? 0) + 1);
  for (const n of count.values()) expect(n).toBe(2);
}

// The edges of a 1 m box used below.
const topFront = (e: Entities) => edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000));
const topEdges = (e: Entities) =>
  [
    [P(0, 0), P(1000, 0)],
    [P(1000, 0), P(1000, 1000)],
    [P(1000, 1000), P(0, 1000)],
    [P(0, 1000), P(0, 0)],
  ].map(([a, b]) => edgeAt(e, P(a!.x, a!.y, 1000), P(b!.x, b!.y, 1000)));
const uprights = (e: Entities) =>
  [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)].map((p) => edgeAt(e, p, P(p.x, p.y, 1000)));
/** The bottom edge along x and the one along y, both from the origin. */
const alongX = (e: Entities) => edgeAt(e, P(0, 0, 0), P(1000, 0, 0));
const alongY = (e: Entities) => edgeAt(e, P(0, 0, 0), P(0, 1000, 0));

/** A 1 m box with its front top edge rounded. */
function rounded(segments = 8, radius = 100): Model {
  const model = new Model();
  const e = box(model);
  fillet(e, [topFront(e)], radius, segments);
  return model;
}

const lShape = (model: Model) => {
  const e = model.root;
  polygon(e, [P(0, 0), P(2000, 0), P(2000, 1000), P(1000, 1000), P(1000, 2000), P(0, 2000)]);
  pushPull(e, [...e.faces.values()][0]!, 1000);
  return e;
};

/** A 1 m box with a 600 mm pocket, 500 mm deep, whose floor edges are rounded. */
function pocket(): Model {
  const model = new Model();
  const e = box(model);
  const inner = [P(200, 200, 1000), P(800, 200, 1000), P(800, 800, 1000), P(200, 800, 1000)];
  polygon(e, inner);
  const floor = facesWhere(
    e,
    (f) => f.outer.length === 4 && f.outer.every((v) => inner.some((p) => p.equals(v.position))),
  );
  pushPull(e, floor[0]!, -500);
  const edges = inner.map((p, i) => {
    const q = inner[(i + 1) % 4]!;
    return edgeAt(e, P(p.x, p.y, 500), P(q.x, q.y, 500));
  });
  fillet(e, edges, 100);
  return model;
}

/** A solid whose 500 mm top sits in the middle over its 1 m base, with one top edge rounded. */
function taperedRounded(): Model {
  const model = new Model();
  const e = box(model);
  const shrink = new Matrix4()
    .makeTranslation(500, 500, 0)
    .multiply(new Matrix4().makeScale(0.5, 0.5, 1))
    .multiply(new Matrix4().makeTranslation(-500, -500, 0));
  transformVertices(
    e,
    [...e.vertices.values()].filter((v) => v.position.z === 1000),
    shrink,
  );
  fillet(e, [edgeAt(e, P(250, 250, 1000), P(750, 250, 1000))], 50);
  expectSolid(model);
  return model;
}

describe('loop cut across fillets', () => {
  it('goes across one rounded edge in one plane', () => {
    const model = rounded();
    const e = model.root;
    const plan = planned(e, alongX(e), at(e, 300, P(0, 0, 0)));
    // The bottom, two sides, the top and the eight strips.
    expect(plan.cuts[0]!.segments).toHaveLength(12);
    expect(plan.cuts[0]!.closed).toBe(true);
    expectAt(plan, 'x', 300);
    expectLoop(apply(model, plan));
    expect(e.faces.size).toBe(14 + 12);
  });

  it('goes across mitred fillets without a kink', () => {
    const model = new Model();
    const e = box(model);
    fillet(e, topEdges(e), 100);
    const plan = planned(e, alongX(e), at(e, 300, P(0, 0, 0)));
    // The bottom, two sides, two fillets of eight strips and the top.
    expect(plan.cuts[0]!.segments).toHaveLength(20);
    expect(plan.cuts[0]!.closed).toBe(true);
    expectAt(plan, 'x', 300);
    expectLoop(apply(model, plan));
  });

  it('goes around rounded upright edges at one height', () => {
    const model = new Model();
    const e = box(model);
    fillet(e, uprights(e), 100);
    const plan = planned(e, edgeAt(e, P(0, 100, 0), P(0, 100, 1000)), { cuts: 1 });
    expect(plan.cuts[0]!.segments).toHaveLength(36);
    expect(plan.cuts[0]!.closed).toBe(true);
    expectAt(plan, 'z', 500);
    expectLoop(apply(model, plan));
  });

  it('splits a bevel too', () => {
    const model = rounded(1);
    const e = model.root;
    const plan = planned(e, alongX(e), at(e, 300, P(0, 0, 0)));
    expect(plan.cuts[0]!.segments).toHaveLength(5);
    expect(plan.cuts[0]!.closed).toBe(true);
    expectAt(plan, 'x', 300);
    expectLoop(apply(model, plan));
  });

  it.each([500, 300])('runs along a rounded edge, square across the ends, %i mm from the back', (distance) => {
    const model = rounded();
    const e = model.root;
    // The top is 900 mm deep where the ends are 1000: a proportion would lean.
    const plan = planned(e, alongY(e), at(e, distance, P(0, 1000, 0)));
    expect(plan.cuts[0]!.segments).toHaveLength(4);
    expect(plan.cuts[0]!.closed).toBe(true);
    expectAt(plan, 'y', 1000 - distance);
    expectLoop(apply(model, plan));
    expect(e.faces.size).toBe(14 + 4);
  });

  it('cuts across a rounded plate', () => {
    const model = new Model();
    const e = model.root;
    pushPull(e, roundedRectangle(e, 100, 8), 50);
    const plan = planned(e, edgeAt(e, P(100, 0, 0), P(900, 0, 0)), at(e, 200, P(100, 0, 0)));
    // The top, the bottom and the two long sides.
    expect(plan.cuts[0]!.segments).toHaveLength(4);
    expect(plan.cuts[0]!.closed).toBe(true);
    expectAt(plan, 'x', 300);
    expectLoop(apply(model, plan));
  });

  it('keeps the proportion everywhere when square across would not close', () => {
    const model = taperedRounded();
    const e = model.root;
    const plan = planned(e, alongX(e), at(e, 300, P(0, 0, 0)));
    expect(plan.cuts[0]!.closed).toBe(true);
    // The sides lean in by a quarter of the height, so this is 0.3 of the way across at every height.
    for (const p of points(plan)) expect((p.x - p.z / 4) / (1000 - p.z / 2)).toBeCloseTo(0.3, 6);
    expectLoop(apply(model, plan));
  });
});

describe('loop cut near rounded corners', () => {
  it('moves a position clear of the corner', () => {
    const model = rounded();
    const e = model.root;
    // The edge starts at the back, so the corner 101 mm from the front is 899 mm along it.
    const walked = walkLoop(e, alongY(e));
    expect(walked.ok && walked.walk.max).toBeCloseTo(899, 6);
    const plan = planned(e, alongY(e), at(e, 50, P(0, 0, 0)));
    expect(plan.moved).toBe(true);
    expect(plan.cuts[0]!.at).toBeCloseTo(899, 6);
    expectAt(plan, 'y', 101);
    expectLoop(apply(model, plan));
  });

  it('makes several cuts only when all of them stay clear', () => {
    const e = rounded().root;
    expect(refusal(e, alongY(e), { cuts: 20 })).toBe(LOOP_CUT_MESSAGES.crowded);
    expect(planned(e, alongY(e), { cuts: 5 }).cuts).toHaveLength(5);
  });

  it.each([1, 8])('does not start on the outline of a rounded corner, %i segments', (segments) => {
    const e = rounded(segments).root;
    const end = facesWhere(e, (f) => f.normal.x < -0.999)[0]!;
    for (const edge of faceSides(e, end).corners[0]!.edges) {
      expect(refusal(e, edge, { cuts: 1 })).toBe(LOOP_CUT_MESSAGES.corner);
    }
  });

  it('does not start on a rounded corner of a plate', () => {
    const e = new Model().root;
    const face = roundedRectangle(e, 100, 8);
    const arc = faceSides(e, face).corners[0]!.edges[3]!;
    expect(refusal(e, arc, { cuts: 1 })).toBe(LOOP_CUT_MESSAGES.corner);
  });

  it('goes around an inside rounded edge', () => {
    const model = new Model();
    const e = lShape(model);
    fillet(e, [edgeAt(e, P(1000, 1000, 0), P(1000, 1000, 1000))], 100);
    const plan = planned(e, edgeAt(e, P(0, 0, 0), P(0, 0, 1000)), { cuts: 1 });
    // Six sides and eight strips.
    expect(plan.cuts[0]!.segments).toHaveLength(14);
    expect(plan.cuts[0]!.closed).toBe(true);
    expectAt(plan, 'z', 500);
    expectLoop(apply(model, plan));
  });

  it('crosses inside rounded edges that mitre', () => {
    const model = pocket();
    const e = model.root;
    const edge = edgeAt(e, P(200, 200, 1000), P(800, 200, 1000));
    const plan = planned(e, edge, at(e, 200, P(200, 200, 1000)));
    // Down one wall, across the floor and up the other, up to the top with its hole.
    expect(plan.cuts[0]!.segments).toHaveLength(19);
    expect(plan.cuts[0]!.closed).toBe(false);
    expectAt(plan, 'x', 400);
    // The floor is narrower than the walls, and that limits the position.
    const near = planned(e, edge, at(e, 50, P(200, 200, 1000)));
    expect(near.moved).toBe(true);
    expectAt(near, 'x', 301);
    apply(model, plan);
  });
});

describe('fillet and cut again', () => {
  /** The edges lying in the plane x = `x`. */
  const inPlane = (e: Entities, x: number) =>
    [...e.edges.values()].filter((v) => [v.start, v.end].every((p) => Math.abs(p.position.x - x) < 1e-6));

  const roundedVolume = () => report(rounded()).volume;

  /** A box cut all round 300 mm from its left end, one half of its front top edge then rounded. */
  function cutThenRounded(half: 'left' | 'right'): Model {
    const model = new Model();
    const e = box(model);
    apply(model, planned(e, alongX(e), at(e, 300, P(0, 0, 0))));
    const [a, b] = half === 'left' ? [0, 300] : [300, 1000];
    fillet(e, [edgeAt(e, P(a, 0, 1000), P(b, 0, 1000))], 100);
    return model;
  }

  it.each(['left', 'right'] as const)('rounds both halves of a crossed edge from the %s one', (half) => {
    const model = cutThenRounded(half);
    const e = model.root;
    expectTwoFaces(e);
    expectSolid(model, roundedVolume());
    expect([...e.vertices.values()].some((v) => v.position.y === 0 && v.position.z === 1000)).toBe(false);
    // The cut still runs all the way round, and is drawn over the strips as well.
    const loop = inPlane(e, 300);
    expect(loop).toHaveLength(12);
    expectLoop(loop);
    for (const x of loop) expect(x.visible, `edge ${x.id}`).toBe(true);
  });

  it('erases the whole cut afterwards, giving back the faces', () => {
    const model = cutThenRounded('left');
    const e = model.root;
    eraseEdges(e, inPlane(e, 300));
    expect(e.faces.size).toBe(14);
    expectTwoFaces(e);
    expectSolid(model, roundedVolume());
  });

  it('cuts across the fillet again', () => {
    const model = cutThenRounded('left');
    const e = model.root;
    const plan = planned(e, edgeAt(e, P(300, 0, 0), P(1000, 0, 0)), at(e, 400, P(300, 0, 0)));
    expect(plan.cuts[0]!.closed).toBe(true);
    expect(plan.cuts[0]!.segments).toHaveLength(12);
    expectAt(plan, 'x', 700);
    expectLoop(apply(model, plan));
  });

  it('cuts along the fillet over the first cut', () => {
    const model = cutThenRounded('right');
    const e = model.root;
    const plan = planned(e, alongY(e), at(e, 500, P(0, 0, 0)));
    expect(plan.cuts[0]!.closed).toBe(true);
    // Both ends, and both halves of the top and the bottom.
    expect(plan.cuts[0]!.segments).toHaveLength(6);
    expectAt(plan, 'y', 500);
    expectLoop(apply(model, plan));
  });

  it.each([
    ['level', (e: Entities) => uprights(e)[0]!],
    ['upright', alongY],
  ] as const)('rounds an edge that a %s cut beside it runs along', (_, start) => {
    const model = new Model();
    const e = box(model);
    apply(model, planned(e, start(e), { cuts: 1 }));
    fillet(e, [topFront(e)], 100);
    expectTwoFaces(e);
    expectSolid(model, roundedVolume());
  });
});

describe('a cut box with rounded edges', () => {
  function cutBox(): Model {
    const model = new Model();
    const e = box(model);
    fillet(e, topEdges(e), 100);
    apply(model, planned(e, alongX(e), { cuts: 1 }));
    apply(model, planned(e, edgeAt(e, P(0, 0, 0), P(0, 0, 900)), { cuts: 1 }));
    return model;
  }

  const counts = (e: Entities) => [e.faces.size, e.edges.size, e.vertices.size];

  it('is grouped and exploded without a face inside', () => {
    const model = cutBox();
    const e = model.root;
    const whole = counts(e);
    const volume = report(model).volume;
    const group = makeGroup(e, e.edges.values(), e.faces.values())!;
    expect(counts(group.entities)).toEqual(whole);
    expectSolid(model, volume);
    explode(e, group);
    expect(counts(e)).toEqual(whole);
    expectTwoFaces(e);
    expectSolid(model, volume);
  });

  it('is copied without a face inside', () => {
    const model = cutBox();
    const e = model.root;
    const whole = counts(e);
    const volume = report(model).volume;
    const move = new Matrix4().makeTranslation(2000, 0, 0);
    insertGeometry(e, copyGeometry(e, e.edges.values(), e.faces.values(), move));
    expect(counts(e)).toEqual(whole.map((n) => 2 * n));
    expectTwoFaces(e);
    expectSolid(model, 2 * volume);
  });

  it('opens from its file as it was, and exports closed', () => {
    const model = cutBox();
    const opened = read(write(model, VIEW)).model;
    expect(counts(opened.root)).toEqual(counts(model.root));
    expect(snapshotOf(opened.root)).toBe(snapshotOf(model.root));
    expectTwoFaces(opened.root);
    expectSolid(opened, report(model).volume);
  });
});
