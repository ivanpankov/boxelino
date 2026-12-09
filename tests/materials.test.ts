import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { type Texture, isPatternTexture } from '../src/core/Material';
import { restoreModel, snapshotModel } from '../src/core/serialize';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function rect(e: Entities, x0 = 0): void {
  addEdge(e, P(x0, 0), P(x0 + 1000, 0));
  addEdge(e, P(x0 + 1000, 0), P(x0 + 1000, 1000));
  addEdge(e, P(x0 + 1000, 1000), P(x0, 1000));
  addEdge(e, P(x0, 1000), P(x0, 0));
}

describe('materials registry', () => {
  it('starts with a palette of named colours', () => {
    const model = new Model();
    const all = [...model.registry.materials.values()];
    expect(all.length).toBeGreaterThanOrEqual(12);
    expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
    expect(all.every((m) => /^#[0-9a-f]{6}$/i.test(m.color) && m.opacity > 0 && m.opacity <= 1)).toBe(true);
    expect(all.some((m) => m.opacity < 1)).toBe(true); // glass
  });

  it('adds, edits and removes with undo and redo, and ids are never reused', () => {
    const model = new Model();
    const history = new History(model);
    const before = model.registry.materials.size;
    let id = '';
    history.run('New Material', (e) => {
      id = e.addMaterial('Teal', '#008080').id;
    });
    expect(model.registry.materials.get(id)).toMatchObject({ name: 'Teal', color: '#008080', opacity: 1 });
    history.run('Edit Material', (e) => e.updateMaterial(id, { color: '#00a0a0', opacity: 0.5 }));
    expect(model.registry.materials.get(id)).toMatchObject({ color: '#00a0a0', opacity: 0.5 });
    history.undo();
    expect(model.registry.materials.get(id)!.color).toBe('#008080');
    history.undo();
    expect(model.registry.materials.size).toBe(before);
    history.redo();
    expect(model.registry.materials.get(id)!.name).toBe('Teal');

    history.run('Delete Material', (e) => e.removeMaterial(id));
    let next = '';
    history.run('New Material', (e) => {
      next = e.addMaterial('Other', '#111111').id;
    });
    expect(next).not.toBe(id);
  });

  it('removing a used material clears it everywhere in one undo step', () => {
    const model = new Model();
    const history = new History(model);
    const red = [...model.registry.materials.values()].find((m) => m.name === 'Red')!.id;
    rect(model.root);
    const group = model.root.addGroup(new Matrix4(), 'G');
    rect(group.entities, 3000);
    const def = model.root.addDefinition('Part');
    rect(def.entities, 6000);
    const instance = model.root.addInstance(def.id, new Matrix4(), 'Part 1');
    const rootFace = [...model.root.faces.values()][0]!;
    const groupFace = [...group.entities.faces.values()][0]!;
    const defFace = [...def.entities.faces.values()][0]!;
    model.root.setFaceMaterials(rootFace, red, red);
    group.entities.setFaceMaterials(groupFace, red, undefined);
    def.entities.setFaceMaterials(defFace, undefined, red);
    model.root.updateGroup(group.id, { material: red });
    model.root.updateInstance(instance.id, { material: red });
    model.root.takeChanges();

    // One command, run in the root, touching faces in three containers.
    expect(history.run('Delete Material', (e) => e.removeMaterial(red))).toBe(true);
    expect(model.registry.materials.has(red)).toBe(false);
    expect(rootFace.frontMaterial).toBeUndefined();
    expect(rootFace.backMaterial).toBeUndefined();
    expect(groupFace.frontMaterial).toBeUndefined();
    expect(defFace.backMaterial).toBeUndefined();
    expect(group.material).toBeUndefined();
    expect(instance.material).toBeUndefined();

    history.undo();
    expect(model.registry.materials.has(red)).toBe(true);
    // Undo rebuilds faces, so look them up again.
    expect(model.root.faces.get(rootFace.id)).toMatchObject({ frontMaterial: red, backMaterial: red });
    expect([...group.entities.faces.values()][0]!.frontMaterial).toBe(red);
    expect([...def.entities.faces.values()][0]!.backMaterial).toBe(red);
    expect(group.material).toBe(red);
    expect(model.root.instances.get(instance.id)!.material).toBe(red);

    history.redo();
    expect(model.registry.materials.has(red)).toBe(false);
    expect([...group.entities.faces.values()][0]!.frontMaterial).toBeUndefined();
  });

  it('round-trips through a model snapshot, including group and instance materials', () => {
    const model = new Model();
    const blue = [...model.registry.materials.values()].find((m) => m.name === 'Blue')!.id;
    model.root.addMaterial('Custom', '#123456', 0.7);
    const group = model.root.addGroup(new Matrix4(), 'G');
    group.material = blue;
    rect(group.entities);
    const face = [...group.entities.faces.values()][0]!;
    group.entities.setFaceMaterials(face, blue, blue);

    const text = JSON.stringify(snapshotModel(model));
    const copy = new Model();
    restoreModel(copy, JSON.parse(text));
    expect(JSON.stringify(snapshotModel(copy))).toBe(text);
    expect([...copy.root.groups.values()][0]!.material).toBe(blue);
    expect(copy.registry.materials.get('m13')).toMatchObject({ name: 'Custom', opacity: 0.7 });
    // New ids continue after the restored ones.
    const next = copy.root.addMaterial('Next', '#000000').id;
    expect(next).toBe('m14');
  });
});

describe('what export needs', () => {
  it('walks every visible face with its world matrix and inherited material, and resolves its colour', async () => {
    const { walkFaces } = await import('../src/core/ops/query');
    const { effectiveMaterial } = await import('../src/core/Material');
    const model = new Model();
    const byName = (n: string) => [...model.registry.materials.values()].find((m) => m.name === n)!;
    const red = byName('Red');
    const blue = byName('Blue');

    rect(model.root); // plain, in the root
    const outer = model.root.addGroup(new Matrix4().makeTranslation(1000, 0, 0), 'Outer');
    outer.material = red.id;
    rect(outer.entities, 0); // inherits red
    const inner = outer.entities.addGroup(new Matrix4().makeTranslation(0, 2000, 0), 'Inner');
    inner.material = blue.id;
    rect(inner.entities, 0); // blue wins: the nearest painted ancestor
    const painted = [...inner.entities.faces.values()][0]!;
    const hiddenGroup = model.root.addGroup(new Matrix4(), 'Hidden');
    hiddenGroup.hidden = true;
    rect(hiddenGroup.entities, 0);
    const def = model.root.addDefinition('Part');
    rect(def.entities, 0);
    const instance = model.root.addInstance(def.id, new Matrix4().makeTranslation(0, 0, 500));
    instance.material = red.id;

    const seen: { x: number; z: number; colour: string | undefined }[] = [];
    walkFaces(model.root, ({ face, matrix, inherited }) => {
      const p = face.outer[0]!.position.clone().applyMatrix4(matrix);
      seen.push({
        x: Math.round(p.x),
        z: Math.round(p.z),
        colour: effectiveMaterial(model.registry.materials, face.frontMaterial, inherited)?.name,
      });
    });
    expect(seen.sort((a, b) => a.x - b.x || a.z - b.z)).toEqual([
      // (x is the face's first corner after the transform; each square is 1000 wide)
      { x: 1000, z: 0, colour: undefined }, // the root face
      { x: 1000, z: 500, colour: 'Red' }, // the instance
      { x: 2000, z: 0, colour: 'Red' }, // inherited from Outer
      { x: 2000, z: 0, colour: 'Blue' }, // inherited from Inner (nearest)
    ]);

    // A face's own material beats an inherited one, and a deleted material falls back.
    expect(effectiveMaterial(model.registry.materials, red.id, blue.id)).toBe(red);
    expect(effectiveMaterial(model.registry.materials, 'm999', blue.id)).toBe(blue);
    expect(effectiveMaterial(model.registry.materials, undefined, undefined)).toBeUndefined();
    void painted;
  });
});

describe('material textures', () => {
  const kinds: [string, Texture][] = [
    ['a library pattern', { pattern: 'oak-boards', width: 600, height: 900, turned: true }],
    ['an image', { image: 'data:image/png;base64,AAAA', width: 300, height: 300 }],
  ];

  it.each(kinds)('adds, edits, removes and undoes a material with %s', (_name, texture) => {
    const model = new Model();
    const history = new History(model);
    let id = '';
    history.run('New Material', (e) => {
      id = e.addMaterial('Textured', '#ffffff').id;
      e.updateMaterial(id, { texture: structuredClone(texture) });
    });
    expect(model.registry.materials.get(id)!.texture).toEqual(texture);
    expect(isPatternTexture(texture)).toBe('pattern' in texture);

    history.run('Edit Material', (e) => e.updateMaterial(id, { texture: { ...texture, width: 100 } }));
    expect(model.registry.materials.get(id)!.texture!.width).toBe(100);
    history.undo();
    expect(model.registry.materials.get(id)!.texture).toEqual(texture);

    history.run('Edit Material', (e) => e.updateMaterial(id, { texture: undefined }));
    expect('texture' in model.registry.materials.get(id)!).toBe(false);
    history.undo();
    expect(model.registry.materials.get(id)!.texture).toEqual(texture);

    // A snapshot (the undo history's and the autosave's) keeps and restores it as a copy.
    const snapshot = snapshotModel(model);
    history.run('Delete Material', (e) => e.removeMaterial(id));
    expect(model.registry.materials.has(id)).toBe(false);
    history.undo();
    expect(model.registry.materials.get(id)!.texture).toEqual(texture);
    expect(snapshot.materials.find((m) => m.id === id)!.texture).toEqual(texture);
    expect(snapshot.materials.find((m) => m.id === id)!.texture).not.toBe(model.registry.materials.get(id)!.texture);
  });
});
