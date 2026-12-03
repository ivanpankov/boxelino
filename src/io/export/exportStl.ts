import type { ExportMesh } from '../meshExport';

/**
 * Binary STL, in millimetres and the model's own Z-up axes (what slicers expect).
 * 80-byte header, a triangle count, then per triangle a normal, three vertices and a
 * zero attribute word.
 */
export function writeStl(mesh: ExportMesh): Uint8Array {
  const bytes = new Uint8Array(84 + mesh.triangleCount * 50);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('Boxelino binary STL (millimetres)'), 0);
  view.setUint32(80, mesh.triangleCount, true);
  let at = 84;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const base = t * 9;
    // The normal of the face, which is what the triangle is a piece of.
    for (let k = 0; k < 3; k++) view.setFloat32(at + k * 4, mesh.normals[base + k]!, true);
    for (let k = 0; k < 9; k++) view.setFloat32(at + 12 + k * 4, mesh.positions[base + k]!, true);
    view.setUint16(at + 48, 0, true);
    at += 50;
  }
  return bytes;
}
