import { Box3, MathUtils, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { makeGroup } from '../src/core/ops/group';
import { CameraController, MAX_ELEVATION, MIN_DISTANCE, VIEW_PRESETS } from '../src/render/CameraController';
import { P, World } from './helpers';
import { createNavigationTools } from '../src/tools/NavigationTool';
import { focalLengthToFov, fovToFocalLength, parseFieldOfView } from '../src/units/parse';

const GROUND_POINT = new Vector3(2000, 1500, 0);

function makeCamera(width = 1000, height = 600): CameraController {
  const c = new CameraController();
  c.setViewport(width, height);
  c.pivotResolver = () => GROUND_POINT.clone();
  return c;
}

/** Screen position in CSS px of a world point. */
function toScreen(c: CameraController, p: Vector3): { x: number; y: number } {
  const ndc = p.clone().project(c.camera);
  const { width, height } = c.viewportSize;
  return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };
}

/** The world point on the target's view plane that sits under a screen position. */
function planePointAt(c: CameraController, x: number, y: number): Vector3 {
  const { width, height } = c.viewportSize;
  const { right, up } = c.basis();
  const k = Math.tan(MathUtils.degToRad(c.fovDeg) / 2) * c.state.distance;
  return c.state.target
    .clone()
    .addScaledVector(right, ((x / width) * 2 - 1) * c.aspect * k)
    .addScaledVector(up, (1 - (y / height) * 2) * k);
}

describe.each(['perspective', 'parallel'] as const)('CameraController (%s)', (mode) => {
  it('keeps the orbit pivot at the same screen position', () => {
    const c = makeCamera();
    c.setProjection(mode);
    const before = toScreen(c, GROUND_POINT);
    c.orbit(30, -20, 300, 200, true);
    c.orbit(120, 45, 300, 200, false);
    c.orbit(-60, 10, 300, 200, false);
    c.endGesture();
    const after = toScreen(c, GROUND_POINT);
    expect(after.x).toBeCloseTo(before.x, 3);
    expect(after.y).toBeCloseTo(before.y, 3);
  });

  it('keeps the grabbed point under the cursor while panning', () => {
    const c = makeCamera();
    c.setProjection(mode);
    const before = toScreen(c, GROUND_POINT);
    c.pan(40, -25, before.x, before.y, true);
    c.pan(15, 60, before.x, before.y, false);
    c.endGesture();
    const after = toScreen(c, GROUND_POINT);
    expect(after.x).toBeCloseTo(before.x + 55, 1);
    expect(after.y).toBeCloseTo(before.y + 35, 1);
  });

  it('zooms towards the cursor', () => {
    const c = makeCamera();
    c.setProjection(mode);
    const cursor = { x: 760, y: 180 };
    const before = planePointAt(c, cursor.x, cursor.y);
    c.zoom(2, cursor.x, cursor.y);
    expect(c.state.distance).toBeCloseTo(3000, 6);
    const after = planePointAt(c, cursor.x, cursor.y);
    expect(after.distanceTo(before)).toBeLessThan(1e-6);
  });
});

describe('CameraController', () => {
  it('keeps Z up and never flips over the poles', () => {
    const c = makeCamera();
    c.orbit(0, 100000, 10, 10, true);
    expect(c.state.elevation).toBeCloseTo(MAX_ELEVATION, 9);
    c.orbit(0, -200000, 10, 10, false);
    expect(c.state.elevation).toBeCloseTo(-MAX_ELEVATION, 9);
    expect(c.camera.up.toArray()).toEqual([0, 0, 1]);
  });

  it('does not move the camera when switching projection', () => {
    const c = makeCamera();
    const p0 = c.position();
    c.setProjection('parallel');
    expect(c.orthographic.position.distanceTo(p0)).toBeLessThan(1e-9);
    // The parallel frustum shows the same height as the perspective one at the target.
    const halfH = c.state.distance * Math.tan(MathUtils.degToRad(c.fovDeg) / 2);
    expect(c.orthographic.top).toBeCloseTo(halfH, 6);
  });

  it('clamps zoom distance', () => {
    const c = makeCamera();
    c.zoom(1e9, 500, 300);
    expect(c.state.distance).toBe(2);
    c.zoom(1e-9, 500, 300);
    expect(c.state.distance).toBe(2_000_000);
  });

  it.each([
    ['top', new Vector3(0, 0, 1)],
    ['bottom', new Vector3(0, 0, -1)],
    ['front', new Vector3(0, -1, 0)],
    ['back', new Vector3(0, 1, 0)],
    ['right', new Vector3(1, 0, 0)],
    ['left', new Vector3(-1, 0, 0)],
  ] as const)('%s view places the camera on the expected side', (preset, side) => {
    const c = makeCamera();
    c.setView(preset, false);
    const dir = c.position().sub(c.state.target).normalize();
    expect(dir.dot(side)).toBeGreaterThan(0.9999);
  });

  it('top view has +Y up on screen and iso looks from +X, -Y, +Z', () => {
    const c = makeCamera();
    c.setView('top', false);
    expect(c.basis().up.dot(new Vector3(0, 1, 0))).toBeGreaterThan(0.99);
    c.setView('iso', false);
    const dir = c.position().sub(c.state.target);
    expect(dir.x).toBeGreaterThan(0);
    expect(dir.y).toBeLessThan(0);
    expect(dir.z).toBeGreaterThan(0);
    expect(VIEW_PRESETS.iso.elevation).toBeCloseTo(MathUtils.degToRad(35.264), 6);
  });

  it('animates views over time, taking the shortest way round', () => {
    const c = makeCamera();
    c.state.yaw = MathUtils.degToRad(170);
    c.setView('left', true); // 180°: a 10° move, not a 350° one
    expect(c.animating).toBe(true);
    c.tick(0);
    c.tick(125);
    expect(c.state.yaw).toBeGreaterThan(MathUtils.degToRad(170));
    expect(c.state.yaw).toBeLessThan(MathUtils.degToRad(180));
    expect(c.tick(1000)).toBe(false);
    expect(c.animating).toBe(false);
    expect(c.state.yaw).toBeCloseTo(MathUtils.degToRad(180), 9);
  });

  it('zoom extents fits the box in view', () => {
    const c = makeCamera();
    const box = new Box3(new Vector3(-3000, -2000, 0), new Vector3(7000, 4000, 2500));
    c.zoomExtents(box, false);
    expect(c.state.target.distanceTo(box.getCenter(new Vector3()))).toBeLessThan(1e-9);
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          const ndc = new Vector3(x, y, z).project(c.camera);
          expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(ndc.y)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('zoom extents falls back to a default region for an empty model', () => {
    const c = makeCamera();
    c.zoomExtents(null, false);
    expect(c.state.target.z).toBeCloseTo(1500, 6);
  });

  it('orbits around the point on geometry under the cursor, not just the ground', () => {
    const w = new World('iso');
    w.draw(P(0, 0, 0), P(1000, 0, 0), P(1000, 1000, 0), P(0, 1000, 0), P(0, 0, 0));
    w.camera.pivotResolver = (x, y) => w.picker.surfacePoint(x, y);
    const onBox = P(900, 900, 0); // near the corner, safely on the face mesh
    const { x, y } = w.px(onBox);
    const before = w.px(onBox);
    w.camera.orbit(40, -15, x, y, true);
    w.camera.orbit(-10, 25, x, y, false);
    w.camera.endGesture();
    const after = w.px(onBox);
    expect(after.x).toBeCloseTo(before.x, 3);
    expect(after.y).toBeCloseTo(before.y, 3);
  });

  /** A square 100 mm up, beyond the view target, in a group that is moved 200 mm along red. */
  function groupedSquare(): { w: World; id: number } {
    const w = new World('iso');
    w.draw(P(0, 0, 100), P(1000, 0, 100), P(1000, 1000, 100), P(0, 1000, 100), P(0, 0, 100));
    w.history.run('Group', (e) => {
      const group = makeGroup(e, [...e.edges.values()], [...e.faces.values()])!;
      e.updateGroup(group.id, { transform: new Matrix4().makeTranslation(200, 0, 0) });
    });
    return { w, id: [...w.model.root.groups.keys()][0]! };
  }

  for (const inside of [false, true]) {
    const where = inside ? 'while it is being edited' : 'from outside';
    it(`pan keeps a point on a group under the cursor after zooming in close, ${where}`, () => {
      const { w, id } = groupedSquare();
      if (inside) w.model.enter(id);
      w.camera.pivotResolver = (x, y) => w.picker.surfacePoint(x, y);
      const onFace = P(700, 500, 100); // world space
      for (let i = 0; i < 40; i++) {
        const s = w.px(onFace);
        w.camera.zoom(1.16, s.x + 40, s.y + 3);
      }
      const before = w.px(onFace);
      // The camera's own distance is by now far shorter than the distance to the face.
      expect(w.camera.state.distance).toBeLessThan(w.camera.position().distanceTo(onFace) / 2);
      expect(w.picker.surfacePoint(before.x, before.y)!.distanceTo(onFace)).toBeLessThan(1e-3);
      w.camera.pan(100, -40, before.x, before.y, true);
      const after = w.px(onFace);
      expect(after.x - before.x).toBeCloseTo(100, 3);
      expect(after.y - before.y).toBeCloseTo(-40, 3);
    });
  }

  describe('zoom steps follow the distance to the surface under the cursor', () => {
    /** The grouped square, with zoom wired up as the app does it. `z` puts it before or beyond the view target. */
    function zoomWorld(z: number) {
      const w = new World('iso');
      w.draw(P(0, 0, z), P(1000, 0, z), P(1000, 1000, z), P(0, 1000, z), P(0, 0, z));
      w.history.run('Group', (e) => void makeGroup(e, [...e.edges.values()], [...e.faces.values()]));
      w.camera.zoomResolver = (x, y) => w.picker.surfacePoint(x, y);
      const onFace = P(500, 500, z);
      const depth = () => onFace.clone().sub(w.camera.position()).dot(w.camera.basis().forward);
      const wheel = (factor: number) => {
        const s = w.px(onFace);
        w.camera.zoom(factor, s.x, s.y);
      };
      return { w, onFace, depth, wheel };
    }

    // The view target is at z = 500.
    for (const [z, where] of [
      [100, 'beyond'],
      [900, 'in front of'],
    ] as const) {
      it(`closes in by the same share each step, on a surface ${where} the view target`, () => {
        const { w, onFace, depth, wheel } = zoomWorld(z);
        const at = w.px(onFace);
        for (let i = 0; i < 30; i++) {
          const before = depth();
          wheel(1.16);
          expect(depth() / before).toBeCloseTo(1 / 1.16, 6);
        }
        expect(w.px(onFace).x).toBeCloseTo(at.x, 3);
        expect(w.px(onFace).y).toBeCloseTo(at.y, 3);
      });
    }

    it('stops at the closest zoom, in front of the surface, and backs out again', () => {
      const { depth, wheel } = zoomWorld(100);
      for (let i = 0; i < 100; i++) wheel(1.16);
      expect(depth()).toBeCloseTo(MIN_DISTANCE, 3);
      wheel(0.5);
      expect(depth()).toBeCloseTo(MIN_DISTANCE * 2, 3);
    });

    it('does not back away from a surface that is already closer than that', () => {
      const { w, depth, wheel } = zoomWorld(100);
      for (let i = 0; i < 100; i++) wheel(1.16);
      w.camera.state.target.addScaledVector(w.camera.basis().forward, 1); // 1 mm nearer the face
      w.camera.update();
      const before = depth();
      wheel(1.16);
      expect(depth()).toBeCloseTo(before, 6);
    });

    it('keeps the last step size with the cursor off the model', () => {
      const { w, wheel } = zoomWorld(100);
      for (let i = 0; i < 10; i++) wheel(1.16);
      const distance = w.camera.state.distance;
      w.camera.zoomResolver = () => null;
      w.camera.zoom(2, 450, 350);
      expect(w.camera.state.distance).toBeCloseTo(distance / 2, 6);
    });

    it('is left alone in parallel projection, where the distance is only the scale', () => {
      const { w, wheel } = zoomWorld(100);
      w.camera.setProjection('parallel');
      const distance = w.camera.state.distance;
      wheel(2);
      expect(w.camera.state.distance).toBeCloseTo(distance / 2, 6);
    });
  });

  it('does not hold on to a hidden group', () => {
    const { w, id } = groupedSquare();
    const at = w.px(P(700, 500, 100));
    expect(w.picker.surfacePoint(at.x, at.y)).not.toBeNull();
    w.history.run('Hide', (e) => e.updateGroup(id, { hidden: true }));
    expect(w.picker.surfacePoint(at.x, at.y)).toBeNull();
  });

  it('falls back to the view target when there is no anchor under the cursor', () => {
    const c = makeCamera();
    c.pivotResolver = () => null;
    const t = c.state.target.clone();
    const before = toScreen(c, t);
    c.orbit(50, 20, 10, 10, true);
    const after = toScreen(c, t);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });
});

describe('focal length', () => {
  it('Zoom takes 35mm as a 35 mm lens: the vertical field of view of 24 mm film behind it', () => {
    const w = new World();
    const [, , zoom] = createNavigationTools();
    w.use(zoom!);
    expect(zoom!.onVcbInput('35mm')).toBe(true);
    const expected = (2 * Math.atan(12 / 35) * 180) / Math.PI;
    expect(w.camera.fovDeg).toBeCloseTo(expected, 9);
    expect(w.camera.perspective.fov).toBeCloseTo(expected, 9);
    expect(zoom!.onVcbInput('50 mm')).toBe(true);
    expect(w.camera.fovDeg).toBeCloseTo(26.99, 2);
    // Degrees still work, and nonsense is refused.
    expect(zoom!.onVcbInput('45')).toBe(true);
    expect(w.camera.fovDeg).toBe(45);
    expect(zoom!.onVcbInput('0mm')).toBe(false);
    expect(zoom!.onVcbInput('5mm')).toBe(false); // about 135°: wider than the 120° the camera allows
    expect(w.camera.fovDeg).toBe(45);
  });

  it('converts between focal length and field of view', () => {
    expect(focalLengthToFov(fovToFocalLength(35))).toBeCloseTo(35, 9);
    expect(parseFieldOfView('35mm')).toBeCloseTo(37.85, 2);
    expect(parseFieldOfView('60°')).toBe(60);
    expect(parseFieldOfView('130')).toBeNull();
  });
});

describe('under reduced motion', () => {
  const state = (c: CameraController) => [
    ...c.state.target.toArray(),
    c.state.yaw,
    c.state.elevation,
    c.state.distance,
  ];
  /** Runs a view change and says whether it needs frames of its own to get there. */
  const frames = (c: CameraController, change: () => void) => {
    const before = state(c);
    change();
    const at = state(c);
    const moved = at.some((v, i) => Math.abs(v - before[i]!) > 1e-9);
    return { moved, animating: c.tick(0) };
  };
  const CHANGES: [string, (c: CameraController) => void][] = [
    ['a view cube view', (c) => c.setViewDirection(new Vector3(1, -1, 1))],
    ['a view preset', (c) => c.setView('top')],
    ['an orbit step', (c) => c.orbitBy(Math.PI / 4, 0)],
    ['Zoom Extents', (c) => c.zoomExtents(new Box3(P(0, 0, 0), P(100, 100, 100)))],
    [
      "a scene's view",
      (c) => c.restoreView({ target: [500, 0, 0], yaw: 1, elevation: 0.4, distance: 4000, mode: 'perspective' }, true),
    ],
  ];

  it.each(CHANGES)('%s is reached in one step (Corner view with reduced motion)', (_name, change) => {
    const c = makeCamera();
    c.setReducedMotion(true);
    expect(frames(c, () => change(c))).toEqual({ moved: true, animating: false });
  });

  it.each(CHANGES)('%s animates again once it is turned off', (_name, change) => {
    const c = makeCamera();
    c.setReducedMotion(true);
    c.setReducedMotion(false);
    // Nothing moves until a frame ticks.
    expect(frames(c, () => change(c))).toEqual({ moved: false, animating: true });
  });

  it('lands a running animation at once when it is turned on', () => {
    const c = makeCamera();
    c.setView('top');
    c.tick(0);
    c.tick(100);
    let changes = 0;
    c.onChange = () => changes++;
    c.setReducedMotion(true);
    expect(c.state.elevation).toBeCloseTo(VIEW_PRESETS.top.elevation, 9);
    expect(c.tick(120)).toBe(false);
    expect(changes).toBe(1);
  });
});
