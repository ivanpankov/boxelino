import { FormatError } from './format';
import { type TextureFileContents, readTextureFile } from './textureFile';

/**
 * Where the public texture packs are: a folder of the project's textures repository, served as raw
 * files. This is the only address Boxelino contacts for textures, and only after the person pressed
 * Get Textures…. A later form of the packs that this version cannot read goes in `v2/`, beside `v1/`.
 */
export const PACKS_BASE = 'https://raw.githubusercontent.com/ivanpankov/boxelino-textures/main/v1/';

/** What the index file of a folder of packs says about itself. */
export const PACK_INDEX_FORMAT = 'boxelino-texture-packs';
export const PACK_INDEX_VERSION = 1;

/** The most an index may be, and the most a pack may be. Reading stops at the limit, so no more is held. */
export const MAX_INDEX_BYTES = 64 * 1024;
export const MAX_PACK_BYTES = 20 * 1024 * 1024;
/** How long an answer may take, in milliseconds. */
export const PACK_TIMEOUT_MS = 20_000;

/** A pack in the index: its name, the file in the folder, how many textures it has, and its size. */
export interface PackInfo {
  name: string;
  file: string;
  textures: number;
  bytes: number;
}

export type PackErrorKind = 'unreachable' | 'timeout' | 'busy' | 'not-found' | 'too-large' | 'damaged' | 'cancelled';

const MESSAGES: Record<PackErrorKind, string> = {
  unreachable: 'The textures could not be reached. Check your connection and try again.',
  timeout: 'The textures took too long to arrive. Try again.',
  busy: 'The textures service is busy right now. Try again in a while.',
  'not-found': 'The textures could not be found. They may have been moved.',
  'too-large': 'That pack is larger than 20 MB, so it was not downloaded.',
  damaged: 'The textures arrived damaged and could not be used.',
  cancelled: 'Cancelled.',
};

/** Why a read of the packs failed, with a plain message for the person. */
export class PackError extends Error {
  constructor(readonly kind: PackErrorKind) {
    super(MESSAGES[kind]);
    this.name = 'PackError';
  }
}

/** What the app asks of the public packs. */
export interface PackClient {
  /** The packs in the index, in its order. `signal` stops the request. */
  listPacks(signal?: AbortSignal): Promise<PackInfo[]>;
  /** The textures of a pack, as those of a `.boxe` file. */
  getPack(pack: PackInfo, signal?: AbortSignal): Promise<TextureFileContents>;
}

export interface PackClientOptions {
  /** Where the folder is; only for tests and for a copy on the person's own computer. */
  base?: string;
  /** Milliseconds an answer may take. */
  timeout?: number;
}

/** A name a file of the folder may have: it cannot leave the folder, or name another address. */
const PACK_FILE = /^[a-z0-9-]+\.boxe$/;

/**
 * The packs of an index text, or throws `damaged` for one that is not an index in a form this version
 * reads. An entry that is not in the form, or whose file is outside the folder, is dropped.
 */
export function readPackIndex(text: string): PackInfo[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new PackError('damaged');
  }
  if (
    !isRecord(data) ||
    data.format !== PACK_INDEX_FORMAT ||
    data.version !== PACK_INDEX_VERSION ||
    !Array.isArray(data.packs)
  )
    throw new PackError('damaged');
  const packs: PackInfo[] = [];
  for (const entry of data.packs) {
    if (!isRecord(entry)) continue;
    const { name, file, textures, bytes } = entry;
    if (typeof name !== 'string' || name.trim() === '' || name.length > 60) continue;
    if (typeof file !== 'string' || !PACK_FILE.test(file)) continue;
    if (!Number.isInteger(textures) || (textures as number) < 0) continue;
    if (!Number.isInteger(bytes) || (bytes as number) < 0) continue;
    packs.push({ name: name.trim(), file, textures: textures as number, bytes: bytes as number });
  }
  return packs;
}

/**
 * A client of the folder of packs over `fetchFn` (the browser's `fetch` by default; tests pass their own).
 * Every request leaves no cookies or sign-in (`credentials: 'omit'`), says nothing of where it came from
 * (`referrerPolicy: 'no-referrer'`) and follows no redirect, so it can only reach the folder. Bodies are
 * read as they arrive and stopped at the limits, so a large answer is never held. Nothing is cached.
 */
export function createPackClient(
  fetchFn: typeof fetch = (...args) => globalThis.fetch(...args),
  { base = PACKS_BASE, timeout = PACK_TIMEOUT_MS }: PackClientOptions = {},
): PackClient {
  /** The text at `file` of the folder, read up to `limit` bytes. */
  async function read(file: string, limit: number, outside?: AbortSignal): Promise<string> {
    if (outside?.aborted) throw new PackError('cancelled'); // nothing is requested after a cancel
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    const cancel = () => controller.abort();
    outside?.addEventListener('abort', cancel, { once: true });
    try {
      let response: Response;
      try {
        response = await fetchFn(`${base}${file}`, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          cache: 'no-store',
          signal: controller.signal,
        });
      } catch (error) {
        throw failure(error);
      }
      if (!response.ok) throw new PackError(statusKind(response.status));
      const declared = Number(response.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > limit) {
        void response.body?.cancel().catch(() => {});
        throw new PackError('too-large');
      }
      try {
        return await readBody(response, limit);
      } catch (error) {
        throw failure(error);
      }
    } finally {
      clearTimeout(timer);
      outside?.removeEventListener('abort', cancel);
    }

    /** What went wrong, in the app's words: the person's cancel, the time-out, or an error on the way. */
    function failure(error: unknown): PackError {
      if (error instanceof PackError) return error;
      if (outside?.aborted) return new PackError('cancelled');
      if (timedOut) return new PackError('timeout');
      return new PackError('unreachable');
    }
  }

  return {
    async listPacks(signal) {
      return readPackIndex(await read('index.json', MAX_INDEX_BYTES, signal));
    },
    async getPack(pack, signal) {
      if (!PACK_FILE.test(pack.file)) throw new PackError('not-found');
      const text = await read(pack.file, MAX_PACK_BYTES, signal);
      try {
        return readTextureFile(text, `${pack.name} pack`);
      } catch (error) {
        if (error instanceof FormatError) throw new PackError('damaged');
        throw error;
      }
    },
  };
}

/** The kind of failure for an HTTP status that is not a success. */
function statusKind(status: number): PackErrorKind {
  if (status === 404) return 'not-found';
  if (status === 403 || status === 429 || status >= 500) return 'busy';
  return 'unreachable';
}

/** The body as text, stopped with `too-large` as soon as it passes `limit` bytes. */
async function readBody(response: Response, limit: number): Promise<string> {
  const stream = response.body;
  if (!stream) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > limit) throw new PackError('too-large');
    return new TextDecoder().decode(bytes);
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      void reader.cancel().catch(() => {});
      throw new PackError('too-large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
