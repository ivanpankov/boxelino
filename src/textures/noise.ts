/**
 * Seeded, periodic noise for the texture generators. Every function that takes coordinates `u`, `v`
 * treats them as positions in one repeat of the image (1 is the repeat's width or height) and has
 * period 1 in both, so a pattern built from it tiles by construction rather than by blending. Nothing
 * here reads the time or a global random source: the same arguments always give the same number.
 */

/** A well-mixed value in [0, 1) from two lattice coordinates and a seed. */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A seeded generator of numbers in [0, 1) (mulberry32): a stream, where `hash2` is a lookup. */
export function createRandom(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `index` wrapped into 0..period-1, for negative indices too. */
const wrap = (index: number, period: number): number => ((index % period) + period) % period;

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/*
 * The random values on a lattice are the same for every pixel of an image, so they are made once
 * per (lattice size, seed) and kept while an image is drawn, instead of being hashed again at every
 * pixel. `releaseLattices` empties the cache; `generate` calls it after each image.
 */
const CACHE_SIZE = 96;
const cachedPx = new Int32Array(CACHE_SIZE);
const cachedPy = new Int32Array(CACHE_SIZE);
const cachedSeed = new Int32Array(CACHE_SIZE);
const cachedValues: (Float64Array | undefined)[] = new Array(CACHE_SIZE);
let cached = 0;
let evict = 0;

/** The values `hash2(x, y, seed)` takes on a `px` by `py` lattice, at index `y * px + x`. */
function lattice(px: number, py: number, seed: number): Float64Array {
  for (let i = 0; i < cached; i++)
    if (cachedSeed[i] === seed && cachedPx[i] === px && cachedPy[i] === py) return cachedValues[i]!;
  const values = new Float64Array(px * py);
  for (let y = 0; y < py; y++) for (let x = 0; x < px; x++) values[y * px + x] = hash2(x, y, seed);
  const slot = cached < CACHE_SIZE ? cached++ : evict++ % CACHE_SIZE;
  cachedPx[slot] = px;
  cachedPy[slot] = py;
  cachedSeed[slot] = seed;
  cachedValues[slot] = values;
  return values;
}

/** Frees the lattices kept for drawing an image. */
export function releaseLattices(): void {
  cachedValues.fill(undefined);
  cached = 0;
  evict = 0;
}

/**
 * Smooth value noise in [0, 1]: random values on a lattice of `px` by `py` cells per repeat,
 * blended between. A lattice that is wide in one direction and fine in the other gives streaks.
 */
export function valueNoise(u: number, v: number, px: number, py: number, seed: number): number {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  // Inside one repeat (almost always) the lattice index needs no wrapping, except the cell after the last.
  const x0 = ix >= 0 && ix < px ? ix : wrap(ix, px);
  const y0 = iy >= 0 && iy < py ? iy : wrap(iy, py);
  const x1 = x0 + 1 === px ? 0 : x0 + 1;
  const y1 = y0 + 1 === py ? 0 : y0 + 1;
  const values = lattice(px, py, seed);
  const a = values[y0 * px + x0]!;
  const b = values[y0 * px + x1]!;
  const c = values[y1 * px + x0]!;
  const d = values[y1 * px + x1]!;
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Several octaves of value noise (each twice as fine as the last), in [0, 1]. */
export function fbm(u: number, v: number, px: number, py: number, octaves: number, seed: number, gain = 0.5): number {
  let sum = 0;
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amplitude * valueNoise(u, v, px << o, py << o, seed + o * 101);
    total += amplitude;
    amplitude *= gain;
  }
  return sum / total;
}

/** The result of `cellular`, reused between calls so that the pixel loop allocates nothing. */
export interface CellularResult {
  /** Distance to the nearest feature point, in lattice cells. */
  d1: number;
  /** Distance to the second nearest. */
  d2: number;
  /** A value in [0, 1) that belongs to the nearest feature point. */
  id: number;
}

/**
 * Cellular (Worley) noise on a lattice of `px` by `py` cells per repeat, one jittered feature point
 * in each. Writes into `out`, which is also returned.
 */
export function cellular(
  u: number,
  v: number,
  px: number,
  py: number,
  seed: number,
  out: CellularResult = { d1: 0, d2: 0, id: 0 },
): CellularResult {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let d1 = 81;
  let d2 = 81;
  let idCell = 0;
  const jitterX = lattice(px, py, seed);
  const jitterY = lattice(px, py, seed + 17);
  for (let dy = -1; dy <= 1; dy++) {
    const cy = iy + dy;
    const wy = wrap(cy, py);
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const wx = wrap(cx, px);
      const cell = wy * px + wx;
      const ex = cx + jitterX[cell]! - x;
      const ey = cy + jitterY[cell]! - y;
      const d = ex * ex + ey * ey;
      if (d < d1) {
        d2 = d1;
        d1 = d;
        idCell = cell;
      } else if (d < d2) d2 = d;
    }
  }
  out.d1 = Math.sqrt(d1);
  out.d2 = Math.sqrt(d2);
  out.id = lattice(px, py, seed + 31)[idCell]!;
  return out;
}
