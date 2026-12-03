import { ImportError, MAX_IMPORT_TRIANGLES, type SoupMaterial, type TriangleSoup, emptySoup, toHex } from './soup';

/** Chunk ids of the 3D Studio format that Import reads. */
const MAIN = 0x4d4d;
const EDITOR = 0x3d3d;
const OBJECT = 0x4000;
const TRIMESH = 0x4100;
const VERTICES = 0x4110;
const FACES = 0x4120;
const FACE_GROUP = 0x4130;
const MATERIAL = 0xafff;
const MATERIAL_NAME = 0xa000;
const DIFFUSE = 0xa020;
const TRANSPARENCY = 0xa050;
const COLOR_FLOAT = 0x0010;
const COLOR_BYTE = 0x0011;
const COLOR_FLOAT_LINEAR = 0x0012;
const COLOR_BYTE_LINEAR = 0x0013;
const PERCENT_INT = 0x0030;
const PERCENT_FLOAT = 0x0031;

/** Millimetres in one 3DS unit: the format has none, and real files are in centimetres. */
const MM_PER_UNIT = 10;

interface Mesh {
  vertices: number[];
  faces: number[];
  groups: { material: string; faces: number[] }[];
}

/**
 * Reads the mesh objects of a 3DS file (3D Studio): their triangles in the positions the file stores
 * them (Z up), with each material's diffuse colour and transparency. The format has no units, so one
 * unit is one centimetre (what a real file from a product catalogue used: a washbasin 42 units
 * wide). Local coordinate systems, keyframes and smoothing groups are not read.
 */
export function parse3ds(bytes: Uint8Array): TriangleSoup {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6 || view.getUint16(0, true) !== MAIN) throw new ImportError('This is not a 3DS file.');
  const total = view.getUint32(2, true);
  if (total > bytes.length) throw cutShort();
  if (total < 6) throw damaged();

  const materials = new Map<string, SoupMaterial>();
  const meshes: Mesh[] = [];

  try {
    each(view, 6, total, (id, data, end) => {
      if (id !== EDITOR) return;
      each(view, data, end, (child, childData, childEnd) => {
        if (child === MATERIAL) readMaterial(view, childData, childEnd, materials);
        else if (child === OBJECT) {
          const [, after] = cstring(view, childData, childEnd);
          each(view, after, childEnd, (part, partData, partEnd) => {
            if (part === TRIMESH) meshes.push(readMesh(view, partData, partEnd));
          });
        }
      });
    });
  } catch (error) {
    if (error instanceof RangeError) throw cutShort();
    throw error;
  }

  const soup = emptySoup();
  const used = new Map<string, number>();
  const perTriangle: number[] = [];
  for (const mesh of meshes) {
    const first = soup.vertices.length / 3;
    const vertexCount = mesh.vertices.length / 3;
    const triangleCount = mesh.faces.length / 3;
    if (soup.triangles.length / 3 + triangleCount > MAX_IMPORT_TRIANGLES)
      throw new ImportError('The 3DS file has more triangles tha Boxelino can import.');
    for (const v of mesh.vertices) soup.vertices.push(v * MM_PER_UNIT);
    for (const index of mesh.faces) {
      if (index >= vertexCount)
        throw new ImportError('The 3DS file has a face that refers to a vertex that does not exist.');
      soup.triangles.push(first + index);
    }
    const own = new Array<number>(triangleCount).fill(-1);
    for (const group of mesh.groups) {
      const material = materials.get(group.material);
      if (!material) continue; // a group that names a material the file does not define has none
      let index = used.get(group.material);
      if (index === undefined) {
        index = soup.materials.length;
        soup.materials.push(material);
        used.set(group.material, index);
      }
      for (const face of group.faces) if (face < triangleCount) own[face] = index;
    }
    perTriangle.push(...own);
  }
  if (!soup.triangles.length) throw new ImportError('The 3DS file has no triangles.');
  if (soup.materials.length) soup.triangleMaterial = perTriangle;
  return soup;
}

const cutShort = () => new ImportError('The 3DS file is cut short.');
const damaged = () => new ImportError('The 3DS file is damaged: a chunk has a length that does not fit.');

/** Calls `visit` for each chunk in [start, end): its id, where its data starts and where it ends. */
function each(
  view: DataView,
  start: number,
  end: number,
  visit: (id: number, data: number, end: number) => void,
): void {
  let at = start;
  while (at + 6 <= end) {
    const id = view.getUint16(at, true);
    const length = view.getUint32(at + 2, true);
    if (length < 6 || at + length > end) throw damaged();
    visit(id, at + 6, at + length);
    at += length;
  }
}

/** A zero-terminated string at `at`, and where the data after it starts. */
function cstring(view: DataView, at: number, end: number): [string, number] {
  let stop = at;
  while (stop < end && view.getUint8(stop) !== 0) stop++;
  if (stop >= end) throw damaged();
  const text = new TextDecoder('windows-1252').decode(new Uint8Array(view.buffer, view.byteOffset + at, stop - at));
  return [text, stop + 1];
}

function readMesh(view: DataView, start: number, end: number): Mesh {
  const mesh: Mesh = { vertices: [], faces: [], groups: [] };
  each(view, start, end, (id, data, stop) => {
    if (id === VERTICES) {
      const count = view.getUint16(data, true);
      if (2 + count * 12 > stop - data)
        throw new ImportError('The 3DS file has a vertex list that is longer than its data.');
      for (let i = 0; i < count * 3; i++) mesh.vertices.push(view.getFloat32(data + 2 + i * 4, true));
    } else if (id === FACES) {
      const count = view.getUint16(data, true);
      if (2 + count * 8 > stop - data)
        throw new ImportError('The 3DS file has a face list that is longer than its data.');
      for (let f = 0; f < count; f++) {
        for (let k = 0; k < 3; k++) mesh.faces.push(view.getUint16(data + 2 + f * 8 + k * 2, true));
      }
      each(view, data + 2 + count * 8, stop, (sub, subData, subEnd) => {
        if (sub !== FACE_GROUP) return;
        const [material, after] = cstring(view, subData, subEnd);
        const n = view.getUint16(after, true);
        if (2 + n * 2 > subEnd - after)
          throw new ImportError('The 3DS file has a face group that is longer than its data.');
        const faces: number[] = [];
        for (let i = 0; i < n; i++) faces.push(view.getUint16(after + 2 + i * 2, true));
        mesh.groups.push({ material, faces });
      });
    }
  });
  return mesh;
}

function readMaterial(view: DataView, start: number, end: number, into: Map<string, SoupMaterial>): void {
  let name = '';
  let color = '#cccccc';
  let opacity = 1;
  each(view, start, end, (id, data, stop) => {
    if (id === MATERIAL_NAME) name = cstring(view, data, stop)[0];
    else if (id === DIFFUSE) {
      each(view, data, stop, (kind, colorData, colorEnd) => {
        const rgb = readColor(view, kind, colorData, colorEnd);
        if (rgb) color = toHex(rgb[0], rgb[1], rgb[2]);
      });
    } else if (id === TRANSPARENCY) {
      each(view, data, stop, (kind, valueData, valueEnd) => {
        if (kind === PERCENT_INT && valueEnd - valueData >= 2)
          opacity = clamp(1 - view.getUint16(valueData, true) / 100);
        else if (kind === PERCENT_FLOAT && valueEnd - valueData >= 4)
          opacity = clamp(1 - view.getFloat32(valueData, true) / 100);
      });
    }
  });
  if (name) into.set(name, { name, color, opacity });
}

function readColor(view: DataView, kind: number, at: number, end: number): [number, number, number] | null {
  if (kind === COLOR_FLOAT || kind === COLOR_FLOAT_LINEAR) {
    if (end - at < 12) throw damaged();
    return [view.getFloat32(at, true), view.getFloat32(at + 4, true), view.getFloat32(at + 8, true)];
  }
  if (kind === COLOR_BYTE || kind === COLOR_BYTE_LINEAR) {
    if (end - at < 3) throw damaged();
    return [view.getUint8(at) / 255, view.getUint8(at + 1) / 255, view.getUint8(at + 2) / 255];
  }
  return null;
}

function clamp(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0.05, v)) : 1;
}
