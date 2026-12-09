import { fbm, hash2, valueNoise } from '../noise';
import { type RGB, blendOver, coverage, mixInto, render, scaleInto, smoothstep } from './shared';

/** Wood boards laid in rows along the repeat's width, with butt joints staggered from row to row. */
export interface BoardsParams {
  seed: number;
  /** Boards across one repeat (their width is the repeat's height divided by this). */
  rows: number;
  /** Boards along one repeat (1 or 2). */
  segments: number;
  /** The wood's colour between the rings and in them. */
  light: RGB;
  dark: RGB;
  /** How much each board differs in brightness from the next (0..1). */
  variation: number;
  /** Rings across one board, and how far the noise bends them. */
  rings: number;
  warp: number;
  /** How strong the fine grain streaks and the ring contrast are (0..1). */
  grain: number;
  ringContrast: number;
  /** The chance that a board has a knot (0..1). */
  knots: number;
  /** The gap between boards. */
  seam: RGB;
  /** Its width in pixels at 512 (it scales with the image). */
  seamWidth: number;
}

const KNOT = [58, 36, 20] as const;

export function boards(size: number, p: BoardsParams): Uint8ClampedArray {
  const px = size / 512;
  return render(size, (u, v, out) => {
    // The rows are shifted half a board, so the repeat's edge cuts through the middle of a board, not along a seam.
    const shifted = v * p.rows + 0.5;
    const lv = shifted - Math.floor(shifted);
    const row = Math.floor(shifted) % p.rows;
    // The joints in this row are `segments` apart, the first at a random place that is never at the repeat's edge; wrapping the board number keeps one repeat seamless.
    const along = (u - (0.1 + 0.8 * hash2(row, 0, p.seed + 7)) / p.segments) * p.segments;
    const segment = Math.floor(along);
    const ls = along - segment;
    const board = row * p.segments + (((segment % p.segments) + p.segments) % p.segments);
    // One set of noise for the whole repeat: every board takes a different part of it.
    const seed = p.seed;

    // Rings: bands across the board, bent by slow noise so they wander along its length.
    const bend = fbm(u, v, 3 * p.segments, p.rows * 3, 3, seed) - 0.5;
    const ringPhase = lv * p.rings + bend * p.warp;
    const ring = ringPhase - Math.floor(ringPhase);
    // Darkest at the end of a ring, where the late wood is; the change is quick but not an edge.
    const ringTone = smoothstep(0, 0.85, ring) * (1 - smoothstep(0.85, 1, ring)) * 1.25;
    // Fine grain: long thin streaks, stretched along the board.
    const streak = valueNoise(u, v, 5 * p.segments, p.rows * 70, seed + 3) - 0.5;
    const fine = valueNoise(u, v, 9 * p.segments, p.rows * 150, seed + 9) - 0.5;
    const t = ringTone * p.ringContrast + streak * p.grain * 1.2 + fine * p.grain * 0.8;
    mixInto(out, p.light, p.dark, 0.5 + (t - 0.4) * 1.4);
    scaleInto(out, 1 + (hash2(board, 1, p.seed + 11) - 0.5) * p.variation);

    // A knot: dark, with the rings circling it.
    if (hash2(board, 2, p.seed + 13) < p.knots) {
      const ku = hash2(board, 3, p.seed + 15) / p.segments;
      const kv = 0.3 + 0.4 * hash2(board, 4, p.seed + 17);
      const du = (ls - ku * p.segments * 0.5 - 0.25) / p.segments;
      const dv = (lv - kv) / p.rows;
      const d = Math.sqrt(du * 0.55 * (du * 0.55) + dv * dv) * p.rows;
      const mask = 1 - smoothstep(0.05, 0.16, d);
      const circles = 0.5 + 0.5 * Math.sin(d * 90);
      blendOver(out, KNOT, mask * (0.55 + 0.35 * circles));
    }

    // The gaps between boards: along (a dark line between rows) and across (the butt joint).
    const dv = Math.min(lv, 1 - lv) * (size / p.rows);
    const du = (Math.min(ls, 1 - ls) / p.segments) * size;
    const gap = Math.max(coverage(p.seamWidth * px * 0.5 - dv), coverage(p.seamWidth * px * 0.5 - du));
    blendOver(out, p.seam, gap * 0.9);
  });
}
