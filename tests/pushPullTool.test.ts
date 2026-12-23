import { Color } from 'three';
import { Box3, type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import type { Face } from '../src/core/Face';
import { makeGroup } from '../src/core/ops/group';
import { offset } from '../src/core/ops/offset';
import { pushPull } from '../src/core/ops/pushPull';
import { containerBounds } from '../src/core/ops/query';
import { thresholdsFor } from '../src/input/thresholds';
import { createTools } from '../src/tools/catalog';
import { PushPullTool } from '../src/tools/PushPullTool';
import type { ContainerGeometry } from '../src/render/ContainerGeometry';
import { ModelRenderer } from '../src/render/ModelRenderer';
import { CTRL, P, World, colorsOf } from './helpers';
import { LIGHT } from '../src/render/theme';
import { SelectTool } from '../src/tools/SelectTool';

const MOUSE_RADIUS = thresholdsFor('mouse').pickRadius;

/** A world looking at the corner of the ground from above, with a 1 m rectangle at the origin. */
function setup(view: 'iso' = 'iso'): { w: World; tool: PushPullTool } {
  const w = new World(view);
  w.units.setUnit('m');
  const tool = new PushPullTool();
  w.use(tool);
  w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
  return { w, tool };
}

const height = (w: World) => Math.max(...[...w.model.root.vertices.values()].map((v) => v.position.z));
const depth = (w: World) => Math.min(...[...w.model.root.vertices.values()].map((v) => v.position.z));
const topFace = (w: World, z: number) =>
  w.faces.find((f) => f.normal.z > 0.99 && f.outer.every((v) => Math.abs(v.position.z - z) < 1e-3));

/** What the live preview draws now: the model faces it hides, and the faces of its one part. */
function preview(w: World): { hidden: number[]; part: Entities | null } {
  const r = w.renderer as unknown as {
    rootGeometry: { suppressedFaces: Set<number> };
    live: { parts: { geometry: ContainerGeometry }[] } | null;
  };
  expect(r.live?.parts.length ?? 0).toBeLessThanOrEqual(1);
  return {
    hidden: [...r.rootGeometry.suppressedFaces].sort((a, b) => a - b),
    part: r.live?.parts[0]?.geometry.entities ?? null,
  };
}

/** What the root holds: its faces' loops by vertex position, and how many groups. */
const modelKey = (w: World) =>
  JSON.stringify([
    [...w.model.root.faces.values()].map((f) => f.loops().map((l) => l.map((v) => v.position.toArray()))),
    w.model.root.groups.size,
  ]);
const zs = (f: Face) => f.outer.map((v) => Math.round(v.position.z));
const facesUp = (e: Entities, z: number) =>
  [...e.faces.values()].filter((f) => f.normal.z > 0.99 && zs(f).every((h) => h === z));

/**
 * Looks at the model from the front once the face is taken, so a point along the push line is not
 * in front of the model and the distance follows it exactly.
 */
function side(w: World): void {
  w.camera.setView('front', false);
}

/** A world with a 1 m box (the rectangle pulled up 1 m) and the Push/Pull tool; returns its top. */
function boxSetup(): { w: World; tool: PushPullTool; top: Face } {
  const { w, tool } = setup();
  w.history.run('Box', (e) => void pushPull(e, [...e.faces.values()][0]!, 1000));
  return { w, tool, top: topFace(w, 1000)! };
}

describe('Push/Pull tool', () => {
  it('highlights the face under the cursor before the push', () => {
    const { w } = setup();
    w.hoverAt(P(500, 500, 0));
    expect([...w.hover.faces]).toEqual([w.faces[0]!.id]);
  });

  it('click, move, click: pushes the face up to the pointer in one undo step', () => {
    const { w, tool } = setup();
    w.click(P(500, 500, 0));
    w.hoverAt(P(500, 500, 1000));
    expect(tool.vcbValue()).toBe(w.units.format(1000));
    expect(w.faces).toHaveLength(1); // only a preview so far
    expect(preview(w).part?.faces.size).toBe(6);
    w.click(P(500, 500, 1000));
    expect(w.faces).toHaveLength(6);
    expect(height(w)).toBeCloseTo(1000, 3);
    w.history.undo();
    expect(w.faces).toHaveLength(1);
    expect(w.edges).toHaveLength(4);
  });

  it('press, drag, release works too', () => {
    const { w } = setup();
    w.drag([P(500, 500, 0), P(500, 500, 600), P(500, 500, 800)]);
    expect(w.faces).toHaveLength(6);
    expect(height(w)).toBeCloseTo(800, 3);
  });

  it('Esc cancels without changing the model', () => {
    const { w, tool } = setup();
    w.click(P(500, 500, 0));
    w.hoverAt(P(500, 500, 1000));
    tool.cancel();
    expect(w.faces).toHaveLength(1);
    expect(w.renderer.preview.showing).toBe(false);
    expect(w.history.canUndo).toBe(true); // only the drawing
    expect(w.history.undoLabel).toBe('Line');
  });

  it('snaps the distance to the height of a vertex elsewhere', () => {
    const { w } = setup();
    w.draw(P(2000, 0), P(2000, 0, 2400)); // a 2.4 m post
    w.click(P(500, 500, 0));
    w.hoverAt(P(2000, 0, 2400));
    w.click(P(2000, 0, 2400));
    expect(height(w)).toBeCloseTo(2400, 6);
  });

  it('takes a typed distance, and a negative one pushes the other way', () => {
    const { w, tool } = setup();
    w.click(P(500, 500, 0));
    expect(tool.onVcbInput('2')).toBe(true);
    expect(height(w)).toBeCloseTo(2000, 6);

    const other = setup();
    other.w.click(P(500, 500, 0));
    expect(other.tool.onVcbInput('-0.5')).toBe(true);
    expect(depth(other.w)).toBeCloseTo(-500, 6);
    expect(other.w.faces).toHaveLength(6);
  });

  it('a typed distance with a sign is along the normal, as the footer shows it', () => {
    // The pointer pushed into the solid (footer -300), and -300 typed is the same push, not a pull.
    const pushed = boxSetup();
    pushed.w.click(P(500, 500, 1000));
    side(pushed.w);
    pushed.w.hoverAt(P(500, 500, 700));
    expect(pushed.tool.vcbValue()).toBe(pushed.w.units.format(-300));
    expect(pushed.tool.onVcbInput('-0.3')).toBe(true);
    expect(topFace(pushed.w, 700)).toBeDefined();

    // A plus sign pulls out even when the pointer went into the solid; no sign follows the pointer.
    const pulled = boxSetup();
    pulled.w.click(P(500, 500, 1000));
    side(pulled.w);
    pulled.w.hoverAt(P(500, 500, 700));
    expect(pulled.tool.onVcbInput('+0.3')).toBe(true);
    expect(topFace(pulled.w, 1300)).toBeDefined();

    const plain = boxSetup();
    plain.w.click(P(500, 500, 1000));
    side(plain.w);
    plain.w.hoverAt(P(500, 500, 700));
    expect(plain.tool.onVcbInput('0.3')).toBe(true);
    expect(topFace(plain.w, 700)).toBeDefined();
  });

  it('a signed distance typed right after a push replaces it along the normal', () => {
    const { w, tool } = boxSetup();
    w.click(P(500, 500, 1000));
    side(w);
    w.hoverAt(P(500, 500, 700));
    w.click(P(500, 500, 700)); // pushed 300 into the solid
    expect(topFace(w, 700)).toBeDefined();
    expect(tool.onVcbInput('-0.5')).toBe(true);
    expect(topFace(w, 500)).toBeDefined();
    expect(tool.onVcbInput('+0.5')).toBe(true);
    expect(topFace(w, 1500)).toBeDefined();
  });

  it('replaces the last push with a distance typed right after it', () => {
    const { w, tool } = setup();
    w.click(P(500, 500, 0));
    w.hoverAt(P(500, 500, 1000));
    w.click(P(500, 500, 1000));
    expect(tool.onVcbInput('2')).toBe(true);
    expect(height(w)).toBeCloseTo(2000, 6);
    expect(w.faces).toHaveLength(6);
    w.history.undo();
    expect(w.faces).toHaveLength(1); // one step, not two
  });

  it('repeats the last distance on another face with a double click', () => {
    const { w } = setup();
    w.click(P(500, 500, 0));
    w.hoverAt(P(500, 500, 700));
    w.click(P(500, 500, 700));
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    w.send('down', P(2500, 500, 0));
    w.send('up', P(2500, 500, 0), { pressed: false });
    w.send('down', P(2500, 500, 0), { clickCount: 2 });
    w.send('up', P(2500, 500, 0), { pressed: false });
    w.send('doubleClick', P(2500, 500, 0));
    const second = [...w.model.root.vertices.values()].filter((v) => v.position.x >= 2000);
    expect(Math.max(...second.map((v) => v.position.z))).toBeCloseTo(700, 3);
    expect(w.faces).toHaveLength(12);
  });

  it('keeps the starting face with Ctrl', () => {
    const { w } = setup();
    w.history.run('Box', (e) => void pushPull(e, [...e.faces.values()][0]!, 1000));
    const top = topFace(w, 1000)!;
    w.click(P(500, 500, 1000), { modifiers: CTRL });
    w.hoverAt(P(500, 500, 1500), CTRL);
    w.click(P(500, 500, 1500), { modifiers: CTRL });
    expect(w.model.root.faces.has(top.id)).toBe(true);
    expect(topFace(w, 1500)).toBeDefined();
  });

  /** A 4 m by 0.2 m by 3 m wall, looked at from `view`, with a window drawn on its side at `y`. */
  function wall(view: 'front' | 'back', y: number): { w: World; tool: PushPullTool } {
    const w = new World(view);
    w.units.setUnit('m');
    const tool = new PushPullTool();
    w.use(tool);
    w.draw(P(0, 0), P(4000, 0), P(4000, 200), P(0, 200), P(0, 0));
    w.history.run('Wall', (e) => void pushPull(e, [...e.faces.values()][0]!, 3000));
    w.draw(P(1000, y, 500), P(2000, y, 500), P(2000, y, 2000), P(1000, y, 2000), P(1000, y, 500));
    return { w, tool };
  }

  /** The wall has an opening: both its big faces have a hole, and no vertex of it left the wall. */
  function opened(w: World): void {
    const walls = w.faces.filter(
      (f) => Math.abs(Math.abs(f.normal.y) - 1) < 1e-6 && f.outer.some((v) => v.position.x === 0),
    );
    expect(walls).toHaveLength(2);
    expect(walls.every((f) => f.inner.length === 1)).toBe(true);
    const ys = [...w.model.root.vertices.values()].map((v) => v.position.y);
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
    expect(Math.max(...ys)).toBeCloseTo(200, 6);
  }

  /** The one group's bounds along y: where the block past the wall is. */
  function blockAlongY(w: World): [number, number] {
    expect(w.model.root.groups.size).toBe(1);
    const box = containerBounds([...w.model.root.groups.values()][0]!.entities)!;
    return [box.min.y, box.max.y];
  }

  describe.each([
    ['front', 0, [200, 1000]],
    ['back', 200, [-800, 0]],
  ] as const)('a distance past the far side of a wall, from the %s', (view, y, [from, to]) => {
    it('cuts an opening and makes the rest a block in a new group', () => {
      const { w, tool } = wall(view, y);
      w.click(P(1500, y, 1250));
      expect(tool.onVcbInput('-1')).toBe(true); // 1 m, the wall is 0.2 m thick
      opened(w);
      const [min, max] = blockAlongY(w);
      expect(min).toBeCloseTo(from, 6);
      expect(max).toBeCloseTo(to, 6);
    });

    it('does the same when typed right after a push, in one undo step', () => {
      const { w, tool } = wall(view, y);
      const before = w.faces.length;
      w.click(P(1500, y, 1250));
      expect(tool.onVcbInput('-0.1')).toBe(true); // a pocket, half way through
      expect(tool.onVcbInput('-1')).toBe(true); // replaced by more than the wall is thick
      opened(w);
      const [min, max] = blockAlongY(w);
      expect(max - min).toBeCloseTo(800, 6);
      w.history.undo();
      expect(w.faces).toHaveLength(before);
      expect(w.model.root.groups.size).toBe(0);
    });
  });
});

describe('Push/Pull snaps to the far face of the solid', () => {
  /**
   * A 1 m square slab, 200 mm thick (thick enough that its top and bottom are well apart on screen),
   * with a 400 mm square on its top whose push has started.
   */
  function slab(view = true): { w: World; tool: PushPullTool } {
    const { w, tool } = setup();
    w.units.setUnit('mm');
    w.history.run('Slab', (e) => void pushPull(e, [...e.faces.values()][0]!, 200));
    w.draw(P(300, 300, 200), P(700, 300, 200), P(700, 700, 200), P(300, 700, 200), P(300, 300, 200));
    w.click(P(500, 500, 200));
    if (view) side(w);
    return { w, tool };
  }

  it('a pointer a few pixels from the far face pushes exactly to it: the opening, no block', () => {
    const { w, tool } = slab();
    const near = P(500, 500, -3 * w.camera.worldPerPixel());
    w.hoverAt(near);
    expect(tool.vcbValue()).toBe(w.units.format(-200));
    w.click(near);
    expect(w.model.root.groups.size).toBe(0);
    expect(w.faces.find((f) => f.normal.z < -0.99)!.inner).toHaveLength(1);
  });

  it('with Alt held, a pointer a few pixels from the far face follows the pointer and does not stop at it', () => {
    const { w, tool } = slab();
    const wpp = w.camera.worldPerPixel();
    const near = P(500, 500, -3 * wpp);
    w.hoverAt(near, { noSnap: true });
    expect(tool.vcbValue()).not.toBe(w.units.format(-200));
    expect(Math.abs(parseFloat(tool.vcbValue()) - -(200 + 3 * wpp))).toBeLessThan(1.5);
    w.click(near, { modifiers: { noSnap: true } });
    expect(w.model.root.groups.size).toBe(1); // past the face: a block, not an opening
  });

  it('with Alt held, a vertex at another height does not change the distance either', () => {
    const { w, tool } = slab(false);
    const stop = w.px(P(500, 500, 0));
    const ray = w.picker.ray(stop.x, stop.y);
    const end = ray.origin.clone().addScaledVector(ray.direction, (300 - ray.origin.z) / ray.direction.z);
    w.draw(end, end.clone().add(P(50, 0, 0)));
    w.hoverAt(end, { noSnap: true });
    expect(tool.vcbValue()).not.toBe(w.units.format(300 - 200));
    const at = w.px(end);
    const pick = w.picker.pick(at.x, at.y, MOUSE_RADIUS, tool.pickFilter);
    const free = w.inference.infer(pick, at.x, at.y, tool.inferenceContext()!, {
      radius: MOUSE_RADIUS,
      lockHeld: false,
      free: true,
      time: w.now,
    });
    expect(free).toMatchObject({ kind: 'free', tooltip: 'Free', shape: 'dot' });
    expect(free!.line).toBeDefined(); // still along the face normal
  });

  it('shows the far face with a marker and its tooltip', () => {
    const { w, tool } = slab();
    const near = P(500, 500, -2 * w.camera.worldPerPixel());
    const { x, y } = w.px(near);
    const pick = w.picker.pick(x, y, MOUSE_RADIUS, tool.pickFilter);
    const result = w.inference.infer(pick, x, y, tool.inferenceContext()!, {
      radius: MOUSE_RADIUS,
      lockHeld: false,
      time: w.now,
    });
    expect(result).toMatchObject({ tooltip: 'Far Face', shape: 'diamondOutline' });
    expect(result!.point.z).toBeCloseTo(0, 6);
  });

  it('well past the far face makes the block', () => {
    const { w } = slab();
    w.hoverAt(P(500, 500, -300));
    w.click(P(500, 500, -300));
    expect(w.model.root.groups.size).toBe(1);
    const box = containerBounds([...w.model.root.groups.values()][0]!.entities)!;
    expect(box.max.z).toBeCloseTo(0, 6);
    expect(box.min.z).toBeLessThan(-100);
  });

  it('a vertex at another height wins over the far face', () => {
    const { w, tool } = slab(false); // seen from the corner, so a point can be off the push line
    // A short line in the air, 300 mm up, whose end lies on the ray through the far face's stop.
    const stop = w.px(P(500, 500, 0));
    const ray = w.picker.ray(stop.x, stop.y);
    const end = ray.origin.clone().addScaledVector(ray.direction, (300 - ray.origin.z) / ray.direction.z);
    w.draw(end, end.clone().add(P(50, 0, 0)));
    w.hoverAt(end);
    expect(tool.vcbValue()).toBe(w.units.format(300 - 200));
  });
});

describe('Push/Pull snaps its distance to the rest of the model', () => {
  /** A 700 mm high box, loose or grouped, and beside it a 1 m rectangle whose push has started. */
  function beside(grouped: boolean): { w: World; tool: PushPullTool } {
    const w = new World('iso');
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    w.history.run('Box', (e) => void pushPull(e, [...e.faces.values()][0]!, 700));
    if (grouped) w.history.run('Group', (e) => void makeGroup(e, [...e.edges.values()], [...e.faces.values()]));
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const tool = new PushPullTool();
    w.use(tool);
    w.click(P(500, 500, 0));
    return { w, tool };
  }

  /** What the push would take its distance from with the pointer on `at`. */
  function snapAt(w: World, tool: PushPullTool, at: Vector3) {
    const { x, y } = w.px(at);
    const pick = w.picker.pick(x, y, 6, tool.pickFilter);
    const options = { radius: 6, lockHeld: false, time: w.now };
    return w.inference.infer(pick, x, y, tool.inferenceContext()!, options)!;
  }

  for (const grouped of [false, true]) {
    for (const [name, at, kind] of [
      ['corner', P(2000, 0, 700), 'endpoint'],
      ['edge', P(2300, 0, 700), 'onEdge'],
      ['top face', P(2400, 600, 700), 'onFace'],
      ['side face', P(2400, 0, 450), 'onFace'], // an edge hidden behind it passes under the pointer
    ] as const) {
      it(`takes the height of a ${name} of a ${grouped ? 'group' : 'loose box'}, with its marker`, () => {
        const { w, tool } = beside(grouped);
        const r = snapAt(w, tool, at);
        expect(r.kind).toBe(kind);
        expect(r.point.distanceTo(P(500, 500, at.z))).toBeLessThan(1);
        expect(r.guides.at(-1)!.dashed).toBe(true); // from the snapped place to the push line
        w.hoverAt(at);
        w.click(at);
        const pushed = [...w.model.root.vertices.values()].filter((v) => v.position.x <= 1000);
        expect(Math.max(...pushed.map((v) => v.position.z))).toBeCloseTo(at.z, 0);
      });
    }
  }

  it('does not snap onto the faces the push changes, before the preview has hidden them', () => {
    const { w, tool, top } = boxSetup();
    w.click(P(500, 500, 1000));
    expect(snapAt(w, tool, P(500, 0, 500)).kind).toBe('onLine'); // over the box's own front
    expect(tool.inferenceContext()!.ignoreFaces).toContain(top.id);
  });

  it('does not snap to a face behind the preview', () => {
    const w = new World('front');
    // A wall beside the rectangle, which shows where the front of the pushed box is going to be.
    w.draw(P(-1000, 800, 0), P(-50, 800, 0), P(-50, 800, 2000), P(-1000, 800, 2000), P(-1000, 800, 0));
    w.history.run('Group', (e) => void makeGroup(e, [...e.edges.values()], [...e.faces.values()]));
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.camera.setView('iso', false);
    const tool = new PushPullTool();
    w.use(tool);
    w.click(P(500, 500, 0));
    const front = P(500, 0, 1100);
    expect(snapAt(w, tool, front).kind).toBe('onFace'); // the wall behind, with no preview yet
    w.hoverAt(P(500, 500, 1400));
    const part = preview(w).part!;
    expect(Math.max(...[...part.vertices.values()].map((v) => v.position.z))).toBeGreaterThan(1150);
    expect(snapAt(w, tool, front).kind).toBe('onLine'); // now the preview's front is there
  });
});

describe('Push/Pull snaps only to what is drawn', () => {
  const ALL = { vertices: true, edges: true, faces: true };

  /** A 1 m box, in view, with a 600 mm square pocket 200 mm deep in its top; returns the pocket's floor. */
  function pocketSetup(): { w: World; tool: PushPullTool; floor: Face } {
    const { w, tool } = boxSetup();
    w.camera.zoomExtents(new Box3(P(0, 0, 0), P(1000, 1000, 1000)), false);
    w.history.run('Pocket', (e) => {
      offset(e, { kind: 'face', face: [...e.faces.values()].find((f) => f.normal.z > 0.99)! }, -200);
      pushPull(
        e,
        [...e.faces.values()].find((f) => f.normal.z > 0.99 && f.inner.length === 0)!,
        -200,
      );
    });
    return { w, tool, floor: topFace(w, 800)! };
  }

  it('does not snap to the edges of the pushed face where it was', () => {
    const { w, floor } = pocketSetup();
    const far = w.model.root.edgeBetween(
      floor.outer.find((v) => v.position.x === 800 && v.position.y === 800)!,
      floor.outer.find((v) => v.position.x === 200 && v.position.y === 800)!,
    )!;
    const at = w.px(P(500, 800, 800));
    expect(w.picker.pick(at.x, at.y, 8, ALL).edge === far).toBe(true);

    w.click(P(500, 500, 800));
    w.hoverAt(P(500, 500, 600));
    expect(preview(w).hidden).toContain(floor.id);
    const pick = w.picker.pick(at.x, at.y, 8, ALL);
    expect(pick.edge === far).toBe(false);
  });

  it('does not snap to edges behind the previewed solid', () => {
    const { w } = boxSetup();
    w.draw(P(-500, 3000, 1500), P(1500, 3000, 1500)); // a line behind the box (from the front), above it
    const behind = [...w.model.root.edges.values()].find((e) => e.start.position.y === 3000)!;
    const pickBehind = () => {
      const at = w.px(P(500, 3000, 1500));
      return w.picker.pick(at.x, at.y, 8, ALL);
    };
    side(w);
    expect(pickBehind().edge === behind).toBe(true);

    w.camera.setView('iso', false);
    w.click(P(500, 500, 1000));
    side(w);
    w.hoverAt(P(500, 500, 2000)); // the box drawn 2 m tall now covers the line
    const pick = pickBehind();
    expect(pick.edge === behind).toBe(false);
  });

  it('pushes the floor of a pocket on through the bottom into a through-hole', () => {
    const { w } = pocketSetup();
    w.click(P(500, 500, 800));
    side(w);
    w.hoverAt(P(500, 500, -300)); // past the bottom: clamped there
    w.click(P(500, 500, -300));
    expect(w.faces.filter((f) => f.normal.z > 0.99 && f.inner.length === 0)).toHaveLength(0);
    const bottom = w.faces.find((f) => f.normal.z < -0.99)!;
    expect(bottom.inner).toHaveLength(1);
  });
});

describe('Push/Pull previews the solid (live edit preview)', () => {
  it('live solid from a rectangle: a 1 x 1 x 0.5 m box is drawn while the model has only the square', () => {
    const { w, tool } = setup();
    const square = w.faces[0]!;
    w.click(P(500, 500, 0));
    side(w);
    w.hoverAt(P(500, 500, 500));
    expect(tool.vcbValue()).toBe(w.units.format(500));
    const { hidden, part } = preview(w);
    expect(hidden).toEqual([square.id]);
    expect(part!.faces.size).toBe(6);
    expect(facesUp(part!, 500)).toHaveLength(1);
    const sides = [...part!.faces.values()].filter((f) => Math.abs(f.normal.z) < 1e-6);
    expect(sides.map((f) => [Math.min(...zs(f)), Math.max(...zs(f))])).toEqual(
      Array.from({ length: 4 }, () => [0, 500]),
    );
    expect(w.faces).toHaveLength(1);
    expect(w.overlay.segments ?? []).toHaveLength(0);
  });

  it('live push of a box top: the box is drawn 0.75 m tall', () => {
    const { w, top } = boxSetup();
    w.click(P(500, 500, 1000));
    side(w);
    w.hoverAt(P(500, 500, 750));
    const { hidden, part } = preview(w);
    expect(hidden).toHaveLength(6); // the whole box: a push of its top can reach the bottom
    expect(hidden).toContain(top.id);
    expect(zs(part!.faces.get(top.id)!)).toEqual([750, 750, 750, 750]);
    const sides = [...part!.faces.values()].filter((f) => Math.abs(f.normal.z) < 1e-6);
    expect(sides).toHaveLength(4);
    for (const side of sides) expect(Math.max(...zs(side))).toBe(750);
    expect(height(w)).toBe(1000);
  });

  it('new starting face with Ctrl: the original top is drawn where it was, a new top and sides above it', () => {
    const { w, top } = boxSetup();
    w.click(P(500, 500, 1000), { modifiers: CTRL });
    side(w);
    w.hoverAt(P(500, 500, 1500), CTRL);
    const { part } = preview(w);
    expect(zs(part!.faces.get(top.id)!)).toEqual([1000, 1000, 1000, 1000]);
    expect(facesUp(part!, 1500)).toHaveLength(1);
    const above = [...part!.faces.values()].filter((f) => Math.abs(f.normal.z) < 1e-6 && Math.min(...zs(f)) === 1000);
    expect(above).toHaveLength(4);
    // Releasing Ctrl mid-push previews a plain push again.
    w.hoverAt(P(500, 500, 1400));
    expect(zs(preview(w).part!.faces.get(top.id)!)).toEqual([1400, 1400, 1400, 1400]);
  });

  it('past the far face, the opening and the block are previewed as the commit makes them', () => {
    const { w } = boxSetup();
    w.draw(P(300, 300, 1000), P(700, 300, 1000), P(700, 700, 1000), P(300, 700, 1000), P(300, 300, 1000));
    const before = modelKey(w);
    w.click(P(500, 500, 1000));
    side(w);
    const parts = () =>
      (w.renderer as unknown as { live: { parts: { geometry: ContainerGeometry }[] } | null }).live!.parts;

    w.hoverAt(P(500, 500, -300)); // 1.3 m in: the opening and 0.3 m beyond the bottom
    expect(parts()).toHaveLength(2);
    const block = parts()[1]!.geometry.entities;
    expect(block.faces.size).toBe(6);
    expect(Math.min(...[...block.vertices.values()].map((v) => v.position.z))).toBeCloseTo(-300, 0);
    expect(modelKey(w)).toEqual(before);

    w.hoverAt(P(500, 500, 500)); // back inside: a pocket, one part
    expect(parts()).toHaveLength(1);
    expect(modelKey(w)).toEqual(before);
  });

  it('Esc: the model is unchanged and the display shows it as before', () => {
    const { w, tool } = boxSetup();
    const before = new ModelRenderer(w.model, w.selection, w.hover, () => {});
    const count = (r: ModelRenderer) => {
      let n = 0;
      r.object.traverse(() => n++);
      return n;
    };
    w.click(P(500, 500, 1000));
    w.hoverAt(P(500, 500, 1600));
    expect(w.renderer.preview.showing).toBe(true);
    tool.cancel();
    expect(w.renderer.preview.showing).toBe(false);
    expect(preview(w).hidden).toEqual([]);
    expect(count(w.renderer)).toBe(count(before));
    expect(height(w)).toBe(1000);
    expect(w.history.undoLabel).toBe('Box');
  });

  it('a region over the size limit is previewed as an outline', () => {
    const w = new World('iso');
    w.units.setUnit('m');
    const tool = new PushPullTool(4); // the box top's region has 5 faces
    w.use(tool);
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.history.run('Box', (e) => void pushPull(e, [...e.faces.values()][0]!, 1000));
    w.click(P(500, 500, 1000));
    w.hoverAt(P(500, 500, 1500));
    expect(w.renderer.preview.showing).toBe(false);
    expect(w.overlay.segments!.length).toBeGreaterThan(0);
    expect(w.overlay.segmentsRole).toBe('ink');
    // Keeping the start face makes a copy of it: the outline is drawn in the selection blue.
    tool.onAction({ type: 'toggleCopy' });
    w.hoverAt(P(500, 500, 1600));
    expect(w.overlay.segmentsRole).toBe('selectionSpace');
  });

  it('above the size limit, a push past the far face outlines where the block starts too', () => {
    const w = new World('front');
    w.units.setUnit('m');
    const tool = new PushPullTool(4);
    w.use(tool);
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.history.run('Box', (e) => void pushPull(e, [...e.faces.values()][0]!, 1000));
    w.draw(P(300, 0, 300), P(700, 0, 300), P(700, 0, 700), P(300, 0, 700), P(300, 0, 300)); // a window on the front
    w.click(P(500, 0, 500));
    w.camera.setView('top', false);
    w.hoverAt(P(500, 500, 500)); // 0.5 m in: inside the box
    expect(w.renderer.preview.showing).toBe(false);
    expect(w.overlay.segments).toHaveLength(8);
    w.hoverAt(P(500, 1500, 500)); // 1.5 m in: past the back
    expect(w.overlay.segments).toHaveLength(12);
  });

  it('a commit clears the preview: the display shows the pushed model', () => {
    const { w } = boxSetup();
    w.click(P(500, 500, 1000));
    w.hoverAt(P(500, 500, 1500));
    w.click(P(500, 500, 1500));
    expect(height(w)).toBeCloseTo(1500, 3);
    expect(w.renderer.preview.showing).toBe(false);
    expect(w.renderer.preview.stale).toBe(false);
    expect(preview(w).hidden).toEqual([]);
  });
});

/** The pixel `by` pixels from where `from` shows, towards where `to` shows. */
function towards(w: World, from: Vector3, to: Vector3, by: number): { x: number; y: number } {
  const a = w.px(from);
  const b = w.px(to);
  const t = by / Math.hypot(b.x - a.x, b.y - a.y);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

const pushLine = (tool: PushPullTool) => tool.inferenceContext()!.line!;

/** The Push/Pull tool. */
describe('Push/Pull starts from the face only', () => {
  it('shows no snap marker before a push, even next to a corner', () => {
    const { w, tool } = setup();
    const near = towards(w, P(1000, 0), P(500, 500), 5);
    w.hoverAt(near);
    expect(tool.inferenceContext()).toBeNull();
    expect([...w.hover.faces]).toEqual([w.faces[0]!.id]);
  });

  it('starts the push where the face was clicked, at zero, and a typed 1 pushes 1 m', () => {
    const { w, tool } = setup();
    const near = towards(w, P(1000, 0), P(500, 500), 5);
    const clicked = w.picker.pick(near.x, near.y, MOUSE_RADIUS, tool.pickFilter).point!.clone();
    w.click(near);
    const line = pushLine(tool);
    expect(line.origin.distanceTo(clicked)).toBeLessThan(1e-6);
    expect(line.origin.distanceTo(P(1000, 0))).toBeGreaterThan(1); // not moved to the corner
    expect(tool.vcbValue()).toBe('');
    expect(tool.onVcbInput('1')).toBe(true);
    expect(height(w)).toBeCloseTo(1000, 3);
    expect(w.faces).toHaveLength(6);
  });

  it('tints the face it will push orange, also when selected; Select tints only the selection', () => {
    const { w, tool } = setup();
    const face = w.faces[0]!;
    const plain = colorsOf(w, 'front', face.id);
    w.hoverAt(P(500, 500));
    const orange = colorsOf(w, 'front', face.id);
    // The theme's target orange, the active grip's, in linear colour; it replaces the face's colour.
    const want = new Color(LIGHT.target).toArray();
    orange.slice(0, 3).forEach((c, i) => expect(Math.abs(c - want[i]!)).toBeLessThanOrEqual(1.5 / 255));
    expect(orange[3]).toBe(plain[3]);
    w.selection.set([], [face.id]);
    expect(colorsOf(w, 'front', face.id)).toEqual(orange);

    w.use(new SelectTool());
    expect(w.hover.style).toBe('select');
    const selected = colorsOf(w, 'front', face.id);
    expect(selected[2]).toBeGreaterThan(selected[0]!); // the selection's blue
    w.selection.clear();
    w.hoverAt(P(500, 500));
    expect(colorsOf(w, 'front', face.id)).toEqual(plain); // Select does not pre-highlight a face
    void tool;
  });
});

describe('Tool shortcuts', () => {
  it('gives every tool its own key, with P for Push/Pull and K for the Protractor', () => {
    const tools = Object.values(createTools()).flat();
    const keys = tools.flatMap((t) => (t.shortcut ? [t.shortcut] : []));
    expect(new Set(keys).size).toBe(keys.length);
    expect(tools.find((t) => t.shortcut === 'p')?.id).toBe('pushpull');
    expect(tools.find((t) => t.shortcut === 'k')?.id).toBe('protractor');
  });
});
