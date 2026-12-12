import { MathUtils, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { drawingBasis } from '../src/core/geometry';
import { addEdge } from '../src/core/ops/addEdge';
import { curveEdges } from '../src/core/ops/query';
import { CameraController } from '../src/render/CameraController';
import { ArcTool } from '../src/tools/ArcTool';
import { CircleTool } from '../src/tools/CircleTool';
import { EraserTool } from '../src/tools/EraserTool';
import { PolygonTool } from '../src/tools/PolygonTool';
import { RectangleTool } from '../src/tools/RectangleTool';
import { SelectTool } from '../src/tools/SelectTool';
import { P, World } from './helpers';

function area(outer: { position: { x: number; y: number; z: number } }[]): number {
  let s = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i]!.position;
    const b = outer[(i + 1) % outer.length]!.position;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

describe('RectangleTool', () => {
  it('two clicks on the ground make a rectangular face', () => {
    const w = new World('top');
    const tool = new RectangleTool();
    w.use(tool);
    w.click(P(0, 0));
    w.click(P(1000, 500));
    expect(w.edges).toHaveLength(4);
    expect(w.faces).toHaveLength(1);
    expect(area(w.faces[0]!.outer)).toBeCloseTo(5e5, 3);
  });

  it('can start from an axis, which holds no geometry', () => {
    const w = new World('top');
    w.use(new RectangleTool());
    const near = w.px(P(1500, 0));
    w.click({ x: near.x, y: near.y + 4 }); // a few pixels off the red axis: it snaps onto it
    w.click(P(2500, 800));
    expect(w.faces).toHaveLength(1);
    const corners = w.faces[0]!.outer.map((v) => v.position);
    expect(corners.filter((p) => Math.abs(p.y) < 1e-6)).toHaveLength(2); // one side lies on the axis
    expect(Math.max(...corners.map((p) => p.y))).toBeCloseTo(800, 3);
  });

  it('one drag draws the same rectangle', () => {
    const w = new World('top');
    w.use(new RectangleTool());
    w.drag([P(0, 0), P(500, 300), P(1000, 500)]);
    expect(w.edges).toHaveLength(4);
    expect(w.faces).toHaveLength(1);
  });

  it('drawn on a face, makes a hole and an island', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(2000, 0), P(2000, 2000), P(0, 2000), P(0, 0));
    w.use(new RectangleTool());
    w.click(P(500, 500));
    w.click(P(1000, 1000));
    expect(w.faces).toHaveLength(2);
    const host = w.faces.find((f) => f.inner.length > 0)!;
    expect(host.inner).toHaveLength(1);
    const island = w.faces.find((f) => f.inner.length === 0)!;
    expect(area(island.outer)).toBeCloseTo(2.5e5, 3);
  });

  it('overlapping a face edge makes three faces', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.use(new RectangleTool());
    w.click(P(500, 0));
    w.click(P(1500, 500));
    expect(w.faces).toHaveLength(3);
  });

  it('types w,h for exact sizes in the display unit', () => {
    const w = new World('top');
    const tool = new RectangleTool();
    w.use(tool);
    w.click(P(0, 0));
    w.send('move', P(100, 50)); // live drag direction: +x, +y
    expect(tool.onVcbInput('3,2')).toBe(true);
    expect(w.faces).toHaveLength(1);
    expect(area(w.faces[0]!.outer)).toBeCloseTo(3000 * 2000, 3);
  });

  it('the → arrow lock draws a vertical rectangle', () => {
    const w = new World('iso');
    const tool = new RectangleTool();
    w.use(tool);
    w.click(P(0, 0, 0));
    tool.onAction({ type: 'lockAxis', axis: 'x' });
    w.click(P(0, 500, 500));
    expect(w.faces).toHaveLength(1);
    expect(Math.abs(w.faces[0]!.normal.x)).toBeCloseTo(1, 6);
  });
});

describe('CircleTool', () => {
  it('has 24 edges by default, one curve and one face', () => {
    const w = new World('top');
    w.use(new CircleTool());
    w.click(P(500, 500));
    w.click(P(1000, 500));
    expect(w.edges).toHaveLength(24);
    expect(w.model.root.curves.size).toBe(1);
    const curveId = w.edges[0]!.curveId!;
    expect(curveId).toBeDefined();
    expect(curveEdges(w.model.root, curveId)).toHaveLength(24);
    expect(w.faces).toHaveLength(1);
  });

  it('on a rectangle, splits it into two faces (acceptance)', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(2000, 0), P(2000, 2000), P(0, 2000), P(0, 0));
    w.use(new CircleTool());
    w.click(P(1000, 1000));
    w.click(P(1300, 1000));
    expect(w.faces).toHaveLength(2);
  });

  it('clicking one segment selects the whole circle, and erasing one heals the hole', () => {
    const w = new World('top');
    w.draw(P(0, 0), P(2000, 0), P(2000, 2000), P(0, 2000), P(0, 0));
    const circle = new CircleTool();
    w.use(circle);
    w.click(P(1000, 1000));
    w.click(P(1300, 1000));
    expect(w.faces).toHaveLength(2);

    const edge = w.edges.find((e) => e.curveId)!;
    const onCircle = edge.start.position.clone();

    w.use(new SelectTool());
    w.click(onCircle);
    expect(w.selection.edges.size).toBe(24);

    w.use(new EraserTool());
    w.click(onCircle);
    expect(w.model.root.curves.size).toBe(0);
    expect(w.faces).toHaveLength(1);
    expect(w.faces[0]!.inner).toHaveLength(0);
  });

  it('Ns sets the segment count, and a typed radius commits exactly', () => {
    const w = new World('top');
    const tool = new CircleTool();
    w.use(tool);
    w.click(P(0, 0));
    expect(tool.onVcbInput('12s')).toBe(true);
    w.send('move', P(1000, 0)); // gives the direction; the origin would snap a 1 mm move back onto itself
    expect(tool.onVcbInput('500mm')).toBe(true);
    expect(w.edges).toHaveLength(12);
    const r = w.edges[0]!.start.position.distanceTo(P(0, 0));
    expect(r).toBeCloseTo(500, 3);
  });
});

describe('PolygonTool', () => {
  it('has 6 edges by default', () => {
    const w = new World('top');
    w.use(new PolygonTool());
    w.click(P(0, 0));
    w.click(P(500, 0));
    expect(w.edges).toHaveLength(6);
  });

  it('a Ctrl tap switches between circumscribed and inscribed radius', () => {
    const circumscribed = new World('top');
    const a = new PolygonTool();
    circumscribed.use(a);
    circumscribed.click(P(0, 0));
    circumscribed.click(P(500, 0)); // circumscribed (the default): vertex at the typed radius
    expect(circumscribed.edges[0]!.start.position.distanceTo(P(0, 0))).toBeCloseTo(500, 3);

    const inscribed = new World('top');
    const b = new PolygonTool();
    inscribed.use(b);
    b.onAction({ type: 'toggleFromCenter' });
    inscribed.click(P(0, 0));
    inscribed.click(P(500, 0)); // inscribed: vertex further out than the typed radius
    expect(inscribed.edges[0]!.start.position.distanceTo(P(0, 0))).toBeGreaterThan(500);
  });
});

describe('a radius typed with the pointer still on the centre', () => {
  const planes = [
    { plane: 'flat', lock: null, along: P(1, 0, 0) },
    { plane: 'upright, locked with →', lock: 'x', along: P(0, 1, 0) },
    { plane: 'upright, locked with ←', lock: 'y', along: P(1, 0, 0) },
  ] as const;
  const tools = [
    { name: 'circle', make: () => new CircleTool(), sides: 24 },
    { name: 'polygon', make: () => new PolygonTool(), sides: 6 },
  ];
  const centres = [P(0, 0), P(700, 300)];

  describe.each(tools)('$name', ({ make, sides }) => {
    it.each(planes)('is drawn on a plane that is $plane', ({ lock, along }) => {
      for (const centre of centres) {
        const w = new World('iso');
        const tool = make();
        w.use(tool);
        if (lock) tool.onAction({ type: 'lockAxis', axis: lock });
        w.click(centre);
        w.hoverAt(centre); // the app sends the resting pointer's position again after a click
        expect(tool.onVcbInput('500mm')).toBe(true);
        expect(w.edges).toHaveLength(sides);
        const corners = w.faces[0]!.outer.map((v) => v.position);
        for (const corner of corners) expect(corner.distanceTo(centre)).toBeCloseTo(500, 3);
        // With no direction to go by, a corner lies along the plane's first axis.
        const first = centre.clone().addScaledVector(along, 500);
        expect(Math.min(...corners.map((corner) => corner.distanceTo(first)))).toBeCloseTo(0, 3);
      }
    });
  });
});

describe('ArcTool', () => {
  it('starts and ends exactly at the clicked points', () => {
    const w = new World('top');
    w.use(new ArcTool());
    w.click(P(0, 0));
    w.click(P(1000, 0));
    w.click(P(500, 300));
    expect(w.edges).toHaveLength(12);
    const starts = w.edges.map((e) => e.start.position).concat(w.edges.map((e) => e.end.position));
    expect(starts.some((p) => p.distanceTo(P(0, 0)) < 1e-6)).toBe(true);
    expect(starts.some((p) => p.distanceTo(P(1000, 0)) < 1e-6)).toBe(true);
  });

  it('0.6r gives the exact radius (acceptance)', () => {
    const w = new World('top');
    const tool = new ArcTool();
    w.use(tool);
    w.click(P(0, 0));
    w.click(P(1000, 0));
    w.send('move', P(500, 300));
    expect(tool.onVcbInput('0.6r')).toBe(true);
    const curve = [...w.model.root.curves.values()][0]!;
    expect(curve.radius).toBeCloseTo(600, 3);
  });

  it('cuts a rectangle corner into two faces (acceptance)', () => {
    // A small World (zoomed in) so the bulge point at (350,20) clears the inference
    // pick/line radius around the rectangle's edges and the start point's axis guides.
    const w = new World('top', 200);
    w.draw(P(0, 0), P(400, 0), P(400, 400), P(0, 400), P(0, 0));
    w.use(new ArcTool());
    w.click(P(300, 0));
    w.click(P(400, 100));
    w.click(P(350, 20));
    expect(w.faces).toHaveLength(2);
  });

  it('snaps the bulge to the tangent of the edge at the start point', () => {
    const w = new World('top');
    w.draw(P(-1000, 0), P(0, 0)); // an edge ending at the origin, pointing along +x
    const tool = new ArcTool();
    w.use(tool);
    w.click(P(0, 0));
    w.click(P(0, 1000));
    // The tangent circle at (0,0) tangent to the x-axis through (0,1000) has its center
    // at (0,500), radius 500; (520,480) sits close to that circle on the bulging side.
    w.send('move', P(520, 480));
    w.click(P(520, 480));
    const curve = [...w.model.root.curves.values()][0]!;
    expect(curve.center.distanceTo(P(0, 500))).toBeLessThan(5);
    expect(curve.radius).toBeCloseTo(500, 0);
  });
});

describe('Shapes stick their sides to the axes', () => {
  const unit = (x: number, y: number, z: number) => new Vector3(x, y, z).normalize();
  const dirs = (basis: { u: Vector3; v: Vector3 }) => [basis.u, basis.v];

  it('keeps the world axes on the ground, a wall and a roof tilted about one axis', () => {
    const o = new Vector3();
    const ground = drawingBasis(unit(0, 0, 1), o);
    expect([ground.u.toArray(), ground.v.toArray()]).toEqual([
      [1, 0, 0],
      [0, 1, 0],
    ]);
    const roof = drawingBasis(unit(1, 0, 1), o); // tilted about Y: level along Y, the slope along X and Z
    expect(roof.u.distanceTo(unit(0, 1, 0))).toBeLessThan(1e-9);
    expect(Math.abs(roof.v.y)).toBeLessThan(1e-9);
  });

  it('on a roof tilted both ways, the first side runs along an axis seen from above', () => {
    const n = unit(-0.25, -0.1, 1);
    const b = drawingBasis(n, new Vector3());
    // The normal leans less away from Y, so the first side lies in the vertical plane through Y: x is constant.
    expect(b.u.x).toBeCloseTo(0, 9);
    expect(Math.abs(b.u.y)).toBeGreaterThan(0.5);
    // An orthonormal frame in the plane, right-handed about the normal.
    expect(b.u.dot(n)).toBeCloseTo(0, 9);
    expect(b.v.dot(n)).toBeCloseTo(0, 9);
    expect(b.u.dot(b.v)).toBeCloseTo(0, 9);
    expect(b.u.clone().cross(b.v).distanceTo(n)).toBeLessThan(1e-9);
    // A steep roof (where the old frame was level + slope) is framed the same way.
    const steep = drawingBasis(unit(-0.5, -0.2, 1), new Vector3());
    expect(steep.u.x).toBeCloseTo(0, 9);
    expect(Math.abs(steep.u.y)).toBeGreaterThan(0.5);
    // And the other lean picks the other axis.
    const c = drawingBasis(unit(-0.1, -0.25, 1), new Vector3());
    expect(c.u.y).toBeCloseTo(0, 9);
    expect(Math.abs(c.u.x)).toBeGreaterThan(0.5);
    expect(dirs(c)).toHaveLength(2);
  });

  it('on an angled wall, the sides are horizontal and vertical', () => {
    const b = drawingBasis(unit(1, 1, 0), new Vector3());
    expect(b.u.z).toBeCloseTo(0, 9);
    expect(Math.abs(b.v.z)).toBeCloseTo(1, 9);
  });

  it('a rectangle drawn on a roof tilted both ways has a side along an axis seen from above', () => {
    const w = new World('iso');
    const tool = new RectangleTool();
    w.use(tool);
    // A 4 m roof, z = (x + 0.4 y) / 2, about 27° steep: it falls towards +x and +y, and leans more towards x.
    const roof = (x: number, y: number) => P(x, y, (x + 0.4 * y) / 2);
    w.draw(roof(0, 0), roof(4000, 0), roof(4000, 4000), roof(0, 4000), roof(0, 0));
    expect(w.faces).toHaveLength(1);
    w.click(roof(1000, 1000));
    w.click(roof(2500, 2000));
    const rectangle = w.faces.find((f) => f.inner.length === 0);
    expect(rectangle).toBeDefined();
    const p = rectangle!.outer.map((v) => v.position);
    const sides = p.map((a, i) => a.clone().sub(p[(i + 1) % 4]!));
    // The normal leans less away from Y, so two sides lie in vertical planes through Y (x constant),
    // which seen from above run along Y. The other two are perpendicular to them, in the face.
    expect(sides.filter((s) => Math.abs(s.x) < 1e-6)).toHaveLength(2);
    expect(sides.filter((s) => s.length() > 1 && Math.abs(s.x) < 1e-6).every((s) => Math.abs(s.y) > 100)).toBe(true);
    const roofNormal = rectangle!.normal;
    for (const s of sides) expect(Math.abs(s.dot(roofNormal))).toBeLessThan(1e-6);
    for (let i = 0; i < 4; i++) expect(Math.abs(sides[i]!.dot(sides[(i + 1) % 4]!))).toBeLessThan(1e-3);
  });
});

describe('Drawing plane', () => {
  const deg = MathUtils.degToRad;

  /** A world seen as the app first shows it, or from another yaw and elevation, in degrees. */
  function seen(yaw?: number, elevation?: number) {
    const w = new World('iso');
    const start = new CameraController().savedView();
    w.camera.restoreView(
      yaw === undefined ? start : { ...w.camera.savedView(), yaw: deg(yaw), elevation: deg(elevation!) },
    );
    return w;
  }

  const vertices = (w: World, entities = w.model.root) => [...entities.vertices.values()].map((v) => v.position);
  /** The axes along which all these points have one value: the normal of an upright or level shape. */
  const flatAlong = (points: Vector3[]) =>
    (['x', 'y', 'z'] as const).filter((axis) => points.every((p) => Math.abs(p[axis] - points[0]![axis]) < 1e-6));

  function rectangle(w: World, from: Vector3, to: Vector3) {
    w.use(new RectangleTool());
    w.click(from);
    w.click(to);
  }

  it('lays the first rectangle from the starting view flat on the ground', () => {
    const w = seen();
    const tool = new RectangleTool();
    w.use(tool);
    w.click(P(-1000, -800));
    w.hoverAt(P(500, 400));
    expect(tool.onVcbInput('4,3')).toBe(true);
    const points = vertices(w);
    expect(points).toHaveLength(4);
    expect(points.every((p) => Math.abs(p.z) < 1e-6)).toBe(true);
    const spans = (['x', 'y'] as const).map(
      (axis) => Math.max(...points.map((p) => p[axis])) - Math.min(...points.map((p) => p[axis])),
    );
    expect(spans.map(Math.round)).toEqual([4000, 3000]);
  });

  it.each([
    ['circle', () => new CircleTool(), [P(500, 700), P(1100, 900)]],
    ['polygon', () => new PolygonTool(), [P(500, 700), P(1100, 900)]],
    ['arc', () => new ArcTool(), [P(500, 700), P(1500, 900), P(900, 1300)]],
  ] as const)('lays a %s from the isometric view flat on the ground', (_name, make, clicks) => {
    const w = new World('iso');
    w.use(make());
    for (const at of clicks) w.click(at);
    expect(w.edges.length).toBeGreaterThan(2);
    expect(flatAlong(vertices(w))).toEqual(['z']);
    expect(vertices(w)[0]!.z).toBeCloseTo(0, 6);
  });

  it('stands a rectangle upright from a level view', () => {
    const w = seen(-90, 0); // looking level along green
    rectangle(w, P(400, 700), P(1500, 700, 900));
    expect(flatAlong(vertices(w))).toEqual(['y']);
  });

  it.each([
    [14, 'y'],
    [16, 'z'],
  ])('counts a view %s° down as level or not (the normal is %s)', (elevation, normal) => {
    const w = seen(-90, elevation);
    w.use(new RectangleTool());
    w.click(P(400, 700));
    w.click(normal === 'z' ? P(1500, 1600) : P(1500, 700, 900));
    expect(flatAlong(vertices(w))).toEqual([normal]);
  });

  it.each([
    ['on an edge', P(300, 700)],
    ['on a corner', P(2000, 700)],
  ])('stands a rectangle started %s upright where green faces the camera most', (_name, from) => {
    const w = seen();
    w.draw(P(-2000, 700), P(2000, 700));
    rectangle(w, from, P(from.x + 1500, 700, 600));
    expect(w.faces).toHaveLength(1);
    expect(flatAlong(w.faces[0]!.outer.map((v) => v.position))).toEqual(['y']);
  });

  it('stands a rectangle started on a corner of a group upright too', () => {
    const w = seen();
    const group = w.model.root.addGroup(new Matrix4(), 'Edge');
    addEdge(group.entities, P(-2000, 700), P(500, 700));
    w.model.notify(w.model.root.takeChanges());
    rectangle(w, P(500, 700), P(2000, 700, 600));
    expect(flatAlong(vertices(w))).toEqual(['y']);
  });

  it('keeps level with the axes of a tipped group being edited', () => {
    // Level in the world, but steeply along the group's blue axis, with its red axis facing most.
    const w = seen(-40, 0);
    const group = w.model.root.addGroup(new Matrix4().makeRotationX(Math.PI / 2), 'Tipped');
    addEdge(group.entities, P(-3000, -3000, -500), P(-2500, -3000, -500));
    w.model.notify(w.model.root.takeChanges());
    w.model.setContext([group.id]);
    // The group's ground is the world's x-z plane.
    rectangle(w, P(300, 0, 200), P(1300, 0, 900));
    expect(w.model.activeEntities.faces.size).toBe(1);
    const face = [...w.model.activeEntities.faces.values()][0]!;
    expect(face.outer.every((v) => Math.abs(v.position.z) < 1e-6)).toBe(true);
  });

  it.each([
    ['flat', P(500, -700), P(500, -700, 800), 'On Blue Axis'],
    ['upright', P(0, 0), P(0, 1500), 'On Green Axis'],
  ])('offers no axis out of the plane at the first corner (%s)', (_plane, from, along, axis) => {
    const w = seen();
    const tool = new RectangleTool();
    w.use(tool);
    if (axis === 'On Green Axis') tool.onAction({ type: 'lockAxis', axis: 'y' });
    w.click(from);
    const at = w.px(along);
    const pick = w.picker.pick(at.x, at.y, 8, tool.pickFilter);
    const snap = w.inference.infer(pick, at.x, at.y, tool.inferenceContext(), {
      radius: 8,
      lockHeld: false,
      time: w.now,
    });
    expect(snap?.tooltip).not.toBe(axis);
    w.click(along);
    expect(w.faces).toHaveLength(1);
  });

  it('still snaps along an axis that lies in the plane', () => {
    const w = seen();
    w.use(new RectangleTool());
    w.click(P(500, -700));
    w.hoverAt(P(1700, -700));
    expect(w.overlay.preview!.role).toBe('axisX');
  });

  it('chooses the plane as for "On Face" and the ground when the first corner is placed freely with Alt', () => {
    const free = { modifiers: { noSnap: true } };
    // On a wall, a few pixels from its corner, where snapping would take the corner: the wall's plane.
    const w = seen();
    w.draw(P(0, 0, 0), P(2000, 0, 0), P(2000, 0, 1500), P(0, 0, 1500), P(0, 0, 0));
    w.use(new RectangleTool());
    const corner = w.px(P(2000, 0, 1500));
    w.click({ x: corner.x - 4, y: corner.y + 4 }, free);
    w.click(P(700, 0, 500), free);
    const wall = w.faces.filter((f) => f.outer.length === 4 && f.outer.every((v) => v.position.y === 0));
    expect(wall.length).toBeGreaterThan(1); // the rectangle split the wall: it lies in its plane

    // Over nothing: level on the ground, from the isometric view, as with snapping.
    const g = seen();
    g.use(new RectangleTool());
    g.click(P(500, 700), free);
    g.click(P(1100, 900), free);
    expect(flatAlong(vertices(g))).toEqual(['z']);
    expect(vertices(g)[0]!.z).toBeCloseTo(0, 6);
  });

  it.each(['before', 'after'])('takes an arrow lock pressed %s the first click over the level plane', (when) => {
    const w = seen();
    const tool = new RectangleTool();
    w.use(tool);
    if (when === 'before') tool.onAction({ type: 'lockAxis', axis: 'x' });
    w.click(P(500, 700));
    if (when === 'after') tool.onAction({ type: 'lockAxis', axis: 'x' });
    w.click(P(500, 1700, 900));
    expect(flatAlong(vertices(w))).toEqual(['x']);
  });
});

describe('shape preview colours', () => {
  it('previews a shape in ink, and in the axis colour while its corner runs along an axis from the start', () => {
    const w = new World('top');
    w.use(new RectangleTool());
    w.click(P(500, 500));
    w.hoverAt(P(1700, 1300));
    expect(w.overlay.preview!.role).toBe('ink');
    w.use(new CircleTool());
    w.click(P(500, 500));
    w.hoverAt(P(1700, 500));
    expect(w.overlay.preview!.role).toBe('axisX');
  });

  it("previews an arc's chord and bulge in ink", () => {
    const w = new World('top');
    w.use(new ArcTool());
    w.click(P(500, 500));
    w.hoverAt(P(1500, 900));
    expect(w.overlay.preview!.role).toBe('ink');
    w.click(P(1500, 900));
    w.hoverAt(P(800, 1100));
    expect(w.overlay.preview!.role).toBe('ink');
  });
});
