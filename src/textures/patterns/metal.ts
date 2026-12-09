import { fbm, valueNoise } from '../noise';
import { type RGB, render, scaleInto, setInto } from './shared';

export type MetalKind = 'brushed' | 'corrugated';

export interface MetalParams {
  seed: number;
  kind: MetalKind;
  base: RGB;
  /** Brushed: how coarse the brush marks are. Corrugated: ribs across one repeat. */
  scale: number;
  /** Strength of the brush marks or weathering (0..1). */
  streak: number;
}

/** Brushed metal: fine marks all the same way, with a slow change of brightness across. */
function brushed(size: number, p: MetalParams) {
  return render(size, (u, v, out) => {
    setInto(out, p.base);
    const coarse = valueNoise(u, v, 3, p.scale, p.seed) - 0.5;
    const fine = valueNoise(u, v, 6, p.scale * 4, p.seed + 3) - 0.5;
    const hair = valueNoise(u, v, 12, p.scale * 12, p.seed + 6) - 0.5;
    const sheen = fbm(u, v, 2, 3, 2, p.seed + 9) - 0.5;
    scaleInto(out, 1 + p.streak * (coarse * 0.5 + fine * 0.5 + hair * 0.4) + sheen * 0.1);
  });
}

/** Corrugated sheet: ribs along the repeat's height, each lit on one side, with weathering. */
function corrugated(size: number, p: MetalParams) {
  return render(size, (u, v, out) => {
    setInto(out, p.base);
    const slope = Math.cos(2 * Math.PI * u * p.scale);
    const crest = Math.sin(2 * Math.PI * u * p.scale);
    scaleInto(out, 1 + 0.28 * slope + 0.06 * crest * crest);
    const weather = fbm(u, v, p.scale * 2, 6, 3, p.seed) - 0.5;
    const scratch = valueNoise(u, v, p.scale * 3, 60, p.seed + 3) - 0.5;
    scaleInto(out, 1 + p.streak * (weather * 0.5 + scratch * 0.18));
  });
}

export function metal(size: number, p: MetalParams): Uint8ClampedArray {
  return p.kind === 'brushed' ? brushed(size, p) : corrugated(size, p);
}
