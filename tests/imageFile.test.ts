import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGE_BYTES,
  SEAMLESS_SOURCE_SIDE,
  averageColour,
  checkImage,
  freeName,
  imageBaseName,
  sniffImage,
  startSize,
  storedSize,
} from '../src/textures/imageFile';
import { makeSeamless } from '../src/textures/seamless';

const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number): number[] => [(n >>> 8) & 255, n & 255];
const le16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
const le24 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];

/** Just enough of a PNG: the signature and the IHDR chunk. */
const png = (w: number, h: number): Uint8Array =>
  Uint8Array.from([
    0x89,
    ...text('PNG'),
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be32(13),
    ...text('IHDR'),
    ...be32(w),
    ...be32(h),
    8,
    6,
    0,
    0,
    0,
  ]);

/** A JPEG with an APP0 segment, a comment and then a frame header of the given marker. */
const jpeg = (w: number, h: number, frame = 0xc0): Uint8Array =>
  Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe0,
    ...be16(16),
    ...text('JFIF'),
    0,
    1,
    1,
    0,
    ...be16(1),
    ...be16(1),
    0,
    0,
    0xff,
    0xfe,
    ...be16(5),
    65,
    66,
    67,
    0xff,
    frame,
    ...be16(17),
    8,
    ...be16(h),
    ...be16(w),
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);

const riff = (chunk: string, data: number[]): Uint8Array =>
  Uint8Array.from([
    ...text('RIFF'),
    ...le24(4 + 8 + data.length),
    0,
    ...text('WEBP'),
    ...text(chunk),
    ...le24(data.length),
    0,
    ...data,
  ]);

const webpLossy = (w: number, h: number) =>
  riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0, 0, 0]);
const webpLossless = (w: number, h: number) => {
  const bits = ((w - 1) | ((h - 1) << 14)) >>> 0;
  return riff('VP8L', [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255, 0, 0, 0]);
};
const webpExtended = (w: number, h: number) => riff('VP8X', [0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1), 0, 0, 0, 0]);

describe('sniffImage', () => {
  it('reads the type and size of a PNG', () => {
    expect(sniffImage(png(1200, 800))).toEqual({ type: 'png', width: 1200, height: 800 });
  });

  it('reads a JPEG past its other segments, baseline and progressive', () => {
    expect(sniffImage(jpeg(3000, 2000))).toEqual({ type: 'jpeg', width: 3000, height: 2000 });
    expect(sniffImage(jpeg(640, 480, 0xc2))).toEqual({ type: 'jpeg', width: 640, height: 480 });
  });

  it('reads the three kinds of WebP', () => {
    expect(sniffImage(webpLossy(320, 200))).toEqual({ type: 'webp', width: 320, height: 200 });
    expect(sniffImage(webpLossless(321, 201))).toEqual({ type: 'webp', width: 321, height: 201 });
    expect(sniffImage(webpExtended(4096, 2048))).toEqual({ type: 'webp', width: 4096, height: 2048 });
  });

  it('refuses text, empty and cut-short files, and zero sizes', () => {
    expect(sniffImage(Uint8Array.from(text('just some notes about the cladding, nothing more')))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
    expect(sniffImage(png(10, 10).slice(0, 20))).toBeNull();
    expect(sniffImage(jpeg(10, 10).slice(0, 30))).toBeNull();
    expect(sniffImage(webpLossy(10, 10).slice(0, 25))).toBeNull();
    expect(sniffImage(png(0, 10))).toBeNull();
  });

  it('refuses a JPEG whose picture data comes before any frame header', () => {
    expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, ...be16(4), 0, 0, 1, 2, 3]))).toBeNull();
  });
});

describe('checkImage', () => {
  it('accepts a photograph', () => {
    expect(checkImage('bricks.jpg', jpeg(3000, 2000))).toBeNull();
  });

  it('refuses a text file renamed to .png, naming it', () => {
    const message = checkImage('notes.png', Uint8Array.from(text('hello')));
    expect(message).toMatch(/notes\.png/);
    expect(message).toMatch(/could not be read as an image/);
  });

  it('refuses a file over 20 MB, naming it, before looking inside', () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(png(10, 10));
    const message = checkImage('scan.png', big);
    expect(message).toMatch(/scan\.png/);
    expect(message).toMatch(/larger than 20 MB/);
    expect(checkImage('exact.png', new Uint8Array(MAX_IMAGE_BYTES).fill(0))).toMatch(/could not be read/);
  });

  it('refuses a header over 16384 px on a side, small file or not', () => {
    const wide = checkImage('panorama.png', png(40000, 100));
    expect(wide).toMatch(/panorama\.png/);
    expect(wide).toMatch(/more than 16384 px wide or high/);
    expect(checkImage('tall.jpg', jpeg(100, 16385))).toMatch(/16384/);
    expect(checkImage('edge.png', png(16384, 16384))).toBeNull();
  });
});

describe('sizes', () => {
  it('scales a large image down in proportion to 1024 on the longer side', () => {
    expect(storedSize(4000, 3000)).toEqual({ width: 1024, height: 768 });
    expect(storedSize(3000, 4000)).toEqual({ width: 768, height: 1024 });
  });

  it('keeps a smaller image as it is, and never gives zero', () => {
    expect(storedSize(300, 200)).toEqual({ width: 300, height: 200 });
    expect(storedSize(1024, 1024)).toEqual({ width: 1024, height: 1024 });
    expect(storedSize(16384, 1)).toEqual({ width: 1024, height: 1 });
  });

  it('decodes an image to be made seamless large enough for its tile to reach 1024', () => {
    expect(SEAMLESS_SOURCE_SIDE).toBe(1366);
    expect(SEAMLESS_SOURCE_SIDE * 0.75).toBeGreaterThanOrEqual(1024);
    const { width, height } = storedSize(4000, 3000, SEAMLESS_SOURCE_SIDE);
    const tile = makeSeamless(
      { width, height, pixels: new Uint8ClampedArray(width * height * 4) },
      { evenLighting: false, seam: 0.25 },
    );
    expect(tile.width).toBe(1024);
  });

  it('starts one repeat 1 m on the longer side', () => {
    expect(startSize(1200, 800)).toEqual({ width: 1000, height: 666.67 });
    expect(startSize(800, 1200)).toEqual({ width: 666.67, height: 1000 });
    expect(startSize(50, 50)).toEqual({ width: 1000, height: 1000 });
  });
});

describe('averageColour', () => {
  it('is the mean of the pixels as #rrggbb', () => {
    expect(averageColour(Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 255]))).toBe('#80' + '00' + '80');
    expect(averageColour(Uint8Array.from([10, 20, 30, 255, 10, 20, 30, 255]))).toBe('#0a141e');
  });

  it('is white for no pixels', () => {
    expect(averageColour(new Uint8Array())).toBe('#ffffff');
  });
});

describe('names', () => {
  it('takes a file name without folder and extension', () => {
    expect(imageBaseName('cladding.png')).toBe('cladding');
    expect(imageBaseName('C:\\pics\\front door.v2.JPG')).toBe('front door.v2');
    expect(imageBaseName('/home/me/brick')).toBe('brick');
    expect(imageBaseName('.png')).toBe('.png');
    expect(imageBaseName('')).toBe('Image');
  });

  it('gives the lowest free number after a name in use', () => {
    expect(freeName('cladding', ['Red', 'Blue'])).toBe('cladding');
    expect(freeName('cladding', ['cladding'])).toBe('cladding 2');
    expect(freeName('cladding', ['cladding', 'cladding 2', 'cladding 4'])).toBe('cladding 3');
  });
});
