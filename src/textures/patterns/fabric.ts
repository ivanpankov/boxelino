import { fbm, hash2, valueNoise } from '../noise';
import { type RGB, render, scaleInto, setInto } from './shared';

export type FabricKind = 'weave' | 'pile';

export interface FabricParams {
  seed: number;
  kind: FabricKind;
  base: RGB;
  /** Threads along and down one repeat (even), for a weave. */
  threads: number;
  /** How much each thread differs in brightness from the next. */
  variation: number;
}

/** A plain weave: warp and weft threads passing over and under each other. */
function weave(size: number, p: FabricParams) {
  return render(size, (u, v, out) => {
    const cu = u * p.threads;
    const cv = v * p.threads;
    const i = Math.floor(cu);
    const j = Math.floor(cv);
    const lu = cu - i;
    const lv = cv - j;
    setInto(out, p.base);
    // Where the warp (running down) is on top the thread's cross-section is lit across u, otherwise the weft's across v.
    const warpOver = (i + j) % 2 === 0;
    const round = warpOver ? Math.sin(Math.PI * lu) : Math.sin(Math.PI * lv);
    const along = warpOver ? lv : lu;
    // A thread dips under its neighbour at both ends.
    const dip = 0.72 + 0.28 * Math.sin(Math.PI * along);
    const thread = hash2(warpOver ? i : j, warpOver ? 1 : 2, p.seed);
    scaleInto(out, (0.62 + 0.45 * round) * dip * (1 + (thread - 0.5) * p.variation));
    scaleInto(out, 1 + (valueNoise(u, v, p.threads * 6, p.threads * 6, p.seed + 3) - 0.5) * 0.12);
  });
}

/** Carpet: a dense pile, each tuft a little different. */
function pile(size: number, p: FabricParams) {
  return render(size, (u, v, out) => {
    setInto(out, p.base);
    const tufts = valueNoise(u, v, 96, 96, p.seed) - 0.5;
    const fibres = valueNoise(u, v, 210, 210, p.seed + 2) - 0.5;
    const cloud = fbm(u, v, 5, 5, 3, p.seed + 4) - 0.5;
    scaleInto(out, 1 + tufts * 0.28 + fibres * 0.18 + cloud * 0.12 * p.variation);
  });
}

export function fabric(size: number, p: FabricParams): Uint8ClampedArray {
  return p.kind === 'weave' ? weave(size, p) : pile(size, p);
}
