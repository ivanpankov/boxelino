import { type ImageSource, createImageCodec } from '../render/imageCodec';
import { generate } from '../textures/catalogue';
import type { MaterialTextureInfo } from './panels/viewModels';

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

/** An image's thumbnail, by the image's data URL: a URL when ready, null when the image cannot be read. */
const imageCache = new Map<string, string | null>();
/** Who to tell when an image being read is ready, by image. */
const waiting = new Map<string, Set<() => void>>();
let imageSource: ImageSource | undefined;

/** The pixels as a small PNG data URL for a CSS background, or null where no canvas can be had. */
function pixelsUrl(pixels: Uint8ClampedArray): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = THUMBNAIL_SIZE;
  const context = canvas.getContext?.('2d');
  if (!context) return null;
  context.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, THUMBNAIL_SIZE, THUMBNAIL_SIZE), 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * The thumbnail of an imported image as a data URL, for use as a swatch's background. The image is
 * read once, at 64 px (stretched, as a repeat is), and the thumbnail kept by image; until it is ready
 * this gives null and `onReady` is called when it is, so the panel can draw the swatch again. The
 * swatch never uses the image itself as a background: it can be 300 KB and the grid is rebuilt often.
 */
export function imageThumbnail(image: string, onReady: () => void): string | null {
  if (imageCache.has(image)) return imageCache.get(image)!;
  const listeners = waiting.get(image);
  if (listeners) {
    listeners.add(onReady);
    return null;
  }
  waiting.set(image, new Set([onReady]));
  imageSource ??= createImageCodec();
  void imageSource
    .decodeDataUrl(image, THUMBNAIL_SIZE, THUMBNAIL_SIZE)
    .then((pixels) => (pixels ? pixelsUrl(pixels) : null))
    .catch(() => null)
    .then((url) => {
      imageCache.set(image, url);
      const done = waiting.get(image);
      waiting.delete(image);
      for (const listener of done ?? []) listener();
    });
  return null;
}

/** A swatch colour before its image is read: the image's average colour times the material's colour. */
export function tintedAverage(color: string, average: string | undefined): string {
  const channels = (c: string) => [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));
  const valid = (c: string | undefined): c is string => c !== undefined && /^#[0-9a-f]{6}$/i.test(c);
  if (!valid(average) || !valid(color)) return color;
  const [r, g, b] = channels(color).map((v, i) => Math.round((v * channels(average)[i]!) / 255));
  return `#${[r, g, b].map((v) => v!.toString(16).padStart(2, '0')).join('')}`;
}

/** What a swatch of a texture material shows: its colour, opacity and texture. */
export interface SwatchLook {
  color: string;
  opacity: number;
  texture?: MaterialTextureInfo;
}

/**
 * Paints a swatch's fill: a texture the library has, or an image that can be read, as its thumbnail
 * tinted by the colour; any other texture, or none, as the colour. An image shows its average colour
 * until its thumbnail is made, and `onReady` is called then so that the swatch can be painted again.
 */
export function paintSwatchFill(fill: HTMLElement, look: SwatchLook, onReady: () => void): void {
  fill.style.background = look.color;
  const texture = look.texture;
  const thumbnail = !texture?.known
    ? null
    : texture.kind === 'image'
      ? imageThumbnail(texture.image ?? '', onReady)
      : texture.pattern
        ? thumbnailUrl(texture.pattern)
        : null;
  fill.classList.toggle('textured', thumbnail !== null);
  if (thumbnail) fill.style.backgroundImage = `url(${thumbnail})`;
  else if (texture?.known && texture.kind === 'image')
    fill.style.background = tintedAverage(look.color, texture.average);
  fill.style.opacity = String(Math.max(look.opacity, 0.25));
}
