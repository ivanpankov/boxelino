import { type BufferAttribute, type Material, Matrix4, Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import type { Texture } from '../src/core/Material';
import { addEdge } from '../src/core/ops/addEdge';
import { copyRegion } from '../src/core/ops/region';
import { DEFAULT_STYLE } from '../src/render/Style';
import { twoSidedUniforms } from '../src/render/twoSidedFaces';
import { P, World } from './helpers';

/** The small, quick-to-generate patterns keep these tests fast. */
const FABRIC: Texture = { pattern: 'fabric', width: 100, height: 100 };
const CARPET: Texture = { pattern: 'carpet', width: 300, height: 300 };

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
const addMaterial = (w: World, name: string, texture: Texture | undefined, opacity = 1): string => {
  let id = '';
  w.history.run('New Material', (e) => {
    id = e.addMaterial(name, '#ffffff', opacity).id;
    if (texture) e.updateMaterial(id, { texture: structuredClone(texture) });
  });
  return id;
};
const plainRed = (w: World) => [...w.model.registry.materials.values()].find((m) => m.name === 'Red')!.id;

/** The drawn face meshes of the root container (not the lines), by kind. */
function meshes(w: World): Mesh[] {
  return w.renderer.object.children[0]!.children.filter(
    (o) => o.userData.kind !== undefined && o.userData.kind !== 'backEdge' && o.userData.kind !== 'line',
  ) as Mesh[];
}
const kinds = (w: World) =>
  meshes(w)
    .map((m) => m.userData.kind as string)
    .sort();
const kind = (w: World, k: string) => meshes(w).find((m) => m.userData.kind === k);
const slotsOf = (mesh: Mesh, n = 0) => {
  const attribute = mesh.geometry.getAttribute('slots') as BufferAttribute | undefined;
  if (!attribute) return undefined;
  const i = mesh.geometry.index?.getX(n) ?? n;
  return [attribute.getX(i), attribute.getY(i), attribute.getZ(i), attribute.getW(i)];
};

describe('textured faces: meshes', () => {
  it('a model with no textures is drawn as before: no slots, no textured meshes', () => {
    const w = new World();
    const face = square(w);
    const red = plainRed(w);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, red, red));
    expect(kinds(w)).toEqual(['faces']);
    expect(kind(w, 'faces')!.geometry.getAttribute('slots')).toBeUndefined();
    const set = (kind(w, 'faces')!.material as Material).customProgramCacheKey();
    expect(set).toBe('boxelino-two-sided-faces');
  });

  it('a textured face gets the textured mesh with its slot, and the plain mesh is not used', () => {
    const w = new World();
    const face = square(w);
    const fabric = addMaterial(w, 'Fabric', FABRIC);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, fabric, undefined));
    expect(kinds(w)).toEqual(['texFaces']);
    const mesh = kind(w, 'texFaces')!;
    expect(slotsOf(mesh)).toEqual([1, 0, 0, 0]);
    // Each corner carries where the pattern lies: a floor takes (x, y).
    const coords = mesh.geometry.getAttribute('texCoord') as BufferAttribute;
    expect(coords.itemSize).toBe(3);
    expect(coords.count).toBe(4);
    expect(coords.getX(2)).toBeCloseTo(mesh.geometry.getAttribute('position').getX(2), 3);
    expect(coords.getY(2)).toBeCloseTo(mesh.geometry.getAttribute('position').getY(2), 3);
    expect(coords.getZ(2)).toBe(1);
    expect((mesh.material as Material).customProgramCacheKey()).toBe('boxelino-two-sided-faces-textured');
  });

  it('a face with its front textured and its back plain is drawn by one mesh', () => {
    const w = new World();
    const face = square(w);
    const fabric = addMaterial(w, 'Fabric', FABRIC);
    const red = plainRed(w);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, fabric, red));
    expect(kinds(w)).toEqual(['texFaces']);
    expect(slotsOf(kind(w, 'texFaces')!)).toEqual([1, 0, 0, 0]);
    // Both sides on one face, each with its own texture.
    const carpet = addMaterial(w, 'Carpet', CARPET);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, fabric, carpet));
    expect(kinds(w)).toEqual(['texFaces']);
    expect(slotsOf(kind(w, 'texFaces')!)).toEqual([1, 2, 0, 0]);
  });

  it('textured and plain faces of one chunk share one textured mesh', () => {
    const w = new World();
    const a = square(w);
    const b = square(w, 3000);
    const fabric = addMaterial(w, 'Fabric', FABRIC);
    const red = plainRed(w);
    w.history.run('Paint', (e) => {
      e.setFaceMaterials(e.faces.get(a.id)!, fabric, undefined);
      e.setFaceMaterials(e.faces.get(b.id)!, red, undefined);
    });
    expect(kinds(w)).toEqual(['texFaces']);
    const mesh = kind(w, 'texFaces')!;
    // The red face's vertices carry no slot.
    const ones = (mesh.geometry.getAttribute('slots') as BufferAttribute).array.filter((_, i) => i % 4 === 0 && _ > 0);
    expect(ones).toHaveLength(4);
  });

  it('a translucent textured side uses the translucent textured meshes', () => {
    const w = new World();
    const face = square(w);
    const glass = addMaterial(w, 'Frosted', FABRIC, 0.5);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, glass, undefined));
    // The back side is plain, so the opaque pass still draws it.
    expect(kinds(w)).toEqual(['faces', 'texFrontT']);
    expect(slotsOf(kind(w, 'texFrontT')!)).toEqual([1, 0, 0, 0]);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, undefined, glass));
    expect(kinds(w)).toEqual(['faces', 'texBackT']);
    expect(slotsOf(kind(w, 'texBackT')!)).toEqual([0, 1, 0, 0]);
    // A translucent plain colour keeps the plain translucent mesh.
    const tint = addMaterial(w, 'Tint', undefined, 0.5);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, tint, undefined));
    expect(kinds(w)).toEqual(['faces', 'frontT']);
  });

  it('Monochrome and Hidden Line draw no textures: plain routing, no slots', () => {
    const w = new World();
    const face = square(w);
    const fabric = addMaterial(w, 'Fabric', FABRIC);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, fabric, fabric));
    for (const style of [{ monochrome: true }, { hiddenLine: true }]) {
      w.renderer.setStyle({ ...DEFAULT_STYLE, ...style });
      expect(kinds(w)).toEqual(['faces']);
      expect(kind(w, 'faces')!.geometry.getAttribute('slots')).toBeUndefined();
    }
    w.renderer.setStyle({ ...DEFAULT_STYLE });
    expect(kinds(w)).toEqual(['texFaces']);
    // X-ray draws them, translucent.
    w.renderer.setStyle({ ...DEFAULT_STYLE, xray: true });
    expect(kinds(w)).toEqual(['texFaces']);
    expect((kind(w, 'texFaces')!.material as Material).transparent).toBe(true);
  });

  it('an image texture is drawn as a texture, and an image that is an address as a plain colour', () => {
    const w = new World();
    const face = square(w);
    const photo = addMaterial(w, 'Photo', { image: 'data:image/png;base64,AAAA', width: 100, height: 100 });
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, photo, photo));
    expect(kinds(w)).toEqual(['texFaces']);
    expect(kind(w, 'texFaces')!.geometry.getAttribute('slots')).toBeDefined();
  });

  it('an address in place of an image and an unknown pattern are drawn as plain colours', () => {
    const w = new World();
    const face = square(w);
    const photo = addMaterial(w, 'Photo', { image: 'https://example.com/a.png', width: 100, height: 100 });
    const unknown = addMaterial(w, 'Newer', { pattern: 'herringbone-oak', width: 100, height: 100 });
    for (const id of [photo, unknown]) {
      w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, id, id));
      expect(kinds(w)).toEqual(['faces']);
      expect(kind(w, 'faces')!.geometry.getAttribute('slots')).toBeUndefined();
    }
  });

  it('editing the size or the turn changes the library entry and not the face data', () => {
    const w = new World();
    const face = square(w);
    const fabric = addMaterial(w, 'Fabric', FABRIC);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, fabric, undefined));
    const table = () => [
      ...(
        (w.renderer as never as { textures: { uniforms: any } }).textures.uniforms.slotTable.value.image
          .data as Float32Array
      ).slice(4, 8),
    ];
    expect(table()).toEqual([0, 100, 100, 0]);
    w.history.run('Edit', (e) =>
      e.updateMaterial(fabric, { texture: { pattern: 'fabric', width: 250, height: 80, turned: true } }),
    );
    expect(table()).toEqual([0, 250, 80, 1]);
    expect(slotsOf(kind(w, 'texFaces')!)).toEqual([1, 0, 0, 0]);
    // Removing the texture puts the face back on the plain mesh.
    w.history.run('Edit', (e) => e.updateMaterial(fabric, { texture: undefined }));
    expect(kinds(w)).toEqual(['faces']);
    w.history.undo();
    expect(kinds(w)).toEqual(['texFaces']);
  });
});

describe('textured faces: groups, instances and previews', () => {
  const nestedMeshes = (w: World): Mesh[] => {
    const out: Mesh[] = [];
    w.renderer.object.children[1]!.traverse((o: Object3D) => {
      if (o instanceof Mesh && o.userData.kind !== 'line' && o.userData.kind !== 'backEdge') out.push(o);
    });
    return out;
  };

  it('two instances with different inherited textures get different sets over shared geometry', () => {
    const w = new World();
    const def = w.model.root.addDefinition('Part');
    rect(def.entities, 0);
    const a = w.model.root.addInstance(def.id, new Matrix4());
    const b = w.model.root.addInstance(def.id, new Matrix4().makeTranslation(3000, 0, 0));
    w.model.root.addInstance(def.id, new Matrix4().makeTranslation(6000, 0, 0));
    w.model.root.takeChanges();
    const fabric = addMaterial(w, 'Fabric', FABRIC);
    const carpet = addMaterial(w, 'Carpet', CARPET);
    w.history.run('Paint', (e) => {
      e.updateInstance(a.id, { material: fabric });
      e.updateInstance(b.id, { material: carpet });
    });
    const [ma, mb, mc] = nestedMeshes(w);
    expect(ma!.geometry).toBe(mb!.geometry);
    expect(mb!.geometry).toBe(mc!.geometry);
    const slot = (m: Mesh) =>
      (twoSidedUniforms(m.material as Material)!.plainSlot as { value: number } | undefined)?.value;
    expect(slot(ma!)).toBe(1);
    expect(slot(mb!)).toBe(2);
    expect(slot(mc!)).toBeUndefined(); // c is not painted: the plain face material
    // The geometry they share carries the placement for the painted ones.
    expect(ma!.geometry.getAttribute('texCoord')).toBeDefined();
    expect(ma!.material).not.toBe(mb!.material);
    expect((ma!.material as Material).customProgramCacheKey()).toBe('boxelino-two-sided-faces-textured');
    expect((mc!.material as Material).customProgramCacheKey()).toBe('boxelino-two-sided-faces');
    expect(b.material).toBe(carpet);
  });

  it("a painted group's texture shows on unpainted faces, and a face's own material keeps its own", () => {
    const w = new World();
    // The materials and the painted face are set up before anything is drawn, so the group's geometry is built once.
    const fabric = w.model.root.addMaterial('Fabric', '#ffffff').id;
    w.model.root.updateMaterial(fabric, { texture: structuredClone(FABRIC) });
    const carpet = w.model.root.addMaterial('Carpet', '#ffffff').id;
    w.model.root.updateMaterial(carpet, { texture: structuredClone(CARPET) });
    const group = w.model.root.addGroup(new Matrix4());
    rect(group.entities, 0);
    rect(group.entities, 3000);
    const [first] = [...group.entities.faces.values()];
    group.entities.setFaceMaterials(first!, carpet, undefined);
    w.model.root.takeChanges();
    w.history.run('Paint group', (e) => e.updateGroup(group.id, { material: fabric }));
    const meshes = nestedMeshes(w);
    // One chunk: the face with its own texture makes it the textured mesh, and the set carries the group's slot for the rest.
    expect(meshes.map((m) => m.userData.kind)).toEqual(['texFaces']);
    const mesh = meshes[0]!;
    expect((twoSidedUniforms(mesh.material as Material)!.plainSlot as { value: number }).value).toBe(2);
    expect(slotsOf(mesh, 0)).toEqual([1, 0, 0, 0]); // the carpet face (slots go in the order materials are first drawn)
    // The faces without a material of their own are placed too: every corner has its coordinates.
    const coords = mesh.geometry.getAttribute('texCoord') as BufferAttribute;
    expect(coords.count).toBe(8);
    expect(coords.getX(6)).toBeCloseTo(mesh.geometry.getAttribute('position').getX(6), 3);
    // A group with only plain faces keeps the plain mesh, drawn with the textured variant of the set.
    const only = new World();
    const g2 = only.model.root.addGroup(new Matrix4());
    rect(g2.entities, 0);
    const f2 = addMaterial(only, 'Fabric', FABRIC);
    only.history.run('Paint group', (e) => e.updateGroup(g2.id, { material: f2 }));
    const [m2] = nestedMeshes(only);
    expect(m2!.userData.kind).toBe('faces');
    expect(m2!.geometry.getAttribute('slots')).toBeUndefined();
    expect((m2!.material as Material).customProgramCacheKey()).toBe('boxelino-two-sided-faces-textured');
    // The group's texture is laid on its faces: the corners carry coordinates (u, v, hand), not zeros.
    const placed = m2!.geometry.getAttribute('texCoord') as BufferAttribute;
    expect(placed.count).toBe(4);
    expect(placed.getX(2)).toBeCloseTo(m2!.geometry.getAttribute('position').getX(2), 3);
    expect(placed.getZ(2)).toBe(1);
    // Removing the group's paint puts the plain set back.
    only.history.run('Unpaint', (e) => e.updateGroup(g2.id, { material: undefined }));
    expect((nestedMeshes(only)[0]!.material as Material).customProgramCacheKey()).toBe('boxelino-two-sided-faces');
  });

  it('a live preview part of a textured face is textured', () => {
    const w = new World('iso');
    const face = square(w);
    const fabric = addMaterial(w, 'Fabric', FABRIC);
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, fabric, fabric));
    w.renderer.preview.show({
      hiddenFaces: [face.id],
      parts: [
        {
          entities: copyRegion(w.model.root, [w.model.root.faces.get(face.id)!]),
          matrix: new Matrix4().makeTranslation(0, 0, 500),
        },
      ],
    });
    const drawn: Mesh[] = [];
    w.renderer.object.traverse((o) => {
      if (o instanceof Mesh && o.userData.kind === 'texFaces') drawn.push(o);
    });
    // The model's own face (hidden by flag) and the part's copy.
    expect(drawn.length).toBe(2);
    for (const mesh of drawn) expect(slotsOf(mesh)).toEqual([1, 1, 0, 0]);
  });
});
