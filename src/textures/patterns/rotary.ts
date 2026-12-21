import { fbm, valueNoise } from '../noise';
import { type RGB, mixInto, render, smoothstep } from './shared';

/**
 * A sheet of veneer peeled round a log (rotary cut), the face of a plywood sheet: broad, wandering bands
 * of darker wood that loop into long islands. The bands are the contour lines of a slow, smooth surface
 * stretched along the repeat's width, each shading in gently and ending in a crisp edge. Every term is
 * periodic in the repeat, so it tiles by construction.
 */
export interface RotaryParams {
  seed: number;
  /** The colour between the bands and at their darkest. */
  light: RGB;
  dark: RGB;
  /** How many bands the surface's hills and hollows are cut into: more gives tighter, busier figures. */
  figure: number;
  /** Bands added across the sheet, so that the grain runs along it (a whole number). */
  lines: number;
  /** How strong the broad patches of tone, the long streaks along the grain and the fine grain are (0..1). */
  patches: number;
  streaks: number;
  grain: number;
}

/** Two samples a pixel, a quarter of a pixel either side across the grain, for the bands' crisp edges. */
const SUB = [-0.25, 0.25] as const;

export function rotary(size: number, p: RotaryParams): Uint8ClampedArray {
  const s = p.seed;
  return render(size, (u, v, out) => {
    // Pushed about before the surface is read, so that no band is a clean oval.
    const uw = u + (fbm(u, v, 4, 6, 2, s + 3) - 0.5) * 0.09;
    const vw = v + (fbm(u, v, 5, 9, 3, s + 5) - 0.5) * 0.07 + (valueNoise(u, v, 36, 48, s + 7) - 0.5) * 0.006;
    let t = 0;
    for (const dv of SUB) {
      const w = vw + dv / size;
      const h = fbm(uw, w, 2, 8, 2, s + 9, 0.4) * p.figure + p.lines * w;
      // Where between one band and the next: ragged along the grain, as the fibres tear the edge.
      const at = h + (valueNoise(u, w, 40, 220, s + 11) - 0.5) * 0.1;
      const year = Math.floor(at);
      const ring = at - year;
      // Each band has its own darkness, changing slowly along it.
      const strength = 0.4 + 0.9 * valueNoise(u, (h + 0.5) / p.figure, 5, 24, s + 13);
      // A broad soft shade that deepens into a narrow darker line, then pale wood at once.
      const shade = smoothstep(0.1, 0.9, ring) * 0.76 + smoothstep(0.66, 0.92, ring) * 0.24;
      t += shade * (1 - smoothstep(0.9, 1, ring)) * strength;
    }
    t /= SUB.length;
    t += (fbm(u, v, 3, 5, 3, s + 17) - 0.5) * p.patches;
    t += (fbm(u, vw, 3, 28, 3, s + 23) - 0.5) * p.streaks;
    t += (valueNoise(u, v, 48, 256, s + 19) - 0.5) * p.grain;
    mixInto(out, p.light, p.dark, t);
  });
}
