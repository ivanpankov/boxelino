import { type CellularResult, cellular, fbm, hash2, valueNoise } from '../noise';
import { type Pixel, type RGB, blendOver, pick, render, scaleInto, setInto, smoothstep } from './shared';

export type SurfaceKind = 'plaster' | 'concrete' | 'asphalt' | 'gravel';

export interface SurfaceParams {
  seed: number;
  kind: SurfaceKind;
  base: RGB;
  /** Stones, pores or aggregate. */
  accent: RGB;
  /** For gravel: the colours the pebbles are chosen from. */
  pebbles?: readonly RGB[];
}

function plaster(size: number, p: SurfaceParams) {
  return render(size, (u, v, out) => {
    setInto(out, p.base);
    const cloud = fbm(u, v, 5, 5, 4, p.seed) - 0.5;
    const trowel = fbm(u, v, 12, 12, 2, p.seed + 3) - 0.5;
    const fine = valueNoise(u, v, 220, 220, p.seed + 7) - 0.5;
    scaleInto(out, 1 + cloud * 0.07 + trowel * 0.04 + fine * 0.03);
  });
}

function concrete(size: number, p: SurfaceParams) {
  const cell: CellularResult = { d1: 0, d2: 0, id: 0 };
  return render(size, (u, v, out) => {
    setInto(out, p.base);
    const cloud = fbm(u, v, 4, 4, 4, p.seed) - 0.5;
    const grain = valueNoise(u, v, 240, 240, p.seed + 2) - 0.5;
    scaleInto(out, 1 + cloud * 0.2 + grain * 0.07);
    // Small pores, a few in a hundred of the cells.
    cellular(u, v, 90, 90, p.seed + 4, cell);
    if (cell.id < 0.07) blendOver(out, p.accent, smoothstep(0.3, 0.1, cell.d1) * 0.7);
  });
}

function asphalt(size: number, p: SurfaceParams) {
  const cell: CellularResult = { d1: 0, d2: 0, id: 0 };
  const stone: Pixel = [0, 0, 0];
  return render(size, (u, v, out) => {
    setInto(out, p.base);
    const cloud = fbm(u, v, 5, 5, 3, p.seed) - 0.5;
    scaleInto(out, 1 + cloud * 0.16 + (valueNoise(u, v, 256, 256, p.seed + 2) - 0.5) * 0.12);
    // Pale aggregate stones in the dark binder.
    cellular(u, v, 80, 80, p.seed + 5, cell);
    if (cell.id < 0.3) {
      const tone = 0.7 + 0.5 * hash2(Math.floor(cell.id * 1000), 0, p.seed);
      stone[0] = p.accent[0] * tone;
      stone[1] = p.accent[1] * tone;
      stone[2] = p.accent[2] * tone;
      blendOver(out, stone, smoothstep(0.42, 0.28, cell.d1) * 0.9);
    }
  });
}

function gravel(size: number, p: SurfaceParams) {
  const cell: CellularResult = { d1: 0, d2: 0, id: 0 };
  const stones = p.pebbles ?? [p.base];
  return render(size, (u, v, out) => {
    cellular(u, v, 22, 22, p.seed, cell);
    const colour = pick(stones, Math.floor(cell.id * 4096), 0, p.seed + 9);
    setInto(out, colour);
    // A rounded pebble: lighter in the middle, dark where it meets the next one.
    const dome = 1.12 - cell.d1 * 0.75;
    const gap = smoothstep(0.1, 0.0, cell.d2 - cell.d1 - 0.02);
    scaleInto(out, dome * (0.9 + 0.2 * hash2(Math.floor(cell.id * 4096), 1, p.seed)));
    scaleInto(out, 1 + (valueNoise(u, v, 180, 180, p.seed + 3) - 0.5) * 0.18);
    blendOver(out, p.accent, Math.min(1, gap) * 0.7);
  });
}

export function surface(size: number, p: SurfaceParams): Uint8ClampedArray {
  switch (p.kind) {
    case 'plaster':
      return plaster(size, p);
    case 'concrete':
      return concrete(size, p);
    case 'asphalt':
      return asphalt(size, p);
    case 'gravel':
      return gravel(size, p);
  }
}
