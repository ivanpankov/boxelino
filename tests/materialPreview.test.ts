import { type BufferAttribute, Matrix4, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import type { Texture } from '../src/core/Material';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { DEFAULT_STYLE } from '../src/render/Style';
import { LIGHT } from '../src/render/theme';
import { twoSidedUniforms } from '../src/render/twoSidedFaces';
import { P, World } from './helpers';

const FABRIC: Texture = { pattern: 'fabric', width: 100, height: 100 };

function square(w: World, x = 0) {
  w.draw(P(x, 0), P(x + 1000, 0), P(x + 1000, 1000), P(x, 1000), P(x, 0));
  return w.faces.at(-1)!;
}
function rect(e: Entities, x0: number) {
  addEdge(e, P(x0, 0), P(x0 + 1000, 0));
  addEdge(e, P(x0 + 1000, 0), P(x0 + 1000, 1000));
  addEdge(e, P(x0 + 1000, 1000), P(x0, 1000));
  addEdge(e, P(x0, 1000), P(x0, 0));
}
const idOf = (w: World, name: string) => [...w.model.registry.materials.values()].find((m) => m.name === name)!.id;
const addMaterial = (w: World, name: string, color: string, opacity = 1, texture?: Texture): string => {
  let id = '';
  w.history.run('New Material', (e) => {
    id = e.addMaterial(name, color, opacity).id;
    if (texture) e.updateMaterial(id, { texture: structuredClone(texture) });
  });
  return id;
};

/** Every drawn mesh below `root`, with the colour buffers and uniforms that decide its colours. */
function picture(w: World): unknown[] {
  const out: unknown[] = [];
  w.renderer.object.traverse((o) => {
    if (!(o instanceof Mesh) || o.userData.kind === undefined) return;
    const colours = ['color', 'colorFront', 'colorBack'].map((name) => {
      const a = o.geometry.getAttribute(name) as BufferAttribute | undefined;
      return a ? [...(a.array as Uint8Array)] : null;
    });
    const uniforms = twoSidedUniforms(o.material as never);
    out.push([
      o.userData.kind,
      colours,
      uniforms ? [uniforms.frontColor.value.getHex(), uniforms.backColor.value.getHex()] : null,
    ]);
  });
  return out;
}

/** The root's own face meshes. */
const rootMeshes = (w: World) =>
  w.renderer.object.children[0]!.children.filter((o) => o.userData.kind !== undefined) as Mesh[];

/** A square painted with `material` on both sides, one painted with another material, and a bare one. */
function scene(w: World, material: string, other: string) {
  const a = square(w);
  const b = square(w, 3000);
  square(w, 6000);
  w.history.run('Paint', (e) => {
    e.setFaceMaterials(e.faces.get(a.id)!, material, material);
    e.setFaceMaterials(e.faces.get(b.id)!, other, undefined);
  });
  return { a, b };
}

const slots = (w: World) =>
  rootMeshes(w)
    .map((m) => `${m.userData.kind as string}:${m.geometry.getAttribute('slots')?.count ?? 0}`)
    .sort();

const setColour = (w: World, id: string, color: string) =>
  w.history.run('Colour', (e) => e.updateMaterial(id, { color }));

describe('previewing a material colour: faces', () => {
  it('draws exactly what committing the colour would, and ends in the picture from before', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    scene(w, red, idOf(w, 'Blue'));
    const base = picture(w);

    const committed = new World();
    scene(committed, idOf(committed, 'Red'), idOf(committed, 'Blue'));
    setColour(committed, idOf(committed, 'Red'), '#20d040');

    w.renderer.previewMaterialColor(red, '#20d040');
    expect(picture(w)).toEqual(picture(committed));
    expect(picture(w)).not.toEqual(base);
    w.renderer.previewMaterialColor(red, null);
    expect(picture(w)).toEqual(base);
  });

  it('keeps the geometries, and leaves the model, its revision and the history alone', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    scene(w, red, idOf(w, 'Blue'));
    const geometries = rootMeshes(w).map((m) => m.geometry);
    const colour = w.model.registry.materials.get(red)!.color;
    const revision = w.model.root.revision;
    const undo = w.history.undoLabel;

    w.renderer.previewMaterialColor(red, '#20d040');
    w.renderer.previewMaterialColor(red, '#d020d0');

    expect(rootMeshes(w).map((m) => m.geometry)).toEqual(geometries);
    expect(rootMeshes(w).every((m, i) => m.geometry === geometries[i])).toBe(true);
    expect(w.model.registry.materials.get(red)!.color).toBe(colour);
    expect(w.model.root.revision).toBe(revision);
    expect(w.history.undoLabel).toBe(undo);
  });

  it('colours both sides, and leaves other materials and bare faces as they were', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    scene(w, red, idOf(w, 'Blue'));
    const mesh = () => rootMeshes(w).find((m) => m.userData.kind === 'faces')!;
    const at = (name: string, face: number) => {
      const a = mesh().geometry.getAttribute(name) as BufferAttribute;
      return [a.getX(face * 4), a.getY(face * 4), a.getZ(face * 4)].map((v) => Math.round(v * 255));
    };
    const blue = at('colorFront', 1);
    const bare = at('colorFront', 2);
    w.renderer.previewMaterialColor(red, '#ff0000');
    expect(at('colorFront', 0)).toEqual([255, 0, 0]);
    expect(at('colorBack', 0)).toEqual([255, 0, 0]);
    expect(at('colorFront', 1)).toEqual(blue);
    expect(at('colorFront', 2)).toEqual(bare);
  });

  it('keeps a translucent material translucent, and a textured one textured', () => {
    const w = new World();
    const glass = addMaterial(w, 'Frosted', '#ffffff', 0.5);
    const fabric = addMaterial(w, 'Fabric', '#ffffff', 1, FABRIC);
    const a = square(w);
    const b = square(w, 3000);
    w.history.run('Paint', (e) => {
      e.setFaceMaterials(e.faces.get(a.id)!, glass, undefined);
      e.setFaceMaterials(e.faces.get(b.id)!, fabric, undefined);
    });
    const before = slots(w);

    const committed = new World();
    const g2 = addMaterial(committed, 'Frosted', '#ffffff', 0.5);
    const f2 = addMaterial(committed, 'Fabric', '#ffffff', 1, FABRIC);
    const a2 = square(committed);
    const b2 = square(committed, 3000);
    committed.history.run('Paint', (e) => {
      e.setFaceMaterials(e.faces.get(a2.id)!, g2, undefined);
      e.setFaceMaterials(e.faces.get(b2.id)!, f2, undefined);
    });
    setColour(committed, g2, '#3060ff');
    setColour(committed, f2, '#3060ff');

    w.renderer.previewMaterialColor(glass, '#3060ff');
    w.renderer.previewMaterialColor(fabric, '#3060ff'); // one at a time: the glass is back to its own
    setColour(w, glass, '#3060ff'); // the tint of the glass, as committed (it ends the preview of the fabric too)
    w.renderer.previewMaterialColor(fabric, '#3060ff');

    expect(slots(w)).toEqual(before);
    expect(picture(w)).toEqual(picture(committed));
  });

  it('keeps the selection tint of a selected face', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    const { a } = scene(w, red, idOf(w, 'Blue'));
    w.selection.set([], [a.id]);

    const committed = new World();
    const { a: a2 } = scene(committed, idOf(committed, 'Red'), idOf(committed, 'Blue'));
    committed.selection.set([], [a2.id]);
    setColour(committed, idOf(committed, 'Red'), '#20d040');

    w.renderer.previewMaterialColor(red, '#20d040');
    expect(picture(w)).toEqual(picture(committed));
  });

  it('a face drawn during the preview has the previewed colour', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    const { a } = scene(w, red, idOf(w, 'Blue'));
    w.renderer.previewMaterialColor(red, '#20d040');
    // A new face painted red after the preview began (rebuilding its chunk).
    const c = square(w, 9000);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(c.id)!, red, undefined));
    expect(w.model.registry.materials.get(red)!.color).not.toBe('#20d040');

    const committed = new World();
    scene(committed, idOf(committed, 'Red'), idOf(committed, 'Blue'));
    const c2 = square(committed, 9000);
    committed.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(c2.id)!, idOf(committed, 'Red'), undefined));
    setColour(committed, idOf(committed, 'Red'), '#20d040');
    expect(a.id).toBeDefined();
    expect(picture(w)).toEqual(picture(committed));
  });

  it('a theme or style change during the preview keeps it', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    scene(w, red, idOf(w, 'Blue'));
    w.renderer.previewMaterialColor(red, '#20d040');
    const shown = picture(w);
    w.renderer.setTheme({ ...LIGHT });
    expect(picture(w)).toEqual(shown);
    w.renderer.setStyle({ ...DEFAULT_STYLE, xray: true });
    w.renderer.setStyle(DEFAULT_STYLE);
    expect(picture(w)).toEqual(shown);
  });

  it('changes nothing in Monochrome and Hidden Line', () => {
    for (const style of [
      { ...DEFAULT_STYLE, monochrome: true },
      { ...DEFAULT_STYLE, hiddenLine: true, sky: false, ground: false },
    ]) {
      const w = new World();
      const red = idOf(w, 'Red');
      scene(w, red, idOf(w, 'Blue'));
      w.renderer.setStyle(style);
      const before = picture(w);
      w.renderer.previewMaterialColor(red, '#20d040');
      expect(picture(w)).toEqual(before);
      w.renderer.previewMaterialColor(red, null);
      expect(picture(w)).toEqual(before);
    }
  });

  it('ends by itself when the material is undone away, or the model is reset', () => {
    const w = new World();
    const base = picture(w);
    const made = addMaterial(w, 'Mine', '#112233');
    const a = square(w);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(a.id)!, made, undefined));
    w.renderer.previewMaterialColor(made, '#20d040');
    w.history.undo(); // the paint
    w.history.undo(); // the material
    expect(picture(w)).toEqual(base);
    w.renderer.previewMaterialColor(made, '#20d040'); // a call for a material that is gone does nothing
    expect(picture(w)).toEqual(base);
    // A new document: the preview is gone, and drawing it again does nothing.
    const red = idOf(w, 'Red');
    w.renderer.previewMaterialColor(red, '#20d040');
    w.model.adopt(new Model());
    w.model.notify(w.model.root.takeChanges());
    expect(picture(w)).toEqual(picture(new World()));
  });

  it('a change of the material itself ends the preview', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    scene(w, red, idOf(w, 'Blue'));
    w.renderer.previewMaterialColor(red, '#20d040');
    setColour(w, red, '#d02020');

    const committed = new World();
    scene(committed, idOf(committed, 'Red'), idOf(committed, 'Blue'));
    setColour(committed, idOf(committed, 'Red'), '#d02020');
    expect(picture(w)).toEqual(picture(committed));
  });
});

describe('previewing a material colour: painted groups and instances', () => {
  const nested = (w: World) => {
    const out: Mesh[] = [];
    w.renderer.object.children[1]!.traverse((o) => {
      if (o instanceof Mesh && o.userData.kind === 'faces') out.push(o);
    });
    return out;
  };
  const front = (mesh: Mesh) => twoSidedUniforms(mesh.material as never)!.frontColor.value.getHex();

  it('a painted group and a component instance follow, one painted with another material of the same colour does not', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    const twin = addMaterial(w, 'Twin', w.model.registry.materials.get(red)!.color);
    const g1 = w.model.root.addGroup(new Matrix4());
    rect(g1.entities, 0);
    const g2 = w.model.root.addGroup(new Matrix4().makeTranslation(3000, 0, 0));
    rect(g2.entities, 0);
    const def = w.model.root.addDefinition('Part');
    rect(def.entities, 0);
    const inst = w.model.root.addInstance(def.id, new Matrix4().makeTranslation(6000, 0, 0));
    w.model.root.takeChanges();
    w.history.run('Paint', (e) => {
      e.updateGroup(g1.id, { material: red });
      e.updateGroup(g2.id, { material: twin });
      e.updateInstance(inst.id, { material: red });
    });
    const own = nested(w).map(front);
    expect(own).toHaveLength(3);

    w.renderer.previewMaterialColor(red, '#20d040');
    const shown = nested(w).map(front);
    // Two of the three (the group and the instance) show the green; the twin's group stays red.
    expect(shown.filter((c) => c === 0x20d040)).toHaveLength(2);
    expect(shown.filter((c) => c === own[0])).toHaveLength(1);

    w.renderer.previewMaterialColor(red, null);
    expect(nested(w).map(front)).toEqual(own);
  });

  it('a set made during the preview has the previewed colour, and ending restores it', () => {
    const w = new World();
    const red = idOf(w, 'Red');
    const g = w.model.root.addGroup(new Matrix4());
    rect(g.entities, 0);
    w.model.root.takeChanges();
    w.renderer.previewMaterialColor(red, '#20d040');
    w.history.run('Paint', (e) => e.updateGroup(g.id, { material: red }));
    // Painting the group changes the tree, not the colour of the material: the preview goes on.
    expect(nested(w).map(front)).toEqual([0x20d040]);
    w.renderer.setTheme({ ...LIGHT });
    expect(nested(w).map(front)).toEqual([0x20d040]);
    w.renderer.previewMaterialColor(red, null);
    expect(nested(w).map(front)).toEqual([parseInt(w.model.registry.materials.get(red)!.color.slice(1), 16)]);
  });
});
