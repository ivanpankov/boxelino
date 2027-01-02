import { beforeEach, describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { pushPull } from '../src/core/ops/pushPull';
import { Keymap, commandsFor } from '../src/input/Keymap';
import { createTools } from '../src/tools/catalog';
import { FilletTool } from '../src/tools/FilletTool';
import { P, World } from './helpers';
import { edgeAt, expectSolid, expectTwoFaces, polygon } from './filletHelpers';

let w: World;
let tool: FilletTool;

function makeBox(e: Entities, size = 4000, height = 1000): void {
  polygon(e, [P(0, 0), P(size, 0), P(size, size), P(0, size)]);
  pushPull(e, [...e.faces.values()][0]!, height);
}

beforeEach(() => {
  w = new World('top');
  w.units.setUnit('m');
  tool = new FilletTool();
  w.use(tool);
  w.history.run('Box', (e) => makeBox(e));
});

const root = () => w.model.root;

describe('Fillet tool: picking and sizing', () => {
  it('click an edge, move 0.1 m along the top, click: rounded at that radius, one undo step', () => {
    const a = P(2000, 0, 1000);
    w.hoverAt(a);
    expect(w.hover.edges.size).toBe(1);
    w.click(a);
    w.hoverAt(P(2000, 100, 1000));
    expect(tool.vcbLabel()).toBe('Radius');
    expect(tool.vcbValue()).toBe(w.units.format(100));
    expect(w.overlay.segments?.length).toBeGreaterThan(0);
    w.click(P(2000, 100, 1000));
    expect(root().faces.size).toBe(6 + 8);
    expectTwoFaces(root());
    expectSolid(w.model, 4000 * 4000 * 1000 - (1 - Math.PI / 4) * 100 * 100 * 4000, 1e-3);
    expect(w.history.undoLabel).toBe('Fillet');
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });
});

import { Matrix4 } from 'three';
import { makeComponent, placeInstance } from '../src/core/ops/component';

const top = (x: number, y: number) => P(x, y, 1000);

/** Selects the four top edges of the box. */
function selectTopEdges(): void {
  const e = root();
  const ids = [
    edgeAt(e, top(0, 0), top(4000, 0)),
    edgeAt(e, top(4000, 0), top(4000, 4000)),
    edgeAt(e, top(4000, 4000), top(0, 4000)),
    edgeAt(e, top(0, 4000), top(0, 0)),
  ].map((x) => x.id);
  w.selection.set(ids, []);
}

describe('Fillet tool: selection, typing and repeating', () => {
  it('rounds all four selected top edges when one is clicked and the pointer moves 0.05 m', () => {
    selectTopEdges();
    w.click(top(2000, 0));
    w.hoverAt(top(2000, 50));
    expect(tool.vcbValue()).toBe(w.units.format(50));
    w.click(top(2000, 50));
    expect(root().faces.size).toBe(6 + 4 * 8);
    expectTwoFaces(root());
    expect(w.selection.size).toBe(0);
  });

  it('applies a typed radius at once with edges selected, in one undo step', () => {
    selectTopEdges();
    expect(tool.onVcbInput('0.05')).toBe(true);
    expect(root().faces.size).toBe(6 + 4 * 8);
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });

  it('takes 8s for the segments and keeps them for the next fillet, and 1s makes a chamfer', () => {
    expect(tool.onVcbInput('4s')).toBe(true);
    selectTopEdges();
    expect(tool.onVcbInput('0.1')).toBe(true);
    expect(root().faces.size).toBe(6 + 4 * 4);
    w.history.undo();
    expect(tool.onVcbInput('1s')).toBe(true);
    selectTopEdges();
    expect(tool.onVcbInput('0.1')).toBe(true);
    expect(root().faces.size).toBe(6 + 4);
  });

  it('accepts the segments with the radius in one entry', () => {
    selectTopEdges();
    expect(tool.onVcbInput('0.1 2s')).toBe(true);
    expect(root().faces.size).toBe(6 + 4 * 2);
  });

  it('typing right after a fillet replaces it, and one undo restores the box', () => {
    w.click(top(2000, 0));
    w.hoverAt(top(2000, 100));
    w.click(top(2000, 100));
    expect(root().faces.size).toBe(14);
    expect(tool.onVcbInput('0.2')).toBe(true);
    expect(root().faces.size).toBe(14);
    const front = [...root().faces.values()].find((f) => f.normal.z > 0.999)!;
    expect(Math.min(...front.outer.map((v) => v.position.y))).toBeCloseTo(200, 6);
    w.history.undo();
    expect(root().faces.size).toBe(6);
  });

  it('refuses a typed radius of zero with the message, and changes nothing', () => {
    selectTopEdges();
    expect(tool.onVcbInput('0')).toBe(false);
    expect(tool.statusText()).toMatch(/above zero/);
    expect(root().faces.size).toBe(6);
    expect(w.history.undoLabel).toBe('Box');
  });

  it('reports a reduced radius in the status line', () => {
    w.history.undo();
    w.history.run('Plate', (e) => {
      polygon(e, [P(10000, 0), P(14000, 0), P(14000, 4000), P(10000, 4000)]);
      pushPull(
        e,
        [...e.faces.values()].find((f) => f.normal.z > 0.99 && f.outer[0]!.position.x >= 10000)!,
        50,
      );
    });
    const edge = edgeAt(root(), P(10000, 0, 50), P(14000, 0, 50));
    w.selection.set([edge.id], []);
    expect(tool.onVcbInput('0.2')).toBe(true);
    expect(tool.statusText()).toMatch(/reduced/);
  });

  it('a double click repeats the last radius on another edge', () => {
    w.click(top(2000, 0));
    w.hoverAt(top(2000, 100));
    w.click(top(2000, 100));
    expect(root().faces.size).toBe(14);
    w.send('down', top(4000, 2000));
    w.send('up', top(4000, 2000), { pressed: false });
    w.send('doubleClick', top(4000, 2000));
    expect(root().faces.size).toBe(14 + 8);
    expectTwoFaces(root());
  });

  it('Esc clears the preview and leaves the model as it was', () => {
    w.click(top(2000, 0));
    w.hoverAt(top(2000, 100));
    expect(w.overlay.segments?.length).toBeGreaterThan(0);
    tool.cancel();
    expect(w.overlay.segments).toEqual([]);
    expect(w.hover.size).toBe(0);
    expect(root().faces.size).toBe(6);
    expect(w.history.undoLabel).toBe('Box');
  });

  it('says why when an edge cannot be rounded, and changes nothing', () => {
    const edge = edgeAt(root(), P(0, 0, 0), P(0, 0, 1000));
    root().setEdgeFlags(edge, true, false);
    w.selection.set([edge.id], []);
    expect(tool.onVcbInput('0.1')).toBe(false);
    expect(tool.statusText()).toMatch(/Soft/);
    expect(root().faces.size).toBe(6);
  });
});

describe('Fillet tool: corners of flat faces', () => {
  it('rounds the corner of a rectangle by clicking it, and not the corner of a solid', () => {
    const w2 = new World('top');
    w2.units.setUnit('m');
    const t = new FilletTool();
    w2.use(t);
    w2.history.run('Rectangle', (e) => polygon(e, [P(0, 0), P(4000, 0), P(4000, 3000), P(0, 3000)]));
    w2.click(P(0, 0));
    w2.hoverAt(P(150, 150));
    expect(t.vcbValue()).toBe(w2.units.format(Math.hypot(150, 150)));
    t.onVcbInput('0.1');
    expect(w2.model.root.curves.size).toBe(1);
    expect([...w2.model.root.curves.values()][0]!.radius).toBeCloseTo(100, 6);
    w2.history.undo();
    expect(w2.model.root.curves.size).toBe(0);
  });

  it('prefers the edge when the pointer is on a corner of a solid', () => {
    w.hoverAt(top(0, 0));
    expect(w.hover.edges.size).toBe(1);
  });
});

describe('Fillet tool: groups and components', () => {
  it('rounds an edge inside an entered group and changes only that group', () => {
    const group = root().addGroup(new Matrix4());
    makeBox(group.entities, 1000, 500);
    w.model.notify(root().takeChanges());
    w.model.setContext([group.id]);
    const before = root().faces.size;
    const e = group.entities;
    w.selection.set([edgeAt(e, P(0, 0, 500), P(1000, 0, 500)).id], []);
    expect(tool.onVcbInput('0.05')).toBe(true);
    expect(e.faces.size).toBe(6 + 8);
    expect(root().faces.size).toBe(before);
    w.history.undo();
    expect(e.faces.size).toBe(6);
  });

  it('refuses a locked group, with the reason in the status line', () => {
    const group = root().addGroup(new Matrix4().makeTranslation(10000, 0, 0));
    makeBox(group.entities, 1000, 500);
    group.locked = true;
    w.model.notify(root().takeChanges());
    w.click(P(10500, 500, 500));
    expect(tool.statusText()).toMatch(/locked/);
    expect(group.entities.faces.size).toBe(6);
  });

  it('shows a fillet in every copy of a component', () => {
    const e = root();
    const edges = [...e.edges.values()];
    const faces = [...e.faces.values()];
    const first = makeComponent(e, edges, faces, 'Block')!;
    const second = placeInstance(e, first.definition, new Matrix4().makeTranslation(6000, 0, 0))!;
    w.model.notify(e.takeChanges());
    w.model.setContext([first.id]);
    const definition = e.registry.definitions.get(first.definition)!.entities;
    w.selection.set([edgeAt(definition, P(0, 0, 1000), P(4000, 0, 1000)).id], []);
    expect(tool.onVcbInput('0.1')).toBe(true);
    expect(definition.faces.size).toBe(14);
    expect(second.definition).toBe(first.definition);
  });
});

describe('Fillet in the catalogue', () => {
  it('sits after Scale in the Modify group with the key I, which no other command has', () => {
    const tools = createTools();
    const at = tools.modify.findIndex((t) => t.id === 'fillet');
    expect(tools.modify[at - 1]?.id).toBe('scale');
    const keymap = new Keymap(commandsFor(Object.values(tools).flat()));
    expect(keymap.lookup({ key: 'i' })).toBe('tool:fillet');
    expect(keymap.lookup({ key: 'o' })).toBe('tool:orbit');
    const fillet = tools.modify[at]!;
    expect(fillet.label).toBe('Fillet');
    expect(fillet.vcbLabel()).toBe('Radius');
    expect(fillet.icon).not.toMatch(/stroke|fill/);
  });
});
