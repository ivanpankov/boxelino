import { describe, expect, it, vi } from 'vitest';
import { type CodecEnvironment, createImageCodec } from '../src/render/imageCodec';
import { parseImageDataUrl } from '../src/textures/imageFile';

/** A fake browser: bitmaps of a chosen size, and canvases that record how they were drawn. */
function fakeEnvironment(bitmapSize = { width: 4000, height: 3000 }) {
  const calls: string[] = [];
  const bitmap = { ...bitmapSize, close: vi.fn() };
  const createBitmap = vi.fn(async (_blob: Blob, _options: ImageBitmapOptions) => bitmap as unknown as ImageBitmap);
  const createCanvas = vi.fn((width: number, height: number) => {
    const context = {
      fillStyle: '',
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      fillRect: (x: number, y: number, w: number, h: number) => calls.push(`fill ${context.fillStyle} ${x},${y} ${w}x${h}`),
      drawImage: (_: unknown, x: number, y: number, w: number, h: number) => calls.push(`draw ${x},${y} ${w}x${h}`),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(7) }),
    };
    return { width, height, getContext: () => context } as unknown as HTMLCanvasElement;
  });
  const env: CodecEnvironment = { createBitmap, createCanvas };
  return { env, createBitmap, createCanvas, bitmap, calls };
}

const PNG_URL = 'data:image/png;base64,iVBORw0KGgo=';

describe('parseImageDataUrl', () => {
  it('reads a PNG, JPEG or WebP data URL into its type and bytes', () => {
    expect(parseImageDataUrl(PNG_URL)).toEqual({ type: 'png', bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) });
    expect(parseImageDataUrl('data:image/jpeg;base64,AAAA')?.type).toBe('jpeg');
    expect(parseImageDataUrl('data:image/webp;base64,AAAA')?.type).toBe('webp');
  });

  it('refuses addresses, other URLs, other media types and text that is not base64', () => {
    for (const bad of [
      'https://example.com/a.png',
      'http://example.com/a.png',
      'blob:https://example.com/1234',
      'file:///etc/passwd',
      '//example.com/a.png',
      'data:image/svg+xml;base64,AAAA',
      'data:image/gif;base64,AAAA',
      'data:text/html;base64,AAAA',
      'data:image/png,AAAA',
      'data:image/png;base64,not base64!',
      'data:image/png;base64,A',
      '',
    ])
      expect(parseImageDataUrl(bad), bad).toBeNull();
  });
});

describe('decodeDataUrl', () => {
  it('refuses https: and blob: strings before decoding anything', async () => {
    const { env, createBitmap, createCanvas } = fakeEnvironment();
    const codec = createImageCodec(env);
    expect(await codec.decodeDataUrl('https://example.com/brick.png', 512, 512)).toBeNull();
    expect(await codec.decodeDataUrl('blob:https://example.com/1234', 512, 512)).toBeNull();
    expect(await codec.decodeDataUrl('data:image/svg+xml;base64,AAAA', 512, 512)).toBeNull();
    expect(createBitmap).not.toHaveBeenCalled();
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('draws an accepted image on white at the size asked for, and frees the bitmap', async () => {
    const { env, createBitmap, bitmap, calls } = fakeEnvironment();
    const pixels = await createImageCodec(env).decodeDataUrl(PNG_URL, 512, 512);
    expect(pixels?.length).toBe(512 * 512 * 4);
    expect(createBitmap).toHaveBeenCalledTimes(1);
    expect(createBitmap.mock.calls[0]![1]).toMatchObject({ imageOrientation: 'from-image', premultiplyAlpha: 'none' });
    expect(calls).toEqual(['fill white 0,0 512x512', 'draw 0,0 512x512']);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it('gives null when the image cannot be decoded', async () => {
    const { env, createBitmap } = fakeEnvironment();
    createBitmap.mockRejectedValueOnce(new Error('damaged'));
    expect(await createImageCodec(env).decodeDataUrl(PNG_URL, 512, 512)).toBeNull();
  });
});

describe('decode', () => {
  it('sizes the picture from the upright bitmap, scaled down to 1024', async () => {
    // An orientation-6 phone photo is 4000 x 3000 in its header and 3000 x 4000 once upright.
    const { env, calls } = fakeEnvironment({ width: 3000, height: 4000 });
    const image = await createImageCodec(env).decode(Uint8Array.from([1, 2, 3]), 'jpeg');
    expect(image).toMatchObject({ width: 768, height: 1024 });
    expect(image.pixels.length).toBe(768 * 1024 * 4);
    expect(calls).toEqual(['fill white 0,0 768x1024', 'draw 0,0 768x1024']);
  });

  it('keeps a small image its size and rejects bytes the browser cannot decode', async () => {
    const small = fakeEnvironment({ width: 300, height: 200 });
    expect(await createImageCodec(small.env).decode(Uint8Array.from([1]), 'png')).toMatchObject({ width: 300, height: 200 });
    const broken = fakeEnvironment();
    broken.createBitmap.mockRejectedValueOnce(new Error('damaged'));
    await expect(createImageCodec(broken.env).decode(Uint8Array.from([1]), 'png')).rejects.toThrow('damaged');
  });
});
