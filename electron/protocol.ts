import nodePath from 'node:path';

type PlatformPath = typeof nodePath;

/**
 * The page's own scheme: `app://boxelino/` serves the files of `dist/` and nothing else. A standard,
 * secure scheme gives the page a stable origin, so its `localStorage` (preferences) persists, without
 * `file://` reaching other local files.
 */
export const APP_SCHEME = 'app';
export const APP_HOST = 'boxelino';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_URL = `${APP_ORIGIN}/index.html`;

/** True for a URL of the app's own pages. */
export function isAppUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST;
  } catch {
    return false;
  }
}

/**
 * The file under `dist` that an `app://` request names, or null when the request is for another
 * host, is malformed, or would leave `dist`.
 */
export function fileForRequest(url: string, dist: string, path: PlatformPath = nodePath): string | null {
  if (!isAppUrl(url)) return null;
  let name: string;
  try {
    name = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  if (name.includes('\0') || name.includes('\\')) return null;
  if (name === '/' || name === '') name = '/index.html';
  const root = path.resolve(dist);
  const file = path.resolve(root, `.${name}`);
  return file.startsWith(root + path.sep) ? file : null;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** The Content-Type for a file served on `app://`. */
export function contentType(file: string): string {
  return TYPES[nodePath.extname(file).toLowerCase()] ?? 'application/octet-stream';
}
