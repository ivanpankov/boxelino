import { generate } from '../textures/catalogue';

/** The size of a thumbnail, in pixels: one repeat of the pattern, drawn small. */
export const THUMBNAIL_SIZE = 64;

const cache = new Map<string, string | null>();

/**
 * A data URL of a texture's thumbnail for use as a background, drawn the first time it is asked for
 * and kept. Null for a texture this version does not have, or where no canvas can be had (a test).
 */
export function thumbnailUrl(pattern: string): string | null {
  if (cache.has(pattern)) return cache.get(pattern)!;
  let url: string | null = null;
  const pixels = generate(pattern, THUMBNAIL_SIZE);
  if (pixels && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = THUMBNAIL_SIZE;
    const context = canvas.getContext?.('2d');
    if (context) {
      context.putImageData(
        new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, THUMBNAIL_SIZE, THUMBNAIL_SIZE),
        0,
        0,
      );
      url = canvas.toDataURL('image/png');
    }
  }
  cache.set(pattern, url);
  return url;
}
