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
  /** `image` scaled down in proportion to at most `maxSide` on its longer side; `image` itself when it already fits. */
  scale(image: DecodedImage, maxSide: number): DecodedImage;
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
  /** `picture` drawn at `width` × `height` on white, read back. */
  const draw = (picture: CanvasImageSource, width: number, height: number): Uint8ClampedArray => {
    const canvas = env.createCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('no 2D canvas');
    // White first: transparent parts of an image become white, as on a white page.
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  };

  /** A canvas holding the pixels of an image. */
  const canvasOf = ({ width, height, pixels }: DecodedImage): HTMLCanvasElement => {
    const canvas = env.createCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no 2D canvas');
    context.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    return canvas;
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

    scale(image, maxSide) {
      const size = storedSize(image.width, image.height, maxSide);
      if (size.width === image.width && size.height === image.height) return image;
      return { ...size, pixels: draw(canvasOf(image), size.width, size.height) };
    },

    encodeJpeg: (image) => canvasOf(image).toDataURL('image/jpeg', JPEG_QUALITY),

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
