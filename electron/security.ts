import { isAppUrl } from './protocol';

/**
 * The window's security settings, kept exact (tests/desktopSecurity.test.ts). The page runs isolated
 * from the preload, in Chromium's sandbox, without Node, and with the same-origin policy on.
 */
export const WEB_PREFERENCES = Object.freeze({
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  spellcheck: false,
} as const);

/**
 * The Content Security Policy sent with every `app://` response: the app's own files, plus the
 * three connections it makes today: the AI assistant (`api.anthropic.com`, with the person's own key),
 * the MCP bridge (`ws://127.0.0.1`) and Get Textures… (the project's textures repository on GitHub).
 * The last ends in `/`, so it matches by path: other repositories on the same host stay blocked. Styles set from scripts (`element.style`) are allowed by
 * `style-src 'self'`; images may be data or blob URLs (imported textures).
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.anthropic.com ws://127.0.0.1:* https://raw.githubusercontent.com/ivanpankov/boxelino-textures/",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Chromium switches the app always sets. `enable-unsafe-swiftshader` lets WebGL fall back to
 * software where the GPU is missing or blocklisted (a virtual machine, an old driver), instead of
 * the 3D view failing to start. Chromium calls it unsafe for untrusted web pages; this page is
 * only the app's own files, under the CSP above. It changes nothing where the GPU works.
 */
export const CHROMIUM_SWITCHES: readonly string[] = Object.freeze(['enable-unsafe-swiftshader']);

/** Whether the window may navigate to `url`: only within the app (a reload). */
export function mayNavigate(url: string): boolean {
  return isAppUrl(url);
}

/** The links handed to the system: web pages to the browser, addresses to the mail app. */
const EXTERNAL_PROTOCOLS: ReadonlySet<string> = new Set(['https:', 'mailto:']);

/**
 * What to do when the page tries to open `url` in a new window: never a new window; an `https:`
 * link goes to the person's browser and a `mailto:` link to their mail app instead, and anything
 * else is dropped.
 */
export function newWindow(url: string): { action: 'deny'; openExternally?: string } {
  try {
    if (EXTERNAL_PROTOCOLS.has(new URL(url).protocol)) return { action: 'deny', openExternally: url };
  } catch {
    // Not a URL: drop it.
  }
  return { action: 'deny' };
}

/** Every permission request (camera, notifications, …) and check is refused. */
export function mayUsePermission(_permission: string): boolean {
  return false;
}
