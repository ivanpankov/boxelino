import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { type Material, parseColor } from '../src/core/Material';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { makeGroup } from '../src/core/ops/group';
import { pushPull } from '../src/core/ops/pushPull';
import { reverseFace } from '../src/core/ops/reverseFace';
import { exportFiles } from '../src/io/exportModel';
import { textureInfo } from '../src/textures/catalogue';
import { analyzeMesh, buildMesh, visitsForModel, visitsForSelection, type ExportMesh } from '../src/io/meshExport';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

function rect(e: Entities, x0 = 0, y0 = 0, size = 1000): void {
  addEdge(e, P(x0, y0), P(x0 + size, y0));
  addEdge(e, P(x0 + size, y0), P(x0 + size, y0 + size));
  addEdge(e, P(x0 + size, y0 + size), P(x0, y0 + size));
  addEdge(e, P(x0, y0 + size), P(x0, y0));
}

/** A 1000 × 1000 × 700 box in `e`. */
function box(e: Entities, x0 = 0, y0 = 0): void {
  rect(e, x0, y0);
  const base = [...e.faces.values()].find((f) =>
    f.outer.every(
      (v) =>
        v.position.x >= x0 &&
        v.position.x <= x0 + 1000 &&
        v.position.y >= y0 &&
        v.position.y <= y0 + 1000 &&
        v.position.z === 0,
    ),
  )!;
  pushPull(e, base, 700);
}

const meshOf = (model: Model) => buildMesh(visitsForModel(model), model.registry.materials);

function bounds(mesh: ExportMesh) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, mesh.positions[i + k]!);
      max[k] = Math.max(max[k]!, mesh.positions[i + k]!);
    }
  }
  return { min, max };
}

/** Parses a binary STL: triangle count and enclosed volume. */
function parseStl(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  let volume = 0;
  const normalsOutward: boolean[] = [];
  const centre = new Vector3();
  const tris: Vector3[][] = [];
  for (let t = 0; t < count; t++) {
    const at = 84 + t * 50;
    const v = [0, 1, 2].map(
      (k) =>
        new Vector3(
          view.getFloat32(at + 12 + k * 12, true),
          view.getFloat32(at + 16 + k * 12, true),
          view.getFloat32(at + 20 + k * 12, true),
        ),
    );
    tris.push(v);
    volume += v[0]!.dot(v[1]!.clone().cross(v[2]!)) / 6;
    centre.add(v[0]!).add(v[1]!).add(v[2]!);
  }
  centre.divideScalar(count * 3);
  for (const v of tris) {
    const n = v[1]!.clone().sub(v[0]!).cross(v[2]!.clone().sub(v[0]!)).normalize();
    normalsOutward.push(n.dot(v[0]!.clone().sub(centre)) > 0);
  }
  return { count, volume, normalsOutward };
}

describe('meshExport', () => {
  it('exports a pushed box as 12 triangles with outward normals and the right bounds', () => {
    const model = new Model();
    box(model.root);
    expect(model.root.faces.size).toBe(6);
    const mesh = meshOf(model);
    expect(mesh.triangleCount).toBe(12);
    expect(bounds(mesh)).toEqual({ min: [0, 0, 0], max: [1000, 1000, 700] });
    const report = analyzeMesh(mesh);
    expect(report).toMatchObject({ closed: true, openEdges: 0, inconsistentEdges: 0, inverted: false });
    expect(report.volume).toBeCloseTo(1000 * 1000 * 700, 0);
  });

  it('flags an open box (a missing lid), a flipped face, and a box turned inside out', () => {
    const open = new Model();
    box(open.root);
    const top = [...open.root.faces.values()].find((f) => f.outer.every((v) => v.position.z === 700))!;
    open.root.removeFace(top);
    const report = analyzeMesh(meshOf(open));
    expect(report.closed).toBe(false);
    expect(report.openEdges).toBe(4);

    const flipped = new Model();
    box(flipped.root);
    reverseFace(flipped.root, [...flipped.root.faces.values()][0]!);
    const f = analyzeMesh(meshOf(flipped));
    expect(f.closed).toBe(false);
    expect(f.inconsistentEdges).toBeGreaterThan(0);

    const inside = new Model();
    box(inside.root);
    for (const face of inside.root.faces.values()) reverseFace(inside.root, face);
    const i = analyzeMesh(meshOf(inside));
    expect(i).toMatchObject({ closed: true, inverted: true });
    expect(i.volume).toBeLessThan(0);
  });

  it("applies a group's transform, including a mirror, and skips hidden groups", () => {
    const model = new Model();
    box(model.root);
    const group = makeGroup(model.root, model.root.edges.values(), model.root.faces.values())!;
    model.root.updateGroup(group.id, { transform: T(5000, 0, 0) });
    let mesh = meshOf(model);
    expect(bounds(mesh).min[0]).toBe(5000);
    expect(bounds(mesh).max[0]).toBe(6000);

    // Mirrored in x: still a closed, outward solid, not turned inside out.
    model.root.updateGroup(group.id, { transform: T(5000, 0, 0).multiply(new Matrix4().makeScale(-1, 1, 1)) });
    mesh = meshOf(model);
    expect(bounds(mesh).min[0]).toBe(4000);
    expect(analyzeMesh(mesh)).toMatchObject({ closed: true, inverted: false });

    model.root.updateGroup(group.id, { hidden: true });
    expect(meshOf(model).triangleCount).toBe(0);
  });

  it('exports instances of a component once per instance', () => {
    const model = new Model();
    box(model.root);
    const instance = makeComponent(model.root, model.root.edges.values(), model.root.faces.values())!;
    placeInstance(model.root, instance.definition, T(3000));
    const mesh = meshOf(model);
    expect(mesh.triangleCount).toBe(24);
    expect(bounds(mesh).max[0]).toBe(4000);
    expect(analyzeMesh(mesh).closed).toBe(true);
  });

  it('exports only the selection when asked', () => {
    const model = new Model();
    box(model.root, 0, 0);
    const a = makeGroup(model.root, model.root.edges.values(), model.root.faces.values())!;
    box(model.root, 5000, 0);
    const b = makeGroup(model.root, model.root.edges.values(), model.root.faces.values())!;
    expect(meshOf(model).triangleCount).toBe(24);
    const only = buildMesh(
      visitsForSelection(model, { faces: new Set(), groups: new Set([b.id]), instances: new Set() }),
      model.registry.materials,
    );
    expect(only.triangleCount).toBe(12);
    expect(bounds(only).min[0]).toBe(5000);
    expect(a.id).not.toBe(b.id);
    // A selected face on its own is a single face (two triangles).
    const loose = new Model();
    rect(loose.root);
    const face = [...loose.root.faces.values()][0]!;
    const one = buildMesh(
      visitsForSelection(loose, { faces: new Set([face.id]), groups: new Set(), instances: new Set() }),
      loose.registry.materials,
    );
    expect(one.triangleCount).toBe(2);
  });

  it('exports in the active context at its world position', () => {
    const model = new Model();
    const group = model.root.addGroup(T(2000, 0, 0));
    rect(group.entities);
    model.setContext([group.id]);
    const face = [...group.entities.faces.values()][0]!;
    const mesh = buildMesh(
      visitsForSelection(model, { faces: new Set([face.id]), groups: new Set(), instances: new Set() }),
      model.registry.materials,
    );
    expect(bounds(mesh).min[0]).toBe(2000);
  });
});

describe('STL', () => {
  it('writes binary STL that parses back to the same volume and outward normals', () => {
    const model = new Model();
    box(model.root);
    const [file] = exportFiles(meshOf(model), 'stl', 'box');
    expect(file!.name).toBe('box.stl');
    expect(file!.bytes.length).toBe(84 + 12 * 50);
    const parsed = parseStl(file!.bytes);
    expect(parsed.count).toBe(12);
    expect(parsed.volume).toBeCloseTo(1000 * 1000 * 700, 0);
    expect(parsed.normalsOutward.every(Boolean)).toBe(true);
  });

  it('keeps a hole: a face with a hole exports without covering it', () => {
    const model = new Model();
    rect(model.root, 0, 0, 2000);
    rect(model.root, 500, 500, 1000);
    const area = (mesh: ExportMesh) => {
      let sum = 0;
      for (let t = 0; t < mesh.triangleCount; t++) {
        const a = new Vector3().fromArray(mesh.positions, t * 9);
        const b = new Vector3().fromArray(mesh.positions, t * 9 + 3);
        const c = new Vector3().fromArray(mesh.positions, t * 9 + 6);
        sum += b.sub(a).cross(c.sub(a)).length() / 2;
      }
      return sum;
    };
    // The outer ring and the inner square are separate faces; together they tile the 2 × 2 m square.
    expect(area(meshOf(model))).toBeCloseTo(2000 * 2000, 0);
  });
});

describe('OBJ', () => {
  it('writes a model and a material library in metres, Y up, with shared vertices', () => {
    const model = new Model();
    box(model.root);
    const red = [...model.registry.materials.values()].find((m) => m.name === 'Red')!;
    const glass = [...model.registry.materials.values()].find((m) => m.name === 'Glass')!;
    const faces = [...model.root.faces.values()];
    model.root.setFaceMaterials(faces[0]!, red.id, undefined);
    model.root.setFaceMaterials(faces[1]!, glass.id, undefined);
    const [obj, mtl] = exportFiles(meshOf(model), 'obj', 'box');
    expect([obj!.name, mtl!.name]).toEqual(['box.obj', 'box.mtl']);
    const text = new TextDecoder().decode(obj!.bytes);
    expect(text).toContain('mtllib box.mtl');
    expect(text.match(/^v /gm)).toHaveLength(8);
    expect(text.match(/^f /gm)).toHaveLength(12);
    expect(text.match(/^usemtl /gm)).toHaveLength(3); // red, glass and the default
    // The 700 mm height is 0.7 m on the Y axis; the 1000 mm depth runs along -Z.
    const ys = [...text.matchAll(/^v \S+ (\S+) \S+$/gm)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeCloseTo(0.7, 5);
    const zs = [...text.matchAll(/^v \S+ \S+ (\S+)$/gm)].map((m) => Number(m[1]));
    expect(Math.min(...zs)).toBeCloseTo(-1, 5);
    const lib = new TextDecoder().decode(mtl!.bytes);
    expect(lib).toMatch(/newmtl Red\nKd 0\.7529/); // #c0392b
    expect(lib).toMatch(/newmtl Glass\n.*\nKs 0 0 0\nd 0\.4000/);
    expect(lib).toContain('newmtl Default');
  });
});

describe('GLB', () => {
  function parseGlb(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    expect(view.getUint32(4, true)).toBe(2);
    expect(view.getUint32(8, true)).toBe(bytes.length);
    const jsonLength = view.getUint32(12, true);
    expect(view.getUint32(16, true)).toBe(0x4e4f534a);
    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
    const binAt = 20 + jsonLength;
    expect(view.getUint32(binAt + 4, true)).toBe(0x004e4942);
    return { json, binLength: view.getUint32(binAt, true), view, binStart: binAt + 8 };
  }

  it('writes a valid GLB in metres, Y up, with one primitive per material and alpha for glass', () => {
    const model = new Model();
    box(model.root);
    const glass = [...model.registry.materials.values()].find((m) => m.name === 'Glass')!;
    model.root.setFaceMaterials([...model.root.faces.values()][0]!, glass.id, undefined);
    const [file] = exportFiles(meshOf(model), 'glb', 'box');
    expect(file!.bytes.length % 4).toBe(0);
    const { json, binLength } = parseGlb(file!.bytes);
    expect(json.asset.version).toBe('2.0');
    expect(json.meshes[0].primitives).toHaveLength(2);
    expect(json.materials.find((m: any) => m.name === 'Glass')).toMatchObject({ alphaMode: 'BLEND' });
    expect(json.materials.find((m: any) => m.name === 'Default').alphaMode).toBe('OPAQUE');
    expect(binLength).toBeGreaterThanOrEqual(json.buffers[0].byteLength);
    expect(json.buffers[0].byteLength).toBe(12 * 3 * 12 * 2); // 36 vertices × 12 bytes, positions and normals
    // Bounds of the whole mesh: x 0–1, y (up) 0–0.7, z −1–0.
    const mins = json.accessors.filter((a: any) => a.min).map((a: any) => a.min);
    const maxs = json.accessors.filter((a: any) => a.max).map((a: any) => a.max);
    expect(Math.min(...mins.map((m: number[]) => m[1]!))).toBeCloseTo(0, 6);
    expect(Math.max(...maxs.map((m: number[]) => m[1]!))).toBeCloseTo(0.7, 6);
    expect(Math.min(...mins.map((m: number[]) => m[2]!))).toBeCloseTo(-1, 6);
  });
});

describe('STL a slicer can read (automated stand-in for the manual check)', () => {
  it('a pushed box and a plate with a hole through it are closed, outward and the right size', () => {
    const solid = (build: (e: Entities) => void) => {
      const model = new Model();
      build(model.root);
      const [stl] = exportFiles(meshOf(model), 'stl', 'part');
      return { report: analyzeMesh(meshOf(model)), parsed: parseStl(stl!.bytes) };
    };

    const plain = solid((e) => box(e));
    expect(plain.report).toMatchObject({ closed: true, inverted: false });
    expect(plain.parsed.volume).toBeCloseTo(1000 * 1000 * 700, 0);

    // A 4 m plate, 0.5 m thick, with a 1 m square hole right through it.
    const holed = solid((e) => {
      rect(e, 0, 0, 4000);
      rect(e, 1500, 1500, 1000);
      const island = [...e.faces.values()].find(
        (f) => f.inner.length === 0 && f.outer.every((v) => v.position.x >= 1500 && v.position.x <= 2500),
      )!;
      const ring = [...e.faces.values()].find((f) => f.inner.length === 1)!;
      e.removeFace(island); // the hole is open, not floored
      pushPull(e, ring, 500);
    });
    expect(holed.report).toMatchObject({ closed: true, inverted: false, openEdges: 0, inconsistentEdges: 0 });
    expect(holed.parsed.volume).toBeCloseTo((4000 * 4000 - 1000 * 1000) * 500, 0);
  });
});

describe('textured materials', () => {
  /** A box whose every face has `texture` at the colour. */
  function texturedBox(texture: Material['texture'], color = '#ffffff', opacity = 1) {
    const model = new Model();
    box(model.root);
    const material = model.root.addMaterial('Wood', color, opacity);
    model.root.updateMaterial(material.id, { texture });
    for (const face of model.root.faces.values()) model.root.setFaceMaterials(face, material.id, undefined);
    return model;
  }
  const oak = { pattern: 'oak', width: 600, height: 600 };
  const only = (mesh: ExportMesh) => {
    expect(mesh.parts).toHaveLength(1);
    return mesh.parts[0]!.material;
  };

  it("exports an oak material at white as the catalogue's average colour", () => {
    const { color } = only(meshOf(texturedBox(oak)));
    const average = parseColor(textureInfo('oak')!.color);
    color.forEach((c, k) => expect(c).toBeCloseTo(average[k]!, 6));
  });

  it('exports a darker tint darker, and keeps the opacity', () => {
    const white = only(meshOf(texturedBox(oak)));
    const grey = only(meshOf(texturedBox(oak, '#808080', 0.5)));
    grey.color.forEach((c, k) => expect(c).toBeCloseTo(white.color[k]! * (0x80 / 255), 6));
    expect(grey.opacity).toBe(0.5);
  });

  it("exports an imported image as its average colour times the material's colour", () => {
    const reddish = { image: 'data:image/jpeg;base64,AAAA', width: 1000, height: 1000, average: '#a04030' };
    const white = only(meshOf(texturedBox(reddish)));
    const average = parseColor('#a04030');
    white.color.forEach((c, k) => expect(c).toBeCloseTo(average[k]!, 6));
    expect(white.color[0]).toBeGreaterThan(white.color[2]); // a reddish brown, not white
    const tinted = only(meshOf(texturedBox(reddish, '#808080', 0.5)));
    tinted.color.forEach((c, k) => expect(c).toBeCloseTo(average[k]! * (0x80 / 255), 6));
    expect(tinted.opacity).toBe(0.5);
  });

  it('exports an image with no average colour as the colour alone', () => {
    const { color } = only(
      meshOf(texturedBox({ image: 'data:image/jpeg;base64,AAAA', width: 500, height: 500 }, '#336699')),
    );
    const own = parseColor('#336699');
    color.forEach((c, k) => expect(c).toBeCloseTo(own[k]!, 6));
  });

  it('exports an image whose data is damaged as its average colour too, as it is only a number to export', () => {
    const { color } = only(
      meshOf(texturedBox({ image: 'not an image at all', width: 500, height: 500, average: '#ff0000' })),
    );
    expect(color[0]).toBeCloseTo(1, 6);
    expect(color[1]).toBeCloseTo(0, 6);
  });

  it('exports a texture this version does not have as the colour alone', () => {
    for (const texture of [{ ...oak, pattern: 'gone' }]) {
      const { color } = only(meshOf(texturedBox(texture as Material['texture'], '#336699')));
      const own = parseColor('#336699');
      color.forEach((c, k) => expect(c).toBeCloseTo(own[k]!, 6));
    }
  });

  it('writes the same colour in OBJ and GLB', () => {
    const mesh = meshOf(texturedBox(oak, '#ffffff'));
    const [r, g, b] = parseColor(textureInfo('oak')!.color);
    const [, mtl] = exportFiles(mesh, 'obj', 'floor');
    expect(new TextDecoder().decode(mtl!.bytes)).toContain(`Kd ${r!.toFixed(4)} ${g!.toFixed(4)} ${b!.toFixed(4)}`);
    const [glb] = exportFiles(mesh, 'glb', 'floor');
    const view = new DataView(glb!.bytes.buffer, glb!.bytes.byteOffset);
    const json = JSON.parse(new TextDecoder().decode(glb!.bytes.subarray(20, 20 + view.getUint32(12, true))));
    const factor = json.materials[0].pbrMetallicRoughness.baseColorFactor as number[];
    expect(factor[0]).toBeCloseTo(r!, 6);
    expect(factor[1]).toBeCloseTo(g!, 6);
    expect(factor[2]).toBeCloseTo(b!, 6);
    expect(factor[3]).toBe(1);
  });
});
