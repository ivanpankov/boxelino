// The app mark's exported files. They are made by `npm run icons` and committed.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));

/** The width and height in a PNG's header. */
function pngSize(png: Buffer): [number, number] {
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

describe('the browser tab icon', () => {
  it('is linked by the page, and the file is there', () => {
    const link = read('index.html')
      .toString()
      .match(/<link rel="icon" type="image\/svg\+xml" href="\/([^"]+)"/);
    expect(link?.[1]).toBe('src/assets/app-icon-small.svg');
    expect(read(link![1]!).toString()).toContain('<svg');
  });
});

describe('the exported app icons', () => {
  it('icon.png is 512 by 512, with an alpha channel', () => {
    const png = read('electron/resources/icon.png');
    expect(pngSize(png)).toEqual([512, 512]);
    expect(png.readUInt8(25)).toBe(6); // colour type: RGBA
  });

  it('icon.ico holds a PNG for each Windows size, of the size it is listed as', () => {
    const ico = read('electron/resources/icon.ico');
    const sizes: number[] = [];
    for (let i = 0; i < ico.readUInt16LE(4); i++) {
      const entry = 6 + 16 * i;
      const size = ico.readUInt8(entry) || 256;
      expect(ico.readUInt8(entry + 1) || 256).toBe(size);
      const start = ico.readUInt32LE(entry + 12);
      expect(pngSize(ico.subarray(start, start + ico.readUInt32LE(entry + 8)))).toEqual([size, size]);
      sizes.push(size);
    }
    expect(sizes).toEqual([16, 24, 32, 48, 64, 256]);
  });

  it('icon.icns holds a PNG for each macOS entry, of that entry type’s size', () => {
    const icns = read('electron/resources/icon.icns');
    expect(icns.subarray(0, 4).toString('latin1')).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const found: Record<string, number> = {};
    for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) {
      const [width, height] = pngSize(icns.subarray(at + 8, at + icns.readUInt32BE(at + 4)));
      expect(height).toBe(width);
      found[icns.subarray(at, at + 4).toString('latin1')] = width;
    }
    expect(found).toEqual({
      icp4: 16,
      icp5: 32,
      ic11: 32,
      ic12: 64,
      ic07: 128,
      ic08: 256,
      ic13: 256,
      ic09: 512,
      ic14: 512,
      ic10: 1024,
    });
  });
});
