import { ImportError, type SoupMaterial, type TriangleSoup, emptySoup, fromMetresYUp, toHex } from './soup';

export interface ObjOptions {
  /** Millimetres per file unit: 1000 for metres (the default), 1 for millimetres. */
  scale?: number;
  /** True (the default) when the file's up axis is Y. */
  yUp?: boolean;
}

/** Reads an OBJ: vertices and faces (polygons are fanned into triangles) and, with `mtl`, colours. */
export function parseObj(text: string, mtl?: string, options: ObjOptions = {}): TriangleSoup {
  const scale = options.scale ?? 1000;
  const yUp = options.yUp ?? true;
  const palette = mtl ? parseMtl(mtl) : new Map<string, SoupMaterial>();
  const soup = emptySoup();
  const materialIndex = new Map<string, number>();
  const positions: [number, number, number][] = [];
  let current = -1;

  const lines = text.split(/\r?\n/);
  for (const [n, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0];
    if (key === 'v') {
      const v = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
      if (v.some((x) => !Number.isFinite(x)))
        throw new ImportError(`Line ${n + 1}: a vertex has a coordinate that is not a number.`);
      positions.push(yUp ? fromMetresYUp(v[0]!, v[1]!, v[2]!, scale) : [v[0]! * scale, v[1]! * scale, v[2]! * scale]);
    } else if (key === 'usemtl') {
      const name = parts.slice(1).join(' ');
      const material = palette.get(name);
      if (!material) current = -1;
      else {
        if (!materialIndex.has(name)) {
          materialIndex.set(name, soup.materials.length);
          soup.materials.push(material);
        }
        current = materialIndex.get(name)!;
      }
    } else if (key === 'f') {
      const ids = parts.slice(1).map((token) => {
        const raw = Number(token.split('/')[0]);
        const index = raw < 0 ? positions.length + raw : raw - 1;
        if (!Number.isInteger(raw) || raw === 0 || index < 0 || index >= positions.length)
          throw new ImportError(`Line ${n + 1}: a face refers to a vertex that does not exist.`);
        return index;
      });
      if (ids.length < 3) throw new ImportError(`Line ${n + 1}: a face needs at least 3 vertices.`);
      // Vertices are copied per triangle: welding happens later, for every format alike.
      for (let k = 1; k + 1 < ids.length; k++) {
        for (const id of [ids[0]!, ids[k]!, ids[k + 1]!]) {
          soup.triangles.push(soup.vertices.length / 3);
          soup.vertices.push(...positions[id]!);
        }
        if (palette.size) soup.triangleMaterial.push(current);
      }
    }
  }
  if (!soup.triangles.length) throw new ImportError('The OBJ file has no faces.');
  return soup;
}

/** The materials of an .mtl file, by name: the diffuse colour and the opacity. */
export function parseMtl(text: string): Map<string, SoupMaterial> {
  const out = new Map<string, SoupMaterial>();
  let name: string | null = null;
  let color = '#cccccc';
  let opacity = 1;
  const flush = () => {
    if (name) out.set(name, { name, color, opacity });
  };
  for (const raw of text.split(/\r?\n/)) {
    const parts = raw.trim().split(/\s+/);
    const key = parts[0]?.toLowerCase();
    if (key === 'newmtl') {
      flush();
      name = parts.slice(1).join(' ');
      color = '#cccccc';
      opacity = 1;
    } else if (key === 'kd' && parts.length >= 4) color = toHex(Number(parts[1]), Number(parts[2]), Number(parts[3]));
    else if (key === 'd' && parts[1] !== undefined) opacity = clamp(Number(parts[1]));
    else if (key === 'tr' && parts[1] !== undefined) opacity = clamp(1 - Number(parts[1]));
  }
  flush();
  return out;
}

function clamp(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0.05, v)) : 1;
}

/** The first `mtllib` an OBJ names, if any. */
export function mtlLibraryOf(text: string): string | null {
  const m = /^\s*mtllib\s+(.+?)\s*$/m.exec(text);
  return m ? m[1]! : null;
}
