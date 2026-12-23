/**
 * The rules for images the person imports as textures that need no canvas: what a file is judged by,
 * the limits, the sizes an image is stored and first drawn at, its average colour and its name. Pure,
 * so Node tests cover it; the decoding and encoding live in `src/render/imageCodec.ts`.
 */

import { MAX_SEAM } from './seamless';

export type ImageType = 'png' | 'jpeg' | 'webp';

/** What the first bytes of a file say about the image in it. */
export interface ImageHeader {
  type: ImageType;
  width: number;
  height: number;
}

/** The largest file taken (bytes). */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
/** The largest width or height taken (px), judged from the header before anything is decoded. */
export const MAX_IMAGE_SIDE = 16384;
/** The longer side an image is scaled down to when kept in the model (px). */
export const STORED_SIDE = 1024;
/** The longer side an image is decoded at to be made seamless (px), so that the tile left by the widest seam still reaches `STORED_SIDE`. */
export const SEAMLESS_SOURCE_SIDE = Math.ceil(STORED_SIDE / (1 - MAX_SEAM));
/** The length of the longer side of one repeat when an image is first used (mm). */
export const START_LENGTH = 1000;

/** The MIME types an image texture's data URL may have, by type. */
export const IMAGE_MIME: Readonly<Record<ImageType, string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const u16be = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number): number =>
  ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u16le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number): number => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const ascii = (b: Uint8Array, at: number, text: string): boolean =>
  at + text.length <= b.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

function pngHeader(b: Uint8Array): ImageHeader | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || !signature.every((v, i) => b[i] === v) || !ascii(b, 12, 'IHDR')) return null;
  return { type: 'png', width: u32be(b, 16), height: u32be(b, 20) };
}

function jpegHeader(b: Uint8Array): ImageHeader | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    while (b[at + 1] === 0xff && at + 2 < b.length) at++; // fill bytes
    const marker = b[at + 1]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2; // markers with no length
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // the picture's data came before any frame header
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (at + 9 > b.length) return null;
      return { type: 'jpeg', height: u16be(b, at + 5), width: u16be(b, at + 7) };
    }
    at += 2 + u16be(b, at + 2);
  }
  return null;
}

function webpHeader(b: Uint8Array): ImageHeader | null {
  if (b.length < 25 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP')) return null;
  if (ascii(b, 12, 'VP8 ')) {
    if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { type: 'webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return { type: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, 'VP8X') && b.length >= 30)
    return { type: 'webp', width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  return null;
}

/**
 * The type and pixel size of the image in `bytes`, read from what the file holds, not its name; null
 * when it is not a PNG, JPEG or WebP, or its header is cut short or gives no size. The size is the
 * stored one, before any orientation mark is applied.
 */
export function sniffImage(bytes: Uint8Array): ImageHeader | null {
  const header = pngHeader(bytes) ?? jpegHeader(bytes) ?? webpHeader(bytes);
  return header && header.width > 0 && header.height > 0 ? header : null;
}

/**
 * Why a file cannot be taken as a texture, or null when it can: a message naming the file for one
 * over 20 MB, one that is not an image Boxelino reads, or one more than 16384 px wide or high. It
 * looks at the header only, so a small file that would expand to gigapixels is refused undecoded.
 */
export function checkImage(name: string, bytes: Uint8Array): string | null {
  if (bytes.length > MAX_IMAGE_BYTES) return `"${name}" is larger than 20 MB.`;
  const header = sniffImage(bytes);
  if (!header) return `"${name}" could not be read as an image. Boxelino reads PNG, JPEG and WebP images.`;
  if (header.width > MAX_IMAGE_SIDE || header.height > MAX_IMAGE_SIDE)
    return `"${name}" is more than ${MAX_IMAGE_SIDE} px wide or high.`;
  return null;
}

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]*={0,2})$/;
const DATA_URL_START = /^data:image\/(?:png|jpeg|webp);base64,/;

/** Whether `image` is in the one form an image texture is drawn from: a PNG, JPEG or WebP data URL. A quick look at its start only. */
export function isImageDataUrl(image: string): boolean {
  return DATA_URL_START.test(image);
}

/**
 * The bytes and type of an image held as a data URL, or null for anything else: a web address, a
 * `blob:` or `file:` URL, another media type, or text that is not base64. This is the only form an
 * image texture is ever drawn from, so no texture can make Boxelino load anything.
 */
export function parseImageDataUrl(image: string): { type: ImageType; bytes: Uint8Array } | null {
  const match = DATA_URL.exec(image);
  if (!match) return null;
  let binary: string;
  try {
    binary = atob(match[2]!);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { type: match[1] as ImageType, bytes };
}

/**
 * The size an image is kept at: scaled down in proportion to at most 1024 px on its longer side (or
 * `maxSide`), and never up.
 */
export function storedSize(width: number, height: number, maxSide = STORED_SIDE): { width: number; height: number } {
  const longer = Math.max(width, height);
  if (longer <= maxSide) return { width, height };
  const scale = maxSide / longer;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** One repeat's first size in mm: 1 m on the longer side, the other in proportion (to 0.01 mm). */
export function startSize(width: number, height: number): { width: number; height: number } {
  const scale = START_LENGTH / Math.max(width, height);
  const round = (v: number) => Math.round(v * scale * 100) / 100;
  return { width: round(width), height: round(height) };
}

/** The mean colour of RGBA pixels as `#rrggbb` (sRGB values, as the library's textures' are). */
export function averageColour(rgba: ArrayLike<number>): string {
  const count = Math.floor(rgba.length / 4);
  if (count === 0) return '#ffffff';
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < count * 4; i += 4) {
    r += rgba[i]!;
    g += rgba[i + 1]!;
    b += rgba[i + 2]!;
  }
  const hex = (sum: number) =>
    Math.round(sum / count)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** A file's name without its folder and extension: the material's name. "Image" when nothing is left. */
export function imageBaseName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim();
  return stem || 'Image';
}

/** `base`, or when taken `base 2`, `base 3`, …: the lowest free number after it. */
export function freeName(base: string, names: Iterable<string>): string {
  const taken = new Set(names);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}
