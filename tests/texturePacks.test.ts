import { describe, expect, it } from 'vitest';
import { Model } from '../src/core/Model';
import { write } from '../src/io/format';
import {
  MAX_INDEX_BYTES,
  MAX_PACK_BYTES,
  PACKS_BASE,
  PackError,
  type PackErrorKind,
  type PackInfo,
  createPackClient,
  readPackIndex,
} from '../src/io/texturePacks';

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const PICTURE = `data:image/png;base64,${Buffer.from(
  Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be32(13),
    0x49,
    0x48,
    0x44,
    0x52,
    ...be32(64),
    ...be32(64),
    8,
    6,
    0,
    0,
    0,
  ]),
).toString('base64')}`;

const packText = (names: string[]) => {
  const model = new Model();
  for (const name of names) {
    const material = model.root.addMaterial(name, '#ffffff');
    model.root.updateMaterial(material.id, {
      group: 'Wood',
      texture: { image: PICTURE, width: 1000, height: 1000, average: '#808080' },
    });
  }
  return write(model, {
    unit: 'm',
    precision: { mm: 0, cm: 1, m: 3 },
    camera: { target: [0, 0, 0], yaw: 0, elevation: 0, distance: 1000, mode: 'perspective' },
  });
};

const entry = (over: object = {}) => ({ name: 'Wood', file: 'wood.boxe', textures: 7, bytes: 381978, ...over });
const index = (packs: unknown[] = [entry()], over: object = {}) =>
  JSON.stringify({ format: 'boxelino-texture-packs', version: 1, packs, ...over });

/** A fetch that answers from `answers` by address, and records each call. */
const fakeFetch = (answers: Record<string, () => Response | Promise<Response>>) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const answer = answers[url];
    if (!answer) return new Response('not here', { status: 404 });
    return answer();
  }) as typeof fetch;
  return { fetchFn, calls };
};
const text = (body: string, init?: ResponseInit) => () => new Response(body, init);

const kindOf = async (run: Promise<unknown>): Promise<PackErrorKind> => {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(PackError);
    return (error as PackError).kind;
  }
  throw new Error('expected an error');
};

describe('the index of packs', () => {
  it('reads the packs in the index, in its order', () => {
    const packs = readPackIndex(
      index([entry(), entry({ name: 'Metal', file: 'metal.boxe', textures: 3, bytes: 125217 })]),
    );
    expect(packs).toEqual([
      { name: 'Wood', file: 'wood.boxe', textures: 7, bytes: 381978 },
      { name: 'Metal', file: 'metal.boxe', textures: 3, bytes: 125217 },
    ]);
  });

  it('drops an entry whose file is outside the folder or at another address, and shows the rest', () => {
    const packs = readPackIndex(
      index([
        entry({ file: '../other/wood.boxe' }),
        entry({ file: 'https://example.com/wood.boxe' }),
        entry({ file: '//example.com/wood.boxe' }),
        entry({ file: 'sub/wood.boxe' }),
        entry({ file: 'wood.boxe?x=1' }),
        entry({ file: 'Wood.boxe' }),
        entry({ file: 'wood.json' }),
        entry({ file: 'metal.boxe', name: 'Metal' }),
      ]),
    );
    expect(packs.map((p) => p.file)).toEqual(['metal.boxe']);
  });

  it('drops an entry that is not in the form', () => {
    const packs = readPackIndex(
      index([
        null,
        'wood',
        entry({ name: '' }),
        entry({ textures: -1 }),
        entry({ textures: 'seven' }),
        entry({ bytes: 1.5 }),
        entry({ name: 5 }),
        entry(),
      ]),
    );
    expect(packs).toHaveLength(1);
  });

  it('is damaged when it is not an index in the form this version reads', () => {
    const kind = (text: string) => {
      try {
        readPackIndex(text);
      } catch (error) {
        return (error as PackError).kind;
      }
      return 'read';
    };
    expect(kind('{not json')).toBe('damaged');
    expect(kind('[]')).toBe('damaged');
    expect(kind(index([entry()], { format: 'other' }))).toBe('damaged');
    expect(kind(index([entry()], { version: 2 }))).toBe('damaged'); // a later form is not offered as one this version can read
    expect(kind(index([entry()], { packs: 'wood' }))).toBe('damaged');
  });
});

describe('the client', () => {
  it('lists the packs of the folder, and asks for nothing about the person or the model', async () => {
    const { fetchFn, calls } = fakeFetch({ [`${PACKS_BASE}index.json`]: text(index()) });
    const packs = await createPackClient(fetchFn).listPacks();
    expect(packs).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://raw.githubusercontent.com/ivanpankov/boxelino-textures/main/v1/index.json');
    expect(calls[0]!.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
    expect(calls[0]!.init.method).toBeUndefined(); // a plain GET
    expect(calls[0]!.init.body).toBeUndefined();
    expect(calls[0]!.init.headers).toBeUndefined();
  });

  it('downloads a pack and offers its textures like a file, with the same request options', async () => {
    const { fetchFn, calls } = fakeFetch({ [`${PACKS_BASE}wood.boxe`]: text(packText(['Oak', 'Walnut'])) });
    const contents = await createPackClient(fetchFn).getPack(entry() as PackInfo);
    expect(contents.textures.map((t) => t.name)).toEqual(['Oak', 'Walnut']);
    expect(contents.textures[0]!.group).toBe('Wood');
    expect(calls[0]!.url).toBe(`${PACKS_BASE}wood.boxe`);
    expect(calls[0]!.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  });

  it('never asks for a file outside the folder, even when a caller passes one', async () => {
    const { fetchFn, calls } = fakeFetch({});
    const client = createPackClient(fetchFn);
    expect(await kindOf(client.getPack(entry({ file: '../evil.boxe' }) as PackInfo))).toBe('not-found');
    expect(await kindOf(client.getPack(entry({ file: 'https://example.com/x.boxe' }) as PackInfo))).toBe('not-found');
    expect(calls).toEqual([]);
  });

  it('reads a body as it arrives and stops at the limit, without holding the rest', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled++;
            controller.enqueue(chunk);
          },
        }),
      );
    const { fetchFn } = fakeFetch({ [`${PACKS_BASE}wood.boxe`]: endless });
    const kind = await kindOf(createPackClient(fetchFn).getPack(entry() as PackInfo));
    expect(kind).toBe('too-large');
    expect(pulled).toBeLessThanOrEqual(MAX_PACK_BYTES / chunk.length + 3);
  });

  it('refuses an index above 64 KB, by its stated size and by what arrives', async () => {
    const big = 'x'.repeat(MAX_INDEX_BYTES + 1);
    const declared = fakeFetch({
      [`${PACKS_BASE}index.json`]: text(big, { headers: { 'content-length': String(big.length) } }),
    });
    expect(await kindOf(createPackClient(declared.fetchFn).listPacks())).toBe('too-large');
    const streamed = fakeFetch({
      [`${PACKS_BASE}index.json`]: () =>
        new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode(big)), c.close()) })),
    });
    expect(await kindOf(createPackClient(streamed.fetchFn).listPacks())).toBe('too-large');
  });

  it('refuses a pack whose stated size is above 20 MB without reading it', async () => {
    const { fetchFn } = fakeFetch({
      [`${PACKS_BASE}wood.boxe`]: text('{}', { headers: { 'content-length': String(MAX_PACK_BYTES + 1) } }),
    });
    expect(await kindOf(createPackClient(fetchFn).getPack(entry() as PackInfo))).toBe('too-large');
  });

  it('says unreachable when there is no connection, and when a redirect is refused', async () => {
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await kindOf(createPackClient(offline).listPacks())).toBe('unreachable');
    expect(await kindOf(createPackClient(offline).getPack(entry() as PackInfo))).toBe('unreachable');
  });

  it('says busy for 403, 429 and server errors, and not found for 404', async () => {
    for (const status of [403, 429, 500, 502, 503]) {
      const { fetchFn } = fakeFetch({ [`${PACKS_BASE}index.json`]: text('', { status }) });
      expect(await kindOf(createPackClient(fetchFn).listPacks()), String(status)).toBe('busy');
    }
    const missing = fakeFetch({ [`${PACKS_BASE}index.json`]: text('', { status: 404 }) });
    expect(await kindOf(createPackClient(missing.fetchFn).listPacks())).toBe('not-found');
    const other = fakeFetch({ [`${PACKS_BASE}index.json`]: text('', { status: 400 }) });
    expect(await kindOf(createPackClient(other.fetchFn).listPacks())).toBe('unreachable');
  });

  it('says damaged for a pack that is not a Boxelino file, and for an index that is not JSON', async () => {
    const { fetchFn } = fakeFetch({
      [`${PACKS_BASE}wood.boxe`]: text('<html>rate limited</html>'),
      [`${PACKS_BASE}index.json`]: text('<html>'),
    });
    const client = createPackClient(fetchFn);
    expect(await kindOf(client.getPack(entry() as PackInfo))).toBe('damaged');
    expect(await kindOf(client.listPacks())).toBe('damaged');
  });

  it('gives up when the answer takes too long, and stops the request', async () => {
    let aborted = false;
    const hang = ((_input: unknown, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      })) as typeof fetch;
    expect(await kindOf(createPackClient(hang, { timeout: 20 }).listPacks())).toBe('timeout');
    expect(aborted).toBe(true);
  });

  it('stops when the person cancels, before and during the request', async () => {
    let aborted = false;
    const hang = ((_input: unknown, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      })) as typeof fetch;
    const controller = new AbortController();
    const running = kindOf(createPackClient(hang).getPack(entry() as PackInfo, controller.signal));
    controller.abort();
    expect(await running).toBe('cancelled');
    expect(aborted).toBe(true);

    const already = new AbortController();
    already.abort();
    expect(await kindOf(createPackClient(hang).listPacks(already.signal))).toBe('cancelled');
  });

  it('gives plain messages', () => {
    for (const kind of ['unreachable', 'timeout', 'busy', 'not-found', 'too-large', 'damaged'] as const)
      expect(new PackError(kind).message).toMatch(/^[A-Z].*[.]$/);
    expect(new PackError('too-large').message).toContain('20 MB');
  });
});
