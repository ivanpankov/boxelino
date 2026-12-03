import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { History } from '../src/commands/History';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { pushPull } from '../src/core/ops/pushPull';
import { exportFiles } from '../src/io/exportModel';
import { readFbxContainer } from '../src/io/import/fbxContainer';
import { parse3ds } from '../src/io/import/parse3ds';
import { parseFbx } from '../src/io/import/parseFbx';
import { parseDxf } from '../src/io/import/parseDxf';
import { parseGltf } from '../src/io/import/parseGltf';
import { parseMtl, parseObj, mtlLibraryOf } from '../src/io/import/parseObj';
import { parseStl } from '../src/io/import/parseStl';
import { type PreparedMesh, applyImport, prepareImport } from '../src/io/import/prepare';
import { ImportError, type TriangleSoup, emptySoup } from '../src/io/import/soup';
import { IMPORT_FILTERS, IMPORT_FORMATS } from '../src/io/fileTypes';
import { analyzeMesh, buildMesh, visitsForModel } from '../src/io/meshExport';
import {
  asBytes,
  box3ds,
  boxPolygons,
  boxSoup,
  chunk3ds,
  dxfFace,
  dxfFaces,
  dxfFile,
  dxfMesh,
  dxfOther,
  dxfPair,
  dxfPolyface,
  dxfPolygonMesh,
  fbxAscii,
  fbxBinary,
  fbxDouble,
  fbxDoubles,
  fbxInt,
  fbxInts,
  fbxLong,
  fbxNode,
  fbxScene,
  fbxStr,
  plainFbx,
  threeDsFile,
} from './importFiles';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function box(e: Entities): void {
  addEdge(e, P(0, 0), P(1000, 0));
  addEdge(e, P(1000, 0), P(1000, 1000));
  addEdge(e, P(1000, 1000), P(0, 1000));
  addEdge(e, P(0, 1000), P(0, 0));
  pushPull(e, [...e.faces.values()][0]!, 700);
}

const meshOf = (model: Model) => buildMesh(visitsForModel(model), model.registry.materials);

/** Soup from raw triangles (each three points), CCW outward. */
function soupOf(...tris: Vector3[][]): TriangleSoup {
  const soup = emptySoup();
  for (const t of tris) {
    for (const p of t) {
      soup.triangles.push(soup.vertices.length / 3);
      soup.vertices.push(p.x, p.y, p.z);
    }
  }
  return soup;
}

async function prepared(soup: TriangleSoup): Promise<PreparedMesh> {
  const result = await prepareImport(soup, { yieldToPage: async () => {} });
  if (!result) throw new Error('cancelled');
  return result;
}

/** Imports into a fresh model and returns the new group's container. */
async function importInto(soup: TriangleSoup, model = new Model()) {
  const mesh = await prepared(soup);
  let group!: ReturnType<typeof applyImport>;
  new History(model).run('Import', (e) => {
    group = applyImport(e, mesh, 'imported');
  });
  return { model, group, mesh };
}

describe('import: a box through each format', () => {
  async function original() {
    const model = new Model();
    box(model.root);
    return model;
  }

  it('STL: a box comes in as a group with 6 faces and 12 edges', async () => {
    const model = await original();
    const [stl] = exportFiles(meshOf(model), 'stl', 'box');
    const { model: copy, group } = await importInto(parseStl(stl!.bytes));
    expect(copy.root.groups.size).toBe(1);
    expect(group.entities.faces.size).toBe(6);
    expect(group.entities.edges.size).toBe(12);
    expect(copy.root.faces.size).toBe(0); // it did not stick to the model
    expect([...group.entities.edges.values()].every((e) => e.visible)).toBe(true); // a box has no soft edges
    const back = analyzeMesh(meshOf(copy));
    expect(back).toMatchObject({ closed: true, inverted: false });
    expect(back.volume).toBeCloseTo(1000 * 1000 * 700, 0);
  });

  it('GLB: the box, its translucent material and its position survive', async () => {
    const model = await original();
    const glass = [...model.registry.materials.values()].find((m) => m.name === 'Glass')!;
    model.root.setFaceMaterials([...model.root.faces.values()][0]!, glass.id, undefined);
    const [glb] = exportFiles(meshOf(model), 'glb', 'box');
    const { model: copy, group } = await importInto(parseGltf(glb!.bytes));
    // The painted face keeps its own material; the other five are one default patch each.
    expect(group.entities.faces.size).toBe(6);
    const painted = [...group.entities.faces.values()].filter((f) => f.frontMaterial);
    expect(painted).toHaveLength(1);
    expect(copy.registry.materials.get(painted[0]!.frontMaterial!)).toMatchObject({ name: 'Glass', opacity: 0.4 });
    // Glass already exists in the palette, so it was reused, not duplicated.
    expect([...copy.registry.materials.values()].filter((m) => m.name === 'Glass')).toHaveLength(1);
    const back = analyzeMesh(meshOf(copy));
    expect(back.closed).toBe(true);
    expect(back.volume).toBeCloseTo(1000 * 1000 * 700, -1);
    const min = new Vector3(Infinity, Infinity, Infinity);
    const m = meshOf(copy);
    for (let i = 0; i < m.positions.length; i += 3) min.min(new Vector3().fromArray(m.positions, i));
    expect(min.toArray().map((v) => Math.round(v))).toEqual([0, 0, 0]); // the Y-up conversion was undone
  });

  it('OBJ with its material library: colours come back, and vertices are shared', async () => {
    const model = await original();
    const red = [...model.registry.materials.values()].find((m) => m.name === 'Red')!;
    model.root.setFaceMaterials([...model.root.faces.values()][1]!, red.id, undefined);
    const [obj, mtl] = exportFiles(meshOf(model), 'obj', 'box');
    const text = new TextDecoder().decode(obj!.bytes);
    expect(mtlLibraryOf(text)).toBe('box.mtl');
    const soup = parseObj(text, new TextDecoder().decode(mtl!.bytes));
    expect(soup.materials.map((m) => m.name).sort()).toEqual(['Default', 'Red']);
    const { model: copy, group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(6);
    expect([...group.entities.faces.values()].filter((f) => f.frontMaterial)).toHaveLength(1); // only the red face is painted: "Default" is no material
    expect(analyzeMesh(meshOf(copy))).toMatchObject({ closed: true });
  });
});

describe('import: flat faces and smooth edges', () => {
  function cylinder(sides: number, radius = 500, height = 1000): TriangleSoup {
    const ring = (z: number) =>
      Array.from({ length: sides }, (_, i) =>
        P(radius * Math.cos((i / sides) * Math.PI * 2), radius * Math.sin((i / sides) * Math.PI * 2), z),
      );
    const bottom = ring(0);
    const top = ring(height);
    const tris: Vector3[][] = [];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      tris.push([bottom[i]!, bottom[j]!, top[j]!], [bottom[i]!, top[j]!, top[i]!]); // outward side, CCW from outside
      tris.push([P(0, 0, height), top[i]!, top[j]!]); // top fan, CCW from above
      tris.push([P(0, 0, 0), bottom[j]!, bottom[i]!]); // bottom fan, CCW from below
    }
    return soupOf(...tris);
  }

  it('a triangulated cylinder comes in with soft side edges and two caps', async () => {
    const { group, mesh } = await importInto(cylinder(24));
    expect(mesh.stats.softEdges).toBe(24); // the 24 vertical edges between neighbouring sides (15° apart)
    const faces = [...group.entities.faces.values()];
    expect(faces).toHaveLength(24 + 2); // a flat face per side, one per cap
    const caps = faces.filter((f) => Math.abs(f.normal.z) > 0.99);
    expect(caps).toHaveLength(2);
    expect(caps.every((f) => f.outer.length === 24 + 0 || f.outer.length === 25)).toBe(true); // the rim, and perhaps the fan's centre
    const soft = [...group.entities.edges.values()].filter((e) => e.soft);
    expect(soft).toHaveLength(24);
    expect(soft.every((e) => Math.abs(e.start.position.z - e.end.position.z) > 900)).toBe(true); // they run along the sides
  });

  it('a plate with a square hole is one face with one hole', async () => {
    // A 4 × 4 plate with a 2 × 2 hole, as eight triangles (a frame of four quads).
    const o = [P(0, 0), P(4000, 0), P(4000, 4000), P(0, 4000)];
    const i = [P(1000, 1000), P(3000, 1000), P(3000, 3000), P(1000, 3000)];
    const tris: Vector3[][] = [];
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      tris.push([o[k]!, o[n]!, i[n]!], [o[k]!, i[n]!, i[k]!]);
    }
    const { group } = await importInto(soupOf(...tris));
    expect(group.entities.faces.size).toBe(1);
    const [face] = [...group.entities.faces.values()];
    expect(face!.outer).toHaveLength(4);
    expect(face!.inner).toHaveLength(1);
    expect(face!.normal.z).toBeCloseTo(1, 6);
    expect(group.entities.edges.size).toBe(8);
  });

  it('does not join triangles that have different materials, or a sharp fold', async () => {
    const soup = soupOf([P(0, 0), P(1000, 0), P(1000, 1000)], [P(0, 0), P(1000, 1000), P(0, 1000)]);
    soup.materials = [
      { name: 'A', color: '#ff0000', opacity: 1 },
      { name: 'B', color: '#0000ff', opacity: 1 },
    ];
    soup.triangleMaterial = [0, 1];
    expect((await prepared(soup)).faces).toHaveLength(2);
    soup.triangleMaterial = [0, 0];
    expect((await prepared(soup)).faces).toHaveLength(1);
    // A fold of 90° is a hard edge.
    const bent = soupOf([P(0, 0, 0), P(1000, 0, 0), P(0, 1000, 0)], [P(1000, 0, 0), P(1000, 0, 1000), P(0, 1000, 0)]);
    const result = await prepared(bent);
    expect(result.faces).toHaveLength(2);
    expect(result.edges.filter((e) => e.soft)).toHaveLength(0);
  });

  it('drops slivers and joins vertices that coincide', async () => {
    const soup = soupOf(
      [P(0, 0), P(1000, 0), P(0, 1000)],
      [P(0, 0), P(1000, 0), P(2000, 0)],
      [P(1000, 0.001), P(1000, 1000), P(0, 1000)],
    );
    const result = await prepared(soup);
    expect(result.stats.dropped).toBe(1);
    expect(result.vertices.length / 3).toBeLessThanOrEqual(4);
  });

  it('is one undo step, with its materials, and the imported group never sticks to the model', async () => {
    const model = new Model();
    const history = new History(model);
    addEdge(model.root, P(0, 500), P(1000, 500));
    model.root.takeChanges();
    const soup = soupOf([P(0, 0), P(1000, 0), P(1000, 1000)], [P(0, 0), P(1000, 1000), P(0, 1000)]);
    soup.materials = [{ name: 'Imported colour', color: '#123456', opacity: 1 }];
    soup.triangleMaterial = [0, 0];
    const mesh = await prepared(soup);
    const before = model.registry.materials.size;
    history.run('Import', (e) => void applyImport(e, mesh, 'part'));
    expect(model.root.groups.size).toBe(1);
    expect(model.root.faces.size).toBe(0); // the line across it did not split it
    expect(model.registry.materials.size).toBe(before + 1);
    history.undo();
    expect(model.root.groups.size).toBe(0);
    expect(model.registry.materials.size).toBe(before);
    history.redo();
    expect([...model.root.groups.values()][0]!.entities.faces.size).toBe(1);
  });
});

describe('import: steps, progress and cancel', () => {
  it('reports progress and lets the page run, and stops when cancelled', async () => {
    const tris: Vector3[][] = [];
    for (let i = 0; i < 30; i++) tris.push([P(i * 10, 0), P(i * 10 + 5, 0), P(i * 10, 5)]);
    const soup = soupOf(...tris);
    const messages: string[] = [];
    let pauses = 0;
    const ok = await prepareImport(soup, { progress: (m) => messages.push(m), yieldToPage: async () => void pauses++ });
    expect(ok).not.toBeNull();
    expect(messages).toContain('Joining vertices');
    expect(messages).toContain('Building faces');

    let polls = 0;
    const cancelled = await prepareImport(soup, { cancelled: () => ++polls >= 2, yieldToPage: async () => {} });
    expect(cancelled).toBeNull();
    expect(pauses).toBeGreaterThanOrEqual(0);

    // A big soup is processed in steps: the page is given a turn more than once.
    const big: Vector3[][] = [];
    for (let i = 0; i < 45_000; i++) big.push([P(i, 0), P(i + 0.5, 0), P(i, 0.5)]);
    let turns = 0;
    await prepareImport(soupOf(...big), { yieldToPage: async () => void turns++ });
    expect(turns).toBeGreaterThan(2);
  }, 30_000);
});

describe('import: formats and errors', () => {
  it('reads ASCII STL', () => {
    const text =
      'solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid x\n';
    const soup = parseStl(new TextEncoder().encode(text));
    expect(soup.triangles).toHaveLength(3);
    expect(soup.vertices).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  });

  it('reads OBJ polygons, negative indices and a missing library', () => {
    const text = '# quad\nv 0 0 0\nv 1 0 0\nv 1 0 -1\nv 0 0 -1\nf 1 2 3 4\nf -4 -3 -2\n';
    const soup = parseObj(text);
    expect(soup.triangles.length / 3).toBe(3); // the quad becomes two triangles
    // Metres, Y up: the point (1, 0, -1) is 1000 mm along x and 1000 mm along y.
    expect(soup.vertices.slice(6, 9)).toEqual([1000, 1000, 0]);
    expect(parseMtl('newmtl a b\nKd 1 0 0\nd 0.5\n').get('a b')).toEqual({
      name: 'a b',
      color: '#ff0000',
      opacity: 0.5,
    });
  });

  it('reads a glTF node hierarchy with a translation and rotation', () => {
    // One triangle in the XY plane of glTF space (Y up), moved 1 m along x by a parent node.
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const json = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ translation: [1, 0, 0], children: [1] }, { mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [
        {
          byteLength: 36,
          uri: `data:application/octet-stream;base64,${btoa(String.fromCharCode(...new Uint8Array(positions.buffer)))}`,
        },
      ],
    };
    const soup = parseGltf(new TextEncoder().encode(JSON.stringify(json)));
    // (1,0,0)+(0,0,0) → x 1000; the triangle's up direction (glTF y) becomes model z.
    expect(soup.vertices.slice(0, 3)).toEqual([1000, 0, 0]);
    expect(soup.vertices.slice(6, 9)).toEqual([1000, 0, 1000]);
  });

  it('rejects bad files with a message', () => {
    expect(() => parseStl(new Uint8Array(10))).toThrow(ImportError);
    expect(() => parseObj('v 0 0 0\nf 1 2 3\n')).toThrow(/vertex that does not exist/);
    expect(() => parseObj('v 0 0 0\n')).toThrow(/no faces/);
    expect(() => parseGltf(new TextEncoder().encode('{"asset":{"version":"2.0"}}'))).toThrow(/no triangle meshes/);
    expect(() => parseGltf(new TextEncoder().encode('nope'))).toThrow(/valid glTF/);
    expect(() => parseGltf(new TextEncoder().encode('{"buffers":[{"uri":"a.bin","byteLength":1}]}'))).toThrow(
      /separate buffer/,
    );
  });

  it('a transformed (mirrored) glTF node keeps faces outward', async () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const json = {
      asset: { version: '2.0' },
      nodes: [{ mesh: 0, scale: [-1, 1, 1] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [
        {
          byteLength: 36,
          uri: `data:application/octet-stream;base64,${btoa(String.fromCharCode(...new Uint8Array(positions.buffer)))}`,
        },
      ],
    };
    const soup = parseGltf(new TextEncoder().encode(JSON.stringify(json)));
    const result = await prepared(soup);
    // Unmirrored, this triangle faces +glTF z, which is −y in the model; mirroring in x must not flip it to the back.
    expect(result.faces[0]!.normal[1]).toBeCloseTo(-1, 6);
    expect(new Matrix4().determinant()).toBe(1);
  });
});

describe('import: formats list and DWG', () => {
  it('names the formats it can read when it cannot read a file, and explains DWG', async () => {
    const { parseForImport } = await import('../src/io/importModel');
    const names = IMPORT_FORMATS.map((f) => f.name);
    expect(names).toEqual(['GLB', 'glTF', 'OBJ', 'STL', 'DXF', '3DS', 'FBX']);
    let message = '';
    try {
      parseForImport('model.skp', new Uint8Array(4));
    } catch (error) {
      message = (error as Error).message;
    }
    for (const name of names) expect(message).toContain(name); // built from the one list the dialog uses
    expect(() => parseForImport('plan.dwg', new Uint8Array(4))).toThrow(
      /DWG.*closed format.*export the drawing as DXF|DXF from the program/,
    );
    expect(() => parseForImport('PLAN.DWG', new Uint8Array(4))).toThrow(ImportError);
  });

  it('offers the 3D models first and DWG as a second filter, so a DWG can be chosen and explained', () => {
    expect(IMPORT_FILTERS).toHaveLength(2);
    const [models, dwg] = IMPORT_FILTERS;
    expect(models!.description).toContain('DXF');
    expect(models!.extensions).toEqual(['.glb', '.gltf', '.obj', '.stl', '.dxf', '.3ds', '.fbx']);
    expect(models!.extensions).toEqual(IMPORT_FORMATS.flatMap((f) => f.extensions));
    expect(models!.extensions).not.toContain('.dwg');
    expect(dwg!.extensions).toEqual(['.dwg']);
    expect(dwg!.description).toMatch(/export as DXF/);
  });
});

describe('import: DXF', () => {
  const quad = [P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000)];
  const extent = (soup: TriangleSoup) => {
    const v = soup.vertices;
    return { max: Math.max(...v), min: Math.min(...v) };
  };

  it('the test writer matches a hand-written DXF', () => {
    const expected =
      '  0\n3DFACE\n  8\n0\n' +
      ' 10\n0\n 20\n0\n 30\n0\n' +
      ' 11\n1000\n 21\n0\n 31\n0\n' +
      ' 12\n0\n 22\n1000\n 32\n0\n' +
      ' 13\n0\n 23\n1000\n 33\n0\n';
    expect(dxfFace([P(0, 0), P(1000, 0), P(0, 1000)])).toBe(expected);
  });

  it('metres: a 1 m square 3D face comes in as one flat face 1 m by 1 m', async () => {
    const soup = parseDxf(asBytes(dxfFile(dxfFace(quad, 6), { units: 6 })));
    expect(soup.vertices.slice(3, 6)).toEqual([1000, 0, 0]);
    const { group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(1);
    expect(group.entities.edges.size).toBe(4);
    expect(extent(soup)).toEqual({ min: 0, max: 1000 });
  });

  it('no units given (or 0, unitless): the numbers are millimetres, so 1000 is 1 m', () => {
    for (const options of [{}, { units: 0 }]) {
      const soup = parseDxf(asBytes(dxfFile(dxfFace(quad), options)));
      expect(extent(soup)).toEqual({ min: 0, max: 1000 });
    }
  });

  it('inches: a face 10 units long is 0.254 m long', () => {
    const soup = parseDxf(asBytes(dxfFile(dxfFace([P(0, 0), P(254, 0), P(0, 254)], 1), { units: 1 })));
    expect(soup.vertices.slice(3, 6)[0]).toBeCloseTo(254, 9);
    // The file really holds 10: the writer divided by 25.4.
    expect(dxfFace([P(0, 0), P(254, 0), P(0, 254)], 1)).toContain(' 11\n10\n');
  });

  it('reads CRLF lines and a Windows-1252 file', () => {
    const text = dxfFile(dxfFace(quad)).replace(/\n/g, '\r\n');
    expect(parseDxf(asBytes(text)).triangles).toHaveLength(6);
    const latin = dxfFile(
      dxfPair(0, '3DFACE') +
        dxfPair(8, 'Calque \u00e9') +
        dxfFace(quad).slice(dxfPair(0, '3DFACE').length + dxfPair(8, '0').length),
    );
    const bytes = Uint8Array.from([...latin].map((c) => c.charCodeAt(0))); // each character one byte: 0xE9 is not valid UTF-8
    expect(parseDxf(bytes).triangles).toHaveLength(6);
  });

  it('triangle and quad: the quad is one face with 4 edges and the other one face with 3', async () => {
    const away = (p: Vector3) => p.clone().add(P(5000, 0));
    const soup = parseDxf(asBytes(dxfFile(dxfFace(quad) + dxfFace([P(0, 0), P(1000, 0), P(0, 1000)].map(away)))));
    expect(soup.triangles.length / 3).toBe(3); // the quad is two triangles, the other one
    const { group } = await importInto(soup);
    expect([...group.entities.faces.values()].map((f) => f.outer.length).sort()).toEqual([3, 4]);
    expect(group.entities.edges.size).toBe(7);
  });

  it('3D faces: a box written as twelve 3D faces comes in closed with 6 faces and 12 edges', async () => {
    const soup = parseDxf(asBytes(dxfFile(dxfFaces(boxSoup(), 5), { units: 5 })));
    expect(soup.triangles.length / 3).toBe(12);
    const { model, group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(6);
    expect(group.entities.edges.size).toBe(12);
    const back = analyzeMesh(meshOf(model));
    expect(back).toMatchObject({ closed: true, inverted: false });
    expect(back.volume).toBeCloseTo(1e9, 0);
  });

  it('polyface mesh: a box comes in closed with 6 faces and 12 edges, and the right volume', async () => {
    const soup = parseDxf(asBytes(dxfFile(dxfPolyface(boxSoup(), 6), { units: 6 })));
    expect(soup.triangles.length / 3).toBe(12);
    const { model, group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(6);
    expect(group.entities.edges.size).toBe(12);
    const back = analyzeMesh(meshOf(model));
    expect(back).toMatchObject({ closed: true, inverted: false });
    expect(back.volume).toBeCloseTo(1e9, 0);
  });

  it('polyface mesh: a negative index (an invisible edge) and a three-corner record read as faces', () => {
    const text =
      dxfPair(0, 'POLYLINE') +
      dxfPair(70, 64) +
      dxfPair(71, 3) +
      dxfPair(72, 1) +
      [P(0, 0), P(1000, 0), P(0, 1000)]
        .map((p) => dxfPair(0, 'VERTEX') + dxfPair(10, p.x) + dxfPair(20, p.y) + dxfPair(30, 0) + dxfPair(70, 192))
        .join('') +
      dxfPair(0, 'VERTEX') +
      dxfPair(70, 128) +
      dxfPair(71, 1) +
      dxfPair(72, -2) +
      dxfPair(73, 3) +
      dxfPair(0, 'SEQEND');
    expect(parseDxf(asBytes(dxfFile(text)))).toMatchObject({ triangles: [0, 1, 2] });
  });

  it('polygon mesh: a 3 by 3 flat grid comes in as one flat face 2 m by 2 m', async () => {
    const grid = [0, 1, 2].map((i) => [0, 1, 2].map((j) => P(i * 1000, j * 1000)));
    const soup = parseDxf(asBytes(dxfFile(dxfPolygonMesh(grid))));
    expect(soup.triangles.length / 3).toBe(8); // 4 quads
    const { group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(1);
    expect(extent(soup)).toEqual({ min: 0, max: 2000 });
  });

  it('polygon mesh: closed in the first direction it wraps round', () => {
    const ring = [0, 1, 2, 3].map((i) =>
      [0, 1].map((j) => P(Math.cos((i * Math.PI) / 2) * 500, Math.sin((i * Math.PI) / 2) * 500, j * 1000)),
    );
    const open = parseDxf(asBytes(dxfFile(dxfPolygonMesh(ring))));
    const closed = parseDxf(asBytes(dxfFile(dxfPolygonMesh(ring, { closedM: true }))));
    expect(open.triangles.length / 3).toBe(6); // 3 quads
    expect(closed.triangles.length / 3).toBe(8); // and the one that closes the ring
  });

  it('mesh entity: a box comes in closed with 6 faces and 12 edges', async () => {
    const soup = parseDxf(asBytes(dxfFile(dxfMesh(boxSoup(), { units: 6 }), { units: 6 })));
    const { model, group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(6);
    expect(group.entities.edges.size).toBe(12);
    expect(analyzeMesh(meshOf(model))).toMatchObject({ closed: true });
  });

  it('mesh entity: the mesh is taken as stored, whatever its smoothing level', () => {
    const level0 = parseDxf(asBytes(dxfFile(dxfMesh(boxSoup(), { level: 0 }))));
    const level2 = parseDxf(asBytes(dxfFile(dxfMesh(boxSoup(), { level: 2 }))));
    expect(level2.triangles.length / 3).toBe(12);
    expect(level2.vertices).toEqual(level0.vertices);
  });

  it('ignores lines, arcs and block references, and block definitions', () => {
    const blocks =
      dxfPair(0, 'SECTION') +
      dxfPair(2, 'BLOCKS') +
      dxfPair(0, 'BLOCK') +
      dxfPair(2, 'B') +
      dxfFace(quad) +
      dxfPair(0, 'ENDBLK') +
      dxfPair(0, 'ENDSEC');
    const text = dxfFile(
      dxfOther('LINE', 3) + dxfOther('ARC') + dxfOther('INSERT') + dxfFace([P(0, 0), P(1000, 0), P(0, 1000)]),
    ).replace(dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES'), blocks + dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES'));
    expect(parseDxf(asBytes(text)).triangles).toHaveLength(3); // only the 3D face of the drawing, not the one in the block
  });

  it('a polyline that is not a mesh is ignored with its vertices', () => {
    const flat = dxfPair(0, 'POLYLINE') + dxfPair(70, 1) + dxfPair(0, 'VERTEX') + dxfPair(10, 0) + dxfPair(0, 'SEQEND');
    expect(parseDxf(asBytes(dxfFile(flat + dxfFace(quad)))).triangles).toHaveLength(6);
    expect(() => parseDxf(asBytes(dxfFile(flat)))).toThrow(/1 polyline\./);
  });

  it('nothing to import: the message says there are no 3D faces and what the file holds', () => {
    const text = dxfFile(dxfOther('LINE', 412) + dxfOther('ARC', 3));
    expect(() => parseDxf(asBytes(text))).toThrow(/no 3D faces or meshes/);
    expect(() => parseDxf(asBytes(text))).toThrow(/It holds 412 lines and 3 arcs\./);
    expect(() => parseDxf(asBytes(dxfFile(dxfOther('LINE', 1) + dxfOther('ARC', 2) + dxfOther('CIRCLE', 3))))).toThrow(
      /3 circles, 2 arcs and 1 line\./,
    );
    expect(() => parseDxf(asBytes(dxfFile('')))).toThrow(/holds no drawing entities/);
  });

  it('a binary DXF gets a message asking for an ASCII one', () => {
    const binary = Uint8Array.from([...'AutoCAD Binary DXF\r\n'].map((c) => c.charCodeAt(0)).concat([0x1a, 0, 0, 0]));
    expect(() => parseDxf(binary)).toThrow(/binary DXF.*ASCII DXF/);
  });

  it('rejects bad files with a message, quickly', () => {
    const cases: [string, RegExp][] = [
      ['hello\nworld\n', /not a DXF file/],
      [dxfPair(0, 'SECTION') + '  2\n', /cut short/],
      [dxfFile(dxfPair(0, '3DFACE') + dxfPair(10, 'abc') + dxfPair(20, 0) + dxfPair(30, 0)), /not a number/],
      [
        dxfFile(dxfPair(0, 'MESH') + dxfPair(92, 4_000_000_000) + dxfPair(10, 0) + dxfPair(20, 0) + dxfPair(30, 0)),
        /claims more data/,
      ],
      [
        dxfFile(
          dxfPair(0, '3DFACE') +
            dxfPair(10, 0) +
            dxfPair(20, 0) +
            dxfPair(30, 0) +
            dxfPair(11, 1) +
            dxfPair(21, 0) +
            dxfPair(31, 0),
        ),
        /fewer than three corners/,
      ],
      [
        dxfFile(
          dxfPair(0, 'POLYLINE') +
            dxfPair(70, 64) +
            dxfPair(0, 'VERTEX') +
            dxfPair(70, 192) +
            dxfPair(0, 'VERTEX') +
            dxfPair(70, 128) +
            dxfPair(71, 1) +
            dxfPair(72, 2) +
            dxfPair(73, 9) +
            dxfPair(0, 'SEQEND'),
        ),
        /refers to a vertex that does not exist/,
      ],
      [
        dxfFile(
          dxfPolygonMesh([
            [P(0, 0), P(1, 0)],
            [P(0, 1), P(1, 1)],
          ]).replace(dxfPair(71, 2), dxfPair(71, 3)),
        ),
        /does not match its size/,
      ],
      [
        dxfFile(
          dxfPair(0, 'MESH') +
            dxfPair(92, 1) +
            dxfPair(10, 0) +
            dxfPair(20, 0) +
            dxfPair(30, 0) +
            dxfPair(93, 4) +
            dxfPair(90, 3) +
            dxfPair(90, 0) +
            dxfPair(90, 1) +
            dxfPair(90, 7),
        ),
        /does not exist/,
      ],
    ];
    for (const [text, message] of cases) {
      const start = performance.now();
      expect(() => parseDxf(asBytes(text))).toThrow(message);
      expect(() => parseDxf(asBytes(text))).toThrow(ImportError);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });
});

describe('import: 3DS', () => {
  const red = { name: 'Red', diffuse: { id: 0x11 as const, rgb: [255, 0, 0] as [number, number, number] } };

  it('the test writer makes chunks with the ids and lengths of the format', () => {
    const bytes = threeDsFile([box3ds('Box')]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint16(0, true)).toBe(0x4d4d);
    expect(view.getUint32(2, true)).toBe(bytes.length); // the main chunk spans the file
    expect(view.getUint16(6, true)).toBe(0x0002); // then the version chunk, 6 + 4 bytes long
    expect(view.getUint32(8, true)).toBe(10);
    expect(view.getUint16(16, true)).toBe(0x3d3d); // the editor chunk follows it
    expect(chunk3ds(0x1234, [1, 2, 3])).toEqual([0x34, 0x12, 9, 0, 0, 0, 1, 2, 3]);
  });

  it('a box 100 units wide with a red material is a closed 1 m box with 6 faces, 12 edges and a red colour', async () => {
    const soup = parse3ds(threeDsFile([box3ds('Box', new Vector3(), 'Red')], [red]));
    expect(soup.triangles.length / 3).toBe(12);
    expect(soup.materials).toEqual([{ name: 'Red', color: '#ff0000', opacity: 1 }]);
    const { model, group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(6);
    expect(group.entities.edges.size).toBe(12);
    const back = analyzeMesh(meshOf(model));
    expect(back).toMatchObject({ closed: true, inverted: false });
    expect(back.volume).toBeCloseTo(1e9, 0);
    // The palette has its own Red (a different colour), so the file's red is a second material, by colour.
    const material = [...model.registry.materials.values()].find((m) => m.name === 'Red' && m.color === '#ff0000')!;
    expect(material).toBeDefined();
    expect([...group.entities.faces.values()].every((f) => f.frontMaterial === material.id)).toBe(true);
  });

  it('one unit is one centimetre: a vertex at 42 is 420 mm (a real file, a washbasin 42 units wide, is in centimetres)', () => {
    const soup = parse3ds(
      threeDsFile([{ name: 'Basin', vertices: [0, 0, 0, 42, 0, 0, 0, 27.5, 0], triangles: [0, 1, 2] }]),
    );
    expect(soup.vertices).toEqual([0, 0, 0, 420, 0, 0, 0, 275, 0]);
  });

  it('two mesh objects come in, in one group, each where the file puts it', async () => {
    const soup = parse3ds(threeDsFile([box3ds('A'), box3ds('B', new Vector3(300, 0, 0))]));
    expect(soup.triangles.length / 3).toBe(24);
    const { group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(12);
    const xs = [...group.entities.vertices.values()].map((v) => v.position.x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 4000]);
  });

  it('a file that ends in the middle of its data gives a message', () => {
    const bytes = threeDsFile([box3ds('Box')]);
    expect(() => parse3ds(bytes.slice(0, bytes.length >> 1))).toThrow(/cut short/);
    expect(() => parse3ds(bytes.slice(0, 4))).toThrow(/not a 3DS file/);
  });

  it('reads each of the four diffuse colour chunks', () => {
    const colours: [0x10 | 0x11 | 0x12 | 0x13, [number, number, number], string][] = [
      [0x10, [1, 0, 0], '#ff0000'],
      [0x11, [0, 255, 0], '#00ff00'],
      [0x12, [0, 0, 1], '#0000ff'],
      [0x13, [255, 255, 0], '#ffff00'],
    ];
    for (const [id, rgb, hex] of colours) {
      const soup = parse3ds(threeDsFile([box3ds('Box', new Vector3(), 'M')], [{ name: 'M', diffuse: { id, rgb } }]));
      expect(soup.materials[0]!.color).toBe(hex);
    }
  });

  it('reads transparency as a percentage, in both chunk kinds', () => {
    for (const [id, percent, opacity] of [
      [0x30, 40, 0.6],
      [0x31, 25, 0.75],
    ] as const) {
      const soup = parse3ds(
        threeDsFile([box3ds('Box', new Vector3(), 'M')], [{ name: 'M', transparency: { id, percent } }]),
      );
      expect(soup.materials[0]!.opacity).toBeCloseTo(opacity, 6);
    }
  });

  it('leaves out a material no face group names, and a group that names a material the file lacks has none', () => {
    const unused = parse3ds(threeDsFile([box3ds('Box')], [red]));
    expect(unused.materials).toEqual([]);
    expect(unused.triangleMaterial).toEqual([]);
    const object = box3ds('Box');
    object.groups = [
      { material: 'Red', faces: [0, 1, 2, 3, 4, 5] },
      { material: 'Ghost', faces: [6, 7, 8, 9, 10, 11] },
    ];
    const partly = parse3ds(threeDsFile([object], [red]));
    expect(partly.materials).toHaveLength(1);
    expect(partly.triangleMaterial).toEqual([0, 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, -1]);
  });

  it('rejects bad files with a message, quickly', () => {
    const good = threeDsFile([box3ds('Box')]);
    const patched = (at: number, bytes: number[]) => {
      const copy = good.slice();
      copy.set(bytes, at);
      return copy;
    };
    const cases: [Uint8Array, RegExp][] = [
      [patched(16 + 2, [3, 0, 0, 0]), /length that does not fit/], // the editor chunk claims 3 bytes
      [patched(16 + 2, [255, 255, 255, 127]), /length that does not fit/], // and a child reaching beyond its parent
      [Uint8Array.from([0x34, 0x12, 6, 0, 0, 0]), /not a 3DS file/],
      [
        threeDsFile([{ name: 'Bad', vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 1, 7] }]),
        /refers to a vertex that does not exist/,
      ],
      [threeDsFile([{ name: 'Empty', vertices: [], triangles: [] }]), /no triangles/],
    ];
    for (const [bytes, message] of cases) {
      const start = performance.now();
      expect(() => parse3ds(bytes)).toThrow(message);
      expect(() => parse3ds(bytes)).toThrow(ImportError);
      expect(performance.now() - start).toBeLessThan(1000);
    }
    // A vertex list that claims more vertices than its chunk holds.
    const lying = threeDsFile([box3ds('Box')]);
    const at = lying.findIndex((_, i) => lying[i] === 0x10 && lying[i + 1] === 0x41); // the 0x4110 vertex chunk
    lying.set([255, 255], at + 6);
    expect(() => parse3ds(lying)).toThrow(/vertex list that is longer than its data/);
  });
});

describe('import: FBX containers', () => {
  const tree = [
    fbxNode('FBXHeaderExtension', [], [fbxNode('FBXVersion', [fbxInt(7400)])]),
    fbxNode(
      'Objects',
      [],
      [
        fbxNode(
          'Geometry',
          [fbxLong(1), fbxStr('Geometry::Cube'), fbxStr('Mesh')],
          [
            fbxNode('Vertices', [fbxDoubles([0, 0.5, 1.25, 1, 0, 0])]),
            fbxNode('PolygonVertexIndex', [fbxInts([0, 1, -3])]),
            fbxNode(
              'Properties70',
              [],
              [fbxNode('P', [fbxStr('UpAxis'), fbxStr('int'), fbxStr('Integer'), fbxStr(''), fbxInt(1)])],
            ),
          ],
        ),
      ],
    ),
    fbxNode('Connections', [], [fbxNode('C', [fbxStr('OO'), fbxLong(1), fbxLong(0)])]),
  ];
  const read = (bytes: Uint8Array) => readFbxContainer(bytes);

  it('a binary and an ASCII file of the same tree read as the same tree', () => {
    const binary = read(fbxBinary(tree));
    const ascii = read(asBytes(fbxAscii(tree)));
    expect(binary.version).toBe(7400);
    expect(ascii.version).toBe(7400);
    expect(plainFbx(binary.nodes)).toEqual(plainFbx(ascii.nodes));
    // And what it holds is what was written: the object's name as `Class::Name`, and the arrays.
    const geometry = binary.nodes[1]!.children[0]!;
    expect(geometry.props).toEqual([1, 'Geometry::Cube', 'Mesh']);
    expect(Array.from(geometry.children[0]!.props[0] as Float64Array)).toEqual([0, 0.5, 1.25, 1, 0, 0]);
    expect(Array.from(geometry.children[1]!.props[0] as Int32Array)).toEqual([0, 1, -3]);
  });

  it('a compressed array and a raw one read as the same numbers', () => {
    const numbers = Array.from({ length: 300 }, (_, i) => i * 0.25);
    const indices = Array.from({ length: 300 }, (_, i) => (i % 3 === 2 ? -(i + 1) : i));
    const make = (zlib: boolean) => [fbxNode('A', [fbxDoubles(numbers, zlib)]), fbxNode('B', [fbxInts(indices, zlib)])];
    const raw = read(fbxBinary(make(false)));
    const packed = read(fbxBinary(make(true)));
    expect(plainFbx(packed.nodes)).toEqual(plainFbx(raw.nodes));
    expect(Array.from(packed.nodes[0]!.props[0] as Float64Array)).toEqual(numbers);
    expect(Array.from(packed.nodes[1]!.props[0] as Int32Array)).toEqual(indices);
    expect(fbxBinary(make(true)).length).toBeLessThan(fbxBinary(make(false)).length); // it really is smaller
  });

  it('a file of version 7500, with 64-bit offsets, reads the same', () => {
    const wide = read(fbxBinary(tree, 7500));
    expect(wide.version).toBe(7500);
    expect(plainFbx(wide.nodes)).toEqual(plainFbx(read(fbxBinary(tree, 7400)).nodes));
  });

  it('reads every kind of property', () => {
    const nodes = read(
      fbxBinary([
        fbxNode('Scalars', [
          { t: 'Y', v: -300 },
          { t: 'C', v: 1 },
          fbxInt(-5),
          { t: 'F', v: 0.5 },
          fbxDouble(2.75),
          fbxLong(2 ** 40),
          fbxStr('text'),
          { t: 'R', v: [1, 2, 3] },
        ]),
        fbxNode('Arrays', [{ t: 'f', v: [0.5, 1.5] }]),
        fbxNode('Longs', [{ t: 'l', v: [7, 2 ** 40] }]),
        fbxNode('Bytes', [{ t: 'b', v: [1, 0, 1] }]),
      ]),
    ).nodes;
    expect(plainFbx(nodes)).toEqual([
      { name: 'Scalars', props: [-300, 1, -5, 0.5, 2.75, 2 ** 40, 'text', [1, 2, 3]], children: [] },
      { name: 'Arrays', props: [[0.5, 1.5]], children: [] },
      { name: 'Longs', props: [[7, 2 ** 40]], children: [] },
      { name: 'Bytes', props: [[1, 0, 1]], children: [] },
    ]);
  });

  it('reads ASCII with comments, a list that goes on to the next line, a bare word and a comma inside a string', () => {
    const text = [
      '; FBX 7.5.0 project file',
      'FBXHeaderExtension:  {',
      '\tFBXVersion: 7500',
      '}',
      'Objects:  {',
      '\tGeometry: 12, "Geometry::A, B", "Mesh" {',
      '\t\tVertices: *6 {',
      '\t\t\ta: 1,2,3,',
      '\t\t\t4,5,6',
      '\t\t}',
      '\t\t; a comment inside a node',
      '\t\tShading: T',
      '\t}',
      '}',
    ].join('\n');
    const file = read(asBytes(text));
    expect(file.version).toBe(7500);
    const geometry = file.nodes[1]!.children[0]!;
    expect(geometry.props).toEqual([12, 'Geometry::A, B', 'Mesh']);
    expect(plainFbx(geometry.children)).toEqual([
      { name: 'Vertices', props: [[1, 2, 3, 4, 5, 6]], children: [] },
      { name: 'Shading', props: ['T'], children: [] },
    ]);
  });

  it('takes the version of an ASCII file from its first comment when it has no version node', () => {
    expect(read(asBytes('; FBX 6.1.0 project file\nObjects: {\n}\n')).version).toBe(6100);
  });

  it('rejects bad files with a message, quickly', () => {
    const binary = fbxBinary(tree);
    const patch = (bytes: Uint8Array, pattern: number[], at: number, value: number[]) => {
      const copy = bytes.slice();
      const found = copy.findIndex((_, i) => pattern.every((b, k) => copy[i + k] === b));
      expect(found).toBeGreaterThan(0);
      copy.set(value, found + at);
      return copy;
    };
    const deep = (n: number): ReturnType<typeof fbxNode> =>
      n === 0 ? fbxNode('Leaf') : fbxNode('N', [], [deep(n - 1)]);
    const bomb = fbxBinary([
      fbxNode('A', [
        fbxDoubles(
          Array.from({ length: 1000 }, () => 0),
          true,
        ),
      ]),
    ]);
    const cases: [Uint8Array, RegExp][] = [
      [binary.slice(0, binary.length >> 1), /cut short/],
      [binary.slice(0, 20), /cut short/],
      [asBytes('hello world'), /not an FBX file/],
      [asBytes('; FBX 7.4.0 project file\n???\n'), /not a node/],
      [asBytes('; FBX 7.4.0 project file\nObjects: {\n'), /cut short/],
      [asBytes('; FBX 7.4.0 project file\nObjects: "abc\n'), /not closed/],
      [asBytes('; FBX 7.4.0 project file\n}\n'), /closing brace/],
      [fbxBinary([deep(100)]), /nested too deeply/],
      [asBytes(fbxAscii([deep(100)])), /nested too deeply/],
      // An array that claims more numbers than the file holds.
      [
        patch(fbxBinary([fbxNode('A', [fbxDoubles([1, 2])])]), [0x64, 2, 0, 0, 0, 0, 0, 0, 0], 1, [0, 0, 0x10, 0]),
        /cut short/,
      ],
      // A compressed array that claims far more than a few bytes can unpack to, and one beyond the limit.
      [patch(bomb, [0x64, 0xe8, 3, 0, 0, 1, 0, 0, 0], 1, [0x80, 0x96, 0x98, 0]), /claims to be larger than its data/],
      [patch(bomb, [0x64, 0xe8, 3, 0, 0, 1, 0, 0, 0], 1, [0xff, 0xff, 0xff, 0x7f]), /claims to be larger tha Boxelino/],
      [fbxBinary([fbxNode('A', [fbxLong(2 ** 60)])]), /too large/],
      [
        fbxBinary([fbxNode('A', [{ t: 'R', v: [] }])]).map((b, i) => (i === 27 + 13 + 1 ? 0x5a : b)),
        /kind Boxelino does not know/,
      ],
    ];
    for (const [bytes, message] of cases) {
      const start = performance.now();
      expect(() => read(bytes)).toThrow(message);
      expect(() => read(bytes)).toThrow(ImportError);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });
});

describe('import: FBX scenes', () => {
  /** Z up, metres or millimetres, the file's axes the same as the model's: the identity conversion. */
  const zUp = (unit: number) => ({ up: 2, front: 1, frontSign: -1, coord: 0, unit });
  const millimetres = zUp(0.1); // 0.1 cm per unit: one unit is one millimetre
  const parse = (spec: Parameters<typeof fbxScene>[0]) => parseFbx(fbxBinary(fbxScene(spec)));
  const range = (soup: TriangleSoup, from = 0, to = soup.vertices.length / 3) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let v = from; v < to; v++) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, soup.vertices[v * 3 + k]!);
        max[k] = Math.max(max[k]!, soup.vertices[v * 3 + k]!);
      }
    }
    return { min: min.map(Math.round), max: max.map(Math.round) };
  };
  const box = (id = 1, w = 1000, d = 1000, h = 1000) => ({ id, ...boxPolygons(w, d, h) });

  it('Y up, in centimetres: a 100 by 200 by 50 box is 1 m wide, 0.5 m deep and 2 m high, the 2 m along blue', async () => {
    // A box that is 1000 wide (x), 500 deep (y) and 2000 high (z) in the model, written as the file
    // would hold it: Y up, so (x, y, z) is stored as (x, z, -y), in centimetres.
    const { vertices, polygons } = boxPolygons(1000, 500, 2000);
    const stored = vertices.map((_, i) => {
      const at = Math.floor(i / 3) * 3;
      return ([vertices[at]!, vertices[at + 2]!, -vertices[at + 1]!][i % 3]! as number) / 10;
    });
    expect(stored.slice(0, 24).filter((v) => Math.abs(v) === 200)).toHaveLength(4); // the height is 200 file units
    const soup = parse({ geometries: [{ id: 1, vertices: stored, polygons }], models: [{ id: 2, geometry: 1 }] });
    expect(range(soup)).toEqual({ min: [0, 0, 0], max: [1000, 500, 2000] }); // back where it started
  });

  it('Z up, in metres: a cube with sides of 1 is a 1 m cube standing on the same side', async () => {
    const soup = parse({ settings: zUp(100), geometries: [box(1, 1, 1, 1)], models: [{ id: 2, geometry: 1 }] });
    expect(range(soup)).toEqual({ min: [0, 0, 0], max: [1000, 1000, 1000] });
    const { model, group } = await importInto(soup);
    expect(group.entities.faces.size).toBe(6);
    expect(group.entities.edges.size).toBe(12);
    const back = analyzeMesh(meshOf(model));
    expect(back).toMatchObject({ closed: true, inverted: false });
    expect(back.volume).toBeCloseTo(1e9, 0);
  });

  it('nested and shared models: one geometry, two copies, each where its model and parent put it', () => {
    const soup = parse({
      settings: zUp(100),
      geometries: [box(1, 1, 1, 1)],
      models: [
        { id: 10, name: 'A', geometry: 1 },
        { id: 20, name: 'Turned', type: 'Null', rotation: [0, 0, 90] },
        { id: 11, name: 'B', geometry: 1, parent: 20, translation: [2, 0, 0] },
      ],
    });
    expect(soup.vertices.length / 3).toBe(16); // 8 vertices each
    expect(range(soup, 0, 8)).toEqual({ min: [0, 0, 0], max: [1000, 1000, 1000] });
    // B: moved 2 m along x inside its parent, which turns 90° about z: (x, y) becomes (-y, x).
    expect(range(soup, 8, 16)).toEqual({ min: [-1000, 2000, 0], max: [0, 3000, 1000] });
  });

  it('a binary file with compressed arrays and an ASCII file of the same box give the same box', async () => {
    const spec = { settings: zUp(100), geometries: [box(1, 1, 1, 1)], models: [{ id: 2, geometry: 1 }] };
    const binary = parseFbx(fbxBinary(fbxScene(spec)));
    const ascii = parseFbx(asBytes(fbxAscii(fbxScene(spec))));
    expect(ascii).toEqual(binary);
    const { model } = await importInto(ascii);
    expect(analyzeMesh(meshOf(model))).toMatchObject({ closed: true });
    expect(analyzeMesh(meshOf(model)).volume).toBeCloseTo(1e9, 0);
  });

  it('a green material that is 50% transparent comes in green at 50% opacity', async () => {
    const material = { id: 30, name: 'Glass', color: [0, 1, 0] as [number, number, number], opacity: 0.5 };
    const spec = {
      settings: zUp(100),
      geometries: [{ ...box(1, 1, 1, 1), slots: [0, 0, 0, 0, 0, 0], mapping: 'AllSame' as const }],
      models: [{ id: 2, geometry: 1, materials: [30] }],
      materials: [material],
    };
    const soup = parse(spec);
    expect(soup.materials).toEqual([{ name: 'Glass', color: '#00ff00', opacity: 0.5 }]);
    const { model, group } = await importInto(soup);
    const imported = [...model.registry.materials.values()].find((m) => m.name === 'Glass' && m.color === '#00ff00')!;
    expect(imported.opacity).toBe(0.5);
    expect([...group.entities.faces.values()].every((f) => f.frontMaterial === imported.id)).toBe(true);
    // The other way a file says it: a transparency factor.
    const factor = parse({
      ...spec,
      materials: [{ id: 30, name: 'Glass', color: [0, 1, 0], transparencyFactor: 0.25 }],
    });
    expect(factor.materials[0]!.opacity).toBeCloseTo(0.75, 9);
    // And a geometry without a material layer uses the model's first material.
    const bare = parse({ ...spec, geometries: [box(1, 1, 1, 1)] });
    expect(bare.triangleMaterial).toEqual(new Array(12).fill(0));
  });

  it('a polygon takes the material of its slot, and a model with two materials keeps both', () => {
    const soup = parse({
      settings: zUp(100),
      geometries: [{ ...box(1, 1, 1, 1), slots: [0, 0, 0, 1, 1, 1], mapping: 'ByPolygon' }],
      models: [{ id: 2, geometry: 1, materials: [30, 31] }],
      materials: [
        { id: 30, name: 'A', color: [1, 0, 0] },
        { id: 31, name: 'B', color: [0, 0, 1] },
      ],
    });
    expect(soup.materials.map((m) => m.name)).toEqual(['A', 'B']);
    expect(soup.triangleMaterial).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]); // each quad is two triangles
  });

  it('a left-handed file comes in closed with its faces outward', async () => {
    // Axes: coordinate x, up y, front -z. That is a mirror of the model's, so the box is written
    // mirrored, with each polygon counter-clockwise as the file itself sees it (the reverse order).
    const { vertices, polygons } = boxPolygons(1, 1, 1);
    const stored = vertices.map(
      (_, i) =>
        [vertices[Math.floor(i / 3) * 3]!, vertices[Math.floor(i / 3) * 3 + 2]!, vertices[Math.floor(i / 3) * 3 + 1]!][
          i % 3
        ]!,
    );
    const soup = parse({
      settings: { up: 1, front: 2, frontSign: -1, coord: 0, unit: 100 },
      geometries: [{ id: 1, vertices: stored, polygons: polygons.map((p) => [...p].reverse()) }],
      models: [{ id: 2, geometry: 1 }],
    });
    expect(range(soup)).toEqual({ min: [0, 0, 0], max: [1000, 1000, 1000] });
    const { model } = await importInto(soup);
    const back = analyzeMesh(meshOf(model));
    expect(back).toMatchObject({ closed: true, inverted: false });
    expect(back.volume).toBeCloseTo(1e9, 0);
  });

  it('an FBX of version 6.1 gives a message that FBX 7.0 or later is needed', () => {
    const old = '; FBX 6.1.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 6100\n}\nObjects:  {\n}\n';
    expect(() => parseFbx(asBytes(old))).toThrow(/FBX 6\.1 file, and FBX 7\.0 or later is needed/);
    expect(() => parseFbx(asBytes('; FBX project file\nObjects:  {\n}\n'))).toThrow(/does not say which version/);
  });

  it("the file's rotation order is applied about the fixed axes, first letter first", () => {
    const triangle = { id: 1, vertices: [0, 1, 0, 1, 1, 0, 0, 2, 0], polygons: [[0, 1, 2]] };
    const turned = (rotationOrder: number) =>
      parse({
        settings: millimetres,
        geometries: [triangle],
        models: [{ id: 2, geometry: 1, rotation: [90, 0, 90], rotationOrder }],
      }).vertices;
    // XYZ: 90° about x, then 90° about z, so (x, y, z) goes to (z, x, y).
    expect(turned(0)).toEqual([0, 0, 1, 0, 1, 1, 0, 0, 2].map((v) => expect.closeTo(v, 6)));
    // ZYX: about z first, then x: (0, 1, 0) goes to (-1, 0, 0), (1, 1, 0) to (-1, 0, 1).
    expect(turned(5)).toEqual([-1, 0, 0, -1, 0, 1, -2, 0, 0].map((v) => expect.closeTo(v, 6)));
  });

  it('applies a pre-rotation (the usual -90° about x), and a geometric translation to the geometry only', () => {
    const triangle = { id: 1, vertices: [0, 1, 0, 1, 1, 0, 0, 2, 0], polygons: [[0, 1, 2]] };
    const pre = parse({
      settings: millimetres,
      geometries: [triangle],
      models: [{ id: 2, geometry: 1, preRotation: [-90, 0, 0] }],
    });
    // About x by -90°: (x, y, z) goes to (x, z, -y).
    expect(pre.vertices).toEqual([0, 0, -1, 1, 0, -1, 0, 0, -2].map((v) => expect.closeTo(v, 6)));
    const shifted = parse({
      settings: millimetres,
      geometries: [triangle],
      models: [{ id: 2, geometry: 1, geometricTranslation: [100, 0, 0] }],
    });
    expect(shifted.vertices).toEqual([100, 1, 0, 101, 1, 0, 100, 2, 0].map((v) => expect.closeTo(v, 6)));
  });

  it('a negative scale mirrors the model and still gives a closed box with its faces outward', async () => {
    const soup = parse({
      settings: zUp(100),
      geometries: [box(1, 1, 1, 1)],
      models: [{ id: 2, geometry: 1, scaling: [-1, 1, 1] }],
    });
    expect(range(soup)).toEqual({ min: [-1000, 0, 0], max: [0, 1000, 1000] });
    const { model } = await importInto(soup);
    expect(analyzeMesh(meshOf(model))).toMatchObject({ closed: true, inverted: false });
  });

  it('a polygon list mixes triangles and quads, and a model with no geometry or a geometry no model shows is skipped', () => {
    const points = [0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 0, 0, 6, 0, 0, 6, 1, 0, 5, 1, 0];
    const soup = parse({
      settings: millimetres,
      geometries: [
        {
          id: 1,
          vertices: points,
          polygons: [
            [0, 1, 2],
            [3, 4, 5, 6],
          ],
        },
        { id: 3, vertices: points, polygons: [[0, 1, 2]] }, // no model shows it
      ],
      models: [
        { id: 2, geometry: 1 },
        { id: 4, type: 'Null' },
      ],
    });
    expect(soup.triangles.length / 3).toBe(3); // the triangle, and the quad as two
    expect(soup.vertices.length / 3).toBe(7);
  });

  it('uses centimetres and Y up when the file gives no settings', () => {
    const { vertices, polygons } = boxPolygons(1000, 500, 2000);
    const stored = vertices.map((_, i) => {
      const at = Math.floor(i / 3) * 3;
      return [vertices[at]!, vertices[at + 2]!, -vertices[at + 1]!][i % 3]! / 10;
    });
    const nodes = fbxScene({
      geometries: [{ id: 1, vertices: stored, polygons }],
      models: [{ id: 2, geometry: 1 }],
    }).filter((n) => n.name !== 'GlobalSettings');
    expect(range(parseFbx(fbxBinary(nodes)))).toEqual({ min: [0, 0, 0], max: [1000, 500, 2000] });
  });

  it('rejects bad files with a message, quickly', () => {
    const triangle = { id: 1, vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], polygons: [[0, 1, 2]] };
    const withGeometry = (children: ReturnType<typeof fbxNode>[]) => [
      fbxNode(
        'Objects',
        [],
        [
          fbxNode('Geometry', [fbxLong(1), fbxStr('Geometry::G'), fbxStr('Mesh')], children),
          fbxNode('Model', [fbxLong(2), fbxStr('Model::M'), fbxStr('Mesh')]),
        ],
      ),
      fbxNode('Connections', [], [fbxNode('C', [fbxStr('OO'), fbxLong(1), fbxLong(2)])]),
    ];
    const cases: [Uint8Array, RegExp][] = [
      [
        fbxBinary(fbxScene({ geometries: [{ ...triangle, polygons: [[0, 1, 9]] }], models: [{ id: 2, geometry: 1 }] })),
        /vertex that does not exist/,
      ],
      [
        fbxBinary(
          withGeometry([
            fbxNode('Vertices', [fbxDoubles([0, 0, 0, 1, 0, 0, 0, 1, 0])]),
            fbxNode('PolygonVertexIndex', [fbxInts([0, 1, 2])]),
          ]),
        ),
        /ends in the middle of a polygon/,
      ],
      [
        fbxBinary(
          withGeometry([
            fbxNode('Vertices', [fbxDoubles([0, 0, 0, 1])]),
            fbxNode('PolygonVertexIndex', [fbxInts([0, 1, -3])]),
          ]),
        ),
        /not a whole number of points/,
      ],
      [
        fbxBinary(
          fbxScene({
            geometries: [triangle],
            models: [
              { id: 2, geometry: 1, parent: 3 },
              { id: 3, parent: 2 },
            ],
          }),
        ),
        /nested too deeply, or in a loop/,
      ],
      [fbxBinary(fbxScene({ models: [{ id: 2, type: 'Null' }] })), /no meshes to import/],
      [fbxBinary([fbxNode('FBXHeaderExtension', [], [fbxNode('FBXVersion', [fbxInt(7400)])])]), /no objects to import/],
    ];
    for (const [bytes, message] of cases) {
      const start = performance.now();
      expect(() => parseFbx(bytes)).toThrow(message);
      expect(() => parseFbx(bytes)).toThrow(ImportError);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });
});

describe('import: choosing a parser', () => {
  it('goes by the extension and refuses the rest', async () => {
    const { parseForImport, baseName, extensionOf } = await import('../src/io/importModel');
    const model = new Model();
    box(model.root);
    const [stl] = exportFiles(meshOf(model), 'stl', 'box');
    expect(parseForImport('Box.STL', stl!.bytes).triangles.length / 3).toBe(12);
    expect(parseForImport('Box.DXF', asBytes(dxfFile(dxfPolyface(boxSoup())))).triangles.length / 3).toBe(12);
    expect(parseForImport('Box.3DS', threeDsFile([box3ds('Box')])).triangles.length / 3).toBe(12);
    const fbx = fbxBinary(fbxScene({ geometries: [{ id: 1, ...boxPolygons() }], models: [{ id: 2, geometry: 1 }] }));
    expect(parseForImport('Box.FBX', fbx).triangles.length / 3).toBe(12);
    expect(() => parseForImport('plan.skp', new Uint8Array(4))).toThrow(/not a format Boxelino can import/);
    expect(baseName('my house.v2.glb')).toBe('my house.v2');
    expect(extensionOf('a.OBJ')).toBe('.obj');
    expect(extensionOf('noext')).toBe('');
  });
});
