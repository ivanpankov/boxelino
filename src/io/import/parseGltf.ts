import { Matrix4, Quaternion, Vector3 } from 'three';
import { ImportError, type TriangleSoup, emptySoup, toHex } from './soup';

interface Json {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }[];
  meshes?: {
    primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[];
  }[];
  materials?: { name?: string; alphaMode?: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  accessors?: {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
    normalized?: boolean;
  }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { uri?: string; byteLength: number }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const MAX_NODE_DEPTH = 64;

/**
 * Reads a binary glTF (GLB), or a .gltf whose buffers are embedded as data URIs. glTF is in
 * metres with Y up; the soup comes out in millimetres with Z up. Triangle primitives only
 * (strips and fans are skipped).
 */
export function parseGltf(bytes: Uint8Array): TriangleSoup {
  const { json, bin } = split(bytes);
  const buffers = (json.buffers ?? []).map((b, i) => {
    if (i === 0 && bin && !b.uri) return bin;
    if (b.uri?.startsWith('data:')) return decodeDataUri(b.uri);
    throw new ImportError('The glTF file refers to a separate buffer file, which cannot be opened here. Use a GLB.');
  });

  const read = (accessorIndex: number): { data: number[]; size: number } => {
    const accessor = json.accessors?.[accessorIndex];
    if (!accessor) throw new ImportError('The glTF file refers to an accessor that does not exist.');
    const size = COMPONENTS[accessor.type];
    if (!size) throw new ImportError(`The glTF file uses an accessor type (${accessor.type}) that is not supported.`);
    const out: number[] = [];
    if (accessor.bufferView === undefined) return { data: new Array(accessor.count * size).fill(0), size };
    const view = json.bufferViews?.[accessor.bufferView];
    const buffer = view && buffers[view.buffer];
    if (!view || !buffer) throw new ImportError('The glTF file refers to data that is not in the file.');
    const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const bytesPer = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType];
    if (!bytesPer) throw new ImportError('The glTF file uses a data type that is not supported.');
    const stride = view.byteStride ?? size * bytesPer;
    const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    for (let i = 0; i < accessor.count; i++) {
      for (let k = 0; k < size; k++) {
        const at = base + i * stride + k * bytesPer;
        if (at + bytesPer > buffer.byteLength) throw new ImportError('The glTF file is cut short.');
        out.push(
          accessor.componentType === 5126
            ? dv.getFloat32(at, true)
            : accessor.componentType === 5125
              ? dv.getUint32(at, true)
              : accessor.componentType === 5123
                ? dv.getUint16(at, true)
                : accessor.componentType === 5122
                  ? dv.getInt16(at, true)
                  : accessor.componentType === 5121
                    ? dv.getUint8(at)
                    : dv.getInt8(at),
        );
      }
    }
    return { data: out, size };
  };

  const soup = emptySoup();
  const materialMap = new Map<number, number>();
  const materialOf = (index: number | undefined): number => {
    if (index === undefined) return -1;
    let mapped = materialMap.get(index);
    if (mapped === undefined) {
      const m = json.materials?.[index];
      const f = m?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
      mapped = soup.materials.length;
      soup.materials.push({
        name: m?.name || `Material ${index + 1}`,
        color: toHex(f[0] ?? 1, f[1] ?? 1, f[2] ?? 1),
        opacity: m?.alphaMode === 'BLEND' ? Math.min(1, Math.max(0.05, f[3] ?? 1)) : 1,
      });
      materialMap.set(index, mapped);
    }
    return mapped;
  };

  // glTF's metres and Y up to millimetres and Z up.
  const convert = new Matrix4().set(1000, 0, 0, 0, 0, 0, -1000, 0, 0, 1000, 0, 0, 0, 0, 0, 1);
  const point = new Vector3();
  let used = false;

  const addMesh = (meshIndex: number, world: Matrix4) => {
    const mesh = json.meshes?.[meshIndex];
    if (!mesh) return;
    const matrix = convert.clone().multiply(world);
    const mirrored = matrix.determinant() < 0;
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? 4) !== 4 || primitive.attributes.POSITION === undefined) continue;
      const positions = read(primitive.attributes.POSITION).data;
      const indices =
        primitive.indices !== undefined
          ? read(primitive.indices).data
          : Array.from({ length: positions.length / 3 }, (_, i) => i);
      const material = materialOf(primitive.material);
      const first = soup.vertices.length / 3;
      for (let i = 0; i < positions.length; i += 3) {
        point.set(positions[i]!, positions[i + 1]!, positions[i + 2]!).applyMatrix4(matrix);
        soup.vertices.push(point.x, point.y, point.z);
      }
      for (let i = 0; i + 2 < indices.length; i += 3) {
        const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
        if (a >= positions.length / 3 || b >= positions.length / 3 || c >= positions.length / 3)
          throw new ImportError('The glTF file has a triangle that refers to a vertex that does not exist.');
        soup.triangles.push(first + a, first + (mirrored ? c : b), first + (mirrored ? b : c));
        soup.triangleMaterial.push(material);
      }
      used = true;
    }
  };

  const visit = (nodeIndex: number, parent: Matrix4, depth: number) => {
    const node = json.nodes?.[nodeIndex];
    if (!node || depth > MAX_NODE_DEPTH) return;
    const local =
      node.matrix?.length === 16
        ? new Matrix4().fromArray(node.matrix)
        : new Matrix4().compose(
            new Vector3(...((node.translation ?? [0, 0, 0]) as [number, number, number])),
            new Quaternion(...((node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number])),
            new Vector3(...((node.scale ?? [1, 1, 1]) as [number, number, number])),
          );
    const world = parent.clone().multiply(local);
    if (node.mesh !== undefined) addMesh(node.mesh, world);
    for (const child of node.children ?? []) visit(child, world, depth + 1);
  };

  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? (json.nodes ?? []).map((_, i) => i);
  for (const root of roots) visit(root, new Matrix4(), 0);
  if (!used || !soup.triangles.length) throw new ImportError('The glTF file has no triangle meshes.');
  return soup;
}

function split(bytes: Uint8Array): { json: Json; bin: Uint8Array | null } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 20 && view.getUint32(0, true) === 0x46546c67) {
    let at = 12;
    let json: Json | null = null;
    let bin: Uint8Array | null = null;
    while (at + 8 <= bytes.length) {
      const length = view.getUint32(at, true);
      const type = view.getUint32(at + 4, true);
      const body = bytes.subarray(at + 8, at + 8 + length);
      if (type === 0x4e4f534a) json = parseJson(new TextDecoder().decode(body));
      else if (type === 0x004e4942 && !bin) bin = body;
      at += 8 + length + ((4 - (length % 4)) % 4);
    }
    if (!json) throw new ImportError('The GLB file has no JSON part.');
    return { json, bin };
  }
  return { json: parseJson(new TextDecoder().decode(bytes)), bin: null };
}

function parseJson(text: string): Json {
  try {
    return JSON.parse(text) as Json;
  } catch {
    throw new ImportError('This is not a valid glTF file.');
  }
}

function decodeDataUri(uri: string): Uint8Array {
  const comma = uri.indexOf(',');
  if (comma < 0 || !uri.slice(0, comma).endsWith(';base64'))
    throw new ImportError('The glTF file has a buffer that cannot be read.');
  const binary = atob(uri.slice(comma + 1));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
