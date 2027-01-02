import { Matrix4, Vector3 } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { addPolyline } from '../src/core/ops/addPolyline';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { LOOP_CUT_MESSAGES } from '../src/core/ops/loopCut';
import { pushPull } from '../src/core/ops/pushPull';
import { Keymap, commandsFor } from '../src/input/Keymap';
import { createTools } from '../src/tools/catalog';
import { LoopCutTool } from '../src/tools/LoopCutTool';
import { edgeAt, expectSolid, expectTwoFaces, fillet, polygon } from './filletHelpers';
import { ALT, P, World } from './helpers';

let w: World;
let tool: LoopCutTool;

function makeBox(e: Entities, size = 1000, height = 1000): void {
  polygon(e, [P(0, 0), P(size, 0), P(size, size), P(0, size)]);
  pushPull(e, [...e.faces.values()][0]!, height);
}

/** A 1 m box, seen from the front right and above: its sides at y = 0 and x = 1000, and its top. */
beforeEach(() => {
  w = new World('iso', 500);
  w.units.setUnit('m');
  tool = new LoopCutTool();
  w.use(tool);
  w.history.run('Box', (e) => makeBox(e));
});

const root = () => w.model.root;

/** The heights of the vertices that are neither on the ground nor on top, each once. */
const heights = (e: Entities = root()) =>
  [...new Set([...e.vertices.values()].map((v) => Math.round(v.position.z)))]
    .filter((z) => z !== 0 && z !== 1000)
    .sort((a, b) => a - b);

/** The values of one coordinate along the preview, each once. */
const previewed = (axis: 'x' | 'y' | 'z') =>
  [...new Set((w.overlay.segments ?? []).flat().map((p) => Math.round(p[axis])))].sort((a, b) => a - b);

/** The front right upright edge, which the iso view looks straight at. */
const corner = (z: number) => P(1000, 0, z);
const upright = () => edgeAt(root(), P(1000, 0, 0), P(1000, 0, 1000));

describe('Loop Cut tool: pointing', () => {
  it('shows the loop round the box at half height for an upright edge, and changes nothing', () => {
    w.hoverAt(corner(300));
    expect(w.overlay.segments).toHaveLength(4);
    expect(previewed('z')).toEqual([500]);
    expect(root().faces.size).toBe(6);
    expect(w.history.undoLabel).toBe('Box');
    expect(tool.vcbLabel()).toBe('Cuts');
    expect(tool.vcbValue()).toBe('');
  });

  it('takes the nearest side of the face under the pointer', () => {
    // On the front face, near its right side: the loop crosses the upright edges.
    w.hoverAt(P(900, 0, 500));
    expect(previewed('z')).toEqual([500]);
    // Near its lower side: the cut goes up the front and over the top.
    w.hoverAt(P(400, 0, 100));
    expect(previewed('x')).toEqual([500]);
  });

  it('shows a loop round a cylinder from its side, whose upright edges are not drawn', () => {
    w.history.undo();
    const radius = 500;
    const circle = Array.from({ length: 24 }, (_, i) => {
      const a = (i * 2 * Math.PI) / 24;
      return P(radius * Math.cos(a), radius * Math.sin(a), 0);
    });
    w.history.run('Cylinder', (e) => {
      const curve = { kind: 'circle' as const, center: P(0, 0), normal: P(0, 0, 1), radius };
      addPolyline(e, circle, { closed: true, curve });
      pushPull(e, [...e.faces.values()][0]!, 1000);
    });
    // The middle of a side facing the camera.
    const mid = circle[20]!.clone().add(circle[21]!).multiplyScalar(0.5).setZ(400);
    w.hoverAt(mid);
    expect(w.overlay.segments).toHaveLength(24);
    expect(previewed('z')).toEqual([500]);
    w.click(mid);
    w.click(mid);
    expect(heights()).toEqual([500]);
    expect(w.selection.edges.size).toBe(24);
    expectSolid(w.model);
  });

  it('ignores the selection', () => {
    w.selection.set([edgeAt(root(), P(0, 0, 1000), P(1000, 0, 1000)).id], []);
    w.hoverAt(corner(300));
    expect(previewed('z')).toEqual([500]);
  });

  it('shows a cut across a rounded edge for the arc at its end', () => {
    w.history.run('Fillet', (e) => fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100));
    const s = Math.SQRT1_2 * 100;
    w.hoverAt(P(1000, 100 - s, 900 + s));
    expect(previewed('x')).toEqual([500]);
    expect(w.overlay.segments!.length).toBeGreaterThan(8);
  });

  it('says that the faces there do not have four sides, and chooses nothing', () => {
    w.history.undo();
    w.history.run('Triangle', (e) => polygon(e, [P(0, 0), P(1000, 0), P(500, 800)]));
    w.click(P(500, 0));
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.sides);
    expect(w.overlay.segments ?? []).toHaveLength(0);
    w.click(P(500, 0));
    expect(root().faces.size).toBe(1);
  });
});

describe('Loop Cut tool: placing the cut', () => {
  it('click, move to 0.3 m, click: cut there, the loop selected, in one undo step', () => {
    w.click(corner(100));
    w.hoverAt(corner(300));
    expect(w.overlay.tooltip).toBe(w.units.format(300));
    expect(tool.vcbValue()).toBe('');
    expect(tool.vcbLabel()).toBe('Distance');
    expect(previewed('z')).toEqual([300]);
    w.click(corner(300));
    expect(heights()).toEqual([300]);
    expect(root().faces.size).toBe(10);
    expectTwoFaces(root());
    expectSolid(w.model, 1e9);
    expect(w.selection.edges.size).toBe(4);
    expect(w.selection.faces.size).toBe(0);
    for (const id of w.selection.edges) expect(root().edges.get(id)!.start.position.z).toBeCloseTo(300, 6);
    expect(w.history.undoLabel).toBe('Loop Cut');
    expect(tool.statusText()).toMatch(/Cut made/);
    w.history.undo();
    expect(root().faces.size).toBe(6);
    expect(tool.statusText()).toMatch(/Click an edge or a face/);
  });

  it('shows the distance from the nearer end', () => {
    w.click(corner(900));
    w.hoverAt(corner(700));
    expect(w.overlay.tooltip).toBe(w.units.format(300));
  });

  it('two clicks without moving cut in the middle, also as quickly as a double click', () => {
    w.click(corner(200));
    w.click(corner(200), { clickCount: 2 });
    expect(heights()).toEqual([500]);
    expect(root().faces.size).toBe(10);
  });

  it('press, drag and release cuts where it is released', () => {
    w.drag([corner(100), corner(200), corner(300)]);
    expect(heights()).toEqual([300]);
  });

  it('snaps to the middle near it, and not while Alt is held', () => {
    w.click(corner(100));
    w.hoverAt(corner(520));
    expect(previewed('z')).toEqual([500]);
    w.hoverAt(corner(520), ALT);
    expect(previewed('z')).toEqual([520]);
    w.click(corner(520), { modifiers: ALT });
    expect(heights()).toEqual([520]);
  });

  it('Esc cancels and changes nothing', () => {
    w.click(corner(100));
    w.hoverAt(corner(300));
    tool.cancel();
    expect(w.overlay.segments).toHaveLength(0);
    expect(tool.vcbValue()).toBe('');
    expect(root().faces.size).toBe(6);
  });

  it('marks the middle of the edge while sliding, and says when the cut is on it', () => {
    const middle = { kind: 'midpoint', shape: 'triangle', point: P(1000, 0, 500) };
    w.click(corner(100));
    // Marked from the click on, before the pointer has moved.
    expect(w.overlay.marker).toMatchObject(middle);
    expect(w.overlay.tooltip).toBe(`Midpoint · ${w.units.format(500)}`);
    w.hoverAt(corner(300));
    expect(w.overlay.marker).toMatchObject(middle);
    expect(w.overlay.tooltip).toBe(w.units.format(300));
    w.hoverAt(corner(520));
    expect(w.overlay.tooltip).toBe(`Midpoint · ${w.units.format(500)}`);
    w.click(corner(520));
    expect(heights()).toEqual([500]);
    expect(w.overlay.marker).toBeNull();
  });

  it('shows no mark while Alt turns snapping off', () => {
    w.click(corner(100));
    w.hoverAt(corner(520), ALT);
    expect(w.overlay.marker).toBeNull();
    expect(w.overlay.tooltip).toBe(w.units.format(480));
  });

  it('takes the mark off on Esc', () => {
    w.click(corner(100));
    tool.cancel();
    expect(w.overlay.marker).toBeNull();
    expect(w.overlay.tooltip).toBeNull();
  });

  it('takes the mark off when the tool is left', () => {
    w.click(corner(100));
    tool.deactivate();
    expect(w.overlay.marker).toBeNull();
    expect(w.overlay.tooltip).toBeNull();
  });

  it('drops a pending cut whose edge is gone', () => {
    w.click(corner(100));
    w.history.undo();
    w.hoverAt(corner(300));
    expect(w.overlay.segments).toHaveLength(0);
    expect(tool.vcbValue()).toBe('');
    w.click(corner(300));
    expect(root().faces.size).toBe(0);
  });
});

describe('Loop Cut tool: typing', () => {
  const click = (z = 100) => w.click(corner(z));

  it('cuts at a typed distance from the end nearer the pointer', () => {
    click();
    expect(tool.onVcbInput('0.25')).toBe(true);
    expect(heights()).toEqual([250]);
  });

  it('measures a negative distance from the other end', () => {
    click();
    expect(tool.onVcbInput('-0.25')).toBe(true);
    expect(heights()).toEqual([750]);
  });

  it('refuses zero and a distance as long as the edge, and keeps the pending cut', () => {
    click();
    expect(tool.onVcbInput('2')).toBe(false);
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.long);
    expect(tool.onVcbInput('0')).toBe(false);
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.zero);
    expect(root().faces.size).toBe(6);
    expect(tool.onVcbInput('0.25')).toBe(true);
    expect(heights()).toEqual([250]);
  });

  it.each(['3x', '/4'])('%s makes three even cuts in one undo step', (text) => {
    click();
    expect(tool.onVcbInput(text)).toBe(true);
    expect(heights()).toEqual([250, 500, 750]);
    expect(w.selection.edges.size).toBe(12);
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });

  it('refuses more than 99 cuts, and /1, which is none', () => {
    click();
    expect(tool.onVcbInput('100x')).toBe(false);
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.count);
    expect(tool.onVcbInput('/1')).toBe(false);
    expect(root().faces.size).toBe(6);
  });

  it('does not keep the number of cuts for the next one', () => {
    click();
    tool.onVcbInput('3x');
    w.click(P(1000, 1000, 900));
    w.click(P(1000, 1000, 900));
    // One more loop, in the middle of the part clicked.
    expect(heights()).toEqual([250, 500, 750, 875]);
  });

  it('replaces the cut just made, and one undo restores the box', () => {
    click();
    w.hoverAt(corner(300));
    w.click(corner(300));
    expect(tool.onVcbInput('2x')).toBe(true);
    expect(heights()).toEqual([333, 667]);
    expect(w.selection.edges.size).toBe(8);
    expect(tool.onVcbInput('0.4')).toBe(true);
    expect(heights()).toEqual([400]);
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });

  it('keeps the cut and its selection when the replacement is refused', () => {
    click();
    tool.onVcbInput('0.3');
    const selected = [...w.selection.edges];
    expect(tool.onVcbInput('2')).toBe(false);
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.long);
    expect(heights()).toEqual([300]);
    expect([...w.selection.edges]).toEqual(selected);
    expect(tool.onVcbInput('0.6')).toBe(true);
    expect(heights()).toEqual([600]);
  });

  it('no longer replaces the cut once something else is selected', () => {
    click();
    tool.onVcbInput('0.3');
    w.selection.set([edgeAt(root(), P(0, 0, 300), P(0, 0, 1000)).id], []);
    expect(tool.onVcbInput('0.2')).toBe(true);
    expect(heights()).toEqual([300, 500]);
  });

  it('cuts from the one selected edge with no pointer, from its lower end', () => {
    w.selection.set([upright().id], []);
    expect(tool.statusText()).toMatch(/selected edge/);
    expect(tool.onVcbInput('0.3')).toBe(true);
    expect(heights()).toEqual([300]);
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });

  it('measures along a level edge from its end nearer the origin', () => {
    w.selection.set([edgeAt(root(), P(1000, 0, 0), P(0, 0, 0)).id], []);
    expect(tool.onVcbInput('0.3')).toBe(true);
    const xs = [...root().vertices.values()].map((v) => v.position.x).filter((x) => x > 0 && x < 1000);
    expect(new Set(xs)).toEqual(new Set([300]));
  });

  it('asks for one edge when none or several are selected', () => {
    expect(tool.onVcbInput('0.3')).toBe(false);
    expect(tool.statusText()).toMatch(/select one edge/);
    w.selection.set([upright().id, edgeAt(root(), P(0, 0, 0), P(0, 0, 1000)).id], []);
    expect(tool.onVcbInput('0.3')).toBe(false);
    expect(tool.statusText()).toMatch(/Select one edge/);
    expect(root().faces.size).toBe(6);
  });

  it('says where the cut went when it was moved clear of a rounded corner', () => {
    w.history.run('Fillet', (e) => fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100));
    // The bottom edge across the rounded one, from the side that was rounded.
    w.selection.set([edgeAt(root(), P(0, 0, 0), P(0, 1000, 0)).id], []);
    expect(tool.onVcbInput('0.05')).toBe(true);
    expect(tool.statusText()).toBe(`The cut was moved to ${w.units.format(101)}: it cannot go nearer a corner.`);
    const ys = [...root().vertices.values()].map((v) => Math.round(v.position.y));
    expect(ys).toContain(101);
    expectSolid(w.model);
  });

  it('leaves text that is no distance or count to be rejected', () => {
    expect(tool.onVcbInput('abc')).toBe(false);
  });
});

describe('Loop Cut tool: a number of cuts before the click', () => {
  it('previews them, and the click makes them at once, in one undo step', () => {
    w.hoverAt(corner(300));
    expect(tool.onVcbInput('3')).toBe(true);
    expect(previewed('z')).toEqual([250, 500, 750]);
    expect(tool.vcbLabel()).toBe('Cuts');
    expect(tool.vcbValue()).toBe('3');
    expect(tool.statusText()).toMatch(/make 3 cuts/);
    expect(root().faces.size).toBe(6);
    w.click(corner(300));
    expect(heights()).toEqual([250, 500, 750]);
    expect(w.selection.edges.size).toBe(12);
    expect(tool.vcbValue()).toBe('');
    // Nothing is left pending: moving shows a loop and no distance.
    w.hoverAt(P(1000, 1000, 900));
    expect(w.overlay.tooltip).toBeNull();
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });

  it('makes one cut in the middle for 1, wherever the edge is clicked', () => {
    tool.onVcbInput('1');
    expect(tool.statusText()).toMatch(/make 1 cut\./);
    w.click(corner(100));
    expect(heights()).toEqual([500]);
    expect(root().faces.size).toBe(10);
  });

  it.each(['3x', '/4'])('takes %s as the number while pointing', (text) => {
    w.hoverAt(corner(300));
    expect(tool.onVcbInput(text)).toBe(true);
    expect(previewed('z')).toEqual([250, 500, 750]);
    expect(root().faces.size).toBe(6);
  });

  it('is used once: the next click places one cut by hand', () => {
    tool.onVcbInput('2');
    w.click(corner(100));
    w.click(P(1000, 1000, 900));
    expect(tool.vcbLabel()).toBe('Distance');
    expect(w.overlay.marker).not.toBeNull();
    expect(heights()).toEqual([333, 667]);
  });

  it.each([
    ['0 is typed', () => void tool.onVcbInput('0')],
    ['Esc is pressed', () => tool.cancel()],
    ['the tool is left', () => w.use(tool)],
  ])('is cleared when %s', (_, clear) => {
    tool.onVcbInput('3');
    clear();
    expect(tool.vcbValue()).toBe('');
    w.click(corner(100));
    expect(root().faces.size).toBe(6);
    expect(tool.vcbLabel()).toBe('Distance');
  });

  it('is kept when Enter is pressed again', () => {
    tool.onVcbInput('3');
    tool.onAction({ type: 'finish' });
    expect(tool.vcbValue()).toBe('3');
  });

  it('refuses more than 99 and keeps the number set before', () => {
    tool.onVcbInput('2');
    expect(tool.onVcbInput('100')).toBe(false);
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.count);
    expect(tool.vcbValue()).toBe('2');
  });

  it('keeps the number when the cuts do not fit, and changes nothing', () => {
    w.history.run('Fillet', (e) => fillet(e, [edgeAt(e, P(0, 0, 1000), P(1000, 0, 1000))], 100));
    const faces = root().faces.size;
    // Along the bottom edge across the rounded one: 20 cuts would run into the rounded corner.
    const at = P(1000, 500, 0);
    w.hoverAt(at);
    tool.onVcbInput('20');
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.crowded);
    w.click(at);
    expect(tool.statusText()).toBe(LOOP_CUT_MESSAGES.crowded);
    expect(root().faces.size).toBe(faces);
    expect(tool.vcbValue()).toBe('20');
  });
});

describe('Loop Cut tool: typing after a cut', () => {
  function cutByNumber(number: string): void {
    w.hoverAt(corner(300));
    tool.onVcbInput(number);
    w.click(corner(300));
  }
  function cutBySliding(): void {
    w.click(corner(100));
    w.hoverAt(corner(300));
    w.click(corner(300));
  }

  it('reads a whole number as a number of cuts after cuts made from one', () => {
    cutByNumber('2');
    expect(tool.vcbLabel()).toBe('Cuts');
    expect(tool.statusText()).toMatch(/Type a number of cuts to change it/);
    expect(tool.onVcbInput('5')).toBe(true);
    expect(heights()).toEqual([167, 333, 500, 667, 833]);
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });

  it('reads a length with a unit as a distance after cuts made from a number', () => {
    cutByNumber('2');
    expect(tool.onVcbInput('30cm')).toBe(true);
    expect(heights()).toEqual([300]);
    expect(tool.vcbLabel()).toBe('Distance');
  });

  it('reads a whole number as a distance after sliding', () => {
    w.units.setUnit('mm');
    cutBySliding();
    expect(tool.vcbLabel()).toBe('Distance');
    expect(tool.onVcbInput('400')).toBe(true);
    expect(heights()).toEqual([400]);
  });

  it('takes the number for the next cut once the pointer has moved on to another', () => {
    cutBySliding();
    w.hoverAt(P(1000, 1000, 900));
    expect(tool.vcbLabel()).toBe('Cuts');
    expect(tool.onVcbInput('2')).toBe(true);
    expect(heights()).toEqual([300]);
    expect(tool.vcbValue()).toBe('2');
    expect((w.overlay.segments ?? []).length).toBeGreaterThan(4);
  });

  it('still changes the cut while the pointer rests where it made it', () => {
    cutBySliding();
    w.hoverAt(corner(300));
    expect(tool.onVcbInput('0.4')).toBe(true);
    expect(heights()).toEqual([400]);
  });

  it('reads a whole number as cuts while pointing, also with one edge selected', () => {
    w.selection.set([upright().id], []);
    w.hoverAt(corner(300));
    expect(tool.vcbLabel()).toBe('Cuts');
    expect(tool.onVcbInput('3')).toBe(true);
    expect(root().faces.size).toBe(6);
    expect(previewed('z')).toEqual([250, 500, 750]);
  });

  it('cuts at a length from the selected edge while pointing, as a length is no number of cuts', () => {
    w.selection.set([upright().id], []);
    w.hoverAt(corner(300));
    expect(tool.onVcbInput('0.3')).toBe(true);
    expect(heights()).toEqual([300]);
  });

  it('reads a whole number as a distance along the selected edge with the pointer away', () => {
    w.units.setUnit('mm');
    w.selection.set([upright().id], []);
    w.hoverAt(new Vector3(-900, -900, 0));
    expect(tool.vcbLabel()).toBe('Distance');
    expect(tool.onVcbInput('300')).toBe(true);
    expect(heights()).toEqual([300]);
  });
});

describe('Loop Cut tool: groups and components', () => {
  /** A 1 m box in a group at `x`, beside nothing else. */
  function grouped(x = 0) {
    w.history.undo();
    const group = root().addGroup(new Matrix4().makeTranslation(x, 0, 0));
    makeBox(group.entities);
    w.model.notify(root().takeChanges());
    return group;
  }

  it('cuts inside an open group and changes only that group', () => {
    const group = grouped();
    w.model.setContext([group.id]);
    w.click(corner(100));
    w.hoverAt(corner(300));
    w.click(corner(300));
    expect(group.entities.faces.size).toBe(10);
    expect(root().faces.size).toBe(0);
    w.history.undo();
    expect(group.entities.faces.size).toBe(6);
  });

  it.each([
    [false, /Open the group/],
    [true, /locked/],
  ])('leaves a closed group alone (locked: %s), saying why', (locked, reason) => {
    const group = grouped();
    group.locked = locked;
    w.hoverAt(P(700, 0, 500));
    expect(tool.statusText()).toMatch(reason);
    w.click(P(700, 0, 500));
    w.click(P(700, 0, 500));
    expect(tool.statusText()).toMatch(reason);
    expect(group.entities.faces.size).toBe(6);
    w.hoverAt(new Vector3(-400, -400, 0));
    expect(tool.statusText()).toMatch(/Click an edge or a face/);
  });

  it('shows a cut in every copy of a component, and one undo removes it from both', () => {
    const e = root();
    const first = makeComponent(e, [...e.edges.values()], [...e.faces.values()], 'Block')!;
    const second = placeInstance(e, first.definition, new Matrix4().makeTranslation(2000, 0, 0))!;
    w.model.notify(e.takeChanges());
    w.model.setContext([first.id]);
    w.click(corner(100));
    w.hoverAt(corner(300));
    w.click(corner(300));
    const definition = w.model.registry.definitions.get(second.definition)!;
    expect(definition.entities.faces.size).toBe(10);
    w.history.undo();
    expect(definition.entities.faces.size).toBe(6);
  });
});

describe('Loop Cut in the catalogue', () => {
  it('sits after Fillet in the Modify group with the key U, which no other command has', () => {
    const tools = createTools();
    expect(tools.modify.at(-1)?.id).toBe('loopCut');
    expect(tools.modify.at(-2)?.id).toBe('fillet');
    const keymap = new Keymap(commandsFor(Object.values(tools).flat()));
    expect(keymap.lookup({ key: 'u' })).toBe('tool:loopCut');
    const loopCut = tools.modify.at(-1)!;
    expect(loopCut.label).toBe('Loop Cut');
    expect(loopCut.vcbLabel()).toBe('Cuts');
    expect(loopCut.icon).not.toMatch(/stroke|fill/);
  });
});
