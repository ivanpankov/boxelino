import { hash2 } from '../noise';

/** A colour as red, green and blue bytes (0..255), mixed as they are rather than in linear light: the textures are drawn the way a painter would. */
export type RGB = readonly [number, number, number];

/** The pixel being drawn, which the helpers change. */
export type Pixel = [number, number, number];

/** Draws one pixel: `u` and `v` are the pixel centre within one repeat (0..1); write the colour into `out`. */
export type PixelFunction = (u: number, v: number, out: Pixel) => void;

export const clamp = (x: number, lo = 0, hi = 1): number => (x < lo ? lo : x > hi ? hi : x);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Writes `a` blended towards `b` by `t` into `out`. */
export function mixInto(out: Pixel, a: RGB, b: RGB, t: number): void {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
}

/** Blends what is in `out` towards `colour` by `t`. */
export function blendOver(out: Pixel, colour: RGB, t: number): void {
  out[0] += (colour[0] - out[0]) * t;
  out[1] += (colour[1] - out[1]) * t;
  out[2] += (colour[2] - out[2]) * t;
}

/** Multiplies `out` by `k` (brighter above 1, darker below). */
export function scaleInto(out: Pixel, k: number): void {
  out[0] *= k;
  out[1] *= k;
  out[2] *= k;
}

/** Coverage of a shape by a pixel, from the signed distance to its edge in pixels (positive inside). */
export const coverage = (distance: number): number => clamp(distance + 0.5);

/** One of `options` chosen by a lattice cell's hash. */
export function pick<T>(options: readonly T[], x: number, y: number, seed: number): T {
  return options[Math.floor(hash2(x, y, seed) * options.length) % options.length]!;
}

/** Draws a `size` by `size` image, one full repeat, row by row from v = 0. */
export function render(size: number, pixel: PixelFunction): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4);
  const out: Pixel = [0, 0, 0];
  let i = 0;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      pixel((x + 0.5) / size, v, out);
      data[i++] = out[0]!;
      data[i++] = out[1]!;
      data[i++] = out[2]!;
      data[i++] = 255;
    }
  }
  return data;
}

/** Writes `colour` into `out`. */
export function setInto(out: Pixel, colour: RGB): void {
  out[0] = colour[0];
  out[1] = colour[1];
  out[2] = colour[2];
}
