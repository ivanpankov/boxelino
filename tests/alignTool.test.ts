import { Matrix3, Matrix4, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Entities } from '../src/core/Entities';
import type { Group } from '../src/core/Group';
import { addPolyline } from '../src/core/ops/addPolyline';
import { AlignTool } from '../src/tools/AlignTool';
import { SelectTool } from '../src/tools/SelectTool';
import { Keymap, commandsFor } from '../src/input/Keymap';
import { createTools } from '../src/tools/catalog';
import type { MenuItem } from '../src/ui/MenuBar';
import { CTRL, P, SHIFT, World, menuWorld } from './helpers';

const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);
const RAD = Math.PI / 180;
const RISE = 1000 * Math.tan(30 * RAD);
/** The normal, on the upper side, of a face sloping 30° up towards red. */
const SLOPE = new Vector3(-Math.sin(30 * RAD), 0, Math.cos(30 * RAD));
const UP = new Vector3(0, 0, 1);

function face(e: Entities, ...corners: Vector3[]): void {
  addPolyline(e, corners, { closed: true });
}

/** A 1 m wide face sloping 30° up from x to x + 1 m; `middle(x)` is its centre. */
function slope(e: Entities, x: number, y = 0, z = 0): void {
  face(e, P(x, y, z), P(x + 1000, y, z + RISE), P(x + 1000, y + 1000, z + RISE), P(x, y + 1000, z));
}
const middle = (x: number, y = 500, z = 0) => P(x + 500, y, z + RISE / 2);

/** A closed box with corner at the origin of its own space. */
function box(e: Entities, size = 1000): void {
  const at = (z: number) => [P(0, 0, z), P(size, 0, z), P(size, size, z), P(0, size, z)];
  face(e, ...at(0));
  face(e, ...at(size));
  for (let i = 0; i < 4; i++) face(e, at(0)[i]!, at(0)[(i + 1) % 4]!, at(size)[(i + 1) % 4]!, at(size)[i]!);
}

function boxGroup(parent: Entities, transform = new Matrix4(), size = 1000): Group {
  const group = parent.addGroup(transform, 'Box');
  box(group.entities, size);
  return group;
}

function squareGroup(parent: Entities, ...corners: Vector3[]): Group {
  const group = parent.addGroup(new Matrix4(), 'Square');
  face(group.entities, ...corners);
  return group;
}

function ready(w: World): AlignTool {
  w.model.notify(w.model.root.takeChanges());
  const tool = new AlignTool();
  w.use(tool);
  return tool;
}

/** The normal `local` of a node's face, as it is in the node's parent. */
const normalOf = (transform: Matrix4, local: Vector3) =>
  local.clone().applyMatrix3(new Matrix3().getNormalMatrix(transform)).normalize();
/** The angle, in degrees, between two lines. */
const between = (a: Vector3, b: Vector3) => Math.acos(Math.min(1, Math.abs(a.dot(b)))) / RAD;
const turnOf = (m: Matrix4) =>
  Math.acos(Math.min(1, Math.max(-1, (m.elements[0]! + m.elements[5]! + m.elements[10]! - 1) / 2))) / RAD;
const same = (a: Vector3, b: Vector3, within = 1e-6) => expect(a.distanceTo(b)).toBeLessThan(within);

/** A box in a group, with a 30° slope beside it, seen from above. */
function tiltWorld() {
  const w = new World('top', 2000);
  const group = boxGroup(w.model.root);
  slope(w.model.root, 2000);
  const tool = ready(w);
  return { w, group, tool };
}

const TOP = P(500, 500, 1000);

describe('Align', () => {
  it('turns a box so its top is parallel to a slope, as one step (Tilt a box to a slope)', () => {
    const { w, group } = tiltWorld();
    w.click(TOP);
    w.hoverAt(middle(2000));
    w.click(middle(2000));
    expect(w.history.undoLabel).toBe('Align');
    const turned = w.model.root.groups.get(group.id)!.transform;
    expect(between(normalOf(turned, UP), SLOPE)).toBeLessThan(1e-6);
    expect(turnOf(turned)).toBeCloseTo(30, 4);
    same(TOP.clone().applyMatrix4(turned), TOP, 0.01); // the clicked point has not moved (Middle of a face)
    expect(turned.determinant()).toBeCloseTo(1, 9);
    w.history.undo();
    expect(w.model.root.groups.get(group.id)!.transform.equals(new Matrix4())).toBe(true);
    expect(w.history.canUndo).toBe(false);
  });

  it('aligns by press, drag and release (Drag)', () => {
    const { w, group } = tiltWorld();
    w.drag([TOP, middle(2000)]);
    expect(w.history.undoLabel).toBe('Align');
    expect(between(normalOf(w.model.root.groups.get(group.id)!.transform, UP), SLOPE)).toBeLessThan(1e-6);
  });

  it('only turns: a group does not move to the target’s plane (No jump to the target’s plane)', () => {
    const w = new World('top', 3000);
    const group = boxGroup(w.model.root);
    slope(w.model.root, 6000);
    ready(w);
    w.click(TOP);
    w.click(middle(6000));
    const turned = w.model.root.groups.get(group.id)!.transform;
    same(TOP.clone().applyMatrix4(turned), TOP, 0.01);
    expect(
      P(0, 0, 1000)
        .applyMatrix4(turned)
        .distanceTo(P(0, 0, 1000)),
    ).toBeLessThan(600);
  });

  it('is right while editing a group scaled 2,1,1 (Right in a scaled group)', () => {
    const w = new World('top', 2000);
    const outer = w.model.root.addGroup(new Matrix4().makeScale(2, 1, 1), 'Outer');
    const inner = boxGroup(outer.entities);
    slope(w.model.root, 3000);
    ready(w);
    w.model.setContext([outer.id]);
    w.click(P(1000, 500, 1000)); // the inner box's top, in the world
    w.click(middle(3000));
    expect(w.history.undoLabel).toBe('Align');
    const transform = outer.entities.groups.get(inner.id)!.transform;
    const world = outer.transform.clone().multiply(transform);
    expect(between(normalOf(world, UP), SLOPE)).toBeLessThan(1e-6);
    // Its sides keep their lengths in the model and their right angles.
    const at = (x: number, y: number, z: number) => P(x, y, z).applyMatrix4(world);
    const sides = [at(1000, 0, 0), at(0, 1000, 0), at(0, 0, 1000)].map((p) => p.sub(at(0, 0, 0)));
    expect(sides.map((s) => Math.round(s.length()))).toEqual([2000, 1000, 1000]);
    for (const [a, b] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const)
      expect(sides[a]!.dot(sides[b]!)).toBeCloseTo(0, 2);
  });
});

describe('Align: what turns', () => {
  it('turns no loose face, and says to make a group first (Loose face)', () => {
    const w = new World('top', 2000);
    face(w.model.root, P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000));
    slope(w.model.root, 2000);
    const tool = ready(w);
    w.hoverAt(P(500, 500));
    expect(tool.statusText()).toContain('make a group of it first');
    expect(w.overlay.segments).toEqual([]);
    w.click(P(500, 500));
    w.click(middle(2000));
    expect(w.history.canUndo).toBe(false);
    expect(w.overlay.anchor).toBeNull();
  });

  it('outlines the face a click would take, also inside a group', () => {
    const { w, tool } = tiltWorld();
    w.hoverAt(TOP);
    expect(w.overlay.segments).toHaveLength(4);
    expect(w.overlay.segmentsRole).toBe('target');
    expect(w.overlay.segments!.every(([a]) => Math.abs(a.z - 1000) < 1e-6)).toBe(true);
    w.hoverAt(P(-800, 500));
    expect(w.overlay.segments).toEqual([]);
    expect(tool.statusText()).toContain('Click a face of a group or component');
  });

  it('takes no locked group and no face outside the edited group, and says why', () => {
    const { w, group, tool } = tiltWorld();
    w.history.run('Lock', (e) => e.updateGroup(group.id, { locked: true }));
    w.click(TOP);
    expect(tool.statusText()).toContain('locked');
    expect(w.overlay.anchor).toBeNull();
    w.history.run('Unlock', (e) => e.updateGroup(group.id, { locked: false }));
    w.model.setContext([group.id]);
    w.click(middle(2000));
    expect(tool.statusText()).toContain('inside the group being edited');
    expect(w.overlay.anchor).toBeNull();
  });

  it('turns the outer group for a face deep inside it (Face deep inside)', () => {
    const w = new World('top', 2000);
    const outer = w.model.root.addGroup(new Matrix4(), 'Outer');
    const inner = boxGroup(outer.entities);
    slope(w.model.root, 2000);
    ready(w);
    const vertices = () => [...inner.entities.vertices.values()].map((v) => v.position.toArray().join()).join(' ');
    const before = vertices();
    w.click(TOP);
    w.click(middle(2000));
    expect(turnOf(w.model.root.groups.get(outer.id)!.transform)).toBeCloseTo(30, 4);
    expect(outer.entities.groups.get(inner.id)!.transform.equals(new Matrix4())).toBe(true);
    expect(vertices()).toBe(before);
  });

  it('turns one instance of a component, not the others (One copy of a component)', () => {
    const w = new World('top', 2000);
    const definition = w.model.root.addDefinition('Crate');
    box(definition.entities);
    const first = w.model.root.addInstance(definition.id, new Matrix4());
    const second = w.model.root.addInstance(definition.id, T(0, 2000));
    slope(w.model.root, 2000);
    ready(w);
    w.click(TOP);
    w.click(middle(2000));
    expect(turnOf(w.model.root.instances.get(first.id)!.transform)).toBeCloseTo(30, 4);
    expect(w.model.root.instances.get(second.id)!.transform.equals(T(0, 2000))).toBe(true);
    expect(definition.entities.faces.size).toBe(6);
  });

  function twoBoxes() {
    const w = new World('top', 2000);
    const first = boxGroup(w.model.root);
    const second = boxGroup(w.model.root, T(0, 1800), 500);
    face(w.model.root, P(-900, 0), P(-400, 0), P(-400, 500), P(-900, 500)); // loose
    slope(w.model.root, 2000);
    ready(w);
    const transform = (g: Group) => w.model.root.groups.get(g.id)!.transform;
    return { w, first, second, transform };
  }

  it('turns every selected group by the same turn about the pivot (Two selected groups)', () => {
    const { w, first, second, transform } = twoBoxes();
    w.selection.set([], [], [first.id, second.id]);
    w.click(TOP);
    w.click(middle(2000));
    const turn = transform(first).clone();
    expect(turnOf(turn)).toBeCloseTo(30, 4);
    const expected = turn.clone().multiply(T(0, 1800));
    expected.elements.forEach((v, i) => expect(transform(second).elements[i]).toBeCloseTo(v, 6));
    expect([...w.selection.groups]).toEqual([first.id, second.id]);
    w.history.undo(); // one step for both
    expect(transform(second).equals(T(0, 1800))).toBe(true);
    expect(transform(first).equals(new Matrix4())).toBe(true);
  });

  it('turns only a clicked group outside the selection, which stays (Click outside the selection)', () => {
    const { w, first, second, transform } = twoBoxes();
    w.selection.set([], [], [second.id]);
    w.click(TOP);
    w.click(middle(2000));
    expect(turnOf(transform(first))).toBeCloseTo(30, 4);
    expect(transform(second).equals(T(0, 1800))).toBe(true);
    expect([...w.selection.groups]).toEqual([second.id]);
  });

  it('leaves selected loose geometry where it is (Mixed selection)', () => {
    const { w, first, transform } = twoBoxes();
    const loose = w.faces.find((f) => f.outer.every((v) => v.position.x < 0))!;
    const before = loose.outer.map((v) => v.position.clone());
    w.selection.set([], [loose.id], [first.id]);
    w.click(TOP);
    w.click(middle(2000));
    expect(turnOf(transform(first))).toBeCloseTo(30, 4);
    loose.outer.forEach((v, i) => same(v.position, before[i]!));
  });
});

describe('Align: the pivot', () => {
  it('snaps to a corner of the face, which then stays put (Corner as pivot)', () => {
    const { w, group } = tiltWorld();
    const corner = P(1000, 1000, 1000);
    const px = w.px(corner);
    const inside = { x: px.x - 3, y: px.y + 3 };
    w.hoverAt(inside);
    expect(w.overlay.marker).toMatchObject({ kind: 'endpoint' });
    w.click(inside);
    expect(w.overlay.anchor).toMatchObject({ shape: 'square' });
    same(w.overlay.anchor!.point, corner);
    w.click(middle(2000));
    same(corner.clone().applyMatrix4(w.model.root.groups.get(group.id)!.transform), corner);
  });

  it('takes the point of the face, not the corner, with Alt held (Free pivot)', () => {
    const { w } = tiltWorld();
    const corner = P(1000, 1000, 1000);
    const px = w.px(corner);
    const inside = { x: px.x - 3, y: px.y + 3 };
    w.hoverAt(inside, { noSnap: true });
    expect(w.overlay.marker).toMatchObject({ kind: 'free', tooltip: 'Free' });
    w.click(inside, { modifiers: { noSnap: true } });
    expect(w.overlay.anchor).toMatchObject({ shape: 'dot' });
    expect(w.overlay.anchor!.point.distanceTo(corner)).toBeGreaterThan(1);
    expect(w.overlay.anchor!.point.z).toBeCloseTo(1000, 6); // on the top face
  });

  it('does not snap to a point behind the face (A point behind the face)', () => {
    const w = new World('top', 2000);
    boxGroup(w.model.root);
    w.draw(P(500, 500, 200), P(700, 700, 200));
    slope(w.model.root, 2000);
    ready(w);
    w.click(TOP);
    same(w.overlay.anchor!.point, TOP, 0.01);
  });

  it('shows no snap marker while the target is chosen, and keeps the pivot’s', () => {
    const { w } = tiltWorld();
    w.click(TOP);
    const corner = w.px(P(2000, 0, 0));
    w.hoverAt({ x: corner.x + 3, y: corner.y - 3 });
    expect(w.overlay.marker).toBeNull();
    same(w.overlay.anchor!.point, TOP, 0.01);
  });
});

describe('Align: the turn', () => {
  /** The box seen from below, with the slope beside it. */
  function belowWorld() {
    const w = new World('bottom', 2000);
    const group = boxGroup(w.model.root);
    slope(w.model.root, 2000);
    const tool = ready(w);
    const transform = () => w.model.root.groups.get(group.id)!.transform;
    return { w, tool, transform };
  }
  const BOTTOM = P(500, 500, 0);
  const DOWN = new Vector3(0, 0, -1);

  it('tilts a bottom face without turning the box over (No needless flip)', () => {
    const { w, transform } = belowWorld();
    w.click(BOTTOM);
    w.click(middle(2000));
    expect(turnOf(transform())).toBeCloseTo(30, 4);
    same(normalOf(transform(), DOWN), SLOPE.clone().negate());
  });

  it('flips while Shift is held, and the preview follows (Shift flips)', () => {
    const { w, tool, transform } = belowWorld();
    w.click(BOTTOM);
    w.hoverAt(middle(2000));
    expect(tool.vcbValue()).toBe('30.0°');
    w.hoverAt(middle(2000), SHIFT);
    expect(tool.vcbValue()).toBe('150.0°');
    w.hoverAt(middle(2000));
    expect(tool.vcbValue()).toBe('30.0°');
    w.click(middle(2000), { modifiers: SHIFT });
    expect(turnOf(transform())).toBeCloseTo(150, 4);
    same(normalOf(transform(), DOWN), SLOPE);
  });

  it('ignores Ctrl: nothing is copied', () => {
    const { w } = belowWorld();
    w.click(BOTTOM, { modifiers: CTRL });
    w.click(middle(2000), { modifiers: CTRL });
    expect(w.model.root.groups.size).toBe(1);
    expect(w.history.undoLabel).toBe('Align');
  });

  it('turns a floor face into a wall seen from its front (Floor to wall)', () => {
    const w = new World('iso', 2000);
    // Seen from +x, -y and below, so the box shows its bottom and the wall its +x side.
    w.camera.setViewDirection(new Vector3(1, -1, -0.8), false);
    const group = boxGroup(w.model.root);
    face(w.model.root, P(2500, 0, 0), P(2500, 1000, 0), P(2500, 1000, 1000), P(2500, 0, 1000));
    ready(w);
    w.click(P(500, 500, 0));
    w.click(P(2500, 500, 500));
    const transform = w.model.root.groups.get(group.id)!.transform;
    expect(turnOf(transform)).toBeCloseTo(90, 4);
    same(normalOf(transform, new Vector3(0, 0, -1)), new Vector3(-1, 0, 0)); // into the wall
  });
});

describe('Align: faces that are already parallel', () => {
  it('changes nothing without Shift, and says so (Already parallel)', () => {
    const w = new World('top', 2000);
    boxGroup(w.model.root);
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    const tool = ready(w);
    w.click(TOP);
    w.hoverAt(P(2500, 500));
    expect(tool.statusText()).toContain('already parallel');
    expect(tool.vcbValue()).toBe('0.0°');
    expect(w.ctx.preview.showing).toBe(false);
    w.click(P(2500, 500));
    expect(w.history.undoLabel).toBe('Line');
    // Still waiting for the target: Shift now turns the group over, about red (Turn over a level face).
    w.click(P(2500, 500), { modifiers: SHIFT });
    expect(w.history.undoLabel).toBe('Align');
    const transform = [...w.model.root.groups.values()][0]!.transform;
    expect(turnOf(transform)).toBeCloseTo(180, 4);
    same(P(1500, 500, 1000).applyMatrix4(transform), P(1500, 500, 1000), 0.01);
  });

  it('turns an upright face round about the upright line through the pivot (Turn around a wall panel)', () => {
    const w = new World('iso', 2000);
    const panel = squareGroup(w.model.root, P(1000, 0, 0), P(1000, 1000, 0), P(1000, 1000, 1000), P(1000, 0, 1000));
    face(w.model.root, P(2500, 0, 0), P(2500, 1000, 0), P(2500, 1000, 1000), P(2500, 0, 1000));
    ready(w);
    const pivot = P(1000, 500, 500);
    w.click(pivot);
    w.click(P(2500, 500, 500), { modifiers: SHIFT });
    const transform = w.model.root.groups.get(panel.id)!.transform;
    expect(turnOf(transform)).toBeCloseTo(180, 4);
    // A point straight above the pivot stays: the line of the turn is upright.
    same(
      pivot
        .clone()
        .add(P(0, 0, 300))
        .applyMatrix4(transform),
      pivot.clone().add(P(0, 0, 300)),
      0.01,
    );
  });
});

describe('Align: the target', () => {
  it('takes a locked group’s face, not what is behind it (Locked target)', () => {
    const w = new World('top', 2000);
    const group = boxGroup(w.model.root);
    const roof = w.model.root.addGroup(new Matrix4(), 'Roof');
    slope(roof.entities, 2000);
    w.draw(P(2000, 0, -500), P(3000, 0, -500), P(3000, 1000, -500), P(2000, 1000, -500), P(2000, 0, -500));
    ready(w);
    w.history.run('Lock', (e) => e.updateGroup(roof.id, { locked: true }));
    w.click(TOP);
    w.click(middle(2000));
    expect(w.history.undoLabel).toBe('Align');
    expect(turnOf(w.model.root.groups.get(group.id)!.transform)).toBeCloseTo(30, 4);
  });

  it('takes no face of what is being turned (Own face)', () => {
    const w = new World('iso', 2000);
    const group = boxGroup(w.model.root);
    const tool = ready(w);
    w.click(TOP);
    const side = P(1000, 500, 500);
    w.hoverAt(side);
    expect(tool.vcbValue()).toBe('');
    w.click(side);
    expect(w.history.canUndo).toBe(false);
    expect(w.model.root.groups.get(group.id)!.transform.equals(new Matrix4())).toBe(true);
  });

  it('takes no target before the pointer has moved (Second click without moving)', () => {
    const w = new World('top', 2000);
    boxGroup(w.model.root);
    slope(w.model.root, 0, 0, -2000); // under the box
    const tool = ready(w);
    w.click(TOP);
    w.click(TOP);
    expect(w.history.canUndo).toBe(false);
    const px = w.px(TOP);
    w.hoverAt({ x: px.x + 1, y: px.y });
    expect(tool.vcbValue()).toBe('');
    // Once it has been away, the face behind is a target, also back at the start.
    w.hoverAt({ x: px.x + 20, y: px.y });
    w.click(TOP);
    expect(w.history.undoLabel).toBe('Align');
  });

  it('lets go with Esc, drawing the group where it was and asking for the source again (Esc)', () => {
    const { w, tool } = tiltWorld();
    w.click(TOP);
    w.hoverAt(middle(2000));
    expect(w.ctx.preview.showing).toBe(true);
    tool.cancel();
    expectClean(w);
    expect(tool.statusText()).toContain('Click a face of a group or component');
    w.click(middle(2000));
    expect(w.history.canUndo).toBe(false);
  });
});

/** Nothing of an operation is left on screen. */
function expectClean(w: World): void {
  expect(w.ctx.preview.showing).toBe(false);
  expect(w.overlay.segments).toEqual([]);
  expect(w.overlay.preview).toBeNull();
  expect(w.overlay.anchor).toBeNull();
}

describe('Align: preview and feedback', () => {
  it('draws the group as the click leaves it, without changing the model (Hover a target)', () => {
    const { w, group, tool } = tiltWorld();
    const placed = vi.spyOn(w.ctx.preview, 'placeNode');
    expect(tool.vcbLabel()).toBe('Angle');
    w.click(TOP);
    expect(tool.statusText()).toContain('Hold Shift');
    w.hoverAt(middle(2000));
    expect(w.ctx.preview.showing).toBe(true);
    expect([...w.renderer.previewMovedNodes(w.model.root)]).toEqual([group.id]);
    expect(w.model.root.groups.get(group.id)!.transform.equals(new Matrix4())).toBe(true);
    expect(w.history.canUndo).toBe(false);
    expect(tool.vcbValue()).toBe('30.0°');
    const previewed = placed.mock.lastCall![1].clone();

    // The source face's outline turns with the group; the target's is the other one.
    expect(w.overlay.segmentsRole).toBe('target');
    expect(w.overlay.segments).toHaveLength(4);
    for (const [a] of w.overlay.segments!) {
      const back = a.clone().applyMatrix4(previewed.clone().invert());
      expect(back.z).toBeCloseTo(1000, 6);
    }
    expect(w.overlay.preview).toMatchObject({ closed: true, role: 'selectionSpace' });
    expect(w.overlay.preview!.points.map((p) => Math.round(p.x)).sort()).toEqual([2000, 2000, 3000, 3000]);

    w.click(middle(2000));
    const committed = w.model.root.groups.get(group.id)!.transform;
    committed.elements.forEach((v, i) => expect(v).toBeCloseTo(previewed.elements[i]!, 9));
    expectClean(w);
    expect(tool.vcbValue()).toBe('');
  });

  it('draws the group unturned away from every target (Leave the target)', () => {
    const { w, tool } = tiltWorld();
    w.click(TOP);
    w.hoverAt(middle(2000));
    w.hoverAt(P(-900, 500));
    expect(w.ctx.preview.showing).toBe(false);
    expect(w.overlay.preview).toBeNull();
    expect(w.overlay.segments!.every(([a]) => Math.abs(a.z - 1000) < 1e-6)).toBe(true);
    expect(tool.vcbValue()).toBe('');
    expect(w.history.canUndo).toBe(false);
  });

  it('takes no typed value', () => {
    expect((new AlignTool() as { onVcbInput?: unknown }).onVcbInput).toBeUndefined();
  });

  it.each([
    ['changing tool', (w: World) => w.use(new SelectTool())],
    ['an abandoned operation', (w: World) => w.tool!.cancel()],
    ['Enter', (w: World) => void w.tool!.onAction!({ type: 'finish' })],
    ['a change to the model', (w: World) => void w.history.run('Guide', (e) => void e.addGuidePoint(P(0, 0)))],
    ['entering a group', (w: World) => void w.model.setContext([[...w.model.root.groups.keys()][0]!])],
  ])('leaves nothing behind after %s', (_, interrupt) => {
    const { w } = tiltWorld();
    w.click(TOP);
    w.hoverAt(middle(2000));
    interrupt(w);
    expectClean(w);
  });

  it('forgets what it held when an undo takes the group away', () => {
    const w = new World('top', 2000);
    slope(w.model.root, 2000);
    w.model.notify(w.model.root.takeChanges());
    w.history.run('Box', (e) => void boxGroup(e));
    const tool = ready(w);
    w.click(TOP);
    w.history.undo();
    expect(tool.statusText()).toContain('Click a face of a group or component');
    w.click(middle(2000));
    expect(w.history.canUndo).toBe(false);
    expectClean(w);
  });
});

describe('Align in the app', () => {
  it('sits after Rotate, with no key of its own', () => {
    const tools = createTools();
    const modify = tools.modify.map((t) => t.id);
    expect(modify).toEqual(['pushpull', 'move', 'rotate', 'align', 'scale', 'fillet', 'loopCut']);
    const keymap = new Keymap(commandsFor(Object.values(tools).flat()));
    // The shortcut editor and sheet list every command of the keymap.
    expect(keymap.commands.find((c) => c.id === 'tool:align')).toMatchObject({ label: 'Align', defaults: [] });
    expect(keymap.labelOf('tool:align')).toBeUndefined();
    expect(keymap.assign('tool:align', { key: 'j' }).ok).toBe(true);
    expect(keymap.lookup({ key: 'j' })).toBe('tool:align');
  });

  it('is listed in the Tools menu and activates from it', () => {
    const { menus, ran } = menuWorld();
    const entry = menus.find((m) => m.label === 'Tools')!.items.find((i) => i !== 'separator' && i.label === 'Align');
    (entry as MenuItem).run();
    expect(ran).toContain('tool align');
  });
});
