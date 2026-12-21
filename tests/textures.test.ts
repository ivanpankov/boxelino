import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TEXTURES, TEXTURE_GROUPS, generate, textureInfo } from '../src/textures/catalogue';

/**
 * Pins the library: which textures exist, that each is the same on every run and tiles without a
 * seam, and what each looks like (a checksum of its pixels, in `fixtures/texture-checksums.json`, so a
 * change to a generator is noticed; a deliberate one records the checksums again with
 * `UPDATE_TEXTURE_CHECKSUMS=1`).
 */

const CHECKSUMS = fileURLToPath(new URL('./fixtures/texture-checksums.json', import.meta.url));
/** The size the pixel checks use: big enough to show each pattern, small enough to run all 26 quickly. */
const SIZE = 128;

/** FNV-1a over the bytes, as 8 hex digits. */
function checksum(data: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (const byte of data) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

const images = new Map(TEXTURES.map((t) => [t.id, generate(t.id, SIZE)!]));

describe('texture library', () => {
  it('has the 26 textures in seven groups the specification lists', () => {
    expect(TEXTURES).toHaveLength(26);
    const byGroup = Object.fromEntries(
      TEXTURE_GROUPS.map((g) => [g, TEXTURES.filter((t) => t.group === g).map((t) => t.id)]),
    );
    expect(byGroup).toEqual({
      Wood: ['oak', 'walnut', 'pine', 'cherry', 'birch', 'plywood', 'dark-planks'],
      Masonry: ['red-brick', 'white-brick', 'concrete-block'],
      Tile: ['ceramic-tile', 'terracotta-tile', 'checker-tile'],
      Stone: ['granite', 'slate', 'marble', 'sandstone'],
      Surfaces: ['plaster', 'concrete', 'asphalt', 'gravel'],
      Metal: ['brushed-steel', 'aluminium', 'corrugated-metal'],
      Fabric: ['fabric', 'carpet'],
    });
  });

  it('has unique lower-case ids with hyphens, names, positive default sizes and a colour', () => {
    expect(new Set(TEXTURES.map((t) => t.id)).size).toBe(TEXTURES.length);
    for (const t of TEXTURES) {
      expect(t.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.width).toBeGreaterThan(0);
      expect(t.height).toBeGreaterThan(0);
      expect(t.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(textureInfo(t.id)).toBe(t);
    }
    expect(textureInfo('herringbone-oak')).toBeUndefined();
    expect(generate('herringbone-oak', 16)).toBeUndefined();
  });

  it('generates size x size RGBA bytes, all opaque', () => {
    for (const [id, data] of images) {
      expect(data.length, id).toBe(SIZE * SIZE * 4);
      for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) throw new Error(`${id} has a transparent pixel`);
    }
    expect(generate('oak', 32)).toHaveLength(32 * 32 * 4);
  });

  it('starts at natural sizes', () => {
    const red = textureInfo('red-brick')!;
    expect(red.unit).toEqual({ width: 225, height: 75 }); // a 215 x 65 mm brick and a 10 mm joint
    expect(textureInfo('dark-planks')!.unit!.height).toBe(200);
    expect(textureInfo('oak')!.unit).toBeUndefined(); // one sheet of veneer, with no boards
    expect(textureInfo('pine')!.unit).toBeUndefined();
    expect(textureInfo('cherry')!.unit).toBeUndefined();
    expect(textureInfo('birch')!.unit).toBeUndefined();
    expect(textureInfo('plywood')!.unit).toBeUndefined();
    // A repeat holds a whole number of bricks, boards or tiles, so it tiles.
    for (const t of TEXTURES.filter((x) => x.unit)) {
      expect(t.width / t.unit!.width, t.id).toBeCloseTo(Math.round(t.width / t.unit!.width), 9);
      expect(t.height / t.unit!.height, t.id).toBeCloseTo(Math.round(t.height / t.unit!.height), 9);
    }
  });

  it('describes reddish brick and whitewashed birch', () => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(textureInfo('red-brick')!.color.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
    expect(r).toBeGreaterThan(g + 30);
    expect(r).toBeGreaterThan(b + 30);
    const birch = [1, 3, 5].map((i) => parseInt(textureInfo('birch')!.color.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
    expect(birch[2]).toBeGreaterThan(220); // nearly white
    expect(birch[0]).toBeGreaterThan(birch[2] + 8); // and warm, not grey
  });
});

describe('every texture', () => {
  it.each(TEXTURES.map((t) => t.id))('%s is the same on every run', (id) => {
    expect(generate(id, SIZE)).toEqual(images.get(id));
  });

  it.each(TEXTURES.map((t) => t.id))('%s tiles without a seam', (id) => {
    const data = images.get(id)!;
    const at = (x: number, y: number, c: number) => data[(y * SIZE + x) * 4 + c]!;
    const diff = (x1: number, y1: number, x2: number, y2: number) =>
      Math.max(...[0, 1, 2].map((c) => Math.abs(at(x1, y1, c) - at(x2, y2, c))));
    let innerMax = 0;
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        if (x + 1 < SIZE) {
          const d = diff(x, y, x + 1, y);
          innerMax = Math.max(innerMax, d);
        }
        if (y + 1 < SIZE) {
          const d = diff(x, y, x, y + 1);
          innerMax = Math.max(innerMax, d);
        }
      }
    let joinMax = 0;
    for (let i = 0; i < SIZE; i++) {
      const across = diff(SIZE - 1, i, 0, i);
      const down = diff(i, SIZE - 1, i, 0);
      joinMax = Math.max(joinMax, across, down);
    }
    expect(joinMax).toBeLessThanOrEqual(innerMax);
  });

  it.each(TEXTURES.map((t) => t.id))('%s has the average colour the catalogue gives', (id) => {
    const data = images.get(id)!;
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c]! += data[i + c]!;
    const catalogue = textureInfo(id)!.color;
    for (let c = 0; c < 3; c++) {
      const average = sum[c]! / (data.length / 4);
      expect(
        Math.abs(average - parseInt(catalogue.slice(1 + c * 2, 3 + c * 2), 16)),
        `${id} channel ${c}`,
      ).toBeLessThanOrEqual(8);
    }
  });

  it('keeps its pixels: a change to a generator changes a checksum', () => {
    const now = Object.fromEntries([...images].map(([id, data]) => [id, checksum(data)]));
    if (process.env.UPDATE_TEXTURE_CHECKSUMS || !existsSync(CHECKSUMS)) {
      writeFileSync(CHECKSUMS, `${JSON.stringify(now, null, 2)}\n`);
      return;
    }
    expect(now).toEqual(JSON.parse(readFileSync(CHECKSUMS, 'utf8')));
    // A single changed pixel would be noticed.
    const altered = new Uint8ClampedArray(images.get('oak')!);
    altered[100] = altered[100]! ^ 1;
    expect(checksum(altered)).not.toBe(now.oak);
  });
});
