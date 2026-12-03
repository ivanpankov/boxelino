import { MathUtils, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CameraController,
  MAX_ELEVATION,
  VIEW_PRESETS,
  type ViewPreset,
  viewAnglesFor,
} from '../src/render/CameraController';
import { FACES, cellDirection, cubeMatrix, directionKey, faceMatrix } from '../src/ui/viewCubeMath';

const cells = FACES.flatMap((face) =>
  ([1, 0, -1] as const).flatMap((row) =>
    ([-1, 0, 1] as const).map((col) => ({ face, dir: cellDirection(face, col, row) })),
  ),
);

describe('view cube cells', () => {
  it('stand for exactly 26 distinct views: 6 faces, 12 edges and 8 corners', () => {
    const keys = new Set(cells.map((c) => directionKey(c.dir)));
    expect(keys.size).toBe(26);
    const byKind = [0, 0, 0, 0];
    for (const key of keys) byKind[key.split(',').filter((v) => v !== '0').length]!++;
    expect(byKind.slice(1)).toEqual([6, 12, 8]);
  });

  it('puts the face itself in the middle of each face', () => {
    for (const face of FACES) expect(cellDirection(face, 0, 0).equals(face.normal)).toBe(true);
  });

  it('shares each edge between two faces and each corner between three', () => {
    const count = new Map<string, number>();
    for (const c of cells) count.set(directionKey(c.dir), (count.get(directionKey(c.dir)) ?? 0) + 1);
    for (const [key, n] of count) {
      const parts = key.split(',').filter((v) => v !== '0').length;
      expect(n, key).toBe(parts); // 1 for a face, 2 for an edge, 3 for a corner
    }
  });

  it('has faces whose right × up is the outward normal', () => {
    for (const f of FACES) expect(new Vector3().crossVectors(f.right, f.up).distanceTo(f.normal)).toBeLessThan(1e-9);
  });
});

describe('view cube transforms', () => {
  const cam = (preset: ViewPreset) => {
    const c = new CameraController();
    c.setViewport(900, 700);
    c.setView(preset, false);
    return c.basis();
  };
  const compose = (preset: ViewPreset, faceIndex: number): Matrix4 => {
    const { right, up, forward } = cam(preset);
    const parent = new Matrix4().fromArray(cubeMatrix(right, up, forward));
    const child = new Matrix4().fromArray(faceMatrix(FACES[faceIndex]!, 58));
    return parent.multiply(child);
  };

  it.each([
    ['front', 'front'],
    ['back', 'back'],
    ['right', 'right'],
    ['left', 'left'],
    ['top', 'top'],
    ['bottom', 'bottom'],
  ] as const)('the %s view shows the %s face upright, unmirrored and facing the viewer', (preset, name) => {
    const i = FACES.findIndex((f) => f.name === name);
    const m = compose(preset, i).elements; // column-major
    // The face's own x, y, z axes must land on the screen's x (right), y (down) and z (towards us).
    expect([m[0], m[1], m[2]].map((v) => Math.round(v!) + 0)).toEqual([1, 0, 0]);
    expect([m[4], m[5], m[6]].map((v) => Math.round(v!) + 0)).toEqual([0, 1, 0]);
    expect([m[8], m[9], m[10]].map((v) => Math.round(v!) + 0)).toEqual([0, 0, 1]);
    expect(m[14]).toBeCloseTo(29, 6); // its centre sits half a cube towards the viewer
  });

  it('hides faces that point away from the viewer', () => {
    const { right, up, forward } = cam('front');
    const parent = new Matrix4().fromArray(cubeMatrix(right, up, forward));
    const back = FACES.find((f) => f.name === 'back')!;
    const zOfNormal = back.normal.clone().transformDirection(parent).z;
    expect(zOfNormal).toBeLessThan(-0.99);
  });

  it('shows the three faces of the isometric view', () => {
    const { right, up, forward } = cam('iso');
    const parent = new Matrix4().fromArray(cubeMatrix(right, up, forward));
    const visible = FACES.filter((f) => f.normal.clone().transformDirection(parent).z > 0.1).map((f) => f.name);
    expect(visible.sort()).toEqual(['front', 'right', 'top']);
  });
});

describe('looking from a direction', () => {
  it('reproduces every standard view', () => {
    const dirs: Record<Exclude<ViewPreset, 'iso'>, Vector3> = {
      front: new Vector3(0, -1, 0),
      back: new Vector3(0, 1, 0),
      right: new Vector3(1, 0, 0),
      left: new Vector3(-1, 0, 0),
      top: new Vector3(0, 0, 1),
      bottom: new Vector3(0, 0, -1),
    };
    for (const [name, dir] of Object.entries(dirs) as [keyof typeof dirs, Vector3][]) {
      const a = viewAnglesFor(dir);
      expect(
        MathUtils.euclideanModulo(a.yaw - VIEW_PRESETS[name].yaw + Math.PI, 2 * Math.PI) - Math.PI,
        name,
      ).toBeCloseTo(0, 9);
      expect(a.elevation, name).toBeCloseTo(VIEW_PRESETS[name].elevation, 9);
    }
    const iso = viewAnglesFor(new Vector3(1, -1, 1));
    expect(iso.yaw).toBeCloseTo(VIEW_PRESETS.iso.yaw, 9);
    expect(iso.elevation).toBeCloseTo(VIEW_PRESETS.iso.elevation, 4);
  });

  it('puts the camera on the side of the clicked edge or corner', () => {
    const c = new CameraController();
    c.setViewport(900, 700);
    for (const [x, y, z] of [
      [1, 0, 1],
      [-1, -1, 0],
      [1, 1, -1],
      [0, -1, 1],
    ]) {
      c.setViewDirection(new Vector3(x, y, z), false);
      const dir = c.position().sub(c.state.target).normalize();
      expect(dir.dot(new Vector3(x, y, z).normalize()), `${x},${y},${z}`).toBeGreaterThan(0.9999);
    }
  });

  it('keeps +Y up on screen when looking from straight above', () => {
    const c = new CameraController();
    c.setViewport(900, 700);
    c.setViewDirection(new Vector3(0, 0, 1), false);
    expect(c.basis().up.dot(new Vector3(0, 1, 0))).toBeGreaterThan(0.99);
    expect(c.state.elevation).toBeLessThanOrEqual(MAX_ELEVATION);
  });

  it('animates, taking the shortest way round', () => {
    const c = new CameraController();
    c.setViewport(900, 700);
    c.setViewDirection(new Vector3(-1, 0.05, 0), false); // yaw about 177°
    c.setViewDirection(new Vector3(-1, -0.05, 0)); // to about -177°: a 6° move, not 354°
    c.tick(0);
    c.tick(125);
    expect(Math.abs(c.state.yaw)).toBeGreaterThan(MathUtils.degToRad(170));
    c.tick(1000);
    expect(c.animating).toBe(false);
  });
});

describe('stepping and dragging the view', () => {
  const fresh = () => {
    const c = new CameraController();
    c.setViewport(900, 700);
    c.setView('front', false);
    return c;
  };

  it('steps the yaw by 45° and keeps looking at the same target and distance', () => {
    const c = fresh();
    const target = c.state.target.clone();
    const dist = c.state.distance;
    c.orbitBy(Math.PI / 4, 0, false);
    expect(c.state.yaw).toBeCloseTo(VIEW_PRESETS.front.yaw + Math.PI / 4, 9);
    expect(c.state.target.equals(target)).toBe(true);
    expect(c.state.distance).toBe(dist);
  });

  it('steps the elevation and stops at the poles', () => {
    const c = fresh();
    c.orbitBy(0, Math.PI / 4, false);
    expect(c.state.elevation).toBeCloseTo(Math.PI / 4, 9);
    c.orbitBy(0, Math.PI, false);
    expect(c.state.elevation).toBeCloseTo(MAX_ELEVATION, 9);
    c.orbitBy(0, -Math.PI * 3, false);
    expect(c.state.elevation).toBeCloseTo(-MAX_ELEVATION, 9);
  });

  it('orbits around the target, not the point under the cursor, when the cube is dragged', () => {
    const c = fresh();
    c.pivotResolver = () => new Vector3(5000, 5000, 0); // would move the target if it were used
    const target = c.state.target.clone();
    c.orbitAroundTarget(80, -30);
    c.orbitAroundTarget(40, 10);
    expect(c.state.target.distanceTo(target)).toBeLessThan(1e-9);
    expect(c.state.yaw).not.toBeCloseTo(VIEW_PRESETS.front.yaw, 3);
  });

  it('cancels a running animation when the cube is dragged', () => {
    const c = fresh();
    c.setView('top');
    expect(c.animating).toBe(true);
    c.orbitAroundTarget(10, 0);
    expect(c.animating).toBe(false);
  });
});
