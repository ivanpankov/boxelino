import { type CellularResult, cellular, fbm, hash2, valueNoise } from '../noise';
import { type RGB, blendOver, mixInto, render, scaleInto, setInto, smoothstep } from './shared';

export type StoneKind = 'granite' | 'slate' | 'marble' | 'sandstone';

export interface StoneParams {
  seed: number;
  kind: StoneKind;
  base: RGB;
  /** The second colour: the grains of granite, the veins of marble, the dark layers of slate and sandstone. */
  accent: RGB;
  /** Further colours: other grains of granite. */
  extra?: readonly RGB[];
  /** How strong the pattern is (0..1). */
  contrast: number;
}

/** Granite: small grains of a few colours packed together over a mottled ground. */
function granite(size: number, p: StoneParams) {
  const cell: CellularResult = { d1: 0, d2: 0, id: 0 };
  const grains = [p.accent, ...(p.extra ?? [])];
  return render(size, (u, v, out) => {
    const ground = fbm(u, v, 6, 6, 3, p.seed) - 0.5;
    setInto(out, p.base);
    scaleInto(out, 1 + ground * 0.25 * p.contrast);
    cellular(u, v, 96, 96, p.seed + 1, cell);
    if (cell.id < 0.5) {
      const grain = grains[Math.floor(hash2(Math.floor(cell.id * 997), 0, p.seed) * grains.length)]!;
      blendOver(out, grain, smoothstep(0.55, 0.3, cell.d1) * 0.85 * p.contrast);
    }
    scaleInto(out, 1 + (valueNoise(u, v, 256, 256, p.seed + 5) - 0.5) * 0.12);
  });
}

/** Slate: flat layers of dark blue-grey with lighter dust along the cleavage. */
function slate(size: number, p: StoneParams) {
  return render(size, (u, v, out) => {
    const layers = fbm(u, v, 3, 40, 4, p.seed) - 0.5;
    const cloud = fbm(u, v, 4, 4, 3, p.seed + 4) - 0.5;
    const dust = valueNoise(u, v, 12, 220, p.seed + 8) - 0.5;
    mixInto(out, p.base, p.accent, 0.5 + layers * 0.9 * p.contrast + cloud * 0.5);
    scaleInto(out, 1 + dust * 0.16 * p.contrast);
  });
}

/** The veins of marble: how many times each runs across the repeat in u and in v, its noise seed offset and its strength. */
const VEINS = [
  [2, 1, 3, 1],
  [1, 3, 5, 0.55],
] as const;

/** Marble: pale, with thin grey veins that wander diagonally across the repeat. */
function marble(size: number, p: StoneParams) {
  return render(size, (u, v, out) => {
    const cloud = fbm(u, v, 4, 4, 2, p.seed) - 0.5;
    setInto(out, p.base);
    scaleInto(out, 1 + cloud * 0.12);
    for (const [uf, vf, seedOffset, strength] of VEINS) {
      const wander = fbm(u, v, 2, 2, 2, p.seed + seedOffset) - 0.5;
      const phase = uf * u + vf * v + wander * 0.7;
      const line = 1 - Math.abs(Math.sin(Math.PI * phase));
      const l = Math.max(0, line);
      const l2 = l * l;
      const l4 = l2 * l2;
      const l8 = l4 * l4;
      blendOver(out, p.accent, (l8 * l4 * l2 * 0.85 + l4 * 0.12) * strength * p.contrast);
    }
  });
}

/** Sandstone: fine grains in soft bands of warm colour. */
function sandstone(size: number, p: StoneParams) {
  return render(size, (u, v, out) => {
    const bands = fbm(u, v, 2, 18, 4, p.seed) - 0.5;
    const grit = valueNoise(u, v, 200, 200, p.seed + 2) - 0.5;
    mixInto(out, p.base, p.accent, 0.5 + bands * 1.1 * p.contrast);
    scaleInto(out, 1 + grit * 0.14 + (valueNoise(u, v, 64, 64, p.seed + 3) - 0.5) * 0.08);
  });
}

export function stone(size: number, p: StoneParams): Uint8ClampedArray {
  switch (p.kind) {
    case 'granite':
      return granite(size, p);
    case 'slate':
      return slate(size, p);
    case 'marble':
      return marble(size, p);
    case 'sandstone':
      return sandstone(size, p);
  }
}
