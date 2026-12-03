import { type BufferAttribute, type Material, Matrix4, Mesh, type MeshLambertMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { parseColor } from '../src/core/Material';
import { addEdge } from '../src/core/ops/addEdge';
import { SIDE_FLAGS, twoSidedUniforms } from '../src/render/twoSidedFaces';
import { P, World } from './helpers';

function square(w: World, x = 0) {
  w.draw(P(x, 0), P(x + 1000, 0), P(x + 1000, 1000), P(x, 1000), P(x, 0));
  return w.faces.at(-1)!;
}

const materialId = (w: World, name: string) =>
  [...w.model.registry.materials.values()].find((m) => m.name === name)!.id;

/** The drawn meshes of the root container, by kind. */
function meshes(w: World): Mesh[] {
  // The dashed back edges share the edge geometry and are off by default; they are not a face layer.
  return w.renderer.object.children[0]!.children.filter(
    (o) => o.userData.kind !== undefined && o.userData.kind !== 'backEdge',
  ) as Mesh[];
}
const kinds = (w: World) =>
  meshes(w)
    .map((m) => m.userData.kind as string)
    .sort();
const kind = (w: World, k: string) => meshes(w).find((m) => m.userData.kind === k);

/** The `n`th vertex a mesh draws (through its index, when it has one). */
const vertexOf = (mesh: Mesh, n = 0) => mesh.geometry.index?.getX(n) ?? n;

/**
 * Colour (RGBA) of one side at the `n`th vertex a mesh draws: the double-sided `faces` mesh keeps
 * both sides' colours, a translucent mesh only its own side's.
 */
function sideColor(mesh: Mesh, side: 'front' | 'back', n = 0): number[] {
  const name = mesh.userData.kind === 'faces' ? (side === 'front' ? 'colorFront' : 'colorBack') : 'color';
  const c = mesh.geometry.getAttribute(name) as BufferAttribute;
  const i = vertexOf(mesh, n);
  return [c.getX(i), c.getY(i), c.getZ(i), c.getW(i)];
}

/** The double-sided mesh's flags (`SIDE_FLAGS`) at the `n`th vertex it draws. */
const flagsAt = (mesh: Mesh, n = 0) => (mesh.geometry.getAttribute('sides') as BufferAttribute).getX(vertexOf(mesh, n));

const hexOf = (material: Material, side: 'front' | 'back') =>
  twoSidedUniforms(material)![side === 'front' ? 'frontColor' : 'backColor'].value.getHex();

describe('face material colours', () => {
  it('a painted face shows the material on the front only', () => {
    const w = new World();
    const face = square(w);
    expect(kinds(w)).toEqual(['faces', 'line']);
    expect(flagsAt(kind(w, 'faces')!)).toBe(SIDE_FLAGS.frontPlain | SIDE_FLAGS.backPlain);
    const red = materialId(w, 'Red');
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, red, undefined));
    // Still one mesh for both sides: the front now takes its colour from the vertex colours.
    expect(kinds(w)).toEqual(['faces', 'line']);
    const faces = kind(w, 'faces')!;
    expect(flagsAt(faces)).toBe(SIDE_FLAGS.backPlain);
    const [r, g, b] = parseColor(w.model.registry.materials.get(red)!.color);
    expect(sideColor(faces, 'front')).toEqual([r, g, b, 1].map((v) => expect.closeTo(v, 5)));
    expect(sideColor(faces, 'back')).toEqual([1, 1, 1, 1]); // the back keeps its default
    expect((faces.material as MeshLambertMaterial).color.getHex()).toBe(0xffffff);
    expect(hexOf(faces.material as Material, 'front')).toBe(0xf3f1ec);
    expect(hexOf(faces.material as Material, 'back')).toBe(0xa9b6c8);
  });

  it('paint on the back shows from behind', () => {
    const w = new World();
    const face = square(w);
    const blue = materialId(w, 'Blue');
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, undefined, blue));
    expect(kinds(w)).toEqual(['faces', 'line']);
    const faces = kind(w, 'faces')!;
    expect(flagsAt(faces)).toBe(SIDE_FLAGS.frontPlain);
    const [r, g, b] = parseColor(w.model.registry.materials.get(blue)!.color);
    expect(sideColor(faces, 'back')).toEqual([r, g, b, 1].map((v) => expect.closeTo(v, 5)));
    expect(sideColor(faces, 'front')).toEqual([1, 1, 1, 1]);
  });

  it('hover and selection tint multiply the material colour and return to it, not to white', () => {
    const w = new World();
    const face = square(w);
    const green = materialId(w, 'Green');
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, green, green));
    const [r] = parseColor(w.model.registry.materials.get(green)!.color);
    const red = () => sideColor(kind(w, 'faces')!, 'front')[0]!;
    expect(red()).toBeCloseTo(r, 5);
    w.selection.set([], [face.id]);
    // Tinted, rounded to the nearest step of the 8-bit colour buffer.
    expect(Math.abs(red() - r * 0.58)).toBeLessThanOrEqual(0.5 / 255 + 1e-9);
    w.selection.clear();
    expect(red()).toBeCloseTo(r, 5);
    w.hover.set([], [face.id]);
    expect(red()).toBeLessThan(r + 1e-9);
    w.hover.clear();
    expect(red()).toBeCloseTo(r, 5);
  });

  it('translucent faces go into a separate mesh that draws after the opaque ones', () => {
    const w = new World();
    const a = square(w);
    const b = square(w, 2000);
    const glass = materialId(w, 'Glass');
    const wood = materialId(w, 'Wood');
    w.history.run('Paint', (e) => {
      e.setFaceMaterials(e.faces.get(a.id)!, glass, undefined);
      e.setFaceMaterials(e.faces.get(b.id)!, wood, undefined);
    });
    expect(kinds(w)).toEqual(['faces', 'frontT', 'line']);
    const t = kind(w, 'frontT')!;
    const faces = kind(w, 'faces')!;
    expect(t.renderOrder).toBeGreaterThan(faces.renderOrder);
    expect((t.material as MeshLambertMaterial).transparent).toBe(true);
    expect((t.material as MeshLambertMaterial).depthWrite).toBe(false);
    expect((faces.material as MeshLambertMaterial).transparent).toBe(false);
    expect(sideColor(t, 'front')[3]).toBeCloseTo(0.4, 5);
    // Both faces have an opaque side, so the double-sided mesh draws both: a's glass front is left
    // to the translucent mesh, its plain back is drawn here; b's wood front is drawn here.
    expect(faces.geometry.index).toBe(w.renderer.faceMeshes[0]!.geometry.index); // every triangle: the chunk's own index
    expect(flagsAt(faces, 0)).toBe(SIDE_FLAGS.frontElsewhere | SIDE_FLAGS.backPlain);
    expect(flagsAt(faces, 6)).toBe(SIDE_FLAGS.backPlain);
    expect(sideColor(faces, 'front', 6)[3]).toBe(1);
    // Picking still sees both faces: it uses its own geometry.
    expect(w.renderer.faceMeshes).toHaveLength(2);
    expect(new Set([...Array(4).keys()].map((i) => w.renderer.faceIdOfTriangle(i)))).toEqual(new Set([a.id, b.id]));
  });

  it('a face with an opaque front and a translucent back is in both meshes; one translucent on both sides is only in the translucent ones', () => {
    const w = new World();
    const a = square(w);
    const b = square(w, 2000);
    const glass = materialId(w, 'Glass');
    const wood = materialId(w, 'Wood');
    w.history.run('Paint', (e) => {
      e.setFaceMaterials(e.faces.get(a.id)!, wood, glass);
      e.setFaceMaterials(e.faces.get(b.id)!, glass, glass);
    });
    expect(kinds(w)).toEqual(['backT', 'faces', 'frontT', 'line']);
    const faces = kind(w, 'faces')!;
    expect(faces.geometry.index!.count).toBe(6); // face a only
    expect(flagsAt(faces)).toBe(SIDE_FLAGS.backElsewhere);
    expect(kind(w, 'backT')!.geometry.index).toBe(w.renderer.faceMeshes[0]!.geometry.index); // a's back and b's back: every triangle, the chunk's own index
    expect(kind(w, 'frontT')!.geometry.index!.count).toBe(6); // b's front
  });

  it('changing a material recolours every face that uses it, and undo restores it', () => {
    const w = new World();
    const face = square(w);
    const red = materialId(w, 'Red');
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, red, undefined));
    const before = sideColor(kind(w, 'faces')!, 'front');
    w.history.run('Edit Material', (e) => e.updateMaterial(red, { color: '#00ff00' }));
    expect(sideColor(kind(w, 'faces')!, 'front').slice(0, 3)).toEqual([0, 1, 0]);
    w.history.undo();
    expect(sideColor(kind(w, 'faces')!, 'front')).toEqual(before);
  });

  it('removing a material returns its faces to the default look', () => {
    const w = new World();
    const face = square(w);
    const red = materialId(w, 'Red');
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(face.id)!, red, red));
    w.history.run('Delete', (e) => e.removeMaterial(red));
    expect(kinds(w)).toEqual(['faces', 'line']);
    expect(flagsAt(kind(w, 'faces')!)).toBe(SIDE_FLAGS.frontPlain | SIDE_FLAGS.backPlain);
  });
});

describe('materials on groups and instances', () => {
  function rect(e: Entities, x0: number) {
    addEdge(e, P(x0, 0), P(x0 + 1000, 0));
    addEdge(e, P(x0 + 1000, 0), P(x0 + 1000, 1000));
    addEdge(e, P(x0 + 1000, 1000), P(x0, 1000));
    addEdge(e, P(x0, 1000), P(x0, 0));
  }
  const nestedFaces = (w: World) => {
    const out: Mesh[] = [];
    w.renderer.object.children[1]!.traverse((o) => {
      if (o instanceof Mesh && o.userData.kind === 'faces') out.push(o);
    });
    return out;
  };

  it("a group's material shows on its unpainted faces, and painted faces keep their own", () => {
    const w = new World();
    const group = w.model.root.addGroup(new Matrix4());
    rect(group.entities, 0);
    rect(group.entities, 3000);
    const red = materialId(w, 'Red');
    const blue = materialId(w, 'Blue');
    const [first] = [...group.entities.faces.values()];
    group.entities.setFaceMaterials(first!, blue, undefined);
    w.history.run('Paint group', (e) => e.updateGroup(group.id, { material: red }));
    const [faces] = nestedFaces(w);
    const material = faces!.material as Material;
    // Unpainted sides take the group's colour; the face painted blue keeps its own (white base, colour in the vertex colours).
    expect(`#${hexOf(material, 'front').toString(16).padStart(6, '0')}`).toBe(
      w.model.registry.materials.get(red)!.color,
    );
    expect((material as MeshLambertMaterial).color.getHex()).toBe(0xffffff);
    expect(flagsAt(faces!, 0) & SIDE_FLAGS.frontPlain).toBe(0); // the blue face
    expect(flagsAt(faces!, 6) & SIDE_FLAGS.frontPlain).toBe(SIDE_FLAGS.frontPlain);
    w.history.undo();
    expect(hexOf(nestedFaces(w)[0]!.material as Material, 'front')).toBe(0xf3f1ec);
  });

  it('instances of one component can be painted differently while sharing geometry', () => {
    const w = new World();
    const def = w.model.root.addDefinition('Part');
    rect(def.entities, 0);
    const a = w.model.root.addInstance(def.id, new Matrix4().makeTranslation(0, 0, 0));
    const b = w.model.root.addInstance(def.id, new Matrix4().makeTranslation(3000, 0, 0));
    w.model.root.takeChanges();
    const red = materialId(w, 'Red');
    w.history.run('Paint', (e) => e.updateInstance(a.id, { material: red }));
    const [ma, mb] = nestedFaces(w);
    expect(ma!.geometry).toBe(mb!.geometry);
    expect(hexOf(ma!.material as Material, 'front')).not.toBe(hexOf(mb!.material as Material, 'front'));
    expect(b.material).toBeUndefined();
  });

  it('a translucent group material makes unpainted faces translucent', () => {
    const w = new World();
    const group = w.model.root.addGroup(new Matrix4());
    rect(group.entities, 0);
    w.model.root.takeChanges();
    const glass = materialId(w, 'Glass');
    w.history.run('Paint group', (e) => e.updateGroup(group.id, { material: glass }));
    const m = nestedFaces(w)[0]!.material as MeshLambertMaterial;
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect(twoSidedUniforms(m)!.plainOpacity.value).toBeCloseTo(0.4, 5);
  });
});
