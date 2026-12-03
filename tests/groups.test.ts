import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { instanceCount, makeComponent, makeUnique, placeInstance, explodeInstance } from '../src/core/ops/component';
import { explode, makeGroup } from '../src/core/ops/group';
import { pushPull } from '../src/core/ops/pushPull';
import { transformNodes } from '../src/tools/transformUtils';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

function rect(e: Entities, x0: number, y0: number, x1: number, y1: number): void {
  addEdge(e, P(x0, y0), P(x1, y0));
  addEdge(e, P(x1, y0), P(x1, y1));
  addEdge(e, P(x1, y1), P(x0, y1));
  addEdge(e, P(x0, y1), P(x0, y0));
}

const all = (e: Entities) => ({ edges: [...e.edges.values()], faces: [...e.faces.values()] });

describe('makeGroup', () => {
  it('a line drawn across a grouped square leaves its face whole; across an ungrouped square it splits', () => {
    const grouped = new Model().root;
    rect(grouped, 0, 0, 1000, 1000);
    const { edges, faces } = all(grouped);
    const group = makeGroup(grouped, edges, faces)!;
    expect(grouped.faces.size).toBe(0);
    expect(grouped.edges.size).toBe(0);
    expect(group.entities.faces.size).toBe(1);
    addEdge(grouped, P(500, -500), P(500, 1500)); // across the group's place, in the parent
    expect(group.entities.faces.size).toBe(1);
    expect(grouped.faces.size).toBe(0);

    const loose = new Model().root;
    rect(loose, 0, 0, 1000, 1000);
    addEdge(loose, P(500, -500), P(500, 1500));
    expect(loose.faces.size).toBe(2);
  });

  it('copies an edge shared with an unselected face so both sides keep it', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    rect(e, 1000, 0, 2000, 1000);
    expect(e.faces.size).toBe(2);
    const left = [...e.faces.values()].find((f) => f.outer.every((v) => v.position.x <= 1000))!;
    const group = makeGroup(e, [], [left])!;
    expect(e.faces.size).toBe(1);
    expect(e.edges.size).toBe(4); // the right square's loop, shared edge included
    const right = [...e.faces.values()][0]!;
    expect(right.outer).toHaveLength(4);
    expect(group.entities.faces.size).toBe(1);
    expect(group.entities.edges.size).toBe(4);
  });

  it('returns null and changes nothing for an empty selection', () => {
    const e = new Model().root;
    expect(makeGroup(e, [], [])).toBeNull();
    expect(e.groups.size).toBe(0);
  });

  it('is one undo step', () => {
    const model = new Model();
    const history = new History(model);
    history.run('Draw', (e) => rect(e, 0, 0, 1000, 1000));
    history.run('Make Group', (e) => makeGroup(e, e.edges.values(), e.faces.values()));
    expect(model.root.groups.size).toBe(1);
    expect(model.root.faces.size).toBe(0);
    history.undo();
    expect(model.root.groups.size).toBe(0);
    expect(model.root.faces.size).toBe(1);
    expect(model.root.edges.size).toBe(4);
    history.redo();
    expect(model.root.groups.size).toBe(1);
    expect([...model.root.groups.values()][0]!.entities.faces.size).toBe(1);
  });
});

describe('explode', () => {
  it('puts the contents back with the transform, and they stick again', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const group = makeGroup(e, e.edges.values(), e.faces.values())!;
    e.updateGroup(group.id, { transform: T(2000, 0, 0) });
    addEdge(e, P(2500, -500), P(2500, 1500)); // a line through where the group sits
    explode(e, group);
    expect(e.groups.size).toBe(0);
    expect(e.faces.size).toBe(2); // split by the existing line
    const xs = [...e.vertices.values()].map((v) => v.position.x);
    expect(Math.min(...xs)).toBeCloseTo(2000, 6);
    expect(Math.max(...xs)).toBeCloseTo(3000, 6);
  });

  it('moves nested groups up with combined transforms', () => {
    const e = new Model().root;
    const outer = e.addGroup(T(1000));
    const inner = outer.entities.addGroup(T(0, 300), 'Inner');
    rect(inner.entities, 0, 0, 100, 100);
    explode(e, outer);
    const moved = [...e.groups.values()][0]!;
    expect(moved.name).toBe('Inner');
    expect(moved.transform.elements[12]).toBeCloseTo(1000, 6);
    expect(moved.transform.elements[13]).toBeCloseTo(300, 6);
    expect(moved.entities).toBe(inner.entities);
  });
});

describe('components', () => {
  it('makes a definition and an instance in place, and places more instances', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const instance = makeComponent(e, e.edges.values(), e.faces.values(), 'Box')!;
    expect(e.faces.size).toBe(0);
    const definition = e.registry.definitions.get(instance.definition)!;
    expect(definition.entities.faces.size).toBe(1);
    const second = placeInstance(e, definition.id, T(3000))!;
    expect(second.definition).toBe(definition.id);
    expect(instanceCount(e, definition.id)).toBe(2);
  });

  it('refuses to put a component inside itself', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const instance = makeComponent(e, e.edges.values(), e.faces.values())!;
    const definition = e.registry.definitions.get(instance.definition)!;
    expect(placeInstance(definition.entities, definition.id, T(0))).toBeNull();
    // Indirectly: B contains A, so A may not contain B.
    const b = e.addDefinition('B');
    expect(placeInstance(b.entities, definition.id, T(0))).not.toBeNull();
    expect(placeInstance(definition.entities, b.id, T(0))).toBeNull();
  });

  it('editing the definition changes every instance, and make unique detaches one', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const first = makeComponent(e, e.edges.values(), e.faces.values())!;
    const second = placeInstance(e, first.definition, T(3000))!;
    const shared = e.registry.definitions.get(first.definition)!;
    expect(e.registry.definitions.get(second.definition)).toBe(shared); // same geometry for both

    const newId = makeUnique(e, e, second.id)!;
    expect(newId).not.toBe(first.definition);
    expect(e.instances.get(second.id)!.definition).toBe(newId);
    const own = e.registry.definitions.get(newId)!;
    expect(own.entities).not.toBe(shared.entities);
    expect(own.entities.faces.size).toBe(1);
    // Now an edit to one definition leaves the other alone.
    rect(own.entities, 2000, 0, 2100, 100);
    expect(own.entities.faces.size).toBe(2);
    expect(shared.entities.faces.size).toBe(1);
    // A definition used once is already unique.
    expect(makeUnique(e, e, second.id)).toBeNull();
  });

  it('explodes an instance into placed geometry', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const first = makeComponent(e, e.edges.values(), e.faces.values())!;
    const second = placeInstance(e, first.definition, T(5000))!;
    explodeInstance(e, second.id);
    expect(e.instances.size).toBe(1);
    expect(e.faces.size).toBe(1);
    expect(Math.min(...[...e.vertices.values()].map((v) => v.position.x))).toBeCloseTo(5000, 6);
  });
});

describe('exploding a component copy leaves nothing linked to the component', () => {
  /**
   * A component holding a group, which holds another group: each with a square, the inner one
   * painted, locked, hidden and with a hidden section plane. `copies` instances of it.
   */
  function nested(copies: number) {
    const model = new Model();
    const history = new History(model);
    let first = 0;
    let definition = 0;
    history.run('Component', (e) => {
      const outer = e.addGroup(T(0), 'Outer');
      rect(outer.entities, 0, 0, 1000, 1000);
      const inner = outer.entities.addGroup(T(2000), 'Inner');
      rect(inner.entities, 0, 0, 500, 500);
      inner.entities.addSection([0, 0, 0], [0, 0, 1], 'Cut', true, undefined, true);
      outer.entities.updateGroup(inner.id, { material: 'm1', locked: true, hidden: true });
      const instance = makeComponent(e, [], [], 'C', [outer.id])!;
      first = instance.id;
      definition = instance.definition;
      for (let i = 1; i < copies; i++) placeInstance(e, definition, T(i * 10_000));
    });
    const shared = () => model.registry.definitions.get(definition)!.entities;
    return { model, history, first, definition, shared };
  }

  /** What a container holds, all the way down, to compare before and after. */
  const contents = (e: Entities): unknown => ({
    faces: e.faces.size,
    edges: e.edges.size,
    sections: [...e.sections.values()],
    groups: [...e.groups.values()].map((g) => [g.name, g.material, g.locked, g.hidden, contents(g.entities)]),
  });
  const named = (e: Entities, name: string) => [...e.groups.values()].find((g) => g.name === name)!;
  const containers = (e: Entities): Entities[] => [e, ...[...e.groups.values()].flatMap((g) => containers(g.entities))];

  for (const copies of [1, 2]) {
    it(`gives the released groups contents of their own, at every depth (${copies} of the component)`, () => {
      const { model, history, first, shared } = nested(copies);
      const component = contents(shared());
      history.run('Explode', (e) => explodeInstance(e, first));
      const released = named(model.root, 'Outer');
      const own = containers(released.entities);
      expect(own).toHaveLength(2);
      for (const container of containers(shared())) expect(own).not.toContain(container);
      // As the component has them, with the placement's states.
      expect(contents(released.entities)).toEqual((component as { groups: unknown[][] }).groups[0]![4]);
      expect(contents(shared())).toEqual(component);
    });
  }

  it('lets the released groups be edited, undone and redone without touching the component', () => {
    const { model, history, first, shared } = nested(2);
    const component = contents(shared());
    history.run('Explode', (e) => explodeInstance(e, first));
    const outer = named(model.root, 'Outer').id;
    const inner = () => named(named(model.root, 'Outer').entities, 'Inner');
    const edit = (path: number[]) => history.run('Edit', (e) => rect(e, 5000, 5000, 5100, 5100), path);
    edit([outer]);
    edit([outer, inner().id]);
    history.run('Section Plane', (e) => void e.addSection([0, 0, 0], [1, 0, 0], 'Mine'), [outer]);
    expect(contents(shared())).toEqual(component);
    const edited = contents(model.root);

    for (let i = 0; i < 4; i++) history.undo(); // the three edits and the explode
    expect(model.root.instances.size).toBe(2);
    expect(model.root.groups.size).toBe(0);
    expect(contents(shared())).toEqual(component);
    for (let i = 0; i < 4; i++) history.redo();
    expect(contents(model.root)).toEqual(edited);
    expect(contents(shared())).toEqual(component);
  });

  it('leaves the released groups alone when the component is edited afterwards', () => {
    const { model, history, first, shared } = nested(2);
    history.run('Explode', (e) => explodeInstance(e, first));
    const released = contents(model.root);
    rect(named(shared(), 'Outer').entities, 7000, 7000, 7100, 7100);
    expect(contents(model.root)).toEqual(released);
  });
});

describe('orientation survives moving geometry', () => {
  it('a box keeps every face looking outwards through Make Group and Explode', () => {
    const e = new Model().root;
    rect(e, 0, 0, 1000, 1000);
    const base = [...e.faces.values()][0]!;
    pushPull(e, base, 700);
    const outward = (entities: Entities) =>
      [...entities.faces.values()].every((f) => {
        const centre = f.outer.reduce((s, v) => s.add(v.position), P(0, 0)).divideScalar(f.outer.length);
        return f.normal.dot(centre.sub(P(500, 500, 350))) > 0; // the box's centre is at (500, 500, 350)
      });
    expect(outward(e)).toBe(true);
    const group = makeGroup(e, e.edges.values(), e.faces.values())!;
    expect(outward(group.entities)).toBe(true);
    explode(e, group);
    expect(e.faces.size).toBe(6);
    expect(outward(e)).toBe(true);
  });
});

describe('a group or instance keeps its material when it is rebuilt', () => {
  function paintedGroup(e: Entities, name: string, material: string) {
    const group = e.addGroup(new Matrix4(), name);
    rect(group.entities, 0, 0, 100, 100);
    group.material = material;
    group.tag = 7;
    group.hidden = true;
    group.locked = true;
    return group;
  }

  it('Make Group around painted groups and an instance keeps their materials, tags and states', () => {
    const model = new Model();
    const history = new History(model);
    const e = model.root;
    const steel = paintedGroup(e, 'Stand', 'steel');
    const oak = paintedGroup(e, 'Top', 'oak');
    const part = e.addGroup(new Matrix4(), 'Part');
    rect(part.entities, 0, 0, 50, 50);
    const instance = makeComponent(e, [], [], 'Chair', [part.id])!;
    instance.material = 'fabric';
    history.run('Make Group', (root) => makeGroup(root, [], [], 'Table', [steel.id, oak.id], [instance.id]));
    const table = [...e.groups.values()][0]!;
    const byName = (n: string) => [...table.entities.groups.values()].find((g) => g.name === n)!;
    expect(byName('Stand')).toMatchObject({ material: 'steel', tag: 7, hidden: true, locked: true });
    expect(byName('Top').material).toBe('oak');
    expect([...table.entities.instances.values()][0]!.material).toBe('fabric');

    history.undo();
    expect([...e.groups.values()].map((g) => g.material).sort()).toEqual(['oak', 'steel']);
    history.redo();
    expect([...e.groups.values()][0]!.entities.groups.size).toBe(2);
    expect([...[...e.groups.values()][0]!.entities.groups.values()].map((g) => g.material).sort()).toEqual([
      'oak',
      'steel',
    ]);
  });

  it('Explode keeps the materials of the nested groups and instances it moves up', () => {
    const e = new Model().root;
    const outer = e.addGroup(T(1000), 'Table');
    paintedGroup(outer.entities, 'Stand', 'steel');
    rect(outer.entities, 200, 0, 300, 100);
    const instance = makeComponent(
      outer.entities,
      outer.entities.edges.values(),
      outer.entities.faces.values(),
      'Chair',
    )!;
    instance.material = 'fabric';
    explode(e, outer);
    expect([...e.groups.values()][0]!.material).toBe('steel');
    expect([...e.instances.values()][0]!.material).toBe('fabric');
  });

  it('copies made by Move or Rotate keep the material', () => {
    const e = new Model().root;
    const foot = paintedGroup(e, 'Foot', 'steel');
    transformNodes(e, { vertexIds: [], edgeIds: [], faceIds: [], groupIds: [foot.id], instanceIds: [] }, T(500), true);
    expect(e.groups.size).toBe(2);
    for (const g of e.groups.values()) expect(g).toMatchObject({ material: 'steel', tag: 7, hidden: true });
  });
});
