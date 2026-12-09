import { fbm, hash2 } from '../noise';
import { type Pixel, type RGB, blendOver, coverage, render, scaleInto, setInto } from './shared';

/** Square tiles in a grid with grout between them. */
export interface TilesParams {
  seed: number;
  /** Tiles along and down one repeat. */
  across: number;
  down: number;
  /** Grout width as a fraction of a tile. */
  joint: number;
  /** The tile colour, or the two colours of a checker when `checker` is set. */
  tile: RGB;
  alternate?: RGB;
  grout: RGB;
  /** How much a tile's brightness differs from the next, and how strong the mottling inside one is. */
  variation: number;
  mottle: number;
}

export function tiles(size: number, p: TilesParams): Uint8ClampedArray {
  const pitchU = size / p.across;
  const pitchV = size / p.down;
  const grout: Pixel = [0, 0, 0];
  return render(size, (u, v, out) => {
    const cu = u * p.across;
    const cv = v * p.down;
    const i = Math.floor(cu);
    const j = Math.floor(cv);
    const lu = cu - i;
    const lv = cv - j;
    const inside = Math.min(
      (lu - p.joint / 2) * pitchU,
      (1 - p.joint / 2 - lu) * pitchU,
      (lv - p.joint / 2) * pitchV,
      (1 - p.joint / 2 - lv) * pitchV,
    );
    const base = p.alternate && (i + j) % 2 ? p.alternate : p.tile;
    const noise = fbm(u, v, p.across * 3, p.down * 3, 3, p.seed + 5) - 0.5;
    setInto(out, base);
    scaleInto(out, 1 + (hash2(i, j, p.seed) - 0.5) * p.variation + noise * p.mottle);
    // A soft shine across each tile.
    scaleInto(out, 1 + 0.03 * (lu + lv - 1));
    setInto(grout, p.grout);
    scaleInto(grout, 1 + (fbm(u, v, p.across * 20, p.down * 20, 1, p.seed + 7) - 0.5) * 0.12);
    blendOver(grout, out, coverage(inside));
    out[0] = grout[0]!;
    out[1] = grout[1]!;
    out[2] = grout[2]!;
  });
}
