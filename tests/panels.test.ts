import { readFileSync } from 'node:fs';
import { Matrix4 } from 'three';
import { NewSelection } from '../src/ui/panels/NewSelection';
import { OutlineExpansion } from '../src/ui/panels/OutlineExpansion';
import { VERSION } from '../src/version';
import { describe, expect, it } from 'vitest';
import { EntitySet } from '../src/app/EntitySet';
import { deletePlane, renamePlane, selectPlane, setPlaneActive, setPlaneShown } from '../src/app/edits';
import { History } from '../src/commands/History';
import type { Entities } from '../src/core/Entities';
import type { Material } from '../src/core/Material';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import {
  buildOutline,
  selectedPaths,
  contextName,
  describeSelection,
  describeShortcuts,
  describeStyles,
  describeSun,
  emptyHint,
  aboutLines,
  aboutLinks,
  findNode,
  colourFieldLabel,
  describeTexture,
  listMaterials,
  ALL_GROUPS,
  groupSuggestions,
  listTextures,
  listedTextureName,
  texturesView,
  listTags,
  proposeShortcut,
  withKey,
  describeScenes,
  materialTabStop,
  materialProperties,
  outlineItems,
  outlineKey,
  outlineParent,
  outlineTabStop,
  sceneTabStop,
} from '../src/ui/panels/viewModels';
import { rovingAction } from '../src/ui/rovingFocus';
import { DEFAULT_STYLE, STYLE_PRESETS } from '../src/render/Style';
import { DEFAULT_SUN } from '../src/render/sun';
import { Keymap, commandsFor } from '../src/input/Keymap';
import { createTools } from '../src/tools/catalog';
import { UnitSettings } from '../src/units/UnitSettings';
import { FakeDesktopHost, P } from './helpers';
import { NATIVE_MENUS_CLASS, usesNativeMenus } from '../src/app/menus';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { DesktopPlatform } from '../src/io/platform/DesktopPlatform';
import { WebPlatform } from '../src/io/platform/WebPlatform';

const T = (x: number) => new Matrix4().makeTranslation(x, 0, 0);
const units = new UnitSettings();
units.setUnit('m');
const fmt = { length: (mm: number) => units.format(mm), area: (mm2: number) => units.formatArea(mm2) };

function rect(e: Entities, size = 1000) {
  addEdge(e, P(0, 0), P(size, 0));
  addEdge(e, P(size, 0), P(size, size));
  addEdge(e, P(size, size), P(0, size));
  addEdge(e, P(0, size), P(0, 0));
}

describe('Entity Info', () => {
  it('describes nothing, one edge, one face, and a mixed selection', () => {
    const model = new Model();
    rect(model.root, 2000);
    const sel = new EntitySet();
    expect(describeSelection(model, sel, fmt).title).toBe('Nothing selected');

    const edge = [...model.root.edges.values()][0]!;
    sel.set([edge.id], []);
    expect(describeSelection(model, sel, fmt)).toMatchObject({
      title: 'Edge',
      rows: [{ label: 'Length', value: fmt.length(2000) }],
    });

    const face = [...model.root.faces.values()][0]!;
    sel.set([], [face.id]);
    const info = describeSelection(model, sel, fmt);
    expect(info.title).toBe('Face');
    expect(info.rows[0]).toEqual({ label: 'Area', value: '4.000m²' });

    sel.set([...model.root.edges.keys()], [face.id]);
    const mixed = describeSelection(model, sel, fmt);
    expect(mixed.title).toBe('4 edges, 1 face');
    expect(mixed.rows).toContainEqual({ label: 'Total length', value: fmt.length(8000) });
  });

  it('describes a group and an instance with its definition and instance count', () => {
    const model = new Model();
    const group = model.root.addGroup(T(0), 'House');
    group.tag = 7;
    rect(model.root);
    const instance = makeComponent(model.root, model.root.edges.values(), model.root.faces.values(), 'Chair')!;
    placeInstance(model.root, instance.definition, T(3000));
    const sel = new EntitySet();
    sel.set([], [], [group.id]);
    expect(describeSelection(model, sel, fmt).node).toMatchObject({
      kind: 'group',
      name: 'House',
      tag: 7,
      hidden: false,
    });
    sel.set([], [], [], [instance.id]);
    const info = describeSelection(model, sel, fmt);
    expect(info.node?.definition).toMatchObject({ name: 'Chair', count: 2 });
    expect(info.rows).toContainEqual({ label: 'Instances', value: '2' });
  });
});

describe('Outliner', () => {
  it('builds the tree, with an instance listing what its component contains, and marks the edit context', () => {
    const model = new Model();
    const outer = model.root.addGroup(T(0), 'Outer');
    const inner = outer.entities.addGroup(T(0), 'Inner');
    const def = model.root.addDefinition('Door');
    def.entities.addGroup(T(0), 'Handle');
    const door = model.root.addInstance(def.id, T(0), 'Door 1');
    model.setContext([outer.id, inner.id]);

    const tree = buildOutline(model);
    expect(tree.children.map((c) => c.name)).toEqual(['Outer', 'Door 1']);
    expect(findNode(tree, [outer.id, inner.id])).toMatchObject({ name: 'Inner', active: true, onContext: true });
    expect(findNode(tree, [outer.id])).toMatchObject({ active: false, onContext: true });
    expect(findNode(tree, [door.id])).toMatchObject({ onContext: false });
    expect(findNode(tree, [door.id])!.children.map((c) => c.name)).toEqual(['Handle']);
    expect(contextName(model)).toBe('Model › Outer › Inner');
    expect(tree.active).toBe(false);
  });
});

describe('Outliner selection', () => {
  /** The names of the selected rows, wherever they are in the tree. */
  function selectedNames(node: ReturnType<typeof buildOutline>): string[] {
    return [...(node.selected ? [node.name] : []), ...node.children.flatMap(selectedNames)];
  }
  const ids = (groups: number[] = [], instances: number[] = [], sections: number[] = []) => ({
    groups: new Set(groups),
    instances: new Set(instances),
    sections: new Set(sections),
  });

  it('marks the selected children of the edit context, and no other item with the same id', () => {
    const model = new Model();
    // Each container counts its own ids, so A's and B's first children get the same one.
    const a = model.root.addGroup(T(0), 'A');
    const b = model.root.addGroup(T(0), 'B');
    const inA = a.entities.addGroup(T(0), 'In A');
    const inB = b.entities.addGroup(T(0), 'In B');
    a.entities.addGroup(T(0), 'Also in A');
    expect(inB.id).toBe(inA.id);

    expect(selectedNames(buildOutline(model, ids([a.id])))).toEqual(['A']);
    model.setContext([a.id]);
    expect(selectedNames(buildOutline(model, ids([inA.id])))).toEqual(['In A']);
    expect(selectedNames(buildOutline(model, ids()))).toEqual([]);
    expect(selectedNames(buildOutline(model))).toEqual([]);
  });

  it('marks one copy of a component, also among the contents of the copy being edited', () => {
    const model = new Model();
    const def = model.root.addDefinition('Chair');
    const leg = def.entities.addGroup(T(0), 'Leg');
    const first = model.root.addInstance(def.id, T(0), 'Chair 1');
    model.root.addInstance(def.id, T(1000), 'Chair 2');
    expect(selectedNames(buildOutline(model, ids([], [first.id])))).toEqual(['Chair 1']);

    model.setContext([first.id]);
    const tree = buildOutline(model, ids([leg.id]));
    expect(findNode(tree, [first.id, leg.id])!.selected).toBe(true);
    expect(selectedNames(tree)).toEqual(['Leg']); // not the same leg listed under Chair 2
  });

  it('reports only what is newly selected', () => {
    const fresh = new NewSelection();
    expect(fresh.added([[4]])).toEqual([[4]]);
    expect(fresh.added([[4], [7]])).toEqual([[7]]); // added to the selection
    expect(fresh.added([[7]])).toEqual([]); // one taken out
    expect(fresh.added([[7]])).toEqual([]); // the same again
    expect(fresh.added([[2, 7]])).toEqual([[2, 7]]); // the same id in another container
    expect(fresh.added([])).toEqual([]);
    expect(fresh.added([[2, 7]])).toEqual([[2, 7]]); // cleared and selected again
  });
});

describe('Outliner section planes', () => {
  const plane = (e: Entities, name: string, active = true, hidden = false) =>
    e.addSection([0, 0, 500], [0, 0, 1], name, active, undefined, hidden).id;

  /** The tree as indented names, section planes marked with "/". */
  function lines(node: ReturnType<typeof buildOutline>, depth = 0): string[] {
    const own = `${'  '.repeat(depth)}${node.kind === 'section' ? '/' : ''}${node.name}`;
    return [own, ...node.children.flatMap((c) => lines(c, depth + 1))];
  }

  /** The top level has "Section 1"; House holds Roof and two planes of its own. */
  function house() {
    const model = new Model();
    const top = plane(model.root, 'Section 1');
    const group = model.root.addGroup(T(0), 'House');
    const inside = plane(group.entities, 'Section 1', false, true);
    const second = plane(group.entities, 'Plan');
    const roof = group.entities.addGroup(T(0), 'Roof');
    return { model, top, group, inside, second, roof };
  }

  it('lists each plane in its container, after the groups and instances there, with its state', () => {
    const { model, group, inside, second } = house();
    const tree = buildOutline(model);
    expect(lines(tree)).toEqual(['Model', '  House', '    Roof', '    /Section 1', '    /Plan', '  /Section 1']);
    expect(findNode(tree, [group.id, inside])).toMatchObject({
      kind: 'section',
      hidden: true,
      cutting: false,
      locked: false,
      children: [],
    });
    expect(findNode(tree, [group.id, second])).toMatchObject({ hidden: false, cutting: true });
    expect(findNode(tree, [group.id])).toMatchObject({ cutting: false });
  });

  it('lists a component’s plane under every copy', () => {
    const model = new Model();
    const def = model.root.addDefinition('Chair');
    plane(def.entities, 'Seat cut');
    model.root.addInstance(def.id, T(0), 'Chair 1');
    model.root.addInstance(def.id, T(1000), 'Chair 2');
    expect(lines(buildOutline(model))).toEqual(['Model', '  Chair 1', '    /Seat cut', '  Chair 2', '    /Seat cut']);
  });

  it('marks planes in a locked group, at any depth, and no others', () => {
    const { model, top, group, second, roof } = house();
    const deep = plane(roof.entities, 'Deep');
    model.root.updateGroup(group.id, { locked: true });
    const tree = buildOutline(model);
    expect(findNode(tree, [group.id, second])!.locked).toBe(true);
    expect(findNode(tree, [group.id, roof.id, deep])!.locked).toBe(true);
    expect(findNode(tree, [top])!.locked).toBe(false);
  });

  it('marks a selected plane only in the container being edited, though ids repeat elsewhere', () => {
    const { model, top, group, inside } = house();
    expect(inside).toBe(top); // each container counts its own ids
    const marked = (node: ReturnType<typeof buildOutline>): string[] => [
      ...(node.selected ? [node.path.join('/')] : []),
      ...node.children.flatMap(marked),
    ];
    expect(marked(buildOutline(model, { groups: new Set(), instances: new Set(), sections: new Set([top]) }))).toEqual([
      String(top),
    ]);
    model.setContext([group.id]);
    expect(
      marked(buildOutline(model, { groups: new Set(), instances: new Set(), sections: new Set([inside]) })),
    ).toEqual([`${group.id}/${inside}`]);
  });

  it('lets a group that holds only a plane open and close', () => {
    const model = new Model();
    const group = model.root.addGroup(T(0), 'G');
    const id = plane(group.entities, 'Only');
    const tree = buildOutline(model);
    const keys = (open: boolean) => outlineItems(tree, () => open).map((item) => [item.id, item.expanded]);
    expect(keys(false)).toEqual([
      ['', true],
      [`${group.id}`, false],
    ]);
    expect(keys(true)).toEqual([
      ['', true],
      [`${group.id}`, true],
      [`${group.id}/${id}`, undefined],
    ]);
  });

  it('reports a newly selected plane by its path, so that it is brought into view', () => {
    const fresh = new NewSelection();
    const selection = new EntitySet();
    selection.set([], [], [], [], [7]);
    expect(fresh.added(selectedPaths([2], selection))).toEqual([[2, 7]]);
    expect(fresh.added(selectedPaths([2], selection))).toEqual([]);
    selection.set([], [], [3], [], [7]);
    expect(fresh.added(selectedPaths([2], selection))).toEqual([[2, 3]]);
  });
});

describe('section plane actions (Outliner rows and Entity Info)', () => {
  /** A group holding two planes, the first active; editing the top level. */
  function world() {
    const model = new Model();
    const history = new History(model);
    const selection = new EntitySet();
    const group = model.root.addGroup(T(0), 'House');
    const first = group.entities.addSection([0, 0, 500], [0, 0, 1], 'Section 1', true).id;
    const second = group.entities.addSection([0, 500, 0], [0, 1, 0], 'Section 2', false).id;
    model.root.takeChanges();
    group.entities.takeChanges();
    // By name: undo puts an erased plane back after the others, as it does a group.
    const planes = () =>
      [...group.entities.sections.values()]
        .map((s) => [s.name, s.active, s.hidden ?? false])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const row = (id: number) => findNode(buildOutline(model, selection), [group.id, id])!;
    return { model, history, selection, group, first, second, planes, row };
  }
  const start = [
    ['Section 1', true, false],
    ['Section 2', false, false],
  ];

  /** Runs `act` from the top level and checks that it is one step, named `label`, that undo reverses. */
  function oneStep(w: ReturnType<typeof world>, label: string, act: () => void, after: unknown[]) {
    act();
    expect(w.planes()).toEqual(after);
    expect(w.history.undoLabel).toBe(label);
    expect(w.model.activeContext).toEqual([]);
    w.history.undo();
    expect(w.planes()).toEqual(start);
    expect(w.history.canUndo).toBe(false);
    expect(w.model.activeContext).toEqual([]);
  }

  it('renames, deletes, hides and deactivates a plane in a container that is not being edited', () => {
    const w = world();
    const path = [w.group.id, w.first];
    oneStep(w, 'Rename', () => renamePlane(w.history, path, 'Plan'), [['Plan', true, false], start[1]]);
    oneStep(w, 'Erase', () => deletePlane(w.history, path), [start[1]]);
    oneStep(w, 'Hide', () => setPlaneShown(w.history, path, false), [['Section 1', true, true], start[1]]);
    oneStep(w, 'Deactivate Section', () => setPlaneActive(w.history, path, false), [
      ['Section 1', false, false],
      start[1],
    ]);
  });

  it('leaves one plane of a container active when another is activated, and shows a hidden one again', () => {
    const w = world();
    oneStep(w, 'Activate Section', () => setPlaneActive(w.history, [w.group.id, w.second], true), [
      ['Section 1', false, false],
      ['Section 2', true, false],
    ]);
    setPlaneShown(w.history, [w.group.id, w.first], false);
    setPlaneShown(w.history, [w.group.id, w.first], true);
    expect(w.planes()).toEqual(start);
    expect(w.history.undoLabel).toBe('Show');
  });

  it('acts on a component’s plane for every copy', () => {
    const model = new Model();
    const history = new History(model);
    const def = model.root.addDefinition('Chair');
    const id = def.entities.addSection([0, 0, 500], [0, 0, 1], 'Seat cut').id;
    const first = model.root.addInstance(def.id, T(0), 'Chair 1');
    const second = model.root.addInstance(def.id, T(1000), 'Chair 2');
    setPlaneShown(history, [first.id, id], false);
    expect(findNode(buildOutline(model), [second.id, id])!.hidden).toBe(true);
  });

  it('selects a plane by moving into its container, adding no step, and not under a lock', () => {
    const w = world();
    w.model.root.updateGroup(w.group.id, { locked: true });
    selectPlane(w.model, w.selection, w.row(w.first));
    expect(w.model.activeContext).toEqual([]);
    expect(w.selection.size).toBe(0);

    w.model.root.updateGroup(w.group.id, { locked: false });
    selectPlane(w.model, w.selection, w.row(w.second));
    expect(w.model.activeContext).toEqual([w.group.id]);
    expect([...w.selection.sections]).toEqual([w.second]);
    expect(w.row(w.second).selected).toBe(true);
    expect(w.history.canUndo).toBe(false);
  });

  it('describes one selected plane for editing in Entity Info, and two only by their number', () => {
    const w = world();
    w.model.setContext([w.group.id]);
    w.selection.set([], [], [], [], [w.first]);
    expect(describeSelection(w.model, w.selection, fmt)).toEqual({
      title: 'Section Plane',
      rows: [],
      section: { id: w.first, name: 'Section 1', hidden: false, active: true },
    });
    setPlaneShown(w.history, [w.group.id, w.first], false);
    setPlaneActive(w.history, [w.group.id, w.first], false);
    expect(describeSelection(w.model, w.selection, fmt).section).toMatchObject({ hidden: true, active: false });

    w.selection.set([], [], [], [], [w.first, w.second]);
    expect(describeSelection(w.model, w.selection, fmt)).toEqual({ title: '2 section planes', rows: [] });
  });
});

describe('Outliner open and closed items', () => {
  it('starts closed except the root, and toggles one item at a time', () => {
    const open = new OutlineExpansion();
    expect(open.isOpen([])).toBe(true);
    expect(open.isOpen([4])).toBe(false);
    open.toggle([4]);
    expect(open.isOpen([4])).toBe(true);
    expect(open.isOpen([4, 7])).toBe(false);
    open.toggle([4]);
    expect(open.isOpen([4])).toBe(false);
    open.toggle([]);
    expect(open.isOpen([])).toBe(true);
  });

  it('entering opens the context and every item above it, and nothing else', () => {
    const open = new OutlineExpansion();
    open.contextChanged([4, 7, 9]);
    expect([[4], [4, 7], [4, 7, 9]].every((p) => open.isOpen(p))).toBe(true);
    expect(open.isOpen([4, 8])).toBe(false);
    expect(open.isOpen([5])).toBe(false);
  });

  it('leaving opens nothing, so an item closed while inside stays closed until the next entry', () => {
    const open = new OutlineExpansion();
    open.contextChanged([4, 7]);
    open.toggle([4]); // closed while editing inside 7
    open.contextChanged([4]); // Esc
    open.contextChanged([]);
    expect(open.isOpen([4])).toBe(false);
    open.contextChanged([4, 7]); // entering again
    expect(open.isOpen([4])).toBe(true);
  });

  it("keeps a removed item's state for when undo brings it back, and forgets all for another document", () => {
    const open = new OutlineExpansion();
    open.toggle([4]);
    // The group is deleted and undo restores the same id: nothing to prune or restore.
    expect(open.isOpen([4])).toBe(true);
    open.contextChanged([4, 7]);
    open.clear();
    expect(open.isOpen([4])).toBe(false);
    expect(open.isOpen([4, 7])).toBe(false);
    open.contextChanged([4]); // after clear the previous context is the root: this is entering
    expect(open.isOpen([4])).toBe(true);
  });

  it('opens two instances of one component separately', () => {
    const model = new Model();
    const def = model.root.addDefinition('Chair');
    const leg = def.entities.addGroup(T(0), 'Leg');
    const a = model.root.addInstance(def.id, T(0), 'Chair 1');
    const b = model.root.addInstance(def.id, T(1000), 'Chair 2');
    const tree = buildOutline(model);
    const open = new OutlineExpansion();
    open.toggle(findNode(tree, [a.id])!.path);
    expect(open.isOpen([a.id])).toBe(true);
    expect(open.isOpen([b.id])).toBe(false);
    expect(findNode(tree, [b.id, leg.id])!.path).toEqual([b.id, leg.id]);
  });
});

describe('Tags', () => {
  it('adds, renames, hides and removes tags with undo, and counts users', () => {
    const model = new Model();
    const history = new History(model);
    let id = 0;
    history.run('Add Tag', (e) => {
      id = e.addTag('Furniture').id;
    });
    const group = model.root.addGroup(T(0));
    model.root.takeChanges();
    history.run('Assign Tag', (e) => e.updateGroup(group.id, { tag: id }));
    expect(listTags(model)).toEqual([{ id, name: 'Furniture', visible: true, count: 1 }]);

    history.run('Rename Tag', (e) => e.updateTag(id, { name: 'Chairs' }));
    history.run('Hide Tag', (e) => e.updateTag(id, { visible: false }));
    expect(listTags(model)[0]).toMatchObject({ name: 'Chairs', visible: false });
    history.undo();
    history.undo();
    expect(listTags(model)[0]).toMatchObject({ name: 'Furniture', visible: true });
    history.run('Delete Tag', (e) => e.removeTag(id));
    expect(listTags(model)).toEqual([]);
    history.undo();
    expect(listTags(model)).toHaveLength(1);
  });
});

describe('running commands in another container', () => {
  it('renames a group from the root while editing inside it, and undoes it there', () => {
    const model = new Model();
    const history = new History(model);
    const group = model.root.addGroup(T(0), 'Old');
    model.root.takeChanges();
    model.setContext([group.id]);
    history.run('Rename', (e) => e.updateGroup(group.id, { name: 'New' }), []);
    expect(group.name).toBe('New');
    expect(model.activeContext).toEqual([group.id]);
    history.undo();
    expect(group.name).toBe('Old');
  });
});

describe('Materials panel', () => {
  const idOf = (model: Model, name: string) => [...model.registry.materials.values()].find((m) => m.name === name)!.id;

  it('lists every material, counts uses across containers, and keeps the current one in the "In model" view', () => {
    const model = new Model();
    const red = idOf(model, 'Red');
    const blue = idOf(model, 'Blue');
    const wood = idOf(model, 'Wood');
    rect(model.root);
    const group = model.root.addGroup(T(0), 'G');
    rect(group.entities);
    model.root.setFaceMaterials([...model.root.faces.values()][0]!, red, blue);
    group.entities.setFaceMaterials([...group.entities.faces.values()][0]!, red, undefined);
    group.material = blue;

    const all = listMaterials(model, undefined, false);
    expect(all).toHaveLength(model.registry.materials.size);
    expect(all.find((m) => m.id === red)!.uses).toBe(2);
    expect(all.find((m) => m.id === blue)!.uses).toBe(2); // a face back and the group
    expect(all.find((m) => m.id === wood)!.uses).toBe(0);

    expect(
      listMaterials(model, undefined, true)
        .map((m) => m.id)
        .sort(),
    ).toEqual([red, blue].sort());
    const withCurrent = listMaterials(model, wood, true);
    expect(withCurrent.map((m) => m.id).sort()).toEqual([red, blue, wood].sort());
    expect(withCurrent.find((m) => m.id === wood)!.current).toBe(true);
  });

  it('Entity Info names the front and back materials of a face and the material of a group', () => {
    const model = new Model();
    rect(model.root, 2000);
    const red = idOf(model, 'Red');
    const face = [...model.root.faces.values()][0]!;
    model.root.setFaceMaterials(face, red, undefined);
    const sel = new EntitySet();
    sel.set([], [face.id]);
    const info = describeSelection(model, sel, fmt);
    expect(info.rows).toContainEqual({ label: 'Front material', value: 'Red' });
    expect(info.rows).toContainEqual({ label: 'Back material', value: 'Default' });

    const group = model.root.addGroup(T(0), 'G');
    group.material = idOf(model, 'Glass');
    sel.set([], [], [group.id]);
    expect(describeSelection(model, sel, fmt).rows).toContainEqual({ label: 'Material', value: 'Glass' });
    group.material = undefined;
    expect(describeSelection(model, sel, fmt).rows).toContainEqual({ label: 'Material', value: 'Default' });
  });

  it('new, duplicate, edit and delete are undoable steps', () => {
    const model = new Model();
    const history = new History(model);
    const red = idOf(model, 'Red');
    const count = model.registry.materials.size;
    let copy = '';
    history.run('Duplicate Material', (e) => {
      const source = model.registry.materials.get(red)!;
      copy = e.addMaterial(`${source.name} copy`, source.color, source.opacity).id;
    });
    expect(model.registry.materials.get(copy)).toMatchObject({
      name: 'Red copy',
      color: model.registry.materials.get(red)!.color,
    });
    history.run('Edit Material', (e) => e.updateMaterial(copy, { name: 'Dark red', color: '#800000', opacity: 0.6 }));
    expect(listMaterials(model, copy, false).find((m) => m.id === copy)).toMatchObject({
      name: 'Dark red',
      color: '#800000',
      opacity: 0.6,
      current: true,
    });
    history.undo();
    history.undo();
    expect(model.registry.materials.size).toBe(count);
  });
});

describe('Styles panel', () => {
  it('lists the presets and every switch, and marks the preset in use', () => {
    const view = describeStyles(DEFAULT_STYLE);
    expect(view.preset).toBe('Default');
    expect(view.presets.map((p) => p.name)).toEqual(STYLE_PRESETS.map((p) => p.name));
    expect(view.presets.filter((p) => p.active).map((p) => p.name)).toEqual(['Default']);
    expect(view.switches.map((s) => s.label)).toEqual([
      'Edges',
      'Profile edges',
      'Dashed back edges',
      'Hidden line',
      'Monochrome',
      'X-ray',
      'Sky',
      'Ground',
      'Section cuts',
    ]);
    expect(view.switches.find((s) => s.key === 'xray')!.on).toBe(false);

    const xray = describeStyles(STYLE_PRESETS.find((p) => p.name === 'X-ray')!.style);
    expect(xray.preset).toBe('X-ray');
    expect(xray.switches.find((s) => s.key === 'xray')!.on).toBe(true);
  });

  it('shows a custom mix as no preset', () => {
    const view = describeStyles({ ...DEFAULT_STYLE, xray: true, monochrome: true, sky: false });
    expect(view.preset).toBeNull();
    expect(view.presets.some((p) => p.active)).toBe(false);
  });
});

describe('Shadows panel', () => {
  it('shows the sun setting and where it puts the sun', () => {
    const view = describeSun({
      ...DEFAULT_SUN,
      date: '2026-06-21',
      minutes: 13 * 60 + 2,
      latitude: 51.5,
      longitude: -0.13,
      utcOffset: 1,
    });
    expect(view.shadows).toBe(false);
    expect(view.time).toBe('13:02');
    expect(Math.round(view.elevation)).toBe(62);
    expect(view.summary).toBe('Azimuth 180°, elevation 62°');
    const night = describeSun({ ...DEFAULT_SUN, minutes: 60 });
    expect(night.summary).toBe('The sun is below the horizon');
    const direct = describeSun({ ...DEFAULT_SUN, mode: 'direct', azimuth: 90, elevation: 30, shadows: true });
    expect([direct.azimuth, direct.elevation, direct.shadows]).toEqual([90, 30, true]);
  });
});

describe('shortcut editor', () => {
  const keymap = () => new Keymap(commandsFor(Object.values(createTools()).flat()));

  it('lists every command with its current key, by group', () => {
    const groups = describeShortcuts(keymap());
    expect(groups.map((g) => g.name)).toEqual(['Tools', 'Edit', 'File', 'View', 'Inference']);
    const tools = groups[0]!.rows;
    expect(tools.find((r) => r.id === 'tool:line')).toEqual({
      id: 'tool:line',
      label: 'Line',
      keys: ['L'],
      defaults: ['L'],
      changed: false,
    });
    expect(tools.find((r) => r.id === 'tool:select')!.keys).toEqual(['Space']);
    expect(tools.find((r) => r.id === 'tool:section')!.keys).toEqual([]); // no documented key
    expect(groups[1]!.rows.find((r) => r.id === 'redo')!.keys).toEqual(['Ctrl+Y', 'Ctrl+Shift+Z']);
  });

  it('refuses a digit with the reason, warns about a key in use, and shows changes', () => {
    const k = keymap();
    expect(proposeShortcut(k, 'tool:line', { key: '5' })).toEqual({
      refused: expect.stringMatching(/Digits start typing a value/),
    });
    expect(proposeShortcut(k, 'tool:line', { key: 'e' })).toEqual({
      key: 'E',
      conflicts: [{ id: 'tool:eraser', label: 'Eraser' }],
    });
    expect(proposeShortcut(k, 'tool:line', { key: 'j' })).toEqual({ key: 'J', conflicts: [] });
    k.assign('tool:line', { key: 'j' });
    const line = describeShortcuts(k)[0]!.rows.find((r) => r.id === 'tool:line')!;
    expect(line).toMatchObject({ keys: ['J'], defaults: ['L'], changed: true });
    k.reset('tool:line');
    expect(describeShortcuts(k)[0]!.rows.find((r) => r.id === 'tool:line')!.changed).toBe(false);
  });

  it('menus and tooltips show the current key', () => {
    const k = keymap();
    expect(withKey('Line', k.labelOf('tool:line'))).toBe('Line (L)');
    k.assign('tool:line', { key: 'j' });
    expect(withKey('Line', k.labelOf('tool:line'))).toBe('Line (J)');
    k.clear('tool:line');
    expect(withKey('Line', k.labelOf('tool:line'))).toBe('Line');
    expect(k.labelOf('saveDocumentAs')).toBe('Ctrl+Shift+S');
  });
});

describe('help', () => {
  it('an empty model shows how to start, with the current keys, and the hint goes with the first edge', () => {
    const model = new Model();
    const history = new History(model);
    const k = new Keymap(commandsFor(Object.values(createTools()).flat()));
    const keyOf = (id: Parameters<typeof k.labelOf>[0]) => k.labelOf(id);
    expect(emptyHint(model, keyOf)).toBe(
      'Draw a rectangle (R) on the ground, then pull it up with Push/Pull (P). Type exact sizes at any time.',
    );
    k.assign('tool:rectangle', { key: 'j' });
    expect(emptyHint(model, keyOf)).toMatch(/rectangle \(J\)/);
    history.run('Line', (e) => void addEdge(e, P(0, 0), P(1000, 0)));
    expect(emptyHint(model, keyOf)).toBeNull();
    history.undo();
    expect(emptyHint(model, keyOf)).not.toBeNull();
  });

  it('the shortcut sheet lists every command with its current key, and About shows the version and slogan', () => {
    const k = new Keymap(commandsFor(Object.values(createTools()).flat()));
    const rows = describeShortcuts(k).flatMap((g) => g.rows);
    expect(rows.length).toBe(k.commands.length);
    expect(rows.find((r) => r.id === 'saveDocument')!.keys).toEqual(['Ctrl+S']);
    const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;
    expect(VERSION).toBe(version);
    expect(aboutLines(VERSION)[0]).toBe(`Boxelino ${version}`);
    expect(aboutLines(VERSION)[1]).toContain('Free 3D software for hobby enthusiasts');
  });

  it('About links to the website, the support address and the issue tracker', () => {
    expect(aboutLinks()).toEqual([
      { label: 'Website', text: 'boxelino.com', href: 'https://boxelino.com' },
      { label: 'Support', text: 'support@boxelino.com', href: 'mailto:support@boxelino.com' },
      { label: 'Report a problem', text: 'GitHub Issues', href: 'https://github.com/ivanpankov/boxelino/issues' },
    ]);
  });
});

describe('the in-app menu bar on the desktop', () => {
  it('is hidden only where the platform shows the menus natively', () => {
    expect(usesNativeMenus(new WebPlatform())).toBe(false);
    expect(usesNativeMenus(new MemoryPlatform())).toBe(false);
    expect(usesNativeMenus(new DesktopPlatform(new FakeDesktopHost()))).toBe(true);
  });

  it('is hidden by the class on the root, and only by it', () => {
    const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(new RegExp(`\\.${NATIVE_MENUS_CLASS}\\s+\\.menubar\\s*\\{\\s*display:\\s*none;`));
    const hides = [...css.matchAll(/([^{}]*\.menubar[^{}]*)\{[^}]*display:\s*none/g)].map((m) => m[1]!.trim());
    expect(hides).toEqual([`.${NATIVE_MENUS_CLASS} .menubar`]);
  });
});

describe('what the keyboard moves over', () => {
  /** Model > House > Door, Window; and Shed. */
  function house() {
    const model = new Model();
    const group = (entities: Entities, name: string) => {
      const g = entities.addGroup(new Matrix4());
      entities.updateGroup(g.id, { name });
      return g;
    };
    const home = group(model.root, 'House');
    group(home.entities, 'Door');
    group(home.entities, 'Window');
    const shed = group(model.root, 'Shed');
    const outline = buildOutline(model);
    const key = (name: string) => {
      const find = (n: ReturnType<typeof buildOutline>): number[] | undefined =>
        n.name === name ? n.path : n.children.map(find).find(Boolean);
      return outlineKey(find(outline)!);
    };
    return { outline, home, shed, key };
  }

  it('lists the Outliner rows as shown, with nothing below a closed item', () => {
    const { outline, key } = house();
    const closed = outlineItems(outline, () => false);
    expect(closed).toEqual([
      { id: '', expanded: true },
      { id: key('House'), parent: '', expanded: false },
      { id: key('Shed'), parent: '' }, // nothing inside: it neither opens nor closes
    ]);
    const open = outlineItems(outline, () => true);
    expect(open.map((i) => i.id)).toEqual(['', key('House'), key('Door'), key('Window'), key('Shed')]);
    expect(open[2]).toEqual({ id: key('Door'), parent: key('House') });
    expect(rovingAction('tree', open, key('House'), 'ArrowRight')).toEqual({ type: 'focus', id: key('Door') });
  });

  it("keeps the tree's Tab stop on the focused row, or on what a vanished row was inside", () => {
    const { outline, key } = house();
    const open = outlineItems(outline, () => true);
    const closed = outlineItems(outline, () => false);
    expect(outlineTabStop(open, key('Window'))).toBe(key('Window'));
    expect(outlineTabStop(closed, key('Window'))).toBe(key('House'));
    expect(outlineTabStop(open, `${key('House')}/999`)).toBe(key('House'));
    expect(outlineTabStop(open, '999/1')).toBe('');
    expect(outlineTabStop(open, null)).toBe('');
    expect([outlineParent(''), outlineParent('3'), outlineParent('3/4/5')]).toEqual([undefined, '', '3/4']);
  });

  it('puts the scene strip and the Materials list stops on the focused item, else the current one', () => {
    const tabs = describeScenes(
      [
        { id: 4, name: 'A' },
        { id: 7, name: 'B' },
      ],
      7,
    );
    expect([sceneTabStop(tabs, null), sceneTabStop(tabs, '4'), sceneTabStop(tabs, '99')]).toEqual(['7', '4', '7']);
    expect([sceneTabStop(describeScenes([{ id: 4, name: 'A' }], null), null), sceneTabStop([], '4')]).toEqual([
      '4',
      null,
    ]);
    const model = new Model();
    const list = listMaterials(model, undefined, false);
    const second = list[1]!.id;
    expect(materialTabStop(list, null)).toBe(list[0]!.id);
    expect(materialTabStop(listMaterials(model, second, false), null)).toBe(second);
    expect(materialTabStop(listMaterials(model, second, false), list[2]!.id)).toBe(list[2]!.id);
  });
});

describe('Materials panel: image textures', () => {
  const IMAGE = 'data:image/jpeg;base64,/9j/AAAA';

  it('describes an image as kind image, named "Image", with its size, turn and average', () => {
    expect(describeTexture({ image: IMAGE, width: 2400, height: 1200, turned: true, average: '#8a4b2c' })).toEqual({
      kind: 'image',
      image: IMAGE,
      average: '#8a4b2c',
      name: 'Image',
      known: true,
      width: 2400,
      height: 1200,
      turned: true,
    });
  });

  it('describes an image without turn or average as unturned with no average', () => {
    const described = describeTexture({ image: IMAGE, width: 300, height: 200 });
    expect(described).toMatchObject({ kind: 'image', known: true, turned: false });
    expect('average' in described).toBe(false);
  });

  it('is not known when the image is not a PNG, JPEG or WebP data URL', () => {
    for (const image of [
      'https://example.com/a.png',
      'blob:https://example.com/1',
      'data:image/svg+xml;base64,AAAA',
      '',
    ])
      expect(describeTexture({ image, width: 100, height: 100 }), image).toMatchObject({ kind: 'image', known: false });
  });

  it('describes a library pattern as kind pattern', () => {
    expect(describeTexture({ pattern: 'oak', width: 600, height: 900 })).toMatchObject({
      kind: 'pattern',
      pattern: 'oak',
      known: true,
    });
  });
});

describe('Materials panel: the colour field name', () => {
  const IMAGE = 'data:image/jpeg;base64,/9j/AAAA';

  it('is Tint for a library texture and an image that can be read, which the colour multiplies', () => {
    expect(colourFieldLabel(describeTexture({ pattern: 'oak', width: 600, height: 900 }))).toBe('Tint');
    expect(colourFieldLabel(describeTexture({ image: IMAGE, width: 300, height: 200 }))).toBe('Tint');
  });

  it('is Colour for no texture, a pattern this version lacks, and an image that is not a stored picture', () => {
    expect(colourFieldLabel(undefined)).toBe('Colour');
    expect(colourFieldLabel(describeTexture({ pattern: 'from-the-future', width: 100, height: 100 }))).toBe('Colour');
    expect(colourFieldLabel(describeTexture({ image: 'https://example.com/a.png', width: 100, height: 100 }))).toBe(
      'Colour',
    );
  });
});

describe('Materials panel properties', () => {
  const model = new Model();
  const ids = listMaterials(model, undefined, false).map((m) => m.id);

  it('shows nothing while closed, and the current material while open', () => {
    const list = listMaterials(model, ids[1], false);
    expect(materialProperties(list, false)).toEqual({ shown: null, available: true });
    expect(materialProperties(list, true)).toMatchObject({ shown: { id: ids[1] }, available: true });
  });

  it('is unavailable and shows nothing without a current material, even while open', () => {
    const list = listMaterials(model, undefined, false);
    expect(materialProperties(list, true)).toEqual({ shown: null, available: false });
  });

  it('follows the current material while open', () => {
    expect(materialProperties(listMaterials(model, ids[2], false), true).shown?.id).toBe(ids[2]);
    expect(materialProperties(listMaterials(model, ids[3], false), true).shown?.id).toBe(ids[3]);
  });
});

describe('Materials panel: Save to Textures', () => {
  const PICTURE = 'data:image/jpeg;base64,AAAA';

  /** The Materials panel's list for a model with one material of this texture, current. */
  function infoFor(texture: Material['texture']) {
    const model = new Model();
    const history = new History(model);
    let id = '';
    history.run('Add', (e) => {
      id = e.addMaterial('Test', '#ffffff', 1).id;
      if (texture) e.updateMaterial(id, { texture });
    });
    return listMaterials(model, id, false).find((m) => m.id === id)!;
  }

  it('is offered for a library texture and for a picture that can be read', () => {
    expect(infoFor({ pattern: 'oak', width: 600, height: 900 }).canSave).toBe(true);
    expect(infoFor({ image: PICTURE, width: 2400, height: 1200, turned: true }).canSave).toBe(true);
  });

  it('is not offered for a plain colour, an unknown texture or a picture that cannot be read', () => {
    expect(infoFor(undefined).canSave).toBe(false);
    expect(infoFor({ pattern: 'made-by-a-newer-version', width: 600, height: 600 }).canSave).toBe(false);
    for (const image of [
      'https://example.com/a.png',
      'data:image/svg+xml;base64,AAAA',
      'data:image/png;base64,!!!',
      '',
    ])
      expect(infoFor({ image, width: 100, height: 100 }).canSave, image).toBe(false);
  });

  it('is worked out for the current material only', () => {
    const model = new Model();
    const history = new History(model);
    const ids: string[] = [];
    history.run('Add', (e) => {
      for (const name of ['One', 'Two']) {
        const id = e.addMaterial(name, '#ffffff', 1).id;
        e.updateMaterial(id, { texture: { pattern: 'oak', width: 600, height: 900 } });
        ids.push(id);
      }
    });
    const list = listMaterials(model, ids[0], false);
    expect(list.find((m) => m.id === ids[0])!.canSave).toBe(true);
    expect(list.find((m) => m.id === ids[1])!.canSave).toBe(false);
  });
});

describe('the Textures section', () => {
  const textureOf = (name: string, group: string | undefined, over: Partial<{ id: string; current: boolean }> = {}) =>
    listTextures(
      [
        {
          id: over.id ?? name,
          material: {
            name,
            color: '#ffffff',
            opacity: 1,
            ...(group !== undefined && { group }),
            texture: { image: 'data:image/jpeg;base64,AAAA', width: 100, height: 100 },
          },
        },
      ],
      undefined,
    ).map((t) => ({ ...t, current: over.current ?? false }))[0]!;
  const list = [
    textureOf('cladding', undefined),
    textureOf('Walnut', 'Wood'),
    textureOf('Slate roof', 'Roofing'),
    textureOf('Oak', 'Wood'),
    textureOf('Steel', 'Metal'),
    textureOf('Moss', 'Garden'),
  ];

  it('shows the textures by group: known groups in order, then the own ones by name, then Other', () => {
    const view = texturesView(list, ALL_GROUPS);
    expect(view.shown.map((t) => t.name)).toEqual(['Walnut', 'Oak', 'Steel', 'Moss', 'Slate roof', 'cladding']);
    expect(view.sections.map((s) => s.label)).toEqual(['Wood', 'Metal', 'Garden', 'Roofing', 'Other']);
  });

  it('keeps the oldest first inside a group', () => {
    const view = texturesView(list, 'Wood');
    expect(view.shown.map((t) => t.name)).toEqual(['Walnut', 'Oak']);
  });

  it('offers All and only the groups that hold a texture', () => {
    expect(texturesView(list, ALL_GROUPS).filters).toEqual(['All', 'Wood', 'Metal', 'Garden', 'Roofing', 'Other']);
    expect(texturesView([textureOf('Oak', 'Wood')], ALL_GROUPS).filters).toEqual(['All', 'Wood']);
    expect(texturesView([], ALL_GROUPS).filters).toEqual(['All']);
  });

  it('shows All when the group chosen has no texture any more', () => {
    const afterRemoval = list.filter((t) => t.group !== 'Metal');
    const view = texturesView(afterRemoval, 'Metal');
    expect(view.filter).toBe(ALL_GROUPS);
    expect(view.filters).not.toContain('Metal');
    expect(view.shown).toHaveLength(afterRemoval.length);
  });

  it('shows only the group chosen, Other included', () => {
    expect(texturesView(list, 'Other').shown.map((t) => t.name)).toEqual(['cladding']);
    expect(texturesView(list, 'Roofing').filter).toBe('Roofing');
  });

  it('is empty when the list holds nothing, and then offers no removal', () => {
    expect(texturesView([], ALL_GROUPS)).toMatchObject({ empty: true, canRemove: false, shown: [] });
    expect(texturesView(list, ALL_GROUPS)).toMatchObject({ empty: false, canRemove: true });
  });

  it('names a thumbnail for the texture and its group, Other when it has none', () => {
    expect(listedTextureName({ name: 'Oak', group: 'Wood' })).toBe('Oak, Wood');
    expect(listedTextureName({ name: 'cladding', group: undefined })).toBe('cladding, Other');
    expect(list.map(listedTextureName)).toContain('cladding, Other');
  });

  it('gives a built-in pattern with no group the one it had in the library', () => {
    const [oak] = listTextures(
      [
        {
          id: 'a',
          material: {
            name: 'Oak',
            color: '#ffffff',
            opacity: 1,
            texture: { pattern: 'oak', width: 2240, height: 560 },
          },
        },
      ],
      undefined,
    );
    expect(oak!.group).toBe('Wood');
    expect(listedTextureName(oak!)).toBe('Oak, Wood');
  });

  it('marks the textures that look like the current material', () => {
    const material = {
      name: 'Walnut',
      color: '#ffffff',
      opacity: 1,
      texture: { image: 'data:image/jpeg;base64,AAAA', width: 100, height: 100 },
    };
    const [same, different] = listTextures(
      [
        { id: 'a', material },
        { id: 'b', material: { ...material, texture: { ...material.texture, width: 200 } } },
      ],
      { id: 'm1', ...material },
    );
    expect(same!.current).toBe(true);
    expect(different!.current).toBe(false);
  });
});

describe('the Group field of a material', () => {
  const infoOf = (material: Partial<Material> & { texture?: Material['texture'] }) => {
    const model = new Model();
    const history = new History(model);
    let id = '';
    history.run('Add', (e) => {
      id = e.addMaterial('Test', '#ffffff', 1).id;
      e.updateMaterial(id, material);
    });
    return listMaterials(model, id, false).find((m) => m.id === id)!;
  };

  it('shows the group of a textured material, and the library group of an older built-in texture', () => {
    expect(
      infoOf({ texture: { image: 'data:image/jpeg;base64,AAAA', width: 1, height: 1 }, group: 'Masonry' }),
    ).toMatchObject({
      group: 'Masonry',
      ownGroup: 'Masonry',
    });
    const oak = infoOf({ texture: { pattern: 'oak', width: 2240, height: 560 } });
    expect(oak.group).toBe('Wood');
    expect(oak.ownGroup).toBeUndefined(); // nothing is written to the file for it
  });

  it('has no group for a plain colour, so the field is not shown', () => {
    expect(infoOf({}).group).toBeUndefined();
  });

  it('suggests the known groups, then every other group in use once, by name', () => {
    expect(groupSuggestions([])).toEqual(['Wood', 'Masonry', 'Tile', 'Stone', 'Surfaces', 'Metal', 'Fabric']);
    expect(groupSuggestions(['Roofing', undefined, 'roofing', 'Garden', 'wood', 'Fabric'])).toEqual([
      'Wood',
      'Masonry',
      'Tile',
      'Stone',
      'Surfaces',
      'Metal',
      'Fabric',
      'Garden',
      'Roofing',
    ]);
  });
});
