/** A colour material as it comes from a file. */
export interface SoupMaterial {
  name: string;
  /** `#rrggbb`. */
  color: string;
  opacity: number;
}

/**
 * Triangles as a file gives them, already in the model's axes (millimetres, Z up) and
 * turned counter-clockwise seen from outside. Vertices are not shared or welded yet.
 */
export interface TriangleSoup {
  /** x, y, z per vertex. */
  vertices: number[];
  /** Three vertex indices per triangle. */
  triangles: number[];
  materials: SoupMaterial[];
  /** The material of each triangle (an index into `materials`), or -1 for none. Empty when there are no materials. */
  triangleMaterial: number[];
}

export function emptySoup(): TriangleSoup {
  return { vertices: [], triangles: [], materials: [], triangleMaterial: [] };
}

/** A file that cannot be imported; the message is for the person. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

export function toHex(r: number, g: number, b: number): string {
  const c = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Axes of the interchange formats (metres, Y up) to the model's (millimetres, Z up). The inverse of `toMetresYUp`. */
export function fromMetresYUp(x: number, y: number, z: number, scale = 1000): [number, number, number] {
  return [x * scale, -z * scale, y * scale];
}

/** The most triangles any reader accepts in one file: beyond it the import would not fit in memory. */
export const MAX_IMPORT_TRIANGLES = 10_000_000;
