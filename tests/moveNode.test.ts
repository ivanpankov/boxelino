import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import type { Anchor } from '../src/core/Annotation';
import type { Entities } from '../src/core/Entities';
import type { Group } from '../src/core/Group';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent } from '../src/core/ops/component';
import { checkMove, moveNode } from '../src/core/ops/moveNode';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);
const at = (x: number, y: number): Anchor => ({ kind: 'point', position: [x, y, 0] });
/** Turned, scaled unevenly and moved: any slip in the order of the matrices shows. */
const ODD = new Matrix4()
  .makeRotationZ(Math.PI / 3)
  .scale(new Vector3(2, 0.5, 1.5))
  .setPosition(700, -300, 40);

function square(e: Entities, size = 100): void {
  const corners = [P(0, 0), P(size, 0), P(size, size), P(0, size)];
  corners.forEach((c, i) => addEdge(e, c, corners[(i + 1) % 4]!));
}

function box(parent: Entities, name: string, transform = new Matrix4()): Group {
  const group = parent.addGroup(transform, name);
  square(group.entities);
  return group;
}

/** Where the node's vertices are in the world, as sorted text, for comparing before and after. */
function worldPoints(model: Model, path: readonly number[]): string[] {
  const matrix = model.transformOf(path)!;
  return [...model.resolve(path)!.vertices.values()]
    .map((v) => v.position.clone().applyMatrix4(matrix))
    .map((p) => [p.x, p.y, p.z].map((n) => (Math.round(n * 1e3) / 1e3 + 0).toString()).join(' '))
    .sort();
}

/** The tree as text: names, nested, in name order. */
function tree(e: Entities): string {
  const nodes = [
    ...[...e.groups.values()].map((g) =>
      g.entities.groups.size || g.entities.instances.size ? `${g.name}(${tree(g.entities)})` : g.name,
    ),
    ...[...e.instances.values()].map((i) => i.name),
  ];
  return nodes.sort().join(',');
}

function setUp() {
  const model = new Model();
  const history = new History(model);
  const move = (from: number[], to: number[]) => {
    let result: ReturnType<typeof moveNode> = null;
    history.run('Move', (root) => (result = moveNode(root, from, to)), []);
    return result as ReturnType<typeof moveNode>;
  };
  return { model, root: model.root, history, move };
}

describe('moving a group between containers', () => {
  it('moves out of a group to the top level and stays where it was in the world', () => {
    const { model, root, move } = setUp();
    const table = root.addGroup(ODD, 'Table');
    box(table.entities, 'Stand');
    const top = box(table.entities, 'Top', T(10, 20, 730));
    const before = worldPoints(model, [table.id, top.id]);

    const result = move([table.id, top.id], [])!;
    expect(tree(root)).toBe('Table(Stand),Top');
    expect(worldPoints(model, result.path)).toEqual(before);
    expect(result.removed).toEqual([]);
  });

  it('moves into a turned and scaled group and stays where it was in the world', () => {
    const { model, root, move } = setUp();
    const room = root.addGroup(ODD, 'Room');
    const corner = room.entities.addGroup(new Matrix4().makeRotationX(0.4).setPosition(5, 6, 7), 'Corner');
    square(corner.entities);
    const loose = box(root, 'Box', new Matrix4().makeRotationZ(0.2).setPosition(100, 200, 300));
    const before = worldPoints(model, [loose.id]);

    const result = move([loose.id], [room.id, corner.id])!;
    expect(tree(root)).toBe('Room(Corner(Box))');
    expect(result.path.slice(0, -1)).toEqual([room.id, corner.id]);
    expect(worldPoints(model, result.path)).toEqual(before);
  });

  it('moves between two groups transformed differently and stays where it was in the world', () => {
    const { model, root, move } = setUp();
    const from = root.addGroup(ODD, 'From');
    square(from.entities, 5);
    const to = root.addGroup(new Matrix4().makeRotationY(0.7).setPosition(-50, 80, 900), 'To');
    square(to.entities, 5);
    const part = box(from.entities, 'Part', new Matrix4().makeRotationX(0.3).setPosition(11, 22, 33));
    const before = worldPoints(model, [from.id, part.id]);

    const result = move([from.id, part.id], [to.id])!;
    expect(worldPoints(model, result.path)).toEqual(before);
  });

  it('keeps the name, tag, material, flags and contents', () => {
    const { root, move } = setUp();
    const target = box(root, 'Target');
    const holder = box(root, 'Holder');
    const part = box(holder.entities, 'Part');
    Object.assign(part, { tag: 7, material: 'm1', hidden: true });
    const contents = part.entities;

    const result = move([holder.id, part.id], [target.id])!;
    const moved = target.entities.groups.get(result.path[1]!)!;
    expect(moved).toMatchObject({ name: 'Part', tag: 7, material: 'm1', hidden: true, locked: false });
    expect(moved.entities).toBe(contents);
  });

  it('does not overwrite what already has the same id in the target', () => {
    const { root, move } = setUp();
    const a = root.addGroup(new Matrix4(), 'A');
    const b = root.addGroup(new Matrix4(), 'B');
    // Each container counts its own ids, so these two get the same one.
    const inA = box(a.entities, 'In A');
    const inB = box(b.entities, 'In B');
    square(a.entities);
    expect(inB.id).toBe(inA.id);

    move([a.id, inA.id], [b.id]);
    expect([...b.entities.groups.values()].map((g) => g.name).sort()).toEqual(['In A', 'In B']);
    expect(new Set(b.entities.groups.keys()).size).toBe(2);
  });

  it('is one undo step that restores everything, and redo repeats it', () => {
    const { model, root, history, move } = setUp();
    const table = root.addGroup(ODD, 'Table');
    const stand = table.entities.addGroup(T(0, 0, 10), 'Stand');
    const foot = box(stand.entities, 'Foot', T(1, 2, 3));
    Object.assign(table, { material: 'm2', tag: 3 });
    const before = worldPoints(model, [table.id, stand.id, foot.id]);

    const result = move([table.id, stand.id, foot.id], [])!;
    expect(tree(root)).toBe('Foot');
    expect(history.undo()).toBe(true);
    expect(tree(root)).toBe('Table(Stand(Foot))');
    expect(root.groups.get(table.id)).toMatchObject({ name: 'Table', material: 'm2', tag: 3 });
    expect(worldPoints(model, [table.id, stand.id, foot.id])).toEqual(before);
    expect(history.canUndo).toBe(false);
    history.redo();
    expect(tree(root)).toBe('Foot');
    expect(worldPoints(model, result.path)).toEqual(before);
  });
});

describe('moves that are refused', () => {
  function refused(root: Entities, from: number[], to: number[]) {
    const before = tree(root);
    expect(moveNode(root, from, to)).toBeNull();
    expect(tree(root)).toBe(before);
    return checkMove(root, from, to);
  }

  it('refuses a move into itself or inside it, to where it is, and of what is not there', () => {
    const { root } = setUp();
    const table = root.addGroup(new Matrix4(), 'Table');
    const stand = box(table.entities, 'Stand');
    expect(refused(root, [table.id], [table.id])).toBe('inside');
    expect(refused(root, [table.id], [table.id, stand.id])).toBe('inside');
    expect(refused(root, [table.id], [])).toBe('same');
    expect(refused(root, [table.id, stand.id], [table.id])).toBe('same');
    expect(refused(root, [999], [])).toBe('missing');
    expect(refused(root, [table.id, stand.id], [999])).toBe('missing');
    expect(refused(root, [], [table.id])).toBe('missing');
  });

  it('refuses a locked item, and a locked group on the way out or in', () => {
    const { root } = setUp();
    const holder = root.addGroup(new Matrix4(), 'Holder');
    const part = box(holder.entities, 'Part');
    const outer = root.addGroup(new Matrix4(), 'Outer');
    const deep = box(outer.entities, 'Deep');
    const from = [holder.id, part.id];
    part.locked = true;
    expect(refused(root, from, [])).toBe('locked');
    part.locked = false;
    holder.locked = true;
    expect(refused(root, from, [])).toBe('locked');
    holder.locked = false;
    outer.locked = true;
    expect(refused(root, from, [outer.id])).toBe('locked');
    expect(refused(root, from, [outer.id, deep.id])).toBe('locked');
    outer.locked = false;
    expect(checkMove(root, from, [outer.id, deep.id])).toBeNull();
  });

  it("refuses anything into or out of a component's contents, but moves a whole copy", () => {
    const { model, root, move } = setUp();
    const part = box(root, 'Leg');
    const chair = makeComponent(root, [], [], 'Chair 1', [part.id])!;
    const definition = model.registry.definitions.get(chair.definition)!;
    const second = root.addInstance(chair.definition, T(1000), 'Chair 2');
    const leg = [...definition.entities.groups.values()][0]!;
    const room = box(root, 'Room', ODD);
    const other = box(root, 'Other');

    expect(refused(root, [chair.id, leg.id], [])).toBe('component');
    expect(refused(root, [other.id], [chair.id])).toBe('component');
    expect(refused(root, [other.id], [chair.id, leg.id])).toBe('component');

    const before = new Matrix4().copy(chair.transform);
    const result = move([chair.id], [room.id])!;
    expect(tree(root)).toBe('Chair 2,Other,Room(Chair 1)');
    const placed = room.entities.instances.get(result.path[1]!)!;
    expect(placed.definition).toBe(second.definition);
    const world = model.transformOf(result.path)!.elements;
    world.forEach((n, i) => expect(n).toBeCloseTo(before.elements[i]!, 6));
    expect(definition.entities.groups.size).toBe(1);
  });
});

describe('groups a move leaves empty', () => {
  it('removes the chain left empty, innermost first, and stops at one that holds something', () => {
    const { root, move } = setUp();
    const house = root.addGroup(new Matrix4(), 'House');
    box(house.entities, 'Door');
    const table = house.entities.addGroup(new Matrix4(), 'Table');
    const stand = table.entities.addGroup(new Matrix4(), 'Stand');
    const foot = box(stand.entities, 'Foot');

    const result = move([house.id, table.id, stand.id, foot.id], [])!;
    expect(tree(root)).toBe('Foot,House(Door)');
    expect(result.removed).toEqual([
      [house.id, table.id, stand.id],
      [house.id, table.id],
    ]);
  });

  it.each([
    ['a guide', (e: Entities) => e.addGuidePoint(P(1, 1))],
    ['a dimension', (e: Entities) => e.addDimension(at(0, 0), at(10, 0), [0, 5, 0], '')],
    ['a text note', (e: Entities) => e.addNote(at(0, 0), [5, 5, 0], 'Note')],
    ['a section plane', (e: Entities) => e.addSection([0, 0, 0], [0, 0, 1])],
    ['an edge', (e: Entities) => addEdge(e, P(0, 0), P(10, 0))],
  ])('keeps a group that still holds %s', (_what, add) => {
    const { root, move } = setUp();
    const holder = root.addGroup(new Matrix4(), 'Holder');
    const part = box(holder.entities, 'Part');
    add(holder.entities);
    expect(move([holder.id, part.id], [])!.removed).toEqual([]);
    expect(root.groups.has(holder.id)).toBe(true);
  });

  it('keeps groups that were already empty, and never removes the target or what holds it', () => {
    const { root, move } = setUp();
    root.addGroup(new Matrix4(), 'Was empty');
    // Moving a part up from Inner into Outer: Inner empties and goes, Outer is the target.
    const outer = root.addGroup(new Matrix4(), 'Outer');
    const inner = outer.entities.addGroup(new Matrix4(), 'Inner');
    const part = box(inner.entities, 'Part');
    const result = move([outer.id, inner.id, part.id], [outer.id])!;
    expect(result.removed).toEqual([[outer.id, inner.id]]);
    expect(tree(root)).toBe('Outer(Part),Was empty');
    // Moving it into an empty sibling: the sibling is the target, and Outer holds it.
    const empty = outer.entities.addGroup(new Matrix4(), 'Empty');
    move(result.path, [outer.id, empty.id]);
    expect(tree(root)).toBe('Outer(Empty(Part)),Was empty');
  });
});
