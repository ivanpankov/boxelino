import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { addPolyline } from '../src/core/ops/addPolyline';
import { pushPull } from '../src/core/ops/pushPull';
import { EDGE_DWELL_MS, TRACK_DWELL_MS, type InferenceResult } from '../src/render/InferenceEngine';
import { lineRayClosest } from '../src/render/inferenceMath';
import { DARK, LIGHT } from '../src/render/theme';
import { DimensionTool } from '../src/tools/DimensionTool';
import { P, World } from './helpers';

const ALL = { vertices: true, edges: true, faces: true };
type At = Vector3 | { x: number; y: number };

function infer(
  w: World,
  at: At,
  o: { start?: Vector3 | null; lock?: boolean; free?: boolean; radius?: number; offset?: [number, number] } = {},
): InferenceResult {
  const base = at instanceof Vector3 ? w.px(at) : at;
  const px = { x: base.x + (o.offset?.[0] ?? 0), y: base.y + (o.offset?.[1] ?? 0) };
  const pick = w.picker.pick(px.x, px.y, o.radius ?? 6, ALL);
  return w.inference.infer(
    pick,
    px.x,
    px.y,
    { start: o.start ?? null },
    { radius: o.radius ?? 6, lockHeld: o.lock ?? false, free: o.free, time: w.now },
  )!;
}

/** Rest the pointer on `at` long enough for the hover timers. */
function rest(w: World, at: At, ms: number, o: Parameters<typeof infer>[2] = {}): InferenceResult {
  infer(w, at, o);
  w.advance(ms);
  return infer(w, at, o);
}

describe('InferenceEngine: points', () => {
  function squareWorld() {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    return w;
  }

  it('snaps to an endpoint', () => {
    const w = squareWorld();
    const c = w.px(P(1000, 1000));
    const r = infer(w, { x: c.x + 3, y: c.y - 2 });
    expect(r.kind).toBe('endpoint');
    expect(r.tooltip).toBe('Endpoint');
    expect([r.role, r.shape]).toEqual(['snapPoint', 'square']);
    expect(r.point.distanceTo(P(1000, 1000))).toBeLessThan(1e-6);
  });

  it('snaps to the midpoint of an edge, and to the edge elsewhere', () => {
    const w = squareWorld();
    const mid = infer(w, P(500, 0), { offset: [3, 2] });
    expect(mid.kind).toBe('midpoint');
    expect(mid.tooltip).toBe('Midpoint');
    expect(mid.point.distanceTo(P(500, 0))).toBeLessThan(1e-6);
    expect([mid.role, mid.shape]).toEqual(['snapPoint', 'triangle']);

    const onEdge = infer(w, P(750, 0), { offset: [0, 2] });
    expect(onEdge.kind).toBe('onEdge');
    expect(onEdge.tooltip).toBe('On Edge');
    expect(onEdge.point.y).toBeCloseTo(0, 0);
  });

  it('snaps to the center of a curve the pointer is on, and still once it has moved off', () => {
    const w = new World('top');
    w.history.run('Hexagon', (e) =>
      addPolyline(e, [P(1250, 1900), P(1750, 1900), P(2000, 2300), P(1750, 2700), P(1250, 2700), P(1000, 2300)], {
        closed: true,
        curve: { kind: 'polygon', center: P(1500, 2300), normal: new Vector3(0, 0, 1), radius: 500 },
      }),
    );
    const onSegment = infer(w, P(1500, 1900));
    expect(onSegment.kind).not.toBe('center'); // not near the center yet
    rest(w, P(1500, 1900), EDGE_DWELL_MS);
    const r = infer(w, P(1500, 2300));
    expect(r.kind).toBe('center');
    expect(r.tooltip).toBe('Center');
    expect(r.point.distanceTo(P(1500, 2300))).toBeLessThan(1e-6);
  });

  it('reports a point on a face, with its plane', () => {
    const w = squareWorld();
    const r = infer(w, P(400, 600));
    expect(r.kind).toBe('onFace');
    expect(r.tooltip).toBe('On Face');
    expect(r.plane!.normal.z).toBeCloseTo(1, 6);
  });

  it('falls back to the ground with no marker', () => {
    const w = squareWorld();
    const r = infer(w, P(2500, -800));
    expect(r.kind).toBe('ground');
    expect(r.shape).toBe('none');
    expect(r.point.z).toBeCloseTo(0, 6);
    expect(r.point.x).toBeCloseTo(2500, 0);
  });

  it('draws on the plane through the start point once an operation has started', () => {
    const w = new World('iso');
    const at = w.px(P(500, 500, 700));
    const r = infer(w, at, { start: P(0, 0, 700) });
    expect(r.point.z).toBeCloseTo(700, 6);
  });

  it('uses a vertical plane facing the camera when the view is level', () => {
    const w = new World('front');
    const r = infer(w, P(1200, 0, 800), { start: P(0, 0, 0) });
    expect(r.point.y).toBeCloseTo(0, 6);
    expect(r.point.z).toBeCloseTo(800, 0);
  });

  it('returns nothing when the ray never reaches the plane', () => {
    const w = new World('front');
    const pick = w.picker.pick(450, 5, 6, ALL);
    expect(w.inference.infer(pick, 450, 5, { start: null }, { radius: 6, lockHeld: false, time: 0 })).toBeNull();
  });
});

describe('InferenceEngine: what is on the model', () => {
  /** A loose square, a square in a group beside it, and a guide line and point, seen from above. */
  function mixedWorld() {
    const w = new World('top', 2000);
    w.draw(P(0, 500), P(1000, 500), P(1000, 1500), P(0, 1500), P(0, 500));
    const group = w.model.root.addGroup(new Matrix4().makeTranslation(2000, 0, 0), 'Square');
    addPolyline(group.entities, [P(0, 500), P(1000, 500), P(1000, 1500), P(0, 1500)], { closed: true });
    w.history.run('Guides', (e) => {
      e.addGuideLine(P(0, 2500), new Vector3(1, 0, 0));
      e.addGuidePoint(P(1500, 3000));
    });
    w.model.notify(w.model.root.takeChanges());
    return w;
  }

  it.each([
    ['endpoint', P(1000, 1500)],
    ['midpoint', P(500, 500)],
    ['onEdge', P(750, 500)],
    ['onFace', P(300, 1200)],
    ['endpoint', P(3000, 1500)], // a corner inside the group
    ['onEdge', P(2750, 500)], // an edge inside the group
  ] as const)('a snap of kind %s at %o is', (kind, at) => {
    const r = infer(mixedWorld(), at);
    expect([r.kind, r.onModel]).toEqual([kind, true]);
  });

  it.each([
    ['ground', P(1500, 1000)],
    ['endpoint', P(0, 0)], // the origin
    ['onAxis', P(1500, 0)],
    ['guide', P(1700, 2500)],
    ['guidePoint', P(1500, 3000)],
  ] as const)('a snap of kind %s at %o is not', (kind, at) => {
    const r = infer(mixedWorld(), at);
    expect([r.kind, !!r.onModel]).toEqual([kind, false]);
  });

  it('a crossing is where an edge takes part in it, and not where two guides meet', () => {
    const w = mixedWorld();
    w.history.run('Guide', (e) => void e.addGuideLine(P(1700, 0), new Vector3(0, 1, 0)));
    const guides = infer(w, P(1700, 2500));
    expect([guides.kind, !!guides.onModel]).toEqual(['intersection', false]);
    w.history.run('Guide', (e) => void e.addGuideLine(P(750, 0), new Vector3(0, 1, 0)));
    const edge = infer(w, P(750, 1500));
    expect([edge.kind, edge.onModel]).toEqual(['intersection', true]);
  });

  it('a point projected onto a locked line is only where it did not move', () => {
    const w = mixedWorld();
    w.inference.lockAxis('x', P(0, 3500));
    const moved = infer(w, P(1000, 1500), { start: P(0, 3500) });
    expect([moved.point.y, !!moved.onModel]).toEqual([3500, false]);
    w.inference.lockAxis('x', P(0, 3500)); // unlocks
    w.inference.lockAxis('x', P(0, 1500));
    const there = infer(w, P(1000, 1500), { start: P(0, 1500) });
    expect([there.kind, there.onModel]).toEqual(['endpoint', true]);
  });
});

describe('InferenceEngine: directions from the start point', () => {
  const start = P(0, 0);

  it('snaps to the red and green axes through the start', () => {
    const w = new World('top');
    const red = infer(w, P(1500, 0), { start, offset: [0, 4] });
    expect(red.kind).toBe('axis');
    expect(red.tooltip).toBe('On Red Axis');
    expect(red.point.y).toBeCloseTo(0, 6);
    expect(red.point.x).toBeGreaterThan(1300);
    expect(red.guides).toHaveLength(1);
    expect(red.guides[0]).toMatchObject({ dashed: false });
    expect(red.guides[0]!.from.equals(start)).toBe(true);

    const green = infer(w, P(0, 1500), { start, offset: [4, 0] });
    expect(green.tooltip).toBe('On Green Axis');
    expect(green.point.x).toBeCloseTo(0, 6);
  });

  it('snaps to the blue axis in a 3D view', () => {
    const w = new World('iso');
    const r = infer(w, P(0, 0, 1200), { start, offset: [3, 0] });
    expect(r.tooltip).toBe('On Blue Axis');
    expect(r.point.x).toBeCloseTo(0, 6);
    expect(r.point.y).toBeCloseTo(0, 6);
    expect(r.point.z).toBeGreaterThan(900);
  });

  it('does not snap to an axis when the cursor is far from it', () => {
    const w = new World('top');
    const r = infer(w, P(1500, 900), { start });
    expect(r.kind).toBe('ground');
  });

  it('prefers an axis over the face under the cursor', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const r = infer(w, P(600, 500), { start: P(0, 500), offset: [0, 3] });
    expect(r.kind).toBe('axis');
    expect(r.point.y).toBeCloseTo(500, 6);
  });

  it('prefers geometry (endpoint, midpoint, on edge) over an axis', () => {
    const w = new World('top');
    w.draw(P(1000, -500), P(1000, 500));
    expect(infer(w, P(1000, 500), { start, offset: [0, 2] }).kind).toBe('endpoint');
    expect(infer(w, P(1000, 0), { start, offset: [0, 2] }).kind).toBe('midpoint');
  });

  it('marks where an axis crosses an edge as an intersection', () => {
    const w = new World('top');
    w.draw(P(1000, -800), P(1000, 800));
    // The axis from (0, 200) crosses the edge away from its midpoint.
    const r = infer(w, P(1000, 200), { start: P(0, 200), offset: [0, 2] });
    expect(r.kind).toBe('intersection');
    expect(r.tooltip).toBe('Intersection');
    expect([r.role, r.shape]).toEqual(['snapPoint', 'x']);
    expect(r.point.distanceTo(P(1000, 200))).toBeLessThan(0.05);
    expect(r.guides).toHaveLength(1);
  });

  it('ignores an axis that points straight at the camera', () => {
    const w = new World('top');
    // From above the blue axis is end-on; it must not catch a cursor that merely lies on its streak.
    const r = infer(w, P(2800, -800), { start: P(2000, 0) });
    expect(r.kind).not.toBe('axis');
  });

  it('has no direction inference from a start point before an operation has started', () => {
    const w = new World('top');
    expect(infer(w, P(1500, 1500), { offset: [0, 4] }).kind).toBe('ground');
  });
});

describe('InferenceEngine: the origin axes', () => {
  it('snaps to the origin', () => {
    const w = new World('top');
    const o = w.px(P(0, 0));
    const r = infer(w, { x: o.x + 3, y: o.y - 2 });
    expect(r.kind).toBe('endpoint');
    expect(r.tooltip).toBe('Origin');
    expect([r.role, r.shape]).toEqual(['snapPoint', 'ringDot']);
    expect(r.point.length()).toBeLessThan(1e-6);
  });

  it('snaps onto the axes, before any operation has started', () => {
    const w = new World('top');
    const red = infer(w, P(1500, 0), { offset: [0, 4] });
    expect(red.kind).toBe('onAxis');
    expect(red.tooltip).toBe('On Red Axis');
    expect([red.role, red.shape]).toEqual(['axisX', 'bar']);
    expect(red.barDir!.toArray()).toEqual([1, 0, 0]);
    expect(red.guides).toHaveLength(0);
    expect(red.point.y).toBeCloseTo(0, 6);
    expect(red.point.x).toBeGreaterThan(1300);

    const green = infer(w, P(0, -1500), { offset: [4, 0] });
    expect(green.tooltip).toBe('On Green Axis');
    expect(green.point.x).toBeCloseTo(0, 6);
    expect(green.point.y).toBeLessThan(-1300);
  });

  it('snaps to the negative side of an axis too', () => {
    const w = new World('top');
    const r = infer(w, P(-1500, 0), { offset: [0, -3] });
    expect(r.tooltip).toBe('On Red Axis');
    expect(r.point.x).toBeLessThan(-1300);
  });

  it('snaps to the blue axis in a 3D view', () => {
    const w = new World('iso');
    const r = infer(w, P(0, 0, 1500), { offset: [3, 0] });
    expect(r.tooltip).toBe('On Blue Axis');
    expect(r.point.x).toBeCloseTo(0, 6);
    expect(r.point.y).toBeCloseTo(0, 6);
    expect(r.point.z).toBeGreaterThan(1200);
  });

  it('is not offered away from the axes, or for the blue axis seen end-on', () => {
    const w = new World('top');
    expect(infer(w, P(1500, 1500)).kind).toBe('ground');
    expect(infer(w, P(0, 1500), { offset: [40, 0] }).kind).toBe('ground');
    // From above the blue axis is a point: the cursor lying on its streak is not on it.
    expect(infer(w, P(40, 40)).tooltip).not.toBe('On Blue Axis');
  });

  it('is beaten by geometry: an endpoint on the axis is an endpoint, an edge crossing it is an intersection', () => {
    const w = new World('top');
    w.draw(P(1000, -800), P(1000, 1200)); // its midpoint is at y = 200, off the axis
    expect(infer(w, P(1000, -800), { offset: [0, 2] }).kind).toBe('endpoint');
    const crossing = infer(w, P(1000, 0), { offset: [2, 3] });
    expect(crossing.kind).toBe('intersection');
    expect(crossing.point.distanceTo(P(1000, 0))).toBeLessThan(0.05);
  });

  it('does not grab the cursor through a face in front of it', () => {
    const w = new World('front');
    const probe = () => infer(w, P(500, -2000, 0), { offset: [0, -8] }); // 8 px above the red axis' streak
    expect(probe().tooltip).toBe('On Red Axis'); // nothing in the way
    w.draw(P(0, -2000), P(1000, -2000), P(1000, -3000), P(0, -3000), P(0, -2000));
    w.history.run('Box', (e) => void pushPull(e, [...e.faces.values()][0]!, 1000));
    // A box stands between the camera and the axis, and the cursor is over it.
    const r = probe();
    expect(r.kind).not.toBe('onAxis');
  });

  it("works inside a group, where the model is drawn in the group's own space", () => {
    const w = new World('top');
    const group = w.model.root.addGroup(new Matrix4().makeTranslation(2000, 500, 0));
    group.entities.addEdge(group.entities.addVertex(P(0, 0)), group.entities.addVertex(P(10, 0)));
    w.model.notify(w.model.root.takeChanges());
    w.model.setContext([group.id]);
    // The cursor is placed in world coordinates; the result comes back in the group's space, where
    // the world's red axis is the line y = -500 and the world origin is (-2000, -500).
    const axis = infer(w, P(1500, 0), { offset: [0, 3] });
    expect(axis.tooltip).toBe('On Red Axis');
    expect(axis.point.y).toBeCloseTo(-500, 6);
    expect(axis.point.x).toBeGreaterThan(-700);
    const origin = infer(w, P(0, 0), { offset: [2, 2] });
    expect(origin.tooltip).toBe('Origin');
    expect(origin.point.distanceTo(P(-2000, -500))).toBeLessThan(1e-6);
  });

  it('works inside a turned group', () => {
    const w = new World('top');
    const turned = new Matrix4().makeTranslation(2000, 500, 0).multiply(new Matrix4().makeRotationZ(Math.PI / 2));
    const group = w.model.root.addGroup(turned);
    group.entities.addEdge(group.entities.addVertex(P(0, 0)), group.entities.addVertex(P(10, 0)));
    w.model.notify(w.model.root.takeChanges());
    w.model.setContext([group.id]);
    const toWorld = (p: Vector3) => p.clone().applyMatrix4(w.model.space.matrix);
    for (const [at, name, onWorld] of [
      [P(1500, 0), 'On Red Axis', (p: Vector3) => Math.abs(p.y)],
      [P(0, -1500), 'On Green Axis', (p: Vector3) => Math.abs(p.x)],
    ] as const) {
      const r = infer(w, at, { offset: [name === 'On Red Axis' ? 0 : 3, name === 'On Red Axis' ? 3 : 0] });
      expect(r.tooltip).toBe(name);
      expect(onWorld(toWorld(r.point))).toBeLessThan(1e-6); // on the world's axis, whatever the group's turn
    }
  });

  it('Shift locks to the axis that is showing', () => {
    const w = new World('top');
    infer(w, P(1500, 0), { offset: [0, 4] });
    const locked = infer(w, P(2500, 300), { lock: true });
    expect(locked.locked).toBe(true);
    expect(locked.point.y).toBeCloseTo(0, 6);
    expect(locked.tooltip).toBe('On Red Axis');
    expect(locked.guides.every((g) => !g.dashed)).toBe(true); // an axis, not a tracking guide
  });
});

describe('InferenceEngine: parallel and perpendicular', () => {
  function worldWithDiagonal() {
    const w = new World('top');
    w.draw(P(0, 1000), P(1000, 2000)); // runs along (1, 1)
    return w;
  }

  it('snaps parallel to an edge the pointer has rested on', () => {
    const w = worldWithDiagonal();
    rest(w, P(250, 1250), EDGE_DWELL_MS + 20, { offset: [0, 2] });
    expect(w.inference.edgeReference).not.toBeNull();
    const start = P(2000, 0);
    const r = infer(w, P(3000, 1000), { start, offset: [0, 2] });
    expect(r.kind).toBe('parallel');
    expect(r.tooltip).toBe('Parallel to Edge');
    expect([r.role, r.lineRole, r.shape]).toEqual(['parallel', 'parallel', 'none']);
    // Pink in both themes, as the snaps onto an edge or a face are.
    for (const palette of [LIGHT, DARK]) expect(palette.parallel).toBe(palette.snapOn);
    expect([LIGHT.parallel, DARK.parallel]).toEqual([0xdb2777, 0xf472b6]);
    const dir = r.point.clone().sub(start).normalize();
    expect(dir.dot(new Vector3(1, 1, 0).normalize())).toBeCloseTo(1, 6);
  });

  it('snaps perpendicular to it', () => {
    const w = worldWithDiagonal();
    rest(w, P(250, 1250), EDGE_DWELL_MS + 20, { offset: [0, 2] });
    const start = P(2000, 1000);
    const r = infer(w, P(2800, 200), { start, offset: [0, 2] });
    expect(r.kind).toBe('perpendicular');
    expect(r.tooltip).toBe('Perpendicular to Edge');
    const dir = r.point.clone().sub(start).normalize();
    expect(Math.abs(dir.dot(new Vector3(1, 1, 0).normalize()))).toBeLessThan(1e-6);
  });

  it('only remembers the edge after the pointer has rested on it', () => {
    const w = worldWithDiagonal();
    infer(w, P(250, 1250), { offset: [0, 2] });
    expect(w.inference.edgeReference).toBeNull();
    w.advance(EDGE_DWELL_MS - 100);
    infer(w, P(250, 1250), { offset: [0, 2] });
    expect(w.inference.edgeReference).toBeNull();
    w.advance(200);
    infer(w, P(250, 1250), { offset: [0, 2] });
    expect(w.inference.edgeReference).not.toBeNull();
  });

  it('forgets the reference edge when it is erased', () => {
    const w = worldWithDiagonal();
    rest(w, P(250, 1250), EDGE_DWELL_MS + 20, { offset: [0, 2] });
    w.history.undo();
    infer(w, P(2500, -800));
    expect(w.inference.edgeReference).toBeNull();
  });

  it('skips directions that are already an axis', () => {
    const w = new World('top');
    w.draw(P(0, 1000), P(2000, 1000)); // along X
    rest(w, P(500, 1000), EDGE_DWELL_MS + 20, { offset: [0, 2] });
    const r = infer(w, P(1500, 0), { start: P(0, 0), offset: [0, 3] });
    expect(r.kind).toBe('axis'); // not "parallel": the red axis covers it
  });
});

describe('InferenceEngine: a crossing on a corner', () => {
  const corner = P(1000, 1000);
  /** 9 px along the edge from the corner: outside the pick radius (6), within the guide radius. */
  const along = { offset: [9, 0] as [number, number] };

  function tracked() {
    const w = new World('top');
    w.draw(corner, P(1800, 1000));
    rest(w, corner, TRACK_DWELL_MS + 20);
    return w;
  }

  it('is an endpoint, with the vertex', () => {
    const w = tracked();
    const r = infer(w, corner, along); // the green guide from the corner crosses its own edge there
    expect([r.kind, r.tooltip, r.shape]).toEqual(['endpoint', 'Endpoint', 'square']);
    expect(r.point.equals(corner)).toBe(true);
    expect(r.vertex?.position.equals(corner)).toBe(true);
    expect(r.guides).toHaveLength(0);
  });

  it('is an endpoint inside a group too, without a vertex of the edited container', () => {
    const w = new World('top');
    const group = w.model.root.addGroup(new Matrix4());
    group.entities.addEdge(group.entities.addVertex(corner), group.entities.addVertex(P(1800, 1000)));
    w.model.notify(w.model.root.takeChanges());
    rest(w, corner, TRACK_DWELL_MS + 20);
    const r = infer(w, corner, along);
    expect(r.kind).toBe('endpoint');
    expect(r.vertex).toBeUndefined();
  });

  it('keeps a dimension attached to the vertex', () => {
    const w = tracked();
    const at = w.px(corner);
    const px = { x: at.x + 9, y: at.y };
    w.use(new DimensionTool());
    w.click(px);
    w.click(P(1800, 1000));
    w.click(P(1400, 1300));
    const [dimension] = [...w.model.root.dimensions.values()];
    expect(dimension!.a.kind).toBe('vertex');
  });
});

describe('InferenceEngine: point tracking', () => {
  function world() {
    const w = new World('top');
    w.draw(P(1000, 1000), P(1000, 1400)); // something to hover
    return w;
  }
  const corner = P(1000, 1000);

  it('remembers a point only after the pointer has rested on it', () => {
    const w = world();
    infer(w, corner, { offset: [2, 2] });
    expect(w.inference.trackedPoints).toHaveLength(0);
    w.advance(TRACK_DWELL_MS - 100);
    infer(w, corner, { offset: [2, 2] });
    expect(w.inference.trackedPoints).toHaveLength(0);
    w.advance(150);
    infer(w, corner, { offset: [2, 2] });
    expect(w.inference.trackedPoints).toHaveLength(1);
    expect(w.inference.trackedPoints[0]!.distanceTo(corner)).toBeLessThan(1e-6);
  });

  it('shows dotted guides from a remembered point, even before the line has started', () => {
    const w = world();
    rest(w, corner, TRACK_DWELL_MS + 20, { offset: [2, 2] });
    const r = infer(w, P(1000, -1200), { offset: [3, 0] }); // straight below the corner
    expect(r.kind).toBe('tracking');
    expect(r.tooltip).toBe('From Point');
    expect(r.point.x).toBeCloseTo(1000, 6);
    expect(r.guides[0]).toMatchObject({ dashed: true });
    expect(r.guides[0]!.from.distanceTo(corner)).toBeLessThan(1e-6);
  });

  it('aligns a new point with a remembered one: the guide meets the axis from the start', () => {
    const w = world();
    rest(w, corner, TRACK_DWELL_MS + 20, { offset: [2, 2] });
    // Start at the origin, cursor near (1000, 0): the red axis from the start meets the
    // green guide down from the remembered corner.
    const r = infer(w, P(1000, 0), { start: P(0, 0), offset: [2, 2] });
    expect(r.kind).toBe('intersection');
    expect(r.point.distanceTo(P(1000, 0))).toBeLessThan(0.05);
    expect(r.guides).toHaveLength(2);
    expect(r.guides.filter((g) => g.dashed)).toHaveLength(1);
  });

  it('keeps at most two remembered points, dropping the oldest', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(0, 400));
    w.draw(P(1500, 0), P(1500, 400));
    w.draw(P(3000, 0), P(3000, 400));
    for (const x of [0, 1500, 3000]) rest(w, P(x, 0), TRACK_DWELL_MS + 20, { offset: [2, 2] });
    expect(w.inference.trackedPoints).toHaveLength(2);
    expect(w.inference.trackedPoints.map((p) => p.x)).toEqual([1500, 3000]);
  });

  it('does not duplicate a point it already remembers', () => {
    const w = world();
    rest(w, corner, TRACK_DWELL_MS + 20, { offset: [2, 2] });
    rest(w, corner, TRACK_DWELL_MS + 20, { offset: [2, 2] });
    expect(w.inference.trackedPoints).toHaveLength(1);
  });

  it('forgets remembered points on reset', () => {
    const w = world();
    rest(w, corner, TRACK_DWELL_MS + 20, { offset: [2, 2] });
    w.inference.reset();
    expect(w.inference.trackedPoints).toHaveLength(0);
    expect(infer(w, P(1000, -1200), { offset: [3, 0] }).kind).toBe('ground');
  });
});

describe('InferenceEngine: locks', () => {
  const start = P(0, 0);

  it('an arrow key locks the direction wherever the pointer goes, and pressing it again unlocks', () => {
    const w = new World('top');
    w.inference.lockAxis('x', start);
    expect(w.inference.locked).toBe(true);
    const r = infer(w, P(1200, 900), { start });
    expect(r.kind).toBe('axis');
    expect(r.locked).toBe(true);
    expect(r.point.y).toBeCloseTo(0, 6);
    expect(r.point.x).toBeCloseTo(1200, 0); // follows the pointer along the axis

    w.inference.lockAxis('x', start);
    expect(w.inference.locked).toBe(false);
    expect(infer(w, P(1200, 900), { start }).kind).toBe('ground');
  });

  it('a locked line takes its distance from a point under the pointer', () => {
    const w = new World('top');
    w.history.run('Guide', (e) => e.addGuidePoint(P(1200, 900)));
    w.draw(P(2000, 500), P(2500, 500));
    w.inference.lockAxis('x', start);

    for (const [target, kind, tooltip, x] of [
      [P(1200, 900), 'guidePoint', 'Guide Point', 1200],
      [P(2000, 500), 'endpoint', 'Endpoint', 2000],
    ] as const) {
      const r = infer(w, target, { start, offset: [4, 2] }); // near the point, not on it
      expect(r.kind).toBe(kind);
      expect(r.tooltip).toBe(tooltip);
      expect(r.locked).toBe(true);
      expect(r.point.distanceTo(P(x, 0))).toBeLessThan(1e-6);
      // The line from the start, and a dotted one from the point to where it lands.
      expect(r.guides.map((g) => g.dashed)).toEqual([false, true]);
      expect(r.guides[1]!.from.distanceTo(target)).toBeLessThan(1e-6);
    }
  });

  it('resting on a point while locked does not remember its projection', () => {
    const w = new World('top');
    w.history.run('Guide', (e) => e.addGuidePoint(P(1200, 900)));
    w.draw(P(2000, 500), P(2500, 500));
    w.inference.lockAxis('x', start);
    rest(w, P(2000, 500), TRACK_DWELL_MS + 20, { start });
    expect(w.inference.trackedPoints).toHaveLength(0);
  });

  it('a different arrow key replaces the lock', () => {
    const w = new World('top');
    w.inference.lockAxis('x', start);
    w.inference.lockAxis('y', start);
    const r = infer(w, P(900, 1200), { start });
    expect(r.tooltip).toBe('On Green Axis');
    expect(r.point.x).toBeCloseTo(0, 6);
  });

  it('does nothing without a start point', () => {
    const w = new World('top');
    w.inference.lockAxis('x', null);
    expect(w.inference.locked).toBe(false);
  });

  it('the down arrow locks parallel to the reference edge, then perpendicular once it is showing', () => {
    const w = new World('top');
    w.draw(P(0, 1000), P(1000, 2000));
    rest(w, P(250, 1250), EDGE_DWELL_MS + 20, { offset: [0, 2] });
    w.inference.lockAxis('parallel', P(2000, 0));
    const r = infer(w, P(3000, 1000), { start: P(2000, 0) });
    expect(r.kind).toBe('parallel');
    expect(r.locked).toBe(true);
    w.inference.clearLocks();

    // Show perpendicular, then press down: that one gets locked.
    infer(w, P(2800, -800), { start: P(2000, 0), offset: [0, 2] });
    w.inference.lockAxis('parallel', P(2000, 0));
    expect(infer(w, P(2500, 300), { start: P(2000, 0) }).kind).toBe('perpendicular');
  });

  it('clearLocks releases the lock', () => {
    const w = new World('top');
    w.inference.lockAxis('x', start);
    w.inference.clearLocks();
    expect(w.inference.locked).toBe(false);
  });

  it('Shift locks the inference that is showing', () => {
    const w = new World('top');
    const near = infer(w, P(1500, 0), { start, offset: [0, 4] });
    expect(near.kind).toBe('axis');
    const held = infer(w, P(1700, 800), { start, lock: true }); // far from the axis, Shift down
    expect(held.kind).toBe('axis');
    expect(held.locked).toBe(true);
    expect(held.point.y).toBeCloseTo(0, 6);
    const released = infer(w, P(1700, 800), { start, lock: false });
    expect(released.kind).toBe('ground');
  });

  it("Shift on a face locks to that face's plane", () => {
    const w = new World('iso');
    w.draw(P(0, 0, 0), P(1000, 0, 0), P(1000, 0, 800), P(0, 0, 800), P(0, 0, 0)); // wall on y = 0
    const onWall = infer(w, P(500, 0, 400));
    expect(onWall.kind).toBe('onFace');
    // Where the pointer would normally hit the ground behind the wall.
    const held = infer(w, w.px(P(500, 3000, 0)), { lock: true });
    expect(held.locked).toBe(true);
    expect(held.point.y).toBeCloseTo(0, 6);
    expect(infer(w, w.px(P(500, 3000, 0)), { lock: false }).point.y).toBeGreaterThan(1000);
  });

  it('Shift with nothing worth locking does nothing', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0));
    infer(w, P(0, 0)); // an endpoint
    const r = infer(w, P(2000, 500), { lock: true });
    expect(r.locked).toBeUndefined();
  });

  it('an arrow lock wins over a Shift lock', () => {
    const w = new World('top');
    infer(w, P(1500, 0), { start, offset: [0, 4] });
    infer(w, P(1500, 0), { start, lock: true, offset: [0, 4] }); // Shift lock on the red axis
    w.inference.lockAxis('y', start);
    const r = infer(w, P(900, 1200), { start, lock: true });
    expect(r.tooltip).toBe('On Green Axis');
  });
});

describe('InferenceEngine: constrained to a line', () => {
  const up = { origin: P(0, 0, 0), dir: P(0, 0, 1) };

  function inferOnLine(w: World, at: { x: number; y: number }): InferenceResult {
    const pick = w.picker.pick(at.x, at.y, 6, ALL);
    return w.inference.infer(
      pick,
      at.x,
      at.y,
      { start: P(0, 0, 0), line: up },
      { radius: 6, lockHeld: false, time: w.now },
    )!;
  }

  it('projects a snapped vertex onto the line, with a guide from the vertex', () => {
    const w = new World('front');
    w.draw(P(2000, 0, 0), P(2000, 0, 2400));
    const r = inferOnLine(w, w.px(P(2000, 0, 2400)));
    expect(r.kind).toBe('endpoint');
    expect(r.tooltip).toBe('Endpoint');
    expect(r.point.distanceTo(P(0, 0, 2400))).toBeLessThan(1e-6);
    expect(r.guides).toHaveLength(1);
    expect(r.guides[0]!.from.distanceTo(P(2000, 0, 2400))).toBeLessThan(1e-6);
    expect(r.line!.dir.z).toBeCloseTo(1, 9);
  });

  it('follows the pointer along the line when nothing snaps', () => {
    const w = new World('front');
    const at = w.px(P(300, 0, 1200));
    const r = inferOnLine(w, at);
    expect(r.kind).toBe('onLine');
    expect(r.point.x).toBeCloseTo(0, 6);
    expect(r.point.y).toBeCloseTo(0, 6);
    expect(Math.abs(r.point.z - 1200)).toBeLessThan(20); // perspective: the ray passes close to, not through, 1.2 m
  });
});

describe('InferenceEngine: shapes and roles (Snap marker shapes and colours)', () => {
  const look = (r: { tooltip: string; role: string; shape: string }) => [r.tooltip, r.role, r.shape];

  it('changes from a gold square to a gold triangle between an endpoint and the midpoint', () => {
    const w = new World('top');
    w.draw(P(500, 500), P(1500, 500));
    expect(look(infer(w, P(500, 500), { offset: [2, 2] }))).toEqual(['Endpoint', 'snapPoint', 'square']);
    expect(look(infer(w, P(1000, 500), { offset: [2, 2] }))).toEqual(['Midpoint', 'snapPoint', 'triangle']);
  });

  it('shows On Edge as a pink hourglass and On Face as a pink hollow diamond', () => {
    const w = new World('top');
    w.draw(P(500, 500), P(1500, 500), P(1500, 1500), P(500, 1500), P(500, 500));
    expect(look(infer(w, P(750, 500), { offset: [0, 2] }))).toEqual(['On Edge', 'snapOn', 'hourglass']);
    expect(look(infer(w, P(900, 1100)))).toEqual(['On Face', 'snapOn', 'diamondOutline']);
  });

  it('shows an axis snap from the start point as a bar along that axis, in its colour', () => {
    const w = new World('top');
    const r = infer(w, P(2000, 1500), { start: P(2000, 500), offset: [3, 0] });
    expect(look(r)).toEqual(['On Green Axis', 'axisY', 'bar']);
    expect(r.barDir!.toArray()).toEqual([0, 1, 0]);
    expect(r.lineRole).toBe('axisY');
    expect(r.guides.map((g) => g.role)).toEqual(['axisY']);
  });

  it('shows From Point as a bar along its axis', () => {
    const w = new World('top');
    w.draw(P(500, 500), P(500, 900));
    rest(w, P(500, 900), TRACK_DWELL_MS + 20);
    const r = infer(w, P(1700, 900), { offset: [0, 3] });
    expect(look(r)).toEqual(['From Point', 'axisX', 'bar']);
  });

  it('shows a guide point as a plus in the guide colour', () => {
    const w = new World('top');
    w.history.run('Guide', (e) => void e.addGuidePoint(P(1200, 800)));
    expect(look(infer(w, P(1200, 800)))).toEqual(['Guide Point', 'guide', 'plus']);
  });

  it('keeps the axis for a rubber band locked to it, and draws the line from a snapped point as a guide', () => {
    const w = new World('top');
    w.draw(P(1500, 1500), P(1500, 2000));
    const start = P(500, 500);
    infer(w, P(900, 500), { start });
    w.inference.lockAxis('x', start);
    const r = infer(w, P(1500, 1500), { start });
    expect([r.tooltip, r.role, r.shape, r.lineRole]).toEqual(['Endpoint', 'snapPoint', 'square', 'axisX']);
    expect(r.guides.map((g) => g.role)).toEqual(['axisX', 'guide']);
  });
});

describe('InferenceEngine: limited to the face under the pointer', () => {
  /** A 1000 mm square, loose or as a group moved 2 m along red, seen from above. */
  function surfaceWorld(grouped = false) {
    const w = new World('top', 2000);
    const entities = grouped
      ? w.model.root.addGroup(new Matrix4().makeTranslation(2000, 0, 0), 'Square').entities
      : w.model.root;
    addPolyline(entities, [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)], { closed: true });
    w.model.notify(w.model.root.takeChanges());
    return w;
  }

  function on(w: World, at: Vector3, o: { offset?: [number, number]; lock?: boolean } = {}) {
    const base = w.px(at);
    const px = { x: base.x + (o.offset?.[0] ?? 0), y: base.y + (o.offset?.[1] ?? 0) };
    const pick = w.picker.pick(px.x, px.y, 6, { ...ALL, nodes: true });
    return w.inference.infer(
      pick,
      px.x,
      px.y,
      { start: null, onSurface: true },
      { radius: 6, lockHeld: o.lock ?? false, time: w.now },
    );
  }

  it.each([false, true])('snaps to a corner, midpoint and edge of the face (in a group: %s)', (grouped) => {
    const w = surfaceWorld(grouped);
    const x = grouped ? 2000 : 0;
    // Each pointer is a few pixels inside the face from what it snaps to.
    const corner = on(w, P(x + 1000, 1000), { offset: [-3, 3] })!;
    expect(corner.kind).toBe('endpoint');
    expect(corner.point.distanceTo(P(x + 1000, 1000))).toBeLessThan(1e-6);
    const mid = on(w, P(x + 500, 0), { offset: [2, -3] })!;
    expect(mid.kind).toBe('midpoint');
    expect(mid.point.distanceTo(P(x + 500, 0))).toBeLessThan(1e-6);
    const edge = on(w, P(x + 250, 0), { offset: [0, -3] })!;
    expect(edge.kind).toBe('onEdge');
    expect(edge.point.y).toBeCloseTo(0, 6);
    const inside = on(w, P(x + 300, 600))!;
    expect(inside.kind).toBe('onFace');
    expect(inside.point.distanceTo(P(x + 300, 600))).toBeLessThan(1e-6);
    expect(inside.guides).toEqual([]);
  });

  it('does not snap to a corner behind the face (A point behind the face)', () => {
    const w = new World('top', 2000);
    // A loose corner under the middle of a group's square.
    w.draw(P(300, 300, -500), P(600, 300, -500));
    const group = w.model.root.addGroup(new Matrix4(), 'Above');
    addPolyline(group.entities, [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)], { closed: true });
    w.model.notify(w.model.root.takeChanges());
    const r = on(w, P(300, 300))!;
    expect(r.kind).toBe('onFace');
    expect(r.point.z).toBeCloseTo(0, 6);
  });

  it('does not snap to a corner in front of the face that is off its plane', () => {
    const w = surfaceWorld(true);
    w.draw(P(2300, 300, 400), P(2600, 300, 400));
    const r = on(w, P(2300, 300, 400))!;
    expect(r.kind).toBe('onFace');
    // The face's point under the pointer: seen where the corner is, and on the face.
    expect(r.point.z).toBeCloseTo(0, 6);
    const seen = w.px(r.point);
    expect(Math.hypot(seen.x - w.px(P(2300, 300, 400)).x, seen.y - w.px(P(2300, 300, 400)).y)).toBeLessThan(1e-3);
  });

  it('gives nothing where there is no face, even by an edge or the origin', () => {
    const w = surfaceWorld(true);
    expect(on(w, P(1500, 500))).toBeNull();
    expect(on(w, P(0, 0))).toBeNull();
  });

  it('is not moved by an axis or Shift lock', () => {
    const w = surfaceWorld(true);
    infer(w, P(900, 500), { start: P(500, 500) });
    w.inference.lockAxis('x', P(500, 500));
    const r = on(w, P(2300, 600))!;
    expect(r.point.distanceTo(P(2300, 600))).toBeLessThan(1e-6);
    expect(r.locked).toBeUndefined();
    w.inference.clearLocks();
    on(w, P(2300, 600));
    expect(on(w, P(2700, 200), { lock: true })!.point.distanceTo(P(2700, 200))).toBeLessThan(1e-6);
    expect(w.inference.locked).toBe(false);
  });
});

describe('InferenceEngine: free placement while Alt is held', () => {
  const start = P(0, 0);
  const square = () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    return w;
  };
  /** Where, in pixels, a result is seen. */
  const seen = (w: World, r: InferenceResult) => w.px(r.point);

  it('gives the point of the face under the pointer near a corner, not the corner (Near a corner)', () => {
    const w = square();
    const corner = w.px(P(1000, 1000));
    const at = { x: corner.x - 3, y: corner.y + 2 };
    expect(infer(w, at, { start }).kind).toBe('endpoint'); // snapping on
    const r = infer(w, at, { start, free: true });
    expect([r.kind, r.tooltip, r.shape, r.role]).toEqual(['free', 'Free', 'dot', 'free']);
    expect(r.point.distanceTo(P(1000, 1000))).toBeGreaterThan(1);
    expect(seen(w, r).x).toBeCloseTo(at.x, 3);
    expect(seen(w, r).y).toBeCloseTo(at.y, 3);
    expect(r.onModel).toBe(true); // the point of a face, as "On Face"
    expect(r.guides).toEqual([]);
  });

  it('is no midpoint, edge point, guide point or origin either', () => {
    const w = square();
    w.history.run('Guide', (e) => e.addGuidePoint(P(1500, 500)));
    for (const target of [P(500, 0), P(1000, 500), P(1500, 500), P(0, 0)]) {
      const r = infer(w, target, { start: P(300, 300), free: true, offset: [2, 3] });
      expect(r.kind, `at ${target.toArray()}`).toBe('free');
    }
  });

  it('gives the point on the ground with no snap, though aligned with an axis (Along an axis)', () => {
    const w = new World('top');
    const near = infer(w, P(1500, 0), { start, offset: [0, 4] });
    expect(near.kind).toBe('axis');
    const r = infer(w, P(1500, 0), { start, offset: [0, 4], free: true });
    expect(r.kind).toBe('free');
    expect(r.tooltip).toBe('Free');
    expect(r.point.y).not.toBeCloseTo(0, 3);
    expect(r.point.z).toBeCloseTo(0, 6);
    expect(r.onModel).toBeUndefined(); // the fallback plane, not the model
  });

  it('follows the pointer again, as a snap, when Alt is let go without moving (Alt released)', () => {
    const w = square();
    const corner = w.px(P(1000, 1000));
    const at = { x: corner.x + 3, y: corner.y - 2 };
    expect(infer(w, at, { start, free: true }).kind).toBe('free');
    const r = infer(w, at, { start });
    expect(r.kind).toBe('endpoint');
    expect(r.point.distanceTo(P(1000, 1000))).toBeLessThan(1e-6);
  });

  it('holds an arrow lock to its line from the pointer ray alone (Blue lock with Alt)', () => {
    const w = new World('iso');
    w.history.run('Guide', (e) => e.addGuidePoint(P(800, 0, 1200)));
    w.inference.lockAxis('z', start);
    const at = w.px(P(800, 0, 1200));
    const snapped = infer(w, at, { start, offset: [4, 2] });
    expect([snapped.kind, snapped.locked]).toEqual(['guidePoint', true]);
    expect(snapped.point.z).toBeCloseTo(1200, 6);

    const r = infer(w, at, { start, offset: [4, 2], free: true });
    expect([r.kind, r.tooltip, r.locked]).toEqual(['axis', 'On Blue Axis', true]);
    expect(r.point.x).toBeCloseTo(0, 6);
    expect(r.point.y).toBeCloseTo(0, 6);
    const ray = w.picker.ray(at.x + 4, at.y + 2);
    expect(r.point.distanceTo(lineRayClosest(start, new Vector3(0, 0, 1), ray)!)).toBeLessThan(1e-6);
    expect(Math.abs(r.point.z - 1200)).toBeGreaterThan(1);
  });

  it('keeps a Shift lock made before, and drops it when Shift is let go', () => {
    const w = new World('top');
    infer(w, P(1500, 0), { start, offset: [0, 4] });
    infer(w, P(1500, 0), { start, offset: [0, 4], lock: true }); // locked on the red axis
    const held = infer(w, P(1700, 800), { start, lock: true, free: true });
    expect([held.kind, held.locked]).toEqual(['axis', true]);
    expect(held.point.y).toBeCloseTo(0, 6);
    expect(Math.abs(held.point.x - 1700)).toBeLessThan(5); // follows the pointer along the axis
    const released = infer(w, P(1700, 800), { start, free: true });
    expect([released.kind, released.locked]).toEqual(['free', undefined]);
    expect(w.inference.locked).toBe(false);
  });

  it('locks nothing when Shift is pressed after Alt (Shift after Alt)', () => {
    const w = new World('top');
    infer(w, P(1500, 0), { start, offset: [0, 4] }); // an axis snap is showing
    infer(w, P(1500, 0), { start, offset: [0, 4], free: true }); // Alt
    const r = infer(w, P(1700, 800), { start, free: true, lock: true }); // then Shift
    expect([r.kind, r.locked]).toEqual(['free', undefined]);
    expect(w.inference.locked).toBe(false);
    const after = infer(w, P(1700, 800), { start, lock: true }); // Alt let go, Shift still down
    expect(after.locked).toBeUndefined();
  });

  it('remembers no point and no reference edge from resting', () => {
    const w = square();
    rest(w, P(0, 0), TRACK_DWELL_MS + 20, { start: P(500, 500), free: true });
    expect(w.inference.trackedPoints).toHaveLength(0);
    rest(w, P(500, 0), EDGE_DWELL_MS + 20, { start: P(500, 500), free: true, offset: [0, 2] });
    expect(w.inference.edgeReference).toBeNull();
    // A rest that began under Alt does not carry over once it is let go.
    infer(w, P(0, 0), { start: P(500, 500) });
    expect(w.inference.trackedPoints).toHaveLength(0);
  });
});
