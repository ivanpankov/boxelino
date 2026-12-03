import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { componentIds, eraseIds, explodeIds, groupIds, makeUniqueIds, type EntityIds } from '../src/app/edits';
import { History } from '../src/commands/History';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { placeInstance } from '../src/core/ops/component';
import { snapshotModel } from '../src/core/serialize';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

function rect(e: Entities, x0: number, y0: number, x1: number, y1: number): void {
  addEdge(e, P(x0, y0), P(x1, y0));
  addEdge(e, P(x1, y0), P(x1, y1));
  addEdge(e, P(x1, y1), P(x0, y1));
  addEdge(e, P(x0, y1), P(x0, y0));
}

/** Every edge and face of a container, by id. */
const everything = (e: Entities): EntityIds => ({ edges: [...e.edges.keys()], faces: [...e.faces.keys()] });

describe('eraseIds', () => {
  it('erases a face and keeps its edges; erases an edge and the face it bounds', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    eraseIds(e, { faces: [...e.faces.keys()] });
    expect(e.faces.size).toBe(0);
    expect(e.edges.size).toBe(4);

    const f = new Model().root;
    rect(f, 0, 0, 1000, 1000);
    eraseIds(f, { edges: [[...f.edges.keys()][0]!] });
    expect(f.faces.size).toBe(0);
    expect(f.edges.size).toBe(3);
  });

  it('erases groups, instances and section planes, and skips ids that are not there', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 1000, 1000);
    const group = groupIds(e, everything(e))!;
    rect(e, 2000, 0, 3000, 1000);
    const instance = componentIds(e, everything(e))!;
    const section = e.addSection([0, 0, 0], [1, 0, 0], 'Cut', false);
    eraseIds(e, { groups: [group, 999], instances: [instance], sections: [section.id], edges: [999], faces: [999] });
    expect(e.groups.size).toBe(0);
    expect(e.instances.size).toBe(0);
    expect(e.sections.size).toBe(0);
  });
});

describe('groupIds and componentIds', () => {
  it('groups geometry by id under a name and returns the new group', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const id = groupIds(e, everything(e), 'Leg')!;
    const group = e.groups.get(id)!;
    expect(group.name).toBe('Leg');
    expect(group.entities.faces.size).toBe(1);
    expect(e.faces.size).toBe(0);
    expect(e.edges.size).toBe(0);
  });

  it('returns undefined when there is nothing to group', () => {
    const e = new Model().root;
    expect(groupIds(e, {})).toBeUndefined();
    expect(groupIds(e, { faces: [42] })).toBeUndefined();
    expect(componentIds(e, {})).toBeUndefined();
    expect(e.groups.size).toBe(0);
    expect(e.registry.definitions.size).toBe(0);
  });

  it('makes a component and returns its instance', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const id = componentIds(e, everything(e), 'Tile')!;
    const instance = e.instances.get(id)!;
    expect(instance.name).toBe('Tile');
    expect(e.registry.definitions.get(instance.definition)!.entities.faces.size).toBe(1);
    expect(e.faces.size).toBe(0);
  });

  it('groups groups and instances too', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const inner = groupIds(e, everything(e))!;
    rect(e, 2000, 0, 3000, 1000);
    const instance = componentIds(e, everything(e))!;
    const outer = groupIds(e, { groups: [inner], instances: [instance] }, 'Both')!;
    expect([...e.groups.keys()]).toEqual([outer]);
    expect(e.instances.size).toBe(0);
    const contents = e.groups.get(outer)!.entities;
    expect(contents.groups.size).toBe(1);
    expect(contents.instances.size).toBe(1);
  });
});

describe('explodeIds', () => {
  it('puts the contents of groups and instances back into the container', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const group = groupIds(e, everything(e))!;
    rect(e, 2000, 0, 3000, 1000);
    const instance = componentIds(e, everything(e))!;
    explodeIds(e, [
      { kind: 'group', id: group },
      { kind: 'instance', id: instance },
      { kind: 'group', id: 999 },
    ]);
    expect(e.groups.size).toBe(0);
    expect(e.instances.size).toBe(0);
    expect(e.faces.size).toBe(2);
  });
});

describe('makeUniqueIds', () => {
  it('gives a shared instance its own definition and leaves one that is already alone', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0, 0, 1000, 1000);
    const first = componentIds(e, everything(e))!;
    const definition = e.instances.get(first)!.definition;
    const second = placeInstance(e, definition, T(2000))!.id;

    const created = makeUniqueIds(model.root, e, [second]);
    expect(created).toHaveLength(1);
    expect(e.instances.get(second)!.definition).toBe(created[0]);
    expect(e.instances.get(first)!.definition).toBe(definition);
    // Each instance now has its definition to itself.
    expect(makeUniqueIds(model.root, e, [first, second, 999])).toEqual([]);
  });
});

describe('edits through History', () => {
  it('are one undo step each, and undo restores the model exactly', () => {
    const model = new Model();
    const history = new History(model);
    history.run('Rectangle', (e) => rect(e, 0, 0, 1000, 1000));
    const before = JSON.stringify(snapshotModel(model));
    let created: number | undefined;
    expect(history.run('Make Group', (e) => (created = groupIds(e, everything(e))))).toBe(true);
    expect(model.root.groups.has(created!)).toBe(true);
    expect(history.undoLabel).toBe('Make Group');
    history.undo();
    expect(JSON.stringify(snapshotModel(model))).toBe(before);
    expect(history.run('Erase', (e) => eraseIds(e, { faces: [999] }))).toBe(false);
  });
});
