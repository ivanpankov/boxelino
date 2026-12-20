/**
 * Makes a picture into a tile that repeats left to right and top to bottom without a visible edge:
 * slow changes of light are evened out, then each pair of opposite edges is joined along the line
 * through their overlap where they differ least. Pure arithmetic on pixels, with no canvas and
 * nothing random, so the same picture and settings give the same tile on any machine.
 */

/** A picture as RGBA pixels, top row first. */
export interface PixelImage {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

export interface SeamlessSettings {
  /** Whether to remove slow changes of brightness across the picture first. */
  evenLighting: boolean;
  /** The share of the picture, `MIN_SEAM` to `MAX_SEAM`, overlapped to join each pair of opposite edges. */
  seam: number;
}

export const MIN_SEAM = 0.05;
export const MAX_SEAM = 0.25;
/** The shortest side a picture can have and still be made seamless (px). */
export const MIN_SEAMLESS_SIDE = 64;

/** The window the light is measured over, as a share of the side: smaller detail is kept. */
const LIGHT_WINDOW = 0.1;

/** Whether a picture of this size is large enough to blend its edges. */
export function canMakeSeamless(width: number, height: number): boolean {
  return Math.min(width, height) >= MIN_SEAMLESS_SIDE;
}

/**
 * The seamless tile made from `image`, smaller than it by the seam's share in each direction. The
 * image is left as it was. Throws a RangeError for a picture `canMakeSeamless` refuses, or a seam
 * outside `MIN_SEAM`..`MAX_SEAM`.
 */
export function makeSeamless(image: PixelImage, settings: SeamlessSettings): PixelImage {
  const { evenLighting, seam } = settings;
  if (!canMakeSeamless(image.width, image.height))
    throw new RangeError(`An image under ${MIN_SEAMLESS_SIDE} px on its shorter side cannot be made seamless.`);
  if (!(seam >= MIN_SEAM && seam <= MAX_SEAM)) throw new RangeError(`Seam ${seam} is outside ${MIN_SEAM}-${MAX_SEAM}.`);
  const lit = evenLighting ? evenOutLighting(image) : image;
  const wrapped = joinSides(lit, seam);
  // The second cut crosses the first join, so it has to close on itself to leave no step there.
  return transpose(joinSides(transpose(wrapped), seam, true));
}

/**
 * `image` without its slow changes of light: each channel loses what its smoothed row means and
 * column means differ from its overall mean.
 */
export function evenOutLighting(image: PixelImage): PixelImage {
  const { width, height, pixels } = image;
  const out = new Uint8ClampedArray(pixels);
  const rows = new Float64Array(height);
  const columns = new Float64Array(width);
  for (let channel = 0; channel < 3; channel++) {
    rows.fill(0);
    columns.fill(0);
    let total = 0;
    for (let y = 0, i = channel; y < height; y++)
      for (let x = 0; x < width; x++, i += 4) {
        const value = pixels[i]!;
        rows[y]! += value;
        columns[x]! += value;
        total += value;
      }
    const mean = total / (width * height);
    for (let y = 0; y < height; y++) rows[y]! /= width;
    for (let x = 0; x < width; x++) columns[x]! /= height;
    // Taking a constant off a row moves every column's mean equally, so both can be taken off at
    // once, which rounds and clamps each pixel only once.
    const rowLight = smooth(rows);
    const columnLight = smooth(columns);
    for (let y = 0, i = channel; y < height; y++) {
      const light = rowLight[y]! - 2 * mean;
      for (let x = 0; x < width; x++, i += 4) out[i] = pixels[i]! - light - columnLight[x]!;
    }
  }
  return { width, height, pixels: out };
}

/** The mean of `values` over a window around each one, the window cut short at the ends. */
function smooth(values: Float64Array): Float64Array {
  const n = values.length;
  const half = Math.max(1, Math.round((n * LIGHT_WINDOW) / 2));
  const sums = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i]! + values[i]!;
  return values.map((_, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(n, i + half + 1);
    return (sums[to]! - sums[from]!) / (to - from);
  });
}

/**
 * `image` with its left and right edges joined: its last `seam` share is laid over its first, and
 * the two are cut together where they differ least. Left of the cut shows the picture's own
 * continuation past the tile's last column, so that column runs on into the first. With `closed`
 * the cut ends where it starts, for a picture that already repeats top to bottom.
 */
export function joinSides(image: PixelImage, seam: number, closed = false): PixelImage {
  const { width, height, pixels } = image;
  const overlap = Math.round(seam * width);
  const tile = width - overlap;
  // The blend never reaches past the overlap, where there is only one side to show.
  const feather = Math.min(Math.max(2, Math.min(12, Math.round(overlap / 12))), overlap >> 1);
  const cut = leastCut(overlapError(image, overlap), overlap, feather, overlap - feather, closed);

  const out = new Uint8ClampedArray(tile * height * 4);
  for (let y = 0; y < height; y++) {
    const from = y * width * 4;
    const to = y * tile * 4;
    out.set(pixels.subarray(from, from + tile * 4), to);
    for (let x = 0; x < cut[y]! + feather; x++) {
      const share = Math.min(1, 0.5 + (cut[y]! - x) / (2 * feather));
      for (let c = 0; c < 4; c++) {
        const here = pixels[from + x * 4 + c]!;
        out[to + x * 4 + c] = here + share * (pixels[from + (tile + x) * 4 + c]! - here);
      }
    }
  }
  return { width: tile, height, pixels: out };
}

/** How much the two overlapped edges differ at each pixel (squared RGB distance), row by row. */
function overlapError({ width, height, pixels }: PixelImage, overlap: number): Float64Array {
  const error = new Float64Array(overlap * height);
  const shift = (width - overlap) * 4;
  for (let y = 0, e = 0; y < height; y++)
    for (let x = 0, i = y * width * 4; x < overlap; x++, i += 4, e++) {
      const r = pixels[i]! - pixels[i + shift]!;
      const g = pixels[i + 1]! - pixels[i + shift + 1]!;
      const b = pixels[i + 2]! - pixels[i + shift + 2]!;
      error[e] = r * r + g * g + b * b;
    }
  return error;
}

/**
 * The column of the cut in each row: the path of least total `error` down the rows, moving at most
 * one column a row within `low`..`high`. With `closed`, the last row's column is also at most one
 * from the first's.
 */
function leastCut(error: Float64Array, columns: number, low: number, high: number, closed: boolean): Int32Array {
  const rows = error.length / columns;
  if (!closed) return leastPath(error, columns, low, high, rows);
  // Going round twice shows where the path crosses the first row with the rest of the circle both
  // above and below it. The path is then made again, once round from that column and back to it.
  const twice = leastPath(error, columns, low, high, rows * 2);
  return leastPath(error, columns, low, high, rows, twice[rows]!);
}

/**
 * The least path over `steps` rows, starting over at the first row after the last. With `anchor` it
 * starts in that column and ends at most one from it. Ties go to the lowest column.
 */
function leastPath(
  error: Float64Array,
  columns: number,
  low: number,
  high: number,
  steps: number,
  anchor?: number,
): Int32Array {
  let cost = new Float64Array(columns).fill(Infinity);
  let next = new Float64Array(columns).fill(Infinity);
  const cameFrom = new Int8Array(columns * steps);
  for (let x = low; x <= high; x++) if (anchor === undefined || x === anchor) cost[x] = error[x]!;

  /** The cheapest column so far in `from`..`to`. */
  const cheapest = (from: number, to: number): number => {
    let best = Math.max(low, from);
    for (let x = best + 1; x <= Math.min(high, to); x++) if (cost[x]! < cost[best]!) best = x;
    return best;
  };

  for (let step = 1; step < steps; step++) {
    const row = (step * columns) % error.length;
    for (let x = low; x <= high; x++) {
      const best = cheapest(x - 1, x + 1);
      next[x] = cost[best]! + error[row + x]!;
      cameFrom[step * columns + x] = best - x;
    }
    [cost, next] = [next, cost];
  }

  const path = new Int32Array(steps);
  let x = anchor === undefined ? cheapest(low, high) : cheapest(anchor - 1, anchor + 1);
  for (let step = steps - 1; step >= 0; step--) {
    path[step] = x;
    x += cameFrom[step * columns + x]!;
  }
  return path;
}

/** `image` with its rows as columns. */
function transpose({ width, height, pixels }: PixelImage): PixelImage {
  const out = new Uint8ClampedArray(pixels.length);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      const to = (x * height + y) * 4;
      out[to] = pixels[i]!;
      out[to + 1] = pixels[i + 1]!;
      out[to + 2] = pixels[i + 2]!;
      out[to + 3] = pixels[i + 3]!;
    }
  return { width: height, height: width, pixels: out };
}
