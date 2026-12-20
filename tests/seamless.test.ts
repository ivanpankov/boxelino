import { describe, expect, it } from 'vitest';
import { hash2 } from '../src/textures/noise';
import { type PixelImage, canMakeSeamless, evenOutLighting, joinSides, makeSeamless } from '../src/textures/seamless';

type Colour = readonly [number, number, number];

const picture = (width: number, height: number, colour: (x: number, y: number) => Colour): PixelImage => {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) pixels.set([...colour(x, y), 255], i);
  return { width, height, pixels };
};

/** Smooth noise about `cell` px across that never repeats, so its own edges do not meet. */
const noise = (x: number, y: number, seed: number, cell = 6): number => {
  const [cx, cy] = [Math.floor(x / cell), Math.floor(y / cell)];
  const [fx, fy] = [x / cell - cx, y / cell - cy];
  const row = (at: number) => hash2(cx, at, seed) * (1 - fx) + hash2(cx + 1, at, seed) * fx;
  return row(cy) * (1 - fy) + row(cy + 1) * fy;
};
const stone = (width: number, height: number, seed = 1): PixelImage =>
  picture(width, height, (x, y) => [
    60 + 140 * noise(x, y, seed),
    60 + 140 * noise(x, y, seed + 1),
    60 + 140 * noise(x, y, seed + 2),
  ]);

const at = (image: PixelImage, x: number, y: number): Colour => {
  const i = (y * image.width + x) * 4;
  return [image.pixels[i]!, image.pixels[i + 1]!, image.pixels[i + 2]!];
};
const difference = (a: Colour, b: Colour): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const mean = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

/** How much column `x` differs from the next one, the last one's next being the first, in each of `rows`. */
const columnSteps = (image: PixelImage, x: number, rows = range(image.height)): number[] =>
  rows.map((y) => difference(at(image, x, y), at(image, (x + 1) % image.width, y)));
const rowSteps = (image: PixelImage, y: number, columns = range(image.width)): number[] =>
  columns.map((x) => difference(at(image, x, y), at(image, x, (y + 1) % image.height)));

/** The usual step between neighbouring columns, and rows, inside the image. */
const insideColumns = (image: PixelImage): number =>
  mean(range(image.width - 1).map((x) => mean(columnSteps(image, x))));
const insideRows = (image: PixelImage): number => mean(range(image.height - 1).map((y) => mean(rowSteps(image, y))));

const rowMean = (image: PixelImage, y: number): number => mean(range(image.width).map((x) => at(image, x, y)[0]));
const columnMean = (image: PixelImage, x: number): number => mean(range(image.height).map((y) => at(image, x, y)[0]));

describe('evenOutLighting', () => {
  const grain = (x: number, y: number) => 30 * (hash2(x, y, 7) - 0.5);

  it('removes a top to bottom gradient and keeps the grain', () => {
    const lit = picture(200, 160, (x, y) => {
      const v = 190 - (40 * y) / 159 + grain(x, y);
      return [v, v, v];
    });
    expect(rowMean(lit, 0) - rowMean(lit, 159)).toBeGreaterThan(35);
    const even = evenOutLighting(lit);
    expect(Math.abs(rowMean(even, 0) - rowMean(even, 159))).toBeLessThan(3);
    for (const y of [0, 80, 159]) {
      const average = rowMean(even, y);
      const lost = range(200).map((x) => Math.abs(at(even, x, y)[0] - average - grain(x, y)));
      expect(mean(lost)).toBeLessThan(2);
    }
  });

  it('removes a side to side gradient, in each channel by itself', () => {
    const even = evenOutLighting(picture(160, 100, (x) => [100 + x / 4, 140 - x / 4, 90]));
    expect(Math.abs(columnMean(even, 0) - columnMean(even, 159))).toBeLessThan(3);
    expect(Math.abs(at(even, 0, 50)[1] - at(even, 159, 50)[1])).toBeLessThan(3);
    expect(at(even, 0, 50)[2]).toBe(90);
  });

  it('keeps a feature much narrower than a tenth of the image', () => {
    const even = evenOutLighting(picture(200, 200, (_, y) => (y === 100 ? [60, 60, 60] : [180, 180, 180])));
    expect(at(even, 100, 90)[0] - at(even, 100, 100)[0]).toBe(120);
  });

  it('stays within 0 to 255', () => {
    const even = evenOutLighting(picture(100, 100, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [y * 2, 0, 0])));
    // A value wrapped round instead of clamped would turn a white pixel dark.
    for (let y = 0; y < 100; y++) expect(at(even, y % 2 ? 0 : 1, y)[1]).toBeGreaterThan(200);
  });

  it('leaves the image it was given alone', () => {
    const lit = picture(80, 80, (_, y) => [y, y, y]);
    const before = lit.pixels.slice();
    evenOutLighting(lit);
    expect(lit.pixels).toEqual(before);
  });
});

describe('joinSides', () => {
  it('takes the overlap off the width only', () => {
    const tile = joinSides(stone(200, 90), 0.12);
    expect([tile.width, tile.height]).toEqual([176, 90]);
    expect(tile.pixels.length).toBe(176 * 90 * 4);
  });

  it.each([0.05, 0.12, 0.25])('meets at the wrap as neighbouring columns do (seam %s)', (seam) => {
    const source = stone(240, 160);
    const tile = joinSides(source, seam);
    const inside = insideColumns(tile);
    // The image itself has a hard edge there, so the check below means something.
    expect(mean(columnSteps(source, 239))).toBeGreaterThan(3 * inside);
    expect(mean(columnSteps(tile, tile.width - 1))).toBeLessThan(1.5 * inside);
  });

  it('leaves no step at the wrap of an image dark on one side and light on the other', () => {
    const tile = joinSides(
      picture(200, 80, (x) => (x < 100 ? [40, 40, 40] : [210, 210, 210])),
      0.2,
    );
    expect(Math.max(...columnSteps(tile, tile.width - 1))).toBe(0);
  });

  it('cuts where the two edges agree', () => {
    // The edges differ everywhere but in one column of the overlap, which wanders down the rows.
    const same = (y: number) => 20 + Math.round(6 * Math.sin(y / 15));
    const tile = joinSides(
      picture(200, 100, (x, y) => (x < 40 && x !== same(y) ? [200, 0, 0] : [0, 0, 200])),
      0.2,
    );
    const blue = range(100).map((y) => range(40).filter((x) => at(tile, x, y)[2] > 100).length);
    for (const y of range(100)) expect(Math.abs(blue[y]! - same(y))).toBeLessThanOrEqual(2);
  });

  it('settles ties on the lowest column', () => {
    // The edges differ by the same amount everywhere, so every straight cut is as good as another.
    const tile = joinSides(
      picture(200, 70, (x) => (x < 100 ? [0, 0, 0] : [200, 200, 200])),
      0.2,
    );
    // 40 px of overlap blend over 3 px each side, so the lowest cut is at 3 and the blend ends at 6.
    for (const y of range(70)) {
      expect(at(tile, 0, y)[0]).toBe(200);
      expect(at(tile, 3, y)[0]).toBe(100);
      expect(at(tile, 6, y)[0]).toBe(0);
    }
  });
});

describe('makeSeamless', () => {
  const settings = { evenLighting: true, seam: 0.12 };

  it('makes a tile smaller by the seam in each direction', () => {
    const tile = makeSeamless(stone(300, 200), settings);
    expect([tile.width, tile.height]).toEqual([264, 176]);
    expect(tile.pixels.length).toBe(264 * 176 * 4);
    expect(tile.pixels.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true);
  });

  it.each([0.05, 0.12, 0.25])('meets at both wraps (seam %s)', (seam) => {
    const tile = makeSeamless(stone(240, 180), { evenLighting: true, seam });
    expect(mean(columnSteps(tile, tile.width - 1))).toBeLessThan(1.5 * insideColumns(tile));
    expect(mean(rowSteps(tile, tile.height - 1))).toBeLessThan(1.5 * insideRows(tile));
  });

  it('shows no step in the corner where the two seams cross', () => {
    for (const seed of range(12)) {
      const source = stone(160, 160, 10 * seed);
      const tile = makeSeamless(source, { evenLighting: false, seam: 0.25 });
      // The largest step the picture itself has, beside the largest across each wrap near the corner.
      const own = Math.max(...range(159).map((x) => Math.max(...columnSteps(source, x))));
      const near = range(40);
      expect(Math.max(...columnSteps(tile, tile.width - 1, near))).toBeLessThanOrEqual(own * 1.1);
      expect(Math.max(...rowSteps(tile, tile.height - 1, near))).toBeLessThanOrEqual(own * 1.1);
    }
  });

  it('evens out the lighting only when asked', () => {
    const lit = picture(200, 200, (x, y) => {
      const v = 200 - y / 4 + 10 * hash2(x, y, 3);
      return [v, v, v];
    });
    // Below the top seam, where nothing is blended.
    const fall = (tile: PixelImage) => rowMean(tile, 30) - rowMean(tile, 170);
    expect(Math.abs(fall(makeSeamless(lit, settings)))).toBeLessThan(3);
    const kept = makeSeamless(lit, { ...settings, evenLighting: false });
    expect(fall(kept)).toBeGreaterThan(30);
    for (const y of [30, 100, 170]) for (const x of [30, 100, 170]) expect(at(kept, x, y)).toEqual(at(lit, x, y));
  });

  it('gives the same tile every time and leaves the image alone', () => {
    const source = stone(150, 130);
    const before = source.pixels.slice();
    const first = makeSeamless(source, settings);
    expect(makeSeamless(source, settings).pixels).toEqual(first.pixels);
    expect(source.pixels).toEqual(before);
  });

  it('refuses an image under 64 px on its shorter side', () => {
    expect(canMakeSeamless(64, 64)).toBe(true);
    expect(canMakeSeamless(500, 63)).toBe(false);
    expect(canMakeSeamless(48, 48)).toBe(false);
    expect(() => makeSeamless(stone(48, 48), settings)).toThrow(RangeError);
    // The smallest image with the narrowest seam still has room for the blend.
    const least = makeSeamless(stone(64, 64), { evenLighting: true, seam: 0.05 });
    expect([least.width, least.height]).toEqual([61, 61]);
  });

  it('refuses a seam outside 5 to 25 %', () => {
    for (const seam of [0, 0.049, 0.251, 1, Number.NaN])
      expect(() => makeSeamless(stone(64, 64), { evenLighting: true, seam })).toThrow(RangeError);
  });
});
