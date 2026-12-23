import type Anthropic from '@anthropic-ai/sdk';
import type { ImageCodec } from '../render/imageCodec';
import { checkImage, parseImageDataUrl, sniffImage, storedSize } from '../textures/imageFile';

/**
 * Files the person attaches to a message: images and PDFs. This module turns a file's name and bytes
 * into what is sent, or into a message saying why not, and checks the limits of one message and of
 * the whole conversation. It has no DOM and reads no files: the pane brings the bytes, the codec is
 * passed in, so Node tests cover it.
 */

export type AttachmentBlock =
  Anthropic.Beta.Messages.BetaImageBlockParam | Anthropic.Beta.Messages.BetaRequestDocumentBlock;

/** A file that passed the checks, as it is sent. */
export interface PreparedAttachment {
  kind: 'image' | 'pdf';
  /** The file's name, for the list, the label and the screen reader. */
  name: string;
  /** The bytes as sent: the JPEG made from an image, or the PDF as it was. */
  bytes: Uint8Array;
  mediaType: 'image/jpeg' | 'application/pdf';
  /** The size of an image as sent. */
  width?: number;
  height?: number;
  /** The block that goes in the message. */
  block: AttachmentBlock;
}

export type PrepareResult = { ok: true; attachment: PreparedAttachment } | { ok: false; message: string };

/** The longest side Claude reads (px); a larger image is scaled down by the service anyway. */
export const MAX_SENT_SIDE = 2576;
/** The most visual tokens one image may use: one per 28 × 28 px cell. */
export const MAX_VISUAL_TOKENS = 4784;
const CELL = 28;
/** The most files in one message. */
export const MAX_FILES = 10;
/** The largest PDF (bytes). */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
/** The most attachment bytes, as sent, in one conversation: about 27 MB as base64, under the request's 32 MB. */
export const MAX_CONVERSATION_BYTES = 20 * 1024 * 1024;

const ACCEPTED = 'The assistant takes PNG, JPEG and WebP images and PDF files.';
const JPEG_START = 'data:image/jpeg;base64,';

/** How many visual tokens an image of this size costs. */
export function visualTokens(width: number, height: number): number {
  return Math.ceil(width / CELL) * Math.ceil(height / CELL);
}

/**
 * The size an image is sent at: the largest, in proportion, within 2576 px on the long side and 4784
 * visual tokens; the image's own size when it is already small enough. For most photos the token limit
 * decides, not the edge.
 */
export function sentSize(width: number, height: number): { width: number; height: number } {
  const fits = (size: { width: number; height: number }) =>
    Math.max(size.width, size.height) <= MAX_SENT_SIDE && visualTokens(size.width, size.height) <= MAX_VISUAL_TOKENS;
  if (fits({ width, height })) return { width, height };
  // The longest side that fits, found by halving: a side of 1 px always does.
  let low = 1;
  let high = Math.min(Math.max(width, height), MAX_SENT_SIDE);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(storedSize(width, height, middle))) low = middle;
    else high = middle - 1;
  }
  return storedSize(width, height, low);
}

/** Whether the bytes start like a PDF: `%PDF-` within the first kilobyte, where the format allows it. */
function isPdf(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length - 4, 1024);
  for (let at = 0; at < end; at++)
    if (
      bytes[at] === 0x25 &&
      bytes[at + 1] === 0x50 &&
      bytes[at + 2] === 0x44 &&
      bytes[at + 3] === 0x46 &&
      bytes[at + 4] === 0x2d
    )
      return true;
  return false;
}

/** Whether the PDF has an `/Encrypt` entry: it is locked with a password the service cannot ask for. */
function isLocked(bytes: Uint8Array): boolean {
  const word = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74]; // /Encrypt
  const last = bytes.length - word.length;
  for (let at = 0; at <= last; at++) {
    if (bytes[at] !== 0x2f) continue;
    let matches = true;
    for (let i = 1; i < word.length; i++)
      if (bytes[at + i] !== word[i]) {
        matches = false;
        break;
      }
    if (matches) return true;
  }
  return false;
}

/** The bytes as base64, in pieces so a large file does not overflow the call's arguments. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** The block for a prepared file, with its bytes as base64. */
function blockFor(kind: PreparedAttachment['kind'], name: string, bytes: Uint8Array): AttachmentBlock {
  const data = toBase64(bytes);
  if (kind === 'image') return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
  return { type: 'document', title: name, source: { type: 'base64', media_type: 'application/pdf', data } };
}

/** An image attachment as a data URL, to show it in the conversation; null for a PDF. */
export function imageDataUrl(attachment: PreparedAttachment): string | null {
  const { block } = attachment;
  return block.type === 'image' && block.source.type === 'base64'
    ? `data:${block.source.media_type};base64,${block.source.data}`
    : null;
}

/**
 * Checks a file and prepares it for sending. An image, however it was made, is scaled down to what
 * Claude reads and sent as JPEG (transparent parts on white); a PDF is sent as it is. The type comes
 * from the bytes, not the name. Refused, with a message naming the file, are: another type, an empty
 * file, an image over 20 MB or 16384 px or one that cannot be decoded, and a PDF over 20 MB, locked
 * with a password, or not a PDF.
 */
export async function prepareAttachment(name: string, bytes: Uint8Array, codec: ImageCodec): Promise<PrepareResult> {
  const refuse = (message: string): PrepareResult => ({ ok: false, message });
  if (bytes.length === 0) return refuse(`"${name}" is empty. ${ACCEPTED}`);

  const header = sniffImage(bytes);
  if (header) {
    const refused = checkImage(name, bytes);
    if (refused) return refuse(refused);
    const size = sentSize(header.width, header.height);
    try {
      const decoded = await codec.decode(bytes, header.type, Math.max(size.width, size.height));
      const encoded = codec.encodeJpeg(decoded);
      const jpeg = encoded.startsWith(JPEG_START) ? parseImageDataUrl(encoded) : null;
      if (!jpeg) throw new Error('not a JPEG');
      return {
        ok: true,
        attachment: {
          kind: 'image',
          name,
          bytes: jpeg.bytes,
          mediaType: 'image/jpeg',
          width: decoded.width,
          height: decoded.height,
          block: blockFor('image', name, jpeg.bytes),
        },
      };
    } catch {
      return refuse(`"${name}" could not be read as an image. It may be damaged.`);
    }
  }

  const named = /\.pdf$/i.test(name);
  if (!isPdf(bytes)) {
    return refuse(
      named
        ? `"${name}" could not be read as a PDF. It may be damaged.`
        : `"${name}" is not a file the assistant takes. ${ACCEPTED}`,
    );
  }
  if (bytes.length > MAX_PDF_BYTES) return refuse(`"${name}" is larger than 20 MB, the most a PDF can be.`);
  if (isLocked(bytes)) return refuse(`"${name}" is locked with a password. Save an unlocked copy and attach that.`);
  return {
    ok: true,
    attachment: { kind: 'pdf', name, bytes, mediaType: 'application/pdf', block: blockFor('pdf', name, bytes) },
  };
}

/** Why a file cannot join `waiting` files in one message, or null: a message holds at most 10. Cheap, so it can run before the file is read. */
export function checkCount(name: string, waiting: number): string | null {
  return waiting >= MAX_FILES ? `"${name}" was not attached: a message can hold at most ${MAX_FILES} files.` : null;
}

/**
 * Why a prepared file cannot join the others, or null when it can: a message holds at most 10 files, and
 * the conversation at most 20 MB of attachments, as sent, counting those already in it
 * (`conversationBytes`) and those waiting. A refusal never touches the files waiting.
 */
export function checkRoom(
  attachment: Pick<PreparedAttachment, 'name' | 'bytes'>,
  waiting: readonly Pick<PreparedAttachment, 'bytes'>[],
  conversationBytes: number,
): string | null {
  const full = checkCount(attachment.name, waiting.length);
  if (full) return full;
  const used = conversationBytes + waiting.reduce((sum, file) => sum + file.bytes.length, 0);
  if (used + attachment.bytes.length > MAX_CONVERSATION_BYTES)
    return `"${attachment.name}" was not attached: the conversation has no room for it (20 MB of attachments at most). Start a new chat to make room.`;
  return null;
}
