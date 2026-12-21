import { fbm, hash2, valueNoise } from '../noise';
import { type RGB, blendOver, mixInto, render, smoothstep } from './shared';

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
  /**
   * How far large, slow waves bend the grain (in rings), so that it folds into flames and long eyes all
   * over the sheet, as in walnut, and not only along the log's middle. 0 (the default) leaves it straight.
   */
  swirl?: number;
  /** From thin lines (0, the default) to soft bands of darker wood (1). */
  softness?: number;
  /** How much one year's line differs in darkness from the next (0..1; 0.375 by default). */
  yearSpread?: number;
  /** How strong long, broad streaks of lighter and darker wood along the grain are (0, the default, to 1). */
  streaks?: number;
  /**
   * Knots in one repeat (0, the default). A knot is a bump in the growth rings, so the grain bends round
   * it and closes into rings about it, with a dark core. Its shape assumes a repeat twice as wide as high.
   */
  knots?: number;
  /**
   * Where the knots are, instead of `knots` of them placed near the middle of the sheet: each at `u`, `v`
   * in the repeat, its size a multiple of `knotSize`.
   */
  knotsAt?: readonly (readonly [u: number, v: number, scale: number])[];
  /** How far the grain is ruffled into small swirls round a knot (in rings; 0, the default, for none). */
  knotRuffle?: number;
  /** A knot's size: the radius over which the grain bends round it, as a share of the repeat's height. */
  knotSize?: number;
  /** How much longer a knot's core is along the grain than it is high (1, the default, is round). */
  knotStretch?: number;
  /** The colour of a knot's core. */
  knot?: RGB;
  /** How strong a fine, even grain over the whole surface is (0, the default, to 1). */
  grain?: number;
}

const TAU = Math.PI * 2;

/**
 * Two samples a pixel, a quarter of a pixel either side across the grain: the lines are finer than a
 * pixel where they crowd together, and that is the direction they crowd in.
 */
const SUB = [-0.25, 0.25] as const;

export function veneer(size: number, p: VeneerParams): Uint8ClampedArray {
  const s = p.seed;
  const swirl = p.swirl ?? 0;
  const softness = p.softness ?? 0;
  const yearSpread = p.yearSpread ?? 0.375;
  const streaks = p.streaks ?? 0;
  const knotSize = p.knotSize ?? 0.08;
  const grain = p.grain ?? 0;
  const ruffle = p.knotRuffle ?? 0;
  // 1.6 counts of u to one of v make a round core; fewer make it longer along the grain.
  const along = 1.6 / (p.knotStretch ?? 1);
  const knotColour = p.knot ?? ([0.7 * p.dark[0], 0.6 * p.dark[1], 0.55 * p.dark[2]] as const);
  const knots =
    p.knotsAt?.map(([u, v, scale]) => ({ u, v, scale })) ??
    Array.from({ length: p.knots ?? 0 }, (_, k) => ({
      u: 0.2 + 0.6 * hash2(k, 0, s + 51),
      // Kept away from the log's middle (v = 0), where the arches already are.
      v: 0.25 + 0.5 * hash2(k, 1, s + 53),
      scale: 1,
    }));
  /**
   * Distance from the nearest knot in knot radii, with u counted `times` times: 1.6 makes a round core in
   * a repeat twice as wide as high, and less makes a longer shape, such as the eye-shaped sweep of grain.
   */
  const knotDistance = (u: number, v: number, times: number): number => {
    let best = Infinity;
    for (const k of knots) {
      let du = u - k.u;
      du -= Math.round(du);
      let dv = v - k.v;
      dv -= Math.round(dv);
      best = Math.min(best, (du * du * times * times + dv * dv) / (knotSize * knotSize * k.scale * k.scale));
    }
    return Math.sqrt(best);
  };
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
    let bend = (fbm(u, v, 3, 8, 3, s + 9) - 0.5) * p.warp;
    if (swirl > 0) bend += (fbm(u, v, 1, 4, 3, s + 41) - 0.5) * swirl;
    const pore = smoothstep(0.6, 0.85, valueNoise(u, v, 60, 420, s + 21));
    // Pale flecks: short, thin light streaks along the grain. They are found by place, not by ring, so
    // they stay thin inside the arches, where one ring is wide.
    const fleck = smoothstep(0.64, 0.86, valueNoise(u, v + sway, 24, 300, s + 23));

    let t = 0;
    let knotCore = 0;
    for (const dv of SUB) {
      const w = v + dv / size;
      // Across the sheet: the log's middle runs along v = 0, and its distance from it repeats smoothly.
      const across = w + sway;
      const y2 = (1 - Math.cos(TAU * across)) / ((TAU * TAU) / 2);
      const r = Math.sqrt(y2 + d * d);
      // The rings without their climb along the repeat: periodic, so noise that follows the rings can be
      // looked up from it. It grows by `straight` from one repeat to the next across, by nothing along.
      let q = r * p.rings * TAU + p.straight * w + bend;
      // A knot raises the rings about it: a smooth bump, so the grain flows round it and closes into a few
      // rings about its core.
      const sweep = knots.length > 0 ? knotDistance(u, w, 0.5) : Infinity;
      // How soft the lines are here: round a knot the rings are tight and run every way, and a crisp line
      // would show the pixels' steps, so they turn into smooth bands there.
      let soft = softness;
      if (sweep < 4) {
        q += 1.5 * Math.exp(-sweep * sweep * 0.9);
        if (ruffle > 0) q += (fbm(u, w, 28, 22, 2, s + 73) - 0.5) * ruffle * Math.exp(-sweep * sweep * 0.3);
        // Close to the knot the rings rise steeply, so the grain's own lines wrap tightly round the core.
        // Noise in the distance makes the rings and the core's edge uneven, as a branch never grows round.
        const near = sweep < 1.5 ? knotDistance(u, w, along) : Infinity;
        if (near < 1.2) {
          const kd = near * (1 + (fbm(u, w, 24, 12, 2, s + 71) - 0.5) * 0.45);
          q += 2.5 * Math.exp(-(kd * kd) / 0.2);
          soft = Math.max(soft, 1 - smoothstep(0.7, 1.1, kd));
          // The core: dark, with a paler heart and a dark rim, in a faint pale halo.
          // Ruffled grain goes with a ragged core, one that trails off along the grain.
          const core = ruffle > 0 ? kd * (1 + (valueNoise(u, w, 72, 40, s + 79) - 0.5) * 1.1) : kd;
          knotCore += (1 - smoothstep(0.15, 0.24, core)) * (0.75 + 0.25 * smoothstep(0.03, 0.1, core));
          t -= (1 - smoothstep(0.3, 1, kd)) * 0.2;
        }
      }
      // Some years grew more than others, so the rings are not evenly spaced; gently enough that they
      // never run backwards, which would break a line into dashes.
      q += (valueNoise(q / p.straight, 0, Math.round(p.straight / 3), 1, s + 11) - 0.5) * 1.1;
      // Where in its growth ring the wood is: the climb along the repeat is a whole number of rings.
      const ph = q + p.arches * u;
      const year = Math.floor(ph);
      const ring = ph - year;
      // Early wood: a dark band of pores with a soft shoulder before it, then pale late wood.
      // Softer wood shows a band that darkens and fades gradually instead.
      let line = smoothstep(0.58, 0.9, ring) * (1 - smoothstep(0.92, 1, ring));
      let shoulder = smoothstep(0.2, 0.9, ring) * (1 - smoothstep(0.92, 1, ring));
      if (soft > 0) {
        const band = 0.5 + 0.5 * Math.cos(TAU * (ring - 0.85));
        line += (band * band - line) * soft;
        shoulder *= 1 - soft;
      }
      // Each year's line is darker or paler, and broken into dashes along the grain.
      // It changes smoothly from ring to ring (a lattice point at the middle of each line), so that a soft
      // band, which is not yet faded out where one ring meets the next, has no step there.
      const yearly = valueNoise(u, (q + 0.1) / p.straight, 3, p.straight, s + 13);
      const strength = Math.max(0, 0.825 + (yearly - 0.5) * 2 * yearSpread);
      // Dashes and fibres follow the rings, but where one ring is wide (inside an arch or a flame) a
      // lookup by ring alone would stretch them into blocks, so they also move on with the place across.
      // It grows by a whole number, 3, from one repeat to the next across, so it still tiles.
      const inRings = q / p.straight + 2 * w;
      // Soft bands are smooth, with fewer breaks and fainter pores.
      const dashes = 1 + (valueNoise(u, inRings, 90, p.straight * 3, s + 17) - 0.5) * 0.6 * (1 - 0.7 * softness);
      // Fibres follow the rings: fine streaks within each ring, and pores scattered over all of it.
      const fibre = valueNoise(u, inRings, 10, p.straight * 7, s + 19) - 0.5;
      t +=
        line * p.lines * strength * dashes +
        shoulder * p.lines * 0.3 * strength +
        fibre * p.pores * 1.2 +
        pore * p.pores * (0.5 + line) * (1 - 0.8 * softness) -
        fleck * p.flecks * (1 - line);
    }
    t /= SUB.length;
    knotCore /= SUB.length;
    if (grain > 0) t += (valueNoise(u, v, 96, 512, s + 61) - 0.5) * grain;
    // Broad patches of lighter and darker wood, stretched along the grain.
    t += (fbm(u, v, 2, 3, 3, s + 33) - 0.5) * p.patches;
    if (streaks > 0) t += (fbm(u, v + sway, 1, 7, 3, s + 37) - 0.5) * streaks * 2;
    mixInto(out, p.light, p.dark, t);
    if (knotCore > 0) blendOver(out, knotColour, knotCore);
  });
}
