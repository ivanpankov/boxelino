import { describe, expect, it } from 'vitest';
import {
  MAX_CONVERSATION_BYTES,
  MAX_FILES,
  MAX_PDF_BYTES,
  MAX_SENT_SIDE,
  MAX_VISUAL_TOKENS,
  checkCount,
  checkRoom,
  prepareAttachment,
  sentSize,
  toBase64,
  visualTokens,
} from '../src/agent/attachments';
import type { DecodedImage, ImageCodec } from '../src/render/imageCodec';
import { storedSize } from '../src/textures/imageFile';

const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number): number[] => [(n >>> 8) & 255, n & 255];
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
/** Just enough of a JPEG: the start and a frame header. */
const jpeg = (w: number, h: number): Uint8Array =>
  Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
/** Just enough of a WebP: an extended header with the canvas size. */
const webp = (w: number, h: number): Uint8Array =>
  Uint8Array.from([
    ...text('RIFF'),
    0,
    0,
    0,
    0,
    ...text('WEBP'),
    ...text('VP8X'),
    10,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...le24(w - 1),
    ...le24(h - 1),
  ]);
const pdf = (extra = ''): Uint8Array =>
  Uint8Array.from(text(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n${extra}%%EOF\n`));
const pdfOfSize = (size: number): Uint8Array => {
  const bytes = new Uint8Array(size);
  bytes.set(pdf());
  return bytes;
};

/** A picture of the file's size, and a record of what was asked of the codec. */
function fakeCodec(width: number, height: number, options: { failDecode?: boolean } = {}) {
  const calls: { decoded: (number | undefined)[]; encoded: DecodedImage[] } = { decoded: [], encoded: [] };
  const codec: ImageCodec = {
    async decode(_bytes, _type, maxSide) {
      calls.decoded.push(maxSide);
      if (options.failDecode) throw new Error('cannot decode');
      const size = storedSize(width, height, maxSide);
      return { ...size, pixels: new Uint8ClampedArray(size.width * size.height * 4) };
    },
    scale: (image) => image,
    encodeJpeg: (image) => {
      calls.encoded.push(image);
      return `data:image/jpeg;base64,${btoa(`jpeg ${image.width}x${image.height}`)}`;
    },
    decodeDataUrl: async () => null,
  };
  return { codec, calls };
}

const tokens = (size: { width: number; height: number }) => visualTokens(size.width, size.height);

describe('sentSize', () => {
  it('leaves an image that is already small enough as it is', () => {
    expect(sentSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(sentSize(1, 1)).toEqual({ width: 1, height: 1 });
  });

  it('leaves a 1920 × 1080 screenshot as it is: 2691 tokens, inside both limits', () => {
    expect(tokens({ width: 1920, height: 1080 })).toBe(2691);
    expect(sentSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
  });

  it('shrinks a 3840 × 2160 screenshot to the edge limit, which its proportions fit in 4784 tokens', () => {
    const size = sentSize(3840, 2160);
    expect(size).toEqual({ width: MAX_SENT_SIDE, height: 1449 });
    expect(tokens(size)).toBeLessThanOrEqual(MAX_VISUAL_TOKENS);
  });

  it('shrinks a 4000 × 3000 photo in proportion, to the token limit and not the edge limit', () => {
    const size = sentSize(4000, 3000);
    expect(size.width / size.height).toBeCloseTo(4 / 3, 2);
    expect(size.width).toBeLessThan(MAX_SENT_SIDE);
    expect(tokens(size)).toBeLessThanOrEqual(MAX_VISUAL_TOKENS);
    // The largest that fits: one pixel more on the long side would pass the limit.
    expect(tokens(storedSize(4000, 3000, size.width + 1))).toBeGreaterThan(MAX_VISUAL_TOKENS);
  });

  it('keeps a tall scan within the edge and token limits', () => {
    const size = sentSize(2480, 7016); // an A4 page at 300 dpi, three pages tall
    expect(size.height).toBeLessThanOrEqual(MAX_SENT_SIDE);
    expect(tokens(size)).toBeLessThanOrEqual(MAX_VISUAL_TOKENS);
    expect(size.height / size.width).toBeCloseTo(7016 / 2480, 1);
  });

  it('holds both limits for every size tried', () => {
    for (const width of [29, 500, 1920, 2576, 2577, 4000, 6000, 16384])
      for (const height of [1, 28, 29, 1080, 3000, 5000, 16384]) {
        const size = sentSize(width, height);
        expect(Math.max(size.width, size.height), `${width}x${height}`).toBeLessThanOrEqual(MAX_SENT_SIDE);
        expect(tokens(size), `${width}x${height}`).toBeLessThanOrEqual(MAX_VISUAL_TOKENS);
        expect(size.width).toBeGreaterThanOrEqual(1);
        expect(size.height).toBeGreaterThanOrEqual(1);
      }
  });
});

describe('prepareAttachment: images', () => {
  for (const [type, file] of [
    ['PNG', png(4000, 3000)],
    ['JPEG', jpeg(4000, 3000)],
    ['WebP', webp(4000, 3000)],
  ] as const) {
    it(`shrinks a ${type} and sends it as JPEG`, async () => {
      const { codec, calls } = fakeCodec(4000, 3000);
      const result = await prepareAttachment('chair', file, codec);
      if (!result.ok) throw new Error(result.message);
      const { attachment } = result;
      const expected = sentSize(4000, 3000);
      expect(calls.decoded).toEqual([Math.max(expected.width, expected.height)]);
      expect(attachment).toMatchObject({ kind: 'image', name: 'chair', mediaType: 'image/jpeg' });
      expect(attachment.width).toBe(expected.width);
      expect(tokens({ width: attachment.width!, height: attachment.height! })).toBeLessThanOrEqual(MAX_VISUAL_TOKENS);
      expect(new TextDecoder().decode(attachment.bytes)).toBe(`jpeg ${expected.width}x${expected.height}`);
      expect(attachment.block).toEqual({
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: toBase64(attachment.bytes) },
      });
    });
  }

  it('re-encodes an image that is small enough, at its own size', async () => {
    const { codec, calls } = fakeCodec(640, 480);
    const result = await prepareAttachment('small.png', png(640, 480), codec);
    expect(result).toMatchObject({ ok: true, attachment: { width: 640, height: 480, mediaType: 'image/jpeg' } });
    expect(calls.decoded).toEqual([640]);
    expect(calls.encoded).toHaveLength(1);
  });

  it('takes the type from the bytes, not the name', async () => {
    const { codec } = fakeCodec(64, 64);
    expect(await prepareAttachment('photo.pdf', png(64, 64), codec)).toMatchObject({
      ok: true,
      attachment: { kind: 'image' },
    });
  });

  it('refuses an image over 20 MB or 16384 px as Import Image does, without decoding it', async () => {
    const { codec, calls } = fakeCodec(100, 100);
    const big = new Uint8Array(21 * 1024 * 1024);
    big.set(png(100, 100));
    expect(await prepareAttachment('huge.png', big, codec)).toEqual({
      ok: false,
      message: '"huge.png" is larger than 20 MB.',
    });
    expect(await prepareAttachment('wide.png', png(16385, 10), codec)).toEqual({
      ok: false,
      message: '"wide.png" is more than 16384 px wide or high.',
    });
    expect(calls.decoded).toEqual([]);
  });

  it('refuses a damaged image that fails to decode', async () => {
    const { codec } = fakeCodec(64, 64, { failDecode: true });
    expect(await prepareAttachment('broken.jpg', jpeg(64, 64), codec)).toEqual({
      ok: false,
      message: '"broken.jpg" could not be read as an image. It may be damaged.',
    });
  });

  it('refuses a codec that does not give a JPEG', async () => {
    const { codec } = fakeCodec(64, 64);
    codec.encodeJpeg = () => 'data:image/png;base64,AAAA';
    const result = await prepareAttachment('x.png', png(64, 64), codec);
    expect(result).toMatchObject({ ok: false });
  });
});

describe('prepareAttachment: PDFs', () => {
  it('sends a PDF unchanged, as a document block titled with its name', async () => {
    const { codec, calls } = fakeCodec(1, 1);
    const file = pdf();
    const result = await prepareAttachment('plans.pdf', file, codec);
    if (!result.ok) throw new Error(result.message);
    expect(result.attachment).toMatchObject({ kind: 'pdf', name: 'plans.pdf', mediaType: 'application/pdf' });
    expect(result.attachment.bytes).toBe(file);
    expect(result.attachment.block).toEqual({
      type: 'document',
      title: 'plans.pdf',
      source: { type: 'base64', media_type: 'application/pdf', data: toBase64(file) },
    });
    expect(calls.decoded).toEqual([]);
  });

  it('takes a PDF that starts a little way in', async () => {
    const { codec } = fakeCodec(1, 1);
    const file = Uint8Array.from([...text('junk\n'), ...pdf()]);
    expect(await prepareAttachment('a.pdf', file, codec)).toMatchObject({ ok: true });
  });

  it('refuses a PDF over 20 MB', async () => {
    const { codec } = fakeCodec(1, 1);
    expect(await prepareAttachment('atlas.pdf', pdfOfSize(MAX_PDF_BYTES + 1), codec)).toEqual({
      ok: false,
      message: '"atlas.pdf" is larger than 20 MB, the most a PDF can be.',
    });
    expect(await prepareAttachment('edge.pdf', pdfOfSize(MAX_PDF_BYTES), codec)).toMatchObject({ ok: true });
  });

  it('refuses a PDF locked with a password', async () => {
    const { codec } = fakeCodec(1, 1);
    const result = await prepareAttachment('secret.pdf', pdf('trailer\n<< /Root 1 0 R /Encrypt 5 0 R >>\n'), codec);
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.message).toContain('locked with a password');
    expect(!result.ok && result.message).toContain('"secret.pdf"');
  });

  it('refuses bytes named .pdf that are not a PDF', async () => {
    const { codec } = fakeCodec(1, 1);
    const result = await prepareAttachment('fake.PDF', Uint8Array.from(text('hello, this is text')), codec);
    expect(result).toEqual({ ok: false, message: '"fake.PDF" could not be read as a PDF. It may be damaged.' });
  });
});

describe('prepareAttachment: other files', () => {
  const accepted = 'The assistant takes PNG, JPEG and WebP images and PDF files.';

  it('refuses HEIC, SVG and text, naming the file and what is accepted', async () => {
    const { codec } = fakeCodec(1, 1);
    const heic = Uint8Array.from([0, 0, 0, 24, ...text('ftypheic'), 0, 0, 0, 0]);
    for (const [name, bytes] of [
      ['IMG_0042.heic', heic],
      ['logo.svg', Uint8Array.from(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))],
      ['notes.txt', Uint8Array.from(text('buy screws'))],
    ] as const)
      expect(await prepareAttachment(name, bytes, codec)).toEqual({
        ok: false,
        message: `"${name}" is not a file the assistant takes. ${accepted}`,
      });
  });

  it('refuses an empty file', async () => {
    const { codec } = fakeCodec(1, 1);
    expect(await prepareAttachment('nothing.png', new Uint8Array(0), codec)).toEqual({
      ok: false,
      message: `"nothing.png" is empty. ${accepted}`,
    });
  });
});

describe('limits', () => {
  const file = (name: string, size: number) => ({ name, bytes: new Uint8Array(size) });
  const MB = 1024 * 1024;

  it('takes up to 10 files in a message and refuses the eleventh', () => {
    const waiting = Array.from({ length: MAX_FILES }, (_, i) => file(`f${i}`, 10));
    expect(checkRoom(file('ninth', 10), waiting.slice(0, MAX_FILES - 1), 0)).toBeNull();
    expect(checkRoom(file('eleventh.png', 10), waiting, 0)).toBe(
      '"eleventh.png" was not attached: a message can hold at most 10 files.',
    );
    expect(checkCount('x', 9)).toBeNull();
    expect(checkCount('x', 10)).toContain('at most 10 files');
  });

  it('counts the conversation and the files waiting, and says a new chat makes room', () => {
    const waiting = [file('waiting.jpg', 1 * MB)];
    expect(checkRoom(file('plans.pdf', 5 * MB), waiting, 18 * MB)).toBe(
      '"plans.pdf" was not attached: the conversation has no room for it (20 MB of attachments at most). Start a new chat to make room.',
    );
    // 18 MB in the conversation + 1 MB waiting leaves exactly 1 MB.
    expect(checkRoom(file('fits.pdf', 1 * MB), waiting, 18 * MB)).toBeNull();
    expect(checkRoom(file('over.pdf', 1 * MB + 1), waiting, 18 * MB)).toContain('Start a new chat');
    expect(checkRoom(file('whole.pdf', MAX_CONVERSATION_BYTES), [], 0)).toBeNull();
  });

  it('leaves the files already waiting as they are when it refuses one', () => {
    const waiting = [file('a.jpg', 10), file('b.jpg', 20)];
    const before = [...waiting];
    expect(checkRoom(file('c.pdf', 30 * MB), waiting, 0)).not.toBeNull();
    expect(waiting).toEqual(before);
  });
});

describe('toBase64', () => {
  it('encodes small and large inputs', () => {
    expect(toBase64(Uint8Array.from(text('Man')))).toBe('TWFu');
    const large = new Uint8Array(200_000).fill(65);
    expect(atob(toBase64(large))).toBe('A'.repeat(200_000));
  });
});
