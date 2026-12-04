import { Box3, Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ScaleTool } from '../src/tools/ScaleTool';
import type { ViewPreset } from '../src/render/CameraController';
import { thresholdsFor } from '../src/input/thresholds';
import { P, SHIFT, World } from './helpers';
import { Overlay } from '../src/render/Overlay';
import { DARK, LIGHT } from '../src/render/theme';
import { fakeDocument } from './fakeDom';

const thresholds = thresholdsFor('mouse');

/** A selected 1 m cube with the Scale tool active. How the orange grip looks is checked in a browser. */
function cube(view: ViewPreset, projection: 'perspective' | 'parallel' = 'perspective') {
  const w = new World(view);
  w.camera.setProjection(projection);
  const ring = (z: number) => [P(0, 0, z), P(1000, 0, z), P(1000, 1000, z), P(0, 1000, z)];
  const [low, high] = [ring(0), ring(1000)];
  for (const r of [low, high]) w.draw(...r, r[0]!);
  for (let i = 0; i < 4; i++) w.draw(low[i]!, high[i]!);
  w.selection.set(
    w.edges.map((e) => e.id),
    [],
  );
  const tool = new ScaleTool();
  w.use(tool);
  return { w, tool };
}

const near = (w: World, p: Vector3, dx: number, dy = 0) => {
  const { x, y } = w.px(p);
  return { x: x + dx, y: y + dy };
};
const active = (w: World) => w.overlay.activeGrip?.toArray() ?? null;
const size = (w: World) =>
  new Box3()
    .setFromPoints([...w.model.root.vertices.values()].map((v) => v.position))
    .getSize(new Vector3())
    .toArray()
    .map((v) => Math.round(v));

beforeAll(() => void vi.stubGlobal('document', fakeDocument()));
afterAll(() => void vi.unstubAllGlobals());

describe('Typed scale factors', () => {
  const grips = {
    corner: P(1000, 0, 1000),
    edge: P(1000, 0, 500), // scales red and green
    face: P(1000, 500, 500), // scales red
    top: P(500, 500, 1000), // scales blue
  };

  const typed = (grip: keyof typeof grips, text: string, shift = false) => {
    const { w, tool } = cube('iso');
    w.click(grips[grip]);
    if (shift) w.hoverAt(grips[grip], SHIFT);
    const accepted = tool.onVcbInput(text);
    return { accepted, size: size(w) };
  };

  it.each([
    ['corner', '1,2,1', [1000, 2000, 1000]],
    ['corner', '1,1,2', [1000, 1000, 2000]],
    ['corner', '2,1,1', [2000, 1000, 1000]],
    ['edge', '1,2,1', [1000, 2000, 1000]],
    ['edge', '2,3,4', [2000, 3000, 1000]],
    ['face', '2,3,4', [2000, 1000, 1000]],
    ['corner', '2', [2000, 2000, 2000]],
    ['face', '2', [2000, 1000, 1000]],
  ] as const)('from the %s grip, %s scales the axes the grip scales', (grip, text, expected) => {
    expect(typed(grip, text)).toEqual({ accepted: true, size: expected });
  });

  it.each([
    ['corner', '1'],
    ['corner', '1,1,1'],
    ['face', '1,2,3'], // nothing on the one axis it scales
  ] as const)('from the %s grip, refuses %s, which changes nothing', (grip, text) => {
    expect(typed(grip, text)).toEqual({ accepted: false, size: [1000, 1000, 1000] });
  });

  it('takes a size along a blue grip while Shift scales evenly', () => {
    expect(typed('top', '500mm', true)).toEqual({ accepted: true, size: [500, 500, 500] });
  });

  it.each([
    ['face', '2', '3', [3000, 1000, 1000]],
    ['edge', '2', '3', [3000, 3000, 1000]],
    ['corner', '2', '3', [3000, 3000, 3000]],
    ['face', '2', '3,4,5', [3000, 1000, 1000]],
    ['corner', '2', '1,2,1', [1000, 2000, 1000]],
    ['face', '2', '500mm', [500, 1000, 1000]],
    ['face', '500mm', '1500mm', [1500, 1000, 1000]],
    ['top', '2', '500mm', [1000, 1000, 500]],
    ['corner', '2', '3000mm', [3000, 3000, 3000]],
  ] as const)('from the %s grip, %s typed again as %s replaces the scale', (grip, first, again, expected) => {
    const { w, tool } = cube('iso');
    w.click(grips[grip]);
    expect(tool.onVcbInput(first)).toBe(true);
    expect(tool.onVcbInput(again)).toBe(true);
    expect(size(w)).toEqual(expected);
    w.history.undo();
    expect(size(w)).toEqual([1000, 1000, 1000]);
  });

  it('stays even when typed again after a face grip scaled evenly with Shift', () => {
    const { w, tool } = cube('iso');
    w.click(grips.face);
    w.hoverAt(grips.face, SHIFT);
    tool.onVcbInput('2');
    tool.onVcbInput('3');
    expect(size(w)).toEqual([3000, 3000, 3000]);
  });
});

/** The highlight of the active scale grip. */
describe('Active scale grip highlight', () => {
  const corner = P(1000, 0, 1000);

  it('highlights the grip within picking distance, and a click takes it', () => {
    const { w, tool } = cube('iso');
    w.hoverAt(near(w, corner, 4, 3));
    expect(active(w)).toEqual([1000, 0, 1000]);
    w.click(near(w, corner, 4, 3));
    expect(tool.vcbValue()).toBe('1.000');
    expect(active(w)).toEqual([1000, 0, 1000]);
  });

  it('highlights none away from every grip', () => {
    const { w, tool } = cube('iso');
    w.hoverAt(corner);
    w.hoverAt(near(w, corner, 30, -30));
    expect(active(w)).toBeNull();
    w.click(near(w, corner, 30, -30));
    expect(tool.vcbValue()).toBe('');
  });

  it('highlights only the nearer of two grips in reach', () => {
    const { w } = cube('iso');
    // Two on the bottom outline, with no other grip near them.
    const [a, b] = [w.px(P(1000, 0, 0)), w.px(P(500, 0, 0))];
    const between = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const reach = { thresholds: { ...thresholds, pickRadius: Math.hypot(b.x - a.x, b.y - a.y) } };
    w.send('move', between(0.4), reach);
    expect(active(w)).toEqual([1000, 0, 0]);
    w.send('move', between(0.6), reach);
    expect(active(w)).toEqual([500, 0, 0]);
  });

  it('keeps the picked grip highlighted while scaling', () => {
    const { w, tool } = cube('iso');
    w.click(corner);
    w.hoverAt(P(1500, -500, 1500));
    expect(Number(tool.vcbValue())).toBeGreaterThan(1.2);
    expect(active(w)).toEqual([1000, 0, 1000]);
  });

  it('leaves no highlight of the scale after Esc or after a commit', () => {
    const { w, tool } = cube('iso');
    w.click(corner);
    tool.cancel();
    expect(active(w)).toBeNull();
    w.click(corner);
    expect(tool.onVcbInput('2')).toBe(true);
    expect(size(w)).toEqual([2000, 2000, 2000]);
    expect(active(w)).toBeNull();
    expect(w.overlay.grips).toHaveLength(26);
  });

  it('draws the grips in the selection blue and the active one in the target orange', () => {
    const o = new Overlay({ append: () => {} } as unknown as HTMLElement);
    o.setGrips([new Vector3()], new Vector3());
    const roles = o as unknown as Record<'grips' | 'activeGrip', { userData: { mark: { role: string } } }>;
    expect([roles.grips.userData.mark.role, roles.activeGrip.userData.mark.role]).toEqual(['selectionSpace', 'target']);
    expect([LIGHT.target, DARK.target]).toEqual([0xea580c, 0xfb8c3c]);
  });

  it('hides no grip', () => {
    const { w } = cube('iso');
    expect(w.overlay.grips).toHaveLength(26);
    w.hoverAt(corner);
    expect(w.overlay.grips).toHaveLength(26);
  });
});

/** The active grip among stacked grips. */
describe('Active grip among stacked grips', () => {
  /** Middle of the right side, and a right corner, as seen from above; several places within reach. */
  const side = P(1000, 500, 500);
  const spot = P(1000, 1000, 500);
  const PLACES = [
    [0, 0],
    [0, 0.3],
    [0, -0.3],
    [4, 4],
    [-4, -4],
  ] as const;

  it('has the three grips of a spot almost on top of one another in the parallel Top view', () => {
    const { w } = cube('top', 'parallel');
    const ys = [0, 500, 1000].map((z) => w.px(P(1000, 500, z)).y);
    // The case the rule is for: apart, but by far less than a pointer can aim.
    expect(Math.abs(ys[0]! - ys[2]!)).toBeGreaterThan(0);
    expect(Math.abs(ys[0]! - ys[2]!)).toBeLessThan(0.1);
  });

  for (const [name, point, scaled] of [
    ['side', side, [2000, 1000, 1000]],
    ['corner', spot, [2000, 2000, 1000]],
  ] as const) {
    it(`keeps the height at a ${name} spot seen from straight above, wherever on it the pointer is`, () => {
      for (const [dx, dy] of PLACES) {
        const { w, tool } = cube('top', 'parallel');
        w.hoverAt(near(w, point, dx, dy));
        expect(active(w)).toEqual(point.toArray());
        w.click(near(w, point, dx, dy));
        expect(tool.onVcbInput('2')).toBe(true);
        expect(size(w)).toEqual(scaled);
      }
    });
  }

  it('takes the nearest to the viewer of grips that scale as few axes', () => {
    const { w } = cube('top', 'parallel');
    w.hoverAt(P(500, 500, 500)); // the top and bottom faces' grips
    expect(active(w)).toEqual([500, 500, 1000]);
  });

  it('does not swap grips that coincide without being behind one another along an axis', () => {
    const { w } = cube('iso', 'parallel');
    // In an exact isometric view the far x face's grip falls on a near top edge's, which scales more axes.
    const edge = P(500, 0, 1000);
    const [a, b] = [w.px(edge), w.px(P(0, 500, 500))];
    const apart = Math.hypot(a.x - b.x, a.y - b.y);
    expect(apart).toBeGreaterThan(0);
    expect(apart).toBeLessThan(2);
    // A little to the edge grip's side, so that it is the nearer one.
    w.hoverAt({ x: a.x + ((a.x - b.x) / apart) * 3, y: a.y + ((a.y - b.y) / apart) * 3 });
    expect(active(w)).toEqual([500, 0, 1000]);
  });
});
