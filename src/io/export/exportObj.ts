import { type ExportMesh, type ExportMaterial, toMetresYUp } from '../meshExport';

/**
 * OBJ and its .mtl, in metres with Y up (the common interchange convention; glTF uses
 * it too). Faces are triangles with vertex normals, grouped by material.
 */
export function writeObj(mesh: ExportMesh, mtlName: string): { obj: string; mtl: string } {
  const names = materialNames(mesh.parts.map((p) => p.material));
  const lines: string[] = ['# Boxelino', '# units: metres, Y up', `mtllib ${mtlName}`];
  const positions = new Map<string, number>();
  const normals = new Map<string, number>();
  const vertices: string[] = [];
  const vertexNormals: string[] = [];
  const faces: string[] = [];

  for (const part of mesh.parts) {
    faces.push(`usemtl ${names.get(part.material)!}`);
    for (let v = part.start; v < part.start + part.count; v += 3) {
      const refs: string[] = [];
      for (let k = 0; k < 3; k++) {
        const i = (v + k) * 3;
        const p = toMetresYUp(mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!);
        const n = toMetresYUp(mesh.normals[i]!, mesh.normals[i + 1]!, mesh.normals[i + 2]!, 1);
        const pk = p.map((x) => x.toFixed(6)).join(' ');
        const nk = n.map((x) => x.toFixed(5)).join(' ');
        let pi = positions.get(pk);
        if (pi === undefined) {
          pi = positions.size + 1;
          positions.set(pk, pi);
          vertices.push(`v ${pk}`);
        }
        let ni = normals.get(nk);
        if (ni === undefined) {
          ni = normals.size + 1;
          normals.set(nk, ni);
          vertexNormals.push(`vn ${nk}`);
        }
        refs.push(`${pi}//${ni}`);
      }
      faces.push(`f ${refs.join(' ')}`);
    }
  }

  const mtl = ['# Boxelino'];
  for (const [material, name] of names) {
    const [r, g, b] = material.color;
    mtl.push(
      `newmtl ${name}`,
      `Kd ${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`,
      'Ks 0 0 0',
      `d ${material.opacity.toFixed(4)}`,
      'illum 1',
    );
  }
  return { obj: [...lines, ...vertices, ...vertexNormals, ...faces, ''].join('\n'), mtl: mtl.join('\n') + '\n' };
}

/** Names that are safe in an .mtl file and unique. */
function materialNames(materials: ExportMaterial[]): Map<ExportMaterial, string> {
  const used = new Set<string>();
  const out = new Map<ExportMaterial, string>();
  for (const material of materials) {
    const base = material.name.replace(/[^A-Za-z0-9_-]+/g, '_') || 'Material';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    out.set(material, name);
  }
  return out;
}
