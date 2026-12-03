import { ImportError, MAX_IMPORT_TRIANGLES, type TriangleSoup, emptySoup } from './soup';

/** Millimetres in one drawing unit, by `$INSUNITS` code. Code 0 (unitless) and unknown codes mean millimetres. */
const MM_PER_UNIT: Record<number, number> = {
  1: 25.4, // inches
  2: 304.8, // feet
  3: 1_609_344, // miles
  4: 1, // millimetres
  5: 10, // centimetres
  6: 1000, // metres
  7: 1_000_000, // kilometres
  8: 0.0000254, // microinches
  9: 0.0254, // mils
  10: 914.4, // yards
  11: 1e-7, // angstroms
  12: 1e-6, // nanometres
  13: 1e-3, // microns
  14: 100, // decimetres
  15: 10_000, // dekametres
  16: 100_000, // hectometres
  17: 1e12, // gigametres
  18: 1.495978707e14, // astronomical units
  19: 9.4607304725808e18, // light years
  20: 3.0856775814914e19, // parsecs
};

/** Names of what a DXF may hold that Import ignores, as `[one, many]`, for the message when nothing can be imported. */
const KINDS: Record<string, [string, string]> = {
  LINE: ['line', 'lines'],
  ARC: ['arc', 'arcs'],
  CIRCLE: ['circle', 'circles'],
  ELLIPSE: ['ellipse', 'ellipses'],
  SPLINE: ['spline', 'splines'],
  LWPOLYLINE: ['polyline', 'polylines'],
  POLYLINE: ['polyline', 'polylines'],
  SOLID: ['solid', 'solids'],
  '3DSOLID': ['3D solid', '3D solids'],
  SURFACE: ['surface', 'surfaces'],
  BODY: ['body', 'bodies'],
  REGION: ['region', 'regions'],
  INSERT: ['block reference', 'block references'],
  MINSERT: ['block reference', 'block references'],
  TEXT: ['text', 'texts'],
  MTEXT: ['text', 'texts'],
  HATCH: ['hatch', 'hatches'],
  POINT: ['point', 'points'],
  DIMENSION: ['dimension', 'dimensions'],
  LEADER: ['leader', 'leaders'],
  IMAGE: ['image', 'images'],
  VIEWPORT: ['viewport', 'viewports'],
};
/** How many kinds the message names before it says "and others". */
const NAMED_KINDS = 5;

/** What a polyline holds, from its flags: a polyface mesh, a polygon mesh, or something Import ignores. */
interface Polyline {
  kind: 'polyface' | 'mesh' | 'ignored';
  flags: number;
  /** The mesh's rows (M) and columns (N), or a polyface's vertex and face counts. */
  m: number;
  n: number;
  positions: number[];
  faces: number[][];
}

/**
 * Reads the 3D faces, meshes and polyface or polygon-mesh polylines of an ASCII DXF into triangles.
 * Everything else is ignored. Lengths follow `$INSUNITS` (millimetres when it is missing or 0); the
 * axes are used as they are, with Z up. Block definitions are not read.
 */
export function parseDxf(bytes: Uint8Array): TriangleSoup {
  if (startsWith(bytes, 'AutoCAD Binary DXF'))
    throw new ImportError('This is a binary DXF file. Save it as an ASCII DXF and import that.');
  const lines = decode(bytes).split(/\r?\n/);
  if (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop();
  if (lines.length % 2 !== 0) throw new ImportError('The DXF file is cut short: it ends in the middle of a line pair.');

  const count = lines.length / 2;
  const codes = new Int32Array(count);
  const values: string[] = new Array(count);
  for (let k = 0; k < count; k++) {
    const raw = lines[2 * k]!.trim();
    const code = Number(raw);
    if (raw === '' || !Number.isInteger(code))
      throw new ImportError(
        `Line ${2 * k + 1}: this is not a DXF file (expected a group code, found “${raw.slice(0, 20)}”).`,
      );
    codes[k] = code;
    values[k] = lines[2 * k + 1]!.trim();
  }
  if (!count || codes[0] !== 0) throw new ImportError('This is not a DXF file.');

  const soup = emptySoup();
  const tally = new Map<string, number>();
  let scale = 1;
  let section = '';
  let polyline: Polyline | null = null;

  const number = (pair: number): number => {
    const v = Number(values[pair]);
    if (!Number.isFinite(v)) throw new ImportError(`Line ${2 * pair + 2}: a coordinate is not a number.`);
    return v;
  };
  const triangle = (a: number[], b: number[], c: number[]) => {
    if (soup.triangles.length / 3 >= MAX_IMPORT_TRIANGLES)
      throw new ImportError('The DXF file has more triangles tha Boxelino can import.');
    for (const p of [a, b, c]) {
      soup.triangles.push(soup.vertices.length / 3);
      soup.vertices.push(p[0]! * scale, p[1]! * scale, p[2]! * scale);
    }
  };
  /** Triangles fanned from the first corner of a polygon given as points. */
  const fan = (points: number[][]) => {
    for (let k = 1; k + 1 < points.length; k++) triangle(points[0]!, points[k]!, points[k + 1]!);
  };
  const entityEnd = (from: number): number => {
    let end = from + 1;
    while (end < count && codes[end] !== 0) end++;
    return end;
  };

  const finishPolyline = () => {
    const p = polyline;
    polyline = null;
    if (!p) return;
    if (p.kind === 'polyface') {
      const vertexCount = p.positions.length / 3;
      for (const face of p.faces) {
        const corners = face.map((index) => {
          if (index < 1 || index > vertexCount)
            throw new ImportError('The DXF file has a polyface face that refers to a vertex that does not exist.');
          return [p.positions[(index - 1) * 3]!, p.positions[(index - 1) * 3 + 1]!, p.positions[(index - 1) * 3 + 2]!];
        });
        if (corners.length >= 3) fan(corners);
      }
    } else if (p.kind === 'mesh') {
      if (p.m * p.n !== p.positions.length / 3)
        throw new ImportError('The DXF file has a polygon mesh whose vertex count does not match its size.');
      const vertex = (i: number, j: number): number[] => {
        const at = (i * p.n + j) * 3;
        return [p.positions[at]!, p.positions[at + 1]!, p.positions[at + 2]!];
      };
      const closedM = (p.flags & 1) !== 0;
      const closedN = (p.flags & 32) !== 0;
      for (let i = 0; i < p.m - (closedM ? 0 : 1); i++) {
        for (let j = 0; j < p.n - (closedN ? 0 : 1); j++) {
          const i2 = (i + 1) % p.m;
          const j2 = (j + 1) % p.n;
          fan([vertex(i, j), vertex(i2, j), vertex(i2, j2), vertex(i, j2)]);
        }
      }
    }
  };

  const face3d = (from: number, to: number) => {
    const corners: (number[] | undefined)[] = [];
    // Corner n is written as codes 10 + n (x), 20 + n (y) and 30 + n (z).
    for (let k = from; k < to; k++) {
      const code = codes[k]!;
      const n = code % 10;
      const axis = Math.floor(code / 10) - 1;
      if (n > 3 || axis < 0 || axis > 2 || code < 10 || code > 33) continue;
      const corner = (corners[n] ??= [0, 0, 0]);
      corner[axis] = number(k);
    }
    if (!corners[0] || !corners[1] || !corners[2])
      throw new ImportError(`Line ${2 * from}: a 3D face has fewer than three corners.`);
    const fourth = corners[3];
    const same = !fourth || (fourth[0] === corners[2][0] && fourth[1] === corners[2][1] && fourth[2] === corners[2][2]);
    if (same) triangle(corners[0], corners[1], corners[2]);
    else fan([corners[0], corners[1], corners[2], fourth]);
  };

  const meshEntity = (from: number, to: number) => {
    const positions: number[][] = [];
    const ints: number[] = [];
    let mode: 'none' | 'vertices' | 'faces' = 'none';
    let remaining = 0;
    let current: number[] | null = null;
    for (let k = from; k < to; k++) {
      const code = codes[k]!;
      if (mode === 'none') {
        if (code === 92 || code === 93) {
          const n = Number(values[k]);
          if (!Number.isInteger(n) || n < 0 || n > to - from)
            throw new ImportError('The DXF file has a mesh that claims more data than the file holds.');
          mode = code === 92 ? 'vertices' : 'faces';
          remaining = n;
        }
        continue;
      }
      if (mode === 'vertices') {
        if (code === 10) current = [number(k), 0, 0];
        else if (code === 20 && current) current[1] = number(k);
        else if (code === 30 && current) {
          current[2] = number(k);
          positions.push(current);
          current = null;
          if (--remaining === 0) mode = 'none';
        }
      } else if (code === 90) {
        ints.push(Number(values[k]));
        if (--remaining === 0) mode = 'none';
      }
    }
    for (let k = 0; k < ints.length;) {
      const n = ints[k++]!;
      if (!Number.isInteger(n) || n < 3 || k + n > ints.length)
        throw new ImportError('The DXF file has a mesh face list that is cut short or malformed.');
      const corners = ints.slice(k, k + n).map((index) => {
        const p = positions[index];
        if (!p) throw new ImportError('The DXF file has a mesh face that refers to a vertex that does not exist.');
        return p;
      });
      k += n;
      fan(corners);
    }
  };

  const vertexRecord = (p: Polyline, from: number, to: number) => {
    let flags = 0;
    const xyz = [0, 0, 0];
    const face: number[] = [];
    for (let k = from; k < to; k++) {
      const code = codes[k]!;
      if (code === 70) flags = Number(values[k]) | 0;
      else if (code === 10) xyz[0] = number(k);
      else if (code === 20) xyz[1] = number(k);
      else if (code === 30) xyz[2] = number(k);
      else if (code >= 71 && code <= 74) {
        const index = Number(values[k]);
        if (Number.isInteger(index) && index !== 0) face.push(Math.abs(index));
      }
    }
    if (p.kind === 'polyface') {
      if ((flags & 128) !== 0 && (flags & 64) === 0) p.faces.push(face);
      else p.positions.push(...xyz);
    } else {
      p.positions.push(...xyz);
    }
  };

  for (let pos = 0; pos < count;) {
    const code = codes[pos]!;
    const value = values[pos]!;
    if (code === 9 && section === 'HEADER' && value === '$INSUNITS' && pos + 1 < count) {
      const unit = Number(values[pos + 1]);
      scale = MM_PER_UNIT[unit] ?? 1;
      pos += 2;
      continue;
    }
    if (code !== 0) {
      pos++;
      continue;
    }
    if (value === 'SECTION') {
      section = pos + 1 < count && codes[pos + 1] === 2 ? values[pos + 1]! : '';
      pos += 2;
      continue;
    }
    if (value === 'ENDSEC') {
      finishPolyline();
      section = '';
      pos++;
      continue;
    }
    if (value === 'EOF') break;
    if (section !== 'ENTITIES') {
      pos++;
      continue;
    }

    const end = entityEnd(pos);
    if (value === 'VERTEX' && polyline) {
      if (polyline.kind !== 'ignored') vertexRecord(polyline, pos + 1, end);
    } else if (value === 'SEQEND') {
      finishPolyline();
    } else {
      finishPolyline();
      if (value === '3DFACE') face3d(pos + 1, end);
      else if (value === 'MESH') meshEntity(pos + 1, end);
      else if (value === 'POLYLINE') {
        let flags = 0;
        let m = 0;
        let n = 0;
        for (let k = pos + 1; k < end; k++) {
          if (codes[k] === 70) flags = Number(values[k]) | 0;
          else if (codes[k] === 71) m = Number(values[k]) | 0;
          else if (codes[k] === 72) n = Number(values[k]) | 0;
        }
        const kind = (flags & 64) !== 0 ? 'polyface' : (flags & 16) !== 0 ? 'mesh' : 'ignored';
        polyline = { kind, flags, m, n, positions: [], faces: [] };
        if (kind === 'ignored') tally.set(value, (tally.get(value) ?? 0) + 1);
      } else tally.set(value, (tally.get(value) ?? 0) + 1);
    }
    pos = end;
  }
  finishPolyline();

  if (!soup.triangles.length) throw new ImportError(emptyMessage(tally));
  return soup;
}

/** UTF-8, or Windows-1252 for the older files that are not. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function startsWith(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
}

/** "The DXF file has no 3D faces or meshes. It holds 412 lines and 3 arcs." */
function emptyMessage(tally: Map<string, number>): string {
  const head = 'The DXF file has no 3D faces or meshes to import.';
  const parts = [...tally.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([type, n]) => {
      const [one, many] = KINDS[type] ?? [type.toLowerCase(), `${type.toLowerCase()}s`];
      return `${n} ${n === 1 ? one : many}`;
    });
  if (!parts.length) return `${head} It holds no drawing entities.`;
  const shown = parts.slice(0, NAMED_KINDS);
  const list = shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
  return `${head} It holds ${list}${parts.length > NAMED_KINDS ? ' and others' : ''}. Export the model as 3D faces or a mesh.`;
}
