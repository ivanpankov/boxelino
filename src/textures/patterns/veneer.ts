import { fbm, valueNoise } from '../noise';
import { type RGB, mixInto, render, smoothstep } from './shared';

/**
 * One sheet of flat-sawn (crown-cut) wood with no joints: fine growth lines along the repeat's width that
 * bend into cathedral arches. The sheet is a slice through a log: a growth ring is a cylinder round the
 * log's axis, and the plane of the cut crosses it in two lines that meet in an arch where the axis comes
 * close to the plane. Every term is periodic in the repeat, so it tiles by construction.
 */
export interface VeneerParams {
  seed: number;
  /** The colour between the growth lines and of the lines themselves. */
  light: RGB;
  dark: RGB;
  /** Growth rings from the middle of the log to the edge of one figure (sets how dense the lines are). */
  rings: number;
  /** Straight lines added across the repeat, so the grain is never sparse between the figures (a whole number, a multiple of 3). */
  straight: number;
  /**
   * Arch tips along one repeat (a whole number). The rings also climb this many times along the repeat,
   * so every arch opens the same way and none closes into a ring.
   */
  arches: number;
  /** How close the log's axis comes to the cut (0..1): smaller gives sharper, longer arches. */
  depth: number;
  /** How far slow noise bends the lines (in rings). */
  warp: number;
  /** How strong the growth lines, the fine pores and the broad patches of tone are (0..1). */
  lines: number;
  pores: number;
  patches: number;
  /** How strong the pale flecks along the grain are, short glossy streaks that follow the rings (0..1). */
  flecks: number;
}

const TAU = Math.PI * 2;

/**
 * Two samples a pixel, a quarter of a pixel either side across the grain: the lines are finer than a
 * pixel where they crowd together, and that is the direction they crowd in.
 */
const SUB = [-0.25, 0.25] as const;

export function veneer(size: number, p: VeneerParams): Uint8ClampedArray {
  const s = p.seed;
  // The most the log's wander may change the rings along the repeat, as a share of how fast they climb.
  const wander = (0.9 * p.arches) / (p.rings * TAU * 0.12 * p.depth * TAU * 1.8);
  // Lines crowd the most near the middle of a figure, so the slow terms below are found once a pixel
  // and only what changes from ring to ring is found at each sample.
  return render(size, (u, v, out) => {
    // The log wanders in and out of the sheet along its length, so the arches come at uneven spacing;
    // never so fast that the rings stop climbing (`wander`), or an arch would close into a ring.
    const near = 0.55 + wander * (Math.sin(TAU * (u + 0.13)) + 0.4 * Math.sin(TAU * 2 * (u + 0.41)));
    const d = p.depth * near * 0.12;
    const sway = (fbm(u, v, 1, 2, 2, s + 5) - 0.5) * 0.05;
    const bend = (fbm(u, v, 3, 8, 3, s + 9) - 0.5) * p.warp;
    const pore = smoothstep(0.6, 0.85, valueNoise(u, v, 60, 420, s + 21));
    // Pale flecks: short, thin light streaks along the grain. They are found by place, not by ring, so
    // they stay thin inside the arches, where one ring is wide.
    const fleck = smoothstep(0.64, 0.86, valueNoise(u, v + sway, 24, 300, s + 23));

    let t = 0;
    for (const dv of SUB) {
      const w = v + dv / size;
      // Across the sheet: the log's middle runs along v = 0, and its distance from it repeats smoothly.
      const across = w + sway;
      const y2 = (1 - Math.cos(TAU * across)) / ((TAU * TAU) / 2);
      const r = Math.sqrt(y2 + d * d);
      // The rings without their climb along the repeat: periodic, so noise that follows the rings can be
      // looked up from it. It grows by `straight` from one repeat to the next across, by nothing along.
      let q = r * p.rings * TAU + p.straight * w + bend;
      // Some years grew more than others, so the rings are not evenly spaced; gently enough that they
      // never run backwards, which would break a line into dashes.
      q += (valueNoise(q / p.straight, 0, Math.round(p.straight / 3), 1, s + 11) - 0.5) * 1.1;
      // Where in its growth ring the wood is: the climb along the repeat is a whole number of rings.
      const ph = q + p.arches * u;
      const year = Math.floor(ph);
      const ring = ph - year;
      // Early wood: a dark band of pores with a soft shoulder before it, then pale late wood.
      const line = smoothstep(0.58, 0.9, ring) * (1 - smoothstep(0.92, 1, ring));
      const shoulder = smoothstep(0.2, 0.9, ring) * (1 - smoothstep(0.92, 1, ring));
      // Each year's line is darker or paler, and broken into dashes along the grain.
      const strength = 0.45 + 0.75 * valueNoise(u, (year - p.arches * u) / p.straight, 3, p.straight, s + 13);
      const inRings = q / p.straight;
      const dashes = 0.7 + 0.6 * valueNoise(u, inRings, 90, p.straight * 3, s + 17);
      // Fibres follow the rings: fine streaks within each ring, and pores scattered over all of it.
      const fibre = valueNoise(u, inRings, 10, p.straight * 7, s + 19) - 0.5;
      t +=
        line * p.lines * strength * dashes +
        shoulder * p.lines * 0.3 * strength +
        fibre * p.pores * 1.2 +
        pore * p.pores * (0.5 + line) -
        fleck * p.flecks * (1 - line);
    }
    t /= SUB.length;
    // Broad patches of lighter and darker wood, stretched along the grain.
    t += (fbm(u, v, 2, 3, 3, s + 33) - 0.5) * p.patches;
    mixInto(out, p.light, p.dark, t);
  });
}
