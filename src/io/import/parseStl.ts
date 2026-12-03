import { ImportError, type TriangleSoup, emptySoup } from './soup';

/** Reads binary or ASCII STL (millimetres, Z up, as the format is used by slicers and CAD). */
export function parseStl(bytes: Uint8Array): TriangleSoup {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 84) {
    const count = view.getUint32(80, true);
    if (84 + count * 50 === bytes.length) return binary(view, count);
  }
  const text = new TextDecoder().decode(bytes);
  if (/^\s*solid/i.test(text) && /facet/i.test(text)) return ascii(text);
  throw new ImportError('This is not a valid STL file.');
}

function binary(view: DataView, count: number): TriangleSoup {
  const soup = emptySoup();
  for (let t = 0; t < count; t++) {
    const at = 84 + t * 50;
    for (let k = 0; k < 9; k++) soup.vertices.push(view.getFloat32(at + 12 + k * 4, true));
    soup.triangles.push(t * 3, t * 3 + 1, t * 3 + 2);
  }
  return soup;
}

function ascii(text: string): TriangleSoup {
  const soup = emptySoup();
  const numbers = [...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)];
  if (numbers.length % 3 !== 0) throw new ImportError('The STL file ends in the middle of a facet.');
  for (const m of numbers) {
    const v = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (v.some((x) => !Number.isFinite(x)))
      throw new ImportError('The STL file has a coordinate that is not a number.');
    soup.vertices.push(...v);
  }
  for (let t = 0; t < numbers.length / 3; t++) soup.triangles.push(t * 3, t * 3 + 1, t * 3 + 2);
  return soup;
}
