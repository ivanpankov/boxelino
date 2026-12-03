import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { restoreModel, snapshotModel } from '../src/core/serialize';
import { History } from '../src/commands/History';

const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);
const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function square(e: import('../src/core/Entities').Entities, size = 1000) {
  addEdge(e, P(0, 0), P(size, 0));
  addEdge(e, P(size, 0), P(size, size));
  addEdge(e, P(size, size), P(0, size));
  addEdge(e, P(0, size), P(0, 0));
}

describe('containers', () => {
  it('resolves paths and multiplies transforms on a two-level path', () => {
    const model = new Model();
    const outer = model.root.addGroup(T(1000, 0, 0));
    const inner = outer.entities.addGroup(new Matrix4().makeRotationZ(Math.PI / 2).premultiply(T(0, 500, 0)));
    model.setContext([outer.id, inner.id]);
    expect(model.activeEntities).toBe(inner.entities);
    // Local x axis of the inner group points along world y; its origin is at (1000, 500).
    const p = new Vector3(100, 0, 0).applyMatrix4(model.activeTransform);
    expect(p.x).toBeCloseTo(1000 + 0, 6);
    expect(p.y).toBeCloseTo(500 + 100, 6);
    model.leave();
    expect(model.activeEntities).toBe(outer.entities);
    model.leave();
    expect(model.activeEntities).toBe(model.root);
  });

  it('refuses a path that does not exist', () => {
    const model = new Model();
    expect(model.setContext([42])).toBe(false);
    expect(model.activeContext).toEqual([]);
  });

  it('serializes nested groups, instances and definitions', () => {
    const model = new Model();
    const g = model.root.addGroup(T(500), 'Outer');
    square(g.entities);
    const inner = g.entities.addGroup(T(0, 200), 'Inner');
    inner.locked = true;
    square(inner.entities, 300);
    const def = model.root.addDefinition('Chair');
    square(def.entities, 400);
    const inst = model.root.addInstance(def.id, T(2000), 'Chair 1');
    inst.hidden = true;
    model.registry.tags.set(1, { id: 1, name: 'Furniture', visible: true });

    const text = JSON.stringify(snapshotModel(model));
    const copy = new Model();
    restoreModel(copy, JSON.parse(text));
    expect(JSON.stringify(snapshotModel(copy))).toBe(text);

    const g2 = [...copy.root.groups.values()][0]!;
    expect(g2.name).toBe('Outer');
    expect(g2.entities.faces.size).toBe(1);
    expect([...g2.entities.groups.values()][0]!.locked).toBe(true);
    expect([...copy.root.instances.values()][0]!.hidden).toBe(true);
    expect(copy.registry.definitions.get(def.id)!.entities.faces.size).toBe(1);
  });
});

describe('undo across containers', () => {
  it('undoes a transform change on a group', () => {
    const model = new Model();
    const history = new History(model);
    const group = model.root.addGroup(T(0));
    model.root.takeChanges();
    history.run('Move', (e) => e.updateGroup(group.id, { transform: T(500, 0, 0) }));
    expect(group.transform.elements[12]).toBeCloseTo(500, 6);
    history.undo();
    expect(group.transform.elements[12]).toBeCloseTo(0, 6);
    history.redo();
    expect(group.transform.elements[12]).toBeCloseTo(500, 6);
  });

  it('undoes and redoes making and removing a group, contents intact', () => {
    const model = new Model();
    const history = new History(model);
    let id = 0;
    history.run('Make Group', (e) => {
      const g = e.addGroup(T(0));
      square(g.entities);
      id = g.id;
    });
    expect(model.root.groups.get(id)!.entities.faces.size).toBe(1);
    history.undo();
    expect(model.root.groups.size).toBe(0);
    history.redo();
    expect(model.root.groups.get(id)!.entities.faces.size).toBe(1);
    history.run('Erase', (e) => e.removeGroup(id));
    history.undo();
    expect(model.root.groups.get(id)!.entities.faces.size).toBe(1);
  });

  it('runs and undoes commands in the container being edited, even after leaving it', () => {
    const model = new Model();
    const history = new History(model);
    const group = model.root.addGroup(T(0));
    model.setContext([group.id]);
    history.run('Line', (e) => square(e));
    expect(group.entities.faces.size).toBe(1);
    expect(model.root.faces.size).toBe(0);
    model.setContext([]);
    history.undo();
    expect(group.entities.faces.size).toBe(0);
    history.redo();
    expect(group.entities.faces.size).toBe(1);
  });

  it('makes a component definition and instance in one undo step', () => {
    const model = new Model();
    const history = new History(model);
    history.run('Make Component', (e) => {
      const def = e.addDefinition('Box');
      square(def.entities);
      e.addInstance(def.id, T(0));
    });
    expect(model.registry.definitions.size).toBe(1);
    history.undo();
    expect(model.registry.definitions.size).toBe(0);
    expect(model.root.instances.size).toBe(0);
    history.redo();
    expect(model.registry.definitions.size).toBe(1);
    expect([...model.registry.definitions.values()][0]!.entities.faces.size).toBe(1);
  });
});
