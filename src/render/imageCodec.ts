import { IMAGE_MIME, type ImageType, STORED_SIDE, parseImageDataUrl, storedSize } from '../textures/imageFile';

/** An image as pixels: RGBA, top row first, every pixel opaque (transparency is already white). */
export interface DecodedImage {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

/** What the renderer needs to fill a texture layer from an image the model holds. */
export interface ImageSource {
  /**
   * The image as `width` × `height` RGBA pixels (stretched to fit), or null when it cannot be read or
   * is not a PNG, JPEG or WebP data URL. Never loads anything but the bytes in the string.
   */
  decodeDataUrl(image: string, width: number, height: number): Promise<Uint8ClampedArray | null>;
}

/** The canvas work of importing an image, behind an interface so tests need no browser. */
export interface ImageCodec extends ImageSource {
  /**
   * Decodes a file's bytes, turned upright as the file says, scaled down in proportion to `maxSide` on
   * its longer side, with transparent parts blended onto white. Rejects when the bytes cannot be decoded.
   */
  decode(bytes: Uint8Array, type: ImageType, maxSide?: number): Promise<DecodedImage>;
  /** The pixels as a JPEG data URL (quality 0.9), which carries no metadata. */
  encodeJpeg(image: DecodedImage): string;
}

/** The browser calls the codec makes, so a test can supply fakes (and prove what is never called). */
export interface CodecEnvironment {
  createBitmap(blob: Blob, options: ImageBitmapOptions): Promise<ImageBitmap>;
  createCanvas(width: number, height: number): HTMLCanvasElement;
}

const browser: CodecEnvironment = {
  createBitmap: (blob, options) => createImageBitmap(blob, options),
  createCanvas: (width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  },
};

const BITMAP_OPTIONS: ImageBitmapOptions = { imageOrientation: 'from-image', premultiplyAlpha: 'none' };
const JPEG_QUALITY = 0.9;

export function createImageCodec(env: CodecEnvironment = browser): ImageCodec {
  /** `bitmap` drawn at `width` × `height` on white, read back. */
  const draw = (bitmap: ImageBitmap, width: number, height: number): Uint8ClampedArray => {
    const canvas = env.createCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('no 2D canvas');
    // White first: transparent parts of an image become white, as on a white page.
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  };

  return {
    async decode(bytes, type, maxSide = STORED_SIDE) {
      const bitmap = await env.createBitmap(new Blob([bytes as BlobPart], { type: IMAGE_MIME[type] }), BITMAP_OPTIONS);
      try {
        // The size after orientation, not the header's: a JPEG marked "turned" has them swapped.
        const size = storedSize(bitmap.width, bitmap.height, maxSide);
        return { ...size, pixels: draw(bitmap, size.width, size.height) };
      } finally {
        bitmap.close();
      }
    },

    encodeJpeg({ width, height, pixels }) {
      const canvas = env.createCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2D canvas');
      context.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
      return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    },

    async decodeDataUrl(image, width, height) {
      // Only the bytes in the string: a web address or any other URL is refused before anything runs.
      const parsed = parseImageDataUrl(image);
      if (!parsed) return null;
      try {
        const bitmap = await env.createBitmap(
          new Blob([parsed.bytes as BlobPart], { type: IMAGE_MIME[parsed.type] }),
          BITMAP_OPTIONS,
        );
        try {
          return draw(bitmap, width, height);
        } finally {
          bitmap.close();
        }
      } catch {
        return null;
      }
    },
  };
}
