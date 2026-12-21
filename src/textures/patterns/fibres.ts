import { fbm, valueNoise } from '../noise';
import { type RGB, blendOver, mixInto, render, smoothstep } from './shared';

/**
 * One sheet of straight-grained wood with no joints, cut along the fibres (quarter-sawn): no growth lines
 * or arches, only fine fibres along the repeat's width, short pale and dark dashes where the cut opens a
 * pore, long bands of tone and a soft mottle. Every term is periodic in the repeat, so it tiles by
 * construction.
 */
export interface FibresParams {
  seed: number;
  /** The wood's lighter and darker tone, and the colour of the pale dashes. */
  light: RGB;
  dark: RGB;
  pale: RGB;
  /** How strong the fine fibres and the specks of the surface are (0..1). */
  fibres: number;
  /** How strong the long bands of tone along the grain and the soft mottle across them are (0..1). */
  bands: number;
  mottle: number;
  /** How strong the short pale dashes and the short dark ones are (0..1). */
  dashes: number;
  pores: number;
}

export function fibres(size: number, p: FibresParams): Uint8ClampedArray {
  const s = p.seed;
  return render(size, (u, v, out) => {
    // Fibres are straight, but not ruled: they wander a little up and down along the sheet.
    const w = v + (fbm(u, v, 3, 3, 2, s + 5) - 0.5) * 0.03 + (valueNoise(u, v, 12, 24, s + 7) - 0.5) * 0.004;
    let t = 0.5;
    // Long bands of darker and lighter wood, and the blotches that make it shimmer across them.
    t += (fbm(u, w, 2, 9, 3, s + 9) - 0.5) * p.bands * 1.6;
    // Its blotches are pushed about, or they would show the squares of the noise.
    t += (fbm(u + (fbm(u, v, 7, 5, 2, s + 11) - 0.5) * 0.1, v, 22, 8, 3, s + 13) - 0.5) * p.mottle;
    // Fibres of two thicknesses, and a speck for every pixel or so.
    t +=
      (valueNoise(u, w, 18, 150, s + 17) -
        0.5 +
        (valueNoise(u, w, 56, 330, s + 19) - 0.5) +
        (valueNoise(u, v, 512, 384, s + 23) - 0.5) * 1.4) *
      p.fibres;
    // Each row of dashes starts at its own place, so that they never line up into columns.
    const along = u + valueNoise(0, w, 1, 32, s + 27) * 0.06;
    // Open pores, cut lengthwise: short dark dashes.
    t += smoothstep(0.66, 0.9, valueNoise(along, w, 56, 300, s + 29)) * p.pores;
    mixInto(out, p.light, p.dark, t);
    // Pale dashes, gathered more in some places than others.
    const dash = smoothstep(0.64, 0.9, valueNoise(along, w, 44, 330, s + 31));
    if (dash > 0) blendOver(out, p.pale, dash * p.dashes * (0.4 + 1.2 * valueNoise(u, v, 7, 9, s + 37)));
  });
}
