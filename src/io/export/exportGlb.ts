import { type ExportMesh, toMetresYUp } from '../meshExport';

/**
 * Binary glTF 2.0 (GLB), in metres with Y up as the format requires. One mesh with a
 * primitive per material; translucent materials use alpha blending. It is written
 * directly rather than through three's `GLTFExporter`, which needs browser-only
 * `FileReader` and `Blob` support and so cannot be tested here.
 */
export function writeGlb(mesh: ExportMesh): Uint8Array {
  const count = mesh.positions.length / 3;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) {
    const p = toMetresYUp(mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!);
    const n = toMetresYUp(mesh.normals[v * 3]!, mesh.normals[v * 3 + 1]!, mesh.normals[v * 3 + 2]!, 1);
    positions.set(p, v * 3);
    normals.set(n, v * 3);
  }
  const positionBytes = positions.byteLength;
  const bin = new Uint8Array(positionBytes + normals.byteLength);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(normals.buffer), positionBytes);

  const accessors: object[] = [];
  const primitives: object[] = [];
  const materials: object[] = [];
  mesh.parts.forEach((part, index) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let v = part.start; v < part.start + part.count; v++) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, positions[v * 3 + k]!);
        max[k] = Math.max(max[k]!, positions[v * 3 + k]!);
      }
    }
    const positionAccessor = accessors.length;
    accessors.push({
      bufferView: 0,
      byteOffset: part.start * 12,
      componentType: 5126,
      count: part.count,
      type: 'VEC3',
      min,
      max,
    });
    accessors.push({
      bufferView: 1,
      byteOffset: part.start * 12,
      componentType: 5126,
      count: part.count,
      type: 'VEC3',
    });
    primitives.push({
      attributes: { POSITION: positionAccessor, NORMAL: positionAccessor + 1 },
      material: index,
      mode: 4,
    });
    const [r, g, b] = part.material.color;
    materials.push({
      name: part.material.name,
      pbrMetallicRoughness: {
        baseColorFactor: [r, g, b, part.material.opacity],
        metallicFactor: 0,
        roughnessFactor: 1,
      },
      alphaMode: part.material.opacity < 1 ? 'BLEND' : 'OPAQUE',
      doubleSided: true,
    });
  });

  const json = {
    asset: { version: '2.0', generator: 'Boxelino' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Model', mesh: 0 }],
    meshes: [{ name: 'Model', primitives }],
    materials,
    accessors,
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes, target: 34962 },
      { buffer: 0, byteOffset: positionBytes, byteLength: normals.byteLength, target: 34962 },
    ],
    buffers: [{ byteLength: bin.length }],
  };

  const jsonBytes = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const binBytes = pad(bin, 0);
  const total = 12 + 8 + jsonBytes.length + 8 + binBytes.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  const binAt = 20 + jsonBytes.length;
  view.setUint32(binAt, binBytes.length, true);
  view.setUint32(binAt + 4, 0x004e4942, true); // "BIN\0"
  out.set(binBytes, binAt + 8);
  return out;
}

function pad(bytes: Uint8Array, fill: number): Uint8Array {
  const length = Math.ceil(bytes.length / 4) * 4;
  if (length === bytes.length) return bytes;
  const out = new Uint8Array(length).fill(fill);
  out.set(bytes);
  return out;
}
