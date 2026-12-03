import { zlibSync } from 'fflate';
import { Vector3 } from 'three';
import { type TriangleSoup, emptySoup } from '../src/io/import/soup';

/**
 * Writers for the import tests: they turn a triangle soup into the files of the formats Boxelino
 * reads, so a reader is tested from bytes it did not write. They follow the formats' documentation
 * and are deliberately plain; they are not exporters.
 */

/** A box with a corner at the origin: 8 shared vertices and 12 triangles, counter-clockwise from outside. */
export function boxSoup(w = 1000, d = 1000, h = 1000): TriangleSoup {
  const soup = emptySoup();
  soup.vertices.push(0, 0, 0, w, 0, 0, w, d, 0, 0, d, 0, 0, 0, h, w, 0, h, w, d, h, 0, d, h);
  soup.triangles.push(
    ...[0, 3, 2, 0, 2, 1], // bottom
    ...[4, 5, 6, 4, 6, 7], // top
    ...[0, 1, 5, 0, 5, 4], // front (y = 0)
    ...[3, 7, 6, 3, 6, 2], // back
    ...[0, 4, 7, 0, 7, 3], // left
    ...[1, 2, 6, 1, 6, 5], // right
  );
  return soup;
}

// ----------------------------------------------------------------------------- DXF

/** Millimetres in one drawing unit, by `$INSUNITS` code (the units the tests use). */
export const DXF_MM_PER_UNIT: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };

/** One group code and its value, as two lines. */
export const dxfPair = (code: number, value: string | number): string => `${String(code).padStart(3)}\n${value}\n`;

export interface DxfOptions {
  /** The `$INSUNITS` code to write, or none to write no unit setting. */
  units?: number;
  /** Extra text for the HEADER section. */
  header?: string;
}

/** An ASCII DXF holding these entities (already written as text). */
export function dxfFile(entities: string, { units, header = '' }: DxfOptions = {}): string {
  return (
    dxfPair(0, 'SECTION') +
    dxfPair(2, 'HEADER') +
    dxfPair(9, '$ACADVER') +
    dxfPair(1, 'AC1027') +
    (units === undefined ? '' : dxfPair(9, '$INSUNITS') + dxfPair(70, units)) +
    header +
    dxfPair(0, 'ENDSEC') +
    dxfPair(0, 'SECTION') +
    dxfPair(2, 'ENTITIES') +
    entities +
    dxfPair(0, 'ENDSEC') +
    dxfPair(0, 'EOF')
  );
}

/** x, y and z of a point as group codes `base`, `base + 10` and `base + 20`. */
const point = (base: number, p: Vector3, scale: number): string =>
  dxfPair(base, p.x / scale) + dxfPair(base + 10, p.y / scale) + dxfPair(base + 20, p.z / scale);

const units = (code: number | undefined): number => DXF_MM_PER_UNIT[code ?? 4] ?? 1;

/** A `3DFACE` with three or four corners (millimetres); a triangle repeats its third corner as the fourth. */
export function dxfFace(corners: Vector3[], code?: number): string {
  const s = units(code);
  const four = corners.length === 3 ? [...corners, corners[2]!] : corners;
  return dxfPair(0, '3DFACE') + dxfPair(8, '0') + four.map((c, i) => point(10 + i, c, s)).join('');
}

const at = (soup: TriangleSoup, i: number): Vector3 => new Vector3().fromArray(soup.vertices, i * 3);

/** Every triangle of the soup as a `3DFACE`. */
export function dxfFaces(soup: TriangleSoup, code?: number): string {
  let out = '';
  for (let t = 0; t < soup.triangles.length; t += 3) {
    out += dxfFace(
      [0, 1, 2].map((k) => at(soup, soup.triangles[t + k]!)),
      code,
    );
  }
  return out;
}

/** The soup as one polyface mesh: its vertices, then a face record per triangle. */
export function dxfPolyface(soup: TriangleSoup, code?: number): string {
  const s = units(code);
  const vertexCount = soup.vertices.length / 3;
  const faceCount = soup.triangles.length / 3;
  let out =
    dxfPair(0, 'POLYLINE') +
    dxfPair(8, '0') +
    dxfPair(66, 1) +
    point(10, new Vector3(), 1) +
    dxfPair(70, 64) +
    dxfPair(71, vertexCount) +
    dxfPair(72, faceCount);
  for (let i = 0; i < vertexCount; i++) {
    out += dxfPair(0, 'VERTEX') + dxfPair(8, '0') + point(10, at(soup, i), s) + dxfPair(70, 192);
  }
  for (let t = 0; t < soup.triangles.length; t += 3) {
    out +=
      dxfPair(0, 'VERTEX') +
      dxfPair(8, '0') +
      point(10, new Vector3(), 1) +
      dxfPair(70, 128) +
      dxfPair(71, soup.triangles[t]! + 1) +
      dxfPair(72, soup.triangles[t + 1]! + 1) +
      dxfPair(73, soup.triangles[t + 2]! + 1);
  }
  return out + dxfPair(0, 'SEQEND');
}

/** A polygon mesh: `grid[i][j]` is vertex j of row i (M rows, N columns), optionally closed in either direction. */
export function dxfPolygonMesh(
  grid: Vector3[][],
  { closedM = false, closedN = false, units: code }: { closedM?: boolean; closedN?: boolean; units?: number } = {},
): string {
  const s = units(code);
  let out =
    dxfPair(0, 'POLYLINE') +
    dxfPair(8, '0') +
    dxfPair(66, 1) +
    point(10, new Vector3(), 1) +
    dxfPair(70, 16 | (closedM ? 1 : 0) | (closedN ? 32 : 0)) +
    dxfPair(71, grid.length) +
    dxfPair(72, grid[0]!.length);
  for (const row of grid) {
    for (const p of row) out += dxfPair(0, 'VERTEX') + dxfPair(8, '0') + point(10, p, s) + dxfPair(70, 64);
  }
  return out + dxfPair(0, 'SEQEND');
}

/** The soup as a `MESH` entity (AutoCAD's subdivision mesh), with the given smoothing level. */
export function dxfMesh(
  soup: TriangleSoup,
  { level = 0, units: code }: { level?: number; units?: number } = {},
): string {
  const s = units(code);
  const vertexCount = soup.vertices.length / 3;
  let out =
    dxfPair(0, 'MESH') +
    dxfPair(8, '0') +
    dxfPair(100, 'AcDbSubDMesh') +
    dxfPair(71, 2) +
    dxfPair(72, 0) +
    dxfPair(91, level) +
    dxfPair(92, vertexCount);
  for (let i = 0; i < vertexCount; i++) out += point(10, at(soup, i), s);
  out += dxfPair(93, (soup.triangles.length / 3) * 4);
  for (let t = 0; t < soup.triangles.length; t += 3) {
    out += dxfPair(90, 3) + [0, 1, 2].map((k) => dxfPair(90, soup.triangles[t + k]!)).join('');
  }
  return out + dxfPair(94, 0) + dxfPair(95, 0) + dxfPair(90, 0);
}

/** `count` entities of a kind that Import ignores, such as `LINE` or `ARC`. */
export function dxfOther(type: string, count = 1): string {
  let out = '';
  for (let i = 0; i < count; i++) out += dxfPair(0, type) + dxfPair(8, '0') + point(10, new Vector3(i, 0, 0), 1);
  return out;
}

export const asBytes = (text: string): Uint8Array => new TextEncoder().encode(text);

// ----------------------------------------------------------------------------- 3DS

const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const f32 = (v: number): number[] => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, v, true);
  return [...b];
};
const cstr = (s: string): number[] => [...new TextEncoder().encode(s), 0];

/** A 3DS chunk: its id, its length (header included) and what is inside. */
export const chunk3ds = (id: number, ...inside: number[][]): number[] => {
  const body = inside.flat();
  return [...u16(id), ...u32(6 + body.length), ...body];
};

export interface ThreeDsObject {
  name: string;
  /** x, y, z per vertex (one unit is one centimetre). */
  vertices: number[];
  /** Three vertex indices per triangle. */
  triangles: number[];
  /** Face groups: the material name and the triangles it covers. */
  groups?: { material: string; faces: number[] }[];
}

export interface ThreeDsMaterial {
  name: string;
  /** The colour chunk to write: 0x10 (floats 0..1), 0x11 (bytes), 0x12 and 0x13 (the same, gamma-corrected). */
  diffuse?: { id: 0x10 | 0x11 | 0x12 | 0x13; rgb: [number, number, number] };
  /** The transparency chunk to write: 0x30 (an integer percentage) or 0x31 (a float percentage). */
  transparency?: { id: 0x30 | 0x31; percent: number };
}

/** The bytes of a 3DS file with these mesh objects and materials. */
export function threeDsFile(objects: ThreeDsObject[], materials: ThreeDsMaterial[] = []): Uint8Array {
  const colour = (c: NonNullable<ThreeDsMaterial['diffuse']>): number[] =>
    chunk3ds(0xa020, chunk3ds(c.id, c.id === 0x10 || c.id === 0x12 ? c.rgb.flatMap(f32) : c.rgb));
  const material = (m: ThreeDsMaterial): number[] =>
    chunk3ds(
      0xafff,
      chunk3ds(0xa000, cstr(m.name)),
      m.diffuse ? colour(m.diffuse) : [],
      m.transparency
        ? chunk3ds(
            0xa050,
            chunk3ds(
              m.transparency.id,
              m.transparency.id === 0x30 ? u16(m.transparency.percent) : f32(m.transparency.percent),
            ),
          )
        : [],
    );
  const object = (o: ThreeDsObject): number[] => {
    const faces = chunk3ds(
      0x4120,
      u16(o.triangles.length / 3),
      ...Array.from({ length: o.triangles.length / 3 }, (_, t) => [
        ...u16(o.triangles[t * 3]!),
        ...u16(o.triangles[t * 3 + 1]!),
        ...u16(o.triangles[t * 3 + 2]!),
        ...u16(0),
      ]),
      ...(o.groups ?? []).map((g) => chunk3ds(0x4130, cstr(g.material), u16(g.faces.length), g.faces.flatMap(u16))),
    );
    const vertices = chunk3ds(0x4110, u16(o.vertices.length / 3), o.vertices.flatMap(f32));
    return chunk3ds(0x4000, cstr(o.name), chunk3ds(0x4100, vertices, faces));
  };
  return Uint8Array.from(
    chunk3ds(
      0x4d4d,
      chunk3ds(0x0002, u32(3)),
      chunk3ds(0x3d3d, chunk3ds(0x3d3e, u32(3)), ...materials.map(material), ...objects.map(object)),
    ),
  );
}

/** A box 100 units (1 m) wide as a 3DS object, with its corner at `at` (in units), optionally all in one face group. */
export function box3ds(name: string, at = new Vector3(), material?: string): ThreeDsObject {
  const soup = boxSoup(100, 100, 100);
  const vertices = soup.vertices.map((v, i) => v + [at.x, at.y, at.z][i % 3]!);
  return {
    name,
    vertices,
    triangles: soup.triangles,
    groups: material ? [{ material, faces: Array.from({ length: 12 }, (_, i) => i) }] : [],
  };
}

// ----------------------------------------------------------------------------- FBX

export type FbxProp =
  | { t: 'Y' | 'C' | 'I' | 'F' | 'D' | 'L'; v: number }
  | { t: 'S'; v: string }
  | { t: 'R'; v: number[] }
  | { t: 'f' | 'd' | 'l' | 'i' | 'b'; v: number[]; zlib?: boolean };

/** A node to write: its name, properties and children. */
export interface FbxSpec {
  name: string;
  props?: FbxProp[];
  children?: FbxSpec[];
}

export const fbxInt = (v: number): FbxProp => ({ t: 'I', v });
export const fbxLong = (v: number): FbxProp => ({ t: 'L', v });
export const fbxDouble = (v: number): FbxProp => ({ t: 'D', v });
export const fbxStr = (v: string): FbxProp => ({ t: 'S', v });
export const fbxDoubles = (v: number[], zlib = false): FbxProp => ({ t: 'd', v, zlib });
export const fbxInts = (v: number[], zlib = false): FbxProp => ({ t: 'i', v, zlib });
export const fbxNode = (name: string, props: FbxProp[] = [], children: FbxSpec[] = []): FbxSpec => ({
  name,
  props,
  children,
});

/** Bytes of numbers of one binary type, little-endian. */
function le(
  type: 'Y' | 'C' | 'I' | 'F' | 'D' | 'L' | 'f' | 'd' | 'l' | 'i' | 'b' | 'u32' | 'u64',
  values: number[],
): number[] {
  const size = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8, f: 4, d: 8, l: 8, i: 4, b: 1, u32: 4, u64: 8 }[type];
  const buffer = new ArrayBuffer(size * values.length);
  const view = new DataView(buffer);
  values.forEach((v, k) => {
    const at = k * size;
    if (type === 'Y') view.setInt16(at, v, true);
    else if (type === 'C' || type === 'b') view.setUint8(at, v);
    else if (type === 'I' || type === 'i') view.setInt32(at, v, true);
    else if (type === 'F' || type === 'f') view.setFloat32(at, v, true);
    else if (type === 'D' || type === 'd') view.setFloat64(at, v, true);
    else if (type === 'u32') view.setUint32(at, v, true);
    else view.setBigInt64(at, BigInt(v), true); // L, l and u64
  });
  return [...new Uint8Array(buffer)];
}

/** `Model::Cube` as binary FBX writes it: the name, a NUL, 0x01, then the class. */
const binaryName = (s: string): string => {
  const m = /^(\w+)::(.*)$/.exec(s);
  return m ? `${m[2]}\u0000\u0001${m[1]}` : s;
};

/** The bytes of a binary FBX with these top-level nodes; version 7500 and later use 64-bit offsets. */
export function fbxBinary(nodes: FbxSpec[], version = 7400): Uint8Array {
  const wide = version >= 7500;
  const record = wide ? 25 : 13;
  const word = (v: number): number[] => le(wide ? 'u64' : 'u32', [v]);

  const property = (p: FbxProp): number[] => {
    if (p.t === 'S') {
      const text = [...new TextEncoder().encode(binaryName(p.v))];
      return [0x53, ...le('u32', [text.length]), ...text];
    }
    if (p.t === 'R') return [0x52, ...le('u32', [p.v.length]), ...p.v];
    if (p.t === 'f' || p.t === 'd' || p.t === 'l' || p.t === 'i' || p.t === 'b') {
      const raw = le(p.t, p.v);
      const stored = p.zlib ? [...zlibSync(Uint8Array.from(raw))] : raw;
      return [p.t.charCodeAt(0), ...le('u32', [p.v.length, p.zlib ? 1 : 0, stored.length]), ...stored];
    }
    return [p.t.charCodeAt(0), ...le(p.t, [p.v as number])];
  };

  const node = (spec: FbxSpec, start: number): number[] => {
    const name = [...new TextEncoder().encode(spec.name)];
    const props = (spec.props ?? []).flatMap(property);
    let cursor = start + record + name.length + props.length;
    const children: number[] = [];
    for (const child of spec.children ?? []) {
      const bytes = node(child, cursor);
      children.push(...bytes);
      cursor += bytes.length;
    }
    if (spec.children?.length) {
      children.push(...new Array<number>(record).fill(0)); // the empty record that ends the list
      cursor += record;
    }
    return [
      ...word(cursor),
      ...word(spec.props?.length ?? 0),
      ...word(props.length),
      name.length,
      ...name,
      ...props,
      ...children,
    ];
  };

  const out: number[] = [...new TextEncoder().encode('Kaydara FBX Binary  '), 0, 0x1a, 0, ...le('u32', [version])];
  for (const spec of nodes) out.push(...node(spec, out.length));
  out.push(...new Array<number>(record).fill(0));
  return Uint8Array.from(out);
}

/** The text of an ASCII FBX with these top-level nodes. */
export function fbxAscii(nodes: FbxSpec[], version = 7400): string {
  const major = Math.floor(version / 1000);
  const minor = Math.floor((version % 1000) / 100);
  const scalar = (p: FbxProp): string => (p.t === 'S' ? `"${p.v}"` : String(p.v));
  const write = (spec: FbxSpec, indent: string): string => {
    const props = spec.props ?? [];
    const array = props.length === 1 && 'zlib' in props[0]! ? (props[0] as { v: number[] }) : null;
    if (array) return `${indent}${spec.name}: *${array.v.length} {\n${indent}\ta: ${array.v.join(',')}\n${indent}}\n`;
    const head = `${indent}${spec.name}: ${props.map(scalar).join(', ')}`;
    if (!spec.children?.length) return `${head}\n`;
    return `${head} {\n${spec.children.map((c) => write(c, `${indent}\t`)).join('')}${indent}}\n`;
  };
  return `; FBX ${major}.${minor}.0 project file\n; ------\n\n${nodes.map((n) => write(n, '')).join('')}`;
}

/** A tree of nodes as plain data, so binary and ASCII reads of the same file can be compared. */
export function plainFbx(nodes: { name: string; props: unknown[]; children: unknown[] }[]): unknown {
  return nodes.map((n) => ({
    name: n.name,
    props: n.props.map((p) => (ArrayBuffer.isView(p) ? Array.from(p as unknown as ArrayLike<number>) : p)),
    children: plainFbx(n.children as typeof nodes),
  }));
}

// ------------------------------------------------------------ FBX scenes

export interface FbxSceneSettings {
  up?: number;
  upSign?: number;
  front?: number;
  frontSign?: number;
  coord?: number;
  coordSign?: number;
  /** Centimetres per file unit. */
  unit?: number;
}

export interface FbxGeometrySpec {
  id: number;
  name?: string;
  vertices: number[];
  /** The vertex indices of each polygon, in order (the writer stores the last one as its complement). */
  polygons: number[][];
  /** The material slot of each polygon (`ByPolygon`), or one slot for all (`AllSame`). */
  slots?: number[];
  mapping?: 'ByPolygon' | 'AllSame';
}

export interface FbxModelSpec {
  id: number;
  name?: string;
  type?: string;
  /** The parent model's id; none is the scene root. */
  parent?: number;
  geometry?: number;
  materials?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number];
  preRotation?: [number, number, number];
  scaling?: [number, number, number];
  rotationOrder?: number;
  geometricTranslation?: [number, number, number];
}

export interface FbxMaterialSpec {
  id: number;
  name?: string;
  color?: [number, number, number];
  opacity?: number;
  transparencyFactor?: number;
}

export interface FbxSceneSpec {
  version?: number;
  settings?: FbxSceneSettings;
  geometries?: FbxGeometrySpec[];
  models?: FbxModelSpec[];
  materials?: FbxMaterialSpec[];
}

const P70 = (name: string, type: string, values: number[], flags = 'A'): FbxSpec => ({
  name: 'P',
  props: [fbxStr(name), fbxStr(type), fbxStr(''), fbxStr(flags), ...values.map(fbxDouble)],
});
const P70i = (name: string, v: number): FbxSpec => ({
  name: 'P',
  props: [fbxStr(name), fbxStr('int'), fbxStr('Integer'), fbxStr(''), fbxInt(v)],
});

/** The top-level nodes of an FBX scene: settings, objects and connections. Feed them to `fbxBinary` or `fbxAscii`. */
export function fbxScene(spec: FbxSceneSpec): FbxSpec[] {
  const s = spec.settings ?? {};
  const settings = fbxNode(
    'GlobalSettings',
    [],
    [
      fbxNode(
        'Properties70',
        [],
        [
          P70i('UpAxis', s.up ?? 1),
          P70i('UpAxisSign', s.upSign ?? 1),
          P70i('FrontAxis', s.front ?? 2),
          P70i('FrontAxisSign', s.frontSign ?? 1),
          P70i('CoordAxis', s.coord ?? 0),
          P70i('CoordAxisSign', s.coordSign ?? 1),
          P70('UnitScaleFactor', 'double', [s.unit ?? 1], ''),
        ],
      ),
    ],
  );
  const objects: FbxSpec[] = [];
  const connections: FbxSpec[] = [];
  const connect = (child: number, parent: number) =>
    connections.push(fbxNode('C', [fbxStr('OO'), fbxLong(child), fbxLong(parent)]));

  for (const g of spec.geometries ?? []) {
    const indices = g.polygons.flatMap((poly) => poly.map((v, k) => (k === poly.length - 1 ? -v - 1 : v)));
    const children = [fbxNode('Vertices', [fbxDoubles(g.vertices)]), fbxNode('PolygonVertexIndex', [fbxInts(indices)])];
    if (g.slots) {
      children.push(
        fbxNode(
          'LayerElementMaterial',
          [fbxInt(0)],
          [
            fbxNode('MappingInformationType', [fbxStr(g.mapping ?? 'ByPolygon')]),
            fbxNode('Materials', [fbxInts(g.slots)]),
          ],
        ),
      );
    }
    objects.push(
      fbxNode('Geometry', [fbxLong(g.id), fbxStr(`Geometry::${g.name ?? 'Mesh'}`), fbxStr('Mesh')], children),
    );
  }
  for (const m of spec.models ?? []) {
    const props: FbxSpec[] = [];
    if (m.translation) props.push(P70('Lcl Translation', 'Lcl Translation', m.translation));
    if (m.rotation) props.push(P70('Lcl Rotation', 'Lcl Rotation', m.rotation));
    if (m.preRotation) props.push(P70('PreRotation', 'Vector3D', m.preRotation, ''));
    if (m.scaling) props.push(P70('Lcl Scaling', 'Lcl Scaling', m.scaling));
    if (m.rotationOrder !== undefined) props.push(P70i('RotationOrder', m.rotationOrder));
    if (m.geometricTranslation) props.push(P70('GeometricTranslation', 'Vector3D', m.geometricTranslation, ''));
    objects.push(
      fbxNode(
        'Model',
        [fbxLong(m.id), fbxStr(`Model::${m.name ?? 'Model'}`), fbxStr(m.type ?? 'Mesh')],
        [fbxNode('Version', [fbxInt(232)]), fbxNode('Properties70', [], props)],
      ),
    );
    connect(m.id, m.parent ?? 0);
    if (m.geometry !== undefined) connect(m.geometry, m.id);
    for (const material of m.materials ?? []) connect(material, m.id);
  }
  for (const m of spec.materials ?? []) {
    const props: FbxSpec[] = [];
    if (m.color) props.push(P70('DiffuseColor', 'Color', m.color));
    if (m.opacity !== undefined) props.push(P70('Opacity', 'double', [m.opacity], ''));
    if (m.transparencyFactor !== undefined) props.push(P70('TransparencyFactor', 'Number', [m.transparencyFactor]));
    objects.push(
      fbxNode(
        'Material',
        [fbxLong(m.id), fbxStr(`Material::${m.name ?? 'Material'}`), fbxStr('')],
        [fbxNode('Properties70', [], props)],
      ),
    );
  }
  return [
    fbxNode('FBXHeaderExtension', [], [fbxNode('FBXVersion', [fbxInt(spec.version ?? 7400)])]),
    settings,
    fbxNode('Objects', [], objects),
    fbxNode('Connections', [], connections),
  ];
}

/** A box as quads, counter-clockwise from outside, with its corner at the origin. */
export function boxPolygons(w = 1000, d = 1000, h = 1000): { vertices: number[]; polygons: number[][] } {
  return {
    vertices: boxSoup(w, d, h).vertices,
    polygons: [
      [0, 3, 2, 1], // bottom
      [4, 5, 6, 7], // top
      [0, 1, 5, 4], // front
      [3, 7, 6, 2], // back
      [0, 4, 7, 3], // left
      [1, 2, 6, 5], // right
    ],
  };
}
