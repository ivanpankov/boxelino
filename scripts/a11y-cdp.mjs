// The browser side of `npm run check:a11y`: headless Chromium driven over the DevTools protocol with
// Node's built-in WebSocket, on `vite preview` of the built app, and the helpers the sections share.
//
// The browser interface the sections use, which `a11y-firefox.mjs` provides too (a11y-browser.mjs picks
// the driver): `evaluate(expression)`, `errors`, `close()`, `navigate(url)`, `reload()`,
// `screenshot()` (a PNG, base64), `setViewport({ width, height })`, `wheel(x, y, deltaX, deltaY)`,
// `press(key, { ctrl, shift })`, `mouse(x, y, type)`, `doubleClick(x, y)` and
// `setMedia({ colorScheme, reducedMotion, forcedColors })`: what the page sees of the operating system's
// settings (`dark`/`light`, `reduce`/`no-preference`, `active`/`none`), each kept until set again. Chromium
// changes them in the open page; Firefox starts again with them, so the page is gone and is opened again.
// `addScript(source)` runs a script before the page's own in every page loaded from then on (it returns what
// `removeScript(id)` takes), and `clearSiteData(origin)` empties an origin's storage (the page may be left on
// that origin). `send` (a raw DevTools call) is Chromium's own: what needs it is marked in a11y-browser.mjs.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { preview } from 'vite';

/** A fixed wait. Only for what takes a set time, such as the app's own timers: otherwise wait for a condition. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for `frames` frames to be drawn: what a key press or a click changed is then on screen. */
export const settle = (browser, frames = 2) =>
  browser.evaluate(`new Promise((resolve) => {
    let n = ${frames};
    const step = () => (--n > 0 ? requestAnimationFrame(step) : resolve(true));
    requestAnimationFrame(step);
  })`);

/**
 * Polls `expression` in the page until it is truthy and returns its value. On a time-out it returns
 * the last value, so that the check that follows reports what was there, or throws when `required`.
 */
export async function waitFor(browser, expression, { timeout = 5000, required = false, what = expression } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    // While a page loads its context can go away under an evaluation: that is "not yet".
    const value = await browser.evaluate(expression).catch(() => undefined);
    if (value) return value;
    if (Date.now() > until) {
      if (required) throw new Error(`Timed out after ${timeout} ms waiting for ${what}`);
      if (process.env.A11Y_DEBUG) console.error(`waitFor timed out after ${timeout} ms: ${what.slice(0, 120)}`);
      return value;
    }
    await sleep(25);
  }
}

/** Waits until `expression` has had the same value for `frames` frames in a row: an animation has ended. */
export const steady = (browser, expression, { frames = 6, timeout = 5000 } = {}) =>
  browser.evaluate(`new Promise((resolve) => {
    const read = () => JSON.stringify(${expression});
    const end = performance.now() + ${timeout};
    let last = read(), same = 0;
    const step = () => {
      const now = read();
      same = now === last ? same + 1 : 0;
      last = now;
      if (same >= ${frames} || performance.now() > end) resolve(true);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  })`);

/** `CHROME_PATH`, or the newest Chromium in Playwright's cache, or on Windows the installed Chrome. */
export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), '.cache', 'ms-playwright');
  const found = (existsSync(cache) ? readdirSync(cache) : [])
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .flatMap((name) => ['chrome-linux64', 'chrome-linux'].map((sub) => join(cache, name, sub, 'chrome')))
    .find(existsSync);
  const installed = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter((folder) => process.platform === 'win32' && folder)
    .map((folder) => join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find(existsSync);
  if (!found && installed) return installed;
  if (!found) throw new Error('No Chromium found: set CHROME_PATH');
  return found;
}

/** Serves `dist/` as `npm run preview` does, with any more Vite plugins given. */
export async function serve({ plugins = [] } = {}) {
  if (!existsSync('dist/index.html')) throw new Error('No dist/index.html: run `npm run build` first');
  const server = await preview({ preview: { port: 4180, strictPort: false }, logLevel: 'silent', plugins });
  return { url: server.resolvedUrls.local[0], close: () => server.close() };
}

/** A fresh browser with one blank page. It draws in software unless `software` is false. */
export async function launch({ width = 1400, height = 1300, software = true, flags = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'boxelino-a11y-'));
  const chrome = spawn(
    chromePath(),
    [
      '--headless=new',
      ...(software ? ['--use-angle=swiftshader'] : []),
      '--enable-unsafe-swiftshader', // lets WebGL fall back to software where there is no graphics card
      '--remote-debugging-port=0', // Chromium picks a free one and writes it into the profile
      `--window-size=${width},${height}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--hide-scrollbars',
      ...flags,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let page;
  for (let i = 0; i < 150 && !page; i++) {
    await sleep(100);
    try {
      const [port] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      page = targets.find((t) => t.type === 'page');
    } catch {
      /* not up yet */
    }
  }
  if (!page) {
    chrome.kill();
    throw new Error('Chromium did not start');
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  let nextId = 0;
  const waiting = new Map();
  const errors = [];
  socket.addEventListener('message', (message) => {
    const data = JSON.parse(message.data);
    if (data.id) {
      const call = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) call.reject(new Error(`${call.method}: ${data.error.message}`));
      else call.resolve(data.result);
    } else if (data.method === 'Page.javascriptDialogOpening') {
      // A reload with unsaved work asks first: leave, as the checks mean to.
      void send('Page.handleJavaScriptDialog', { accept: true });
    } else if (data.method === 'Runtime.exceptionThrown') {
      const details = data.params.exceptionDetails;
      errors.push(details.exception?.description ?? details.text);
    } else if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') {
      errors.push(data.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const late = setTimeout(() => reject(new Error(`${method}: no answer within 30 s`)), 30_000);
      const settle = (done) => (value) => {
        clearTimeout(late);
        done(value);
      };
      waiting.set(id, { method, resolve: settle(resolve), reject: settle(reject) });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send('Page.enable');
  await send('Runtime.enable');

  /** The value of an expression in the page; a promise is awaited. */
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };

  const close = async () => {
    socket.close();
    const gone = new Promise((resolve) => chrome.once('exit', resolve));
    chrome.kill();
    await gone;
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      /* a helper process still held it: the system clears its temporary folder */
    }
  };

  const navigate = (url) => send('Page.navigate', { url });
  const reload = () => send('Page.reload');
  const screenshot = async () => (await send('Page.captureScreenshot', { format: 'png' })).data;
  const setViewport = ({ width, height }) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const wheel = (x, y, deltaX, deltaY) =>
    send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY });

  const press = async (key, { ctrl = false, shift = false } = {}) => {
    // With Ctrl held a key types nothing.
    const character = ctrl ? undefined : key.length === 1 ? key : key === 'Enter' ? '\r' : undefined;
    const virtual = KEY_CODES[key] ?? key.toUpperCase().charCodeAt(0);
    const code =
      key === ' ' ? 'Space' : key.length === 1 ? (/\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`) : key;
    const base = { key, code, windowsVirtualKeyCode: virtual, modifiers: (ctrl ? 2 : 0) | (shift ? 8 : 0) };
    await send('Input.dispatchKeyEvent', {
      ...base,
      type: character ? 'keyDown' : 'rawKeyDown',
      ...(character && { text: character }),
    });
    // Chromium answers once the page has handled the event, so what the key did can be read at once.
    await send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
  };

  const mouse = async (x, y, type) => {
    const dispatch = (event, extra = {}) =>
      send('Input.dispatchMouseEvent', { type: event, x, y, button: 'none', pointerType: 'mouse', ...extra });
    if (type) return dispatch(type.event, type.extra);
    await dispatch('mouseMoved');
    await dispatch('mousePressed', { button: 'left', buttons: 1, clickCount: 1 });
    await dispatch('mouseReleased', { button: 'left', clickCount: 1 });
  };

  const MEDIA_FEATURES = {
    colorScheme: 'prefers-color-scheme',
    reducedMotion: 'prefers-reduced-motion',
    forcedColors: 'forced-colors',
  };
  const media = {};
  const setMedia = (settings) => {
    Object.assign(media, settings);
    return send('Emulation.setEmulatedMedia', {
      features: Object.entries(media).map(([name, value]) => ({ name: MEDIA_FEATURES[name], value })),
    });
  };

  const addScript = async (source) => (await send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
  const removeScript = (id) => send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id });
  const clearSiteData = async (origin) => {
    await send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
  };

  // A person's two clicks are apart, and the first may redraw what is under the pointer.
  const doubleClick = async (x, y) => {
    for (const clickCount of [1, 2]) {
      await mouse(x, y, { event: 'mousePressed', extra: { button: 'left', buttons: 1, clickCount } });
      await mouse(x, y, { event: 'mouseReleased', extra: { button: 'left', clickCount } });
      if (clickCount === 1) await sleep(80);
    }
  };

  return {
    send,
    evaluate,
    errors,
    close,
    navigate,
    reload,
    screenshot,
    setViewport,
    wheel,
    press,
    mouse,
    doubleClick,
    setMedia,
    mediaRestarts: false,
    addScript,
    removeScript,
    clearSiteData,
  };
}

const KEY_CODES = {
  Tab: 9,
  Enter: 13,
  Escape: 27,
  ' ': 32,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  // Their character codes are other keys' virtual codes (44 is Print Screen, 46 is Delete).
  ',': 188,
  '.': 190,
};

/** One key press, as the keyboard would send it. `ctrl` and `shift` hold those keys. */
export const press = (browser, key, held) => browser.press(key, held);

/** Takes the focus and makes the next Tab start from the top of the page (a blur alone would carry on from where it was). */
export const focusPageStart = (browser) =>
  browser.evaluate(
    `(() => { document.body.tabIndex = -1; document.body.focus(); document.body.blur(); document.body.removeAttribute('tabindex'); })()`,
  );

/**
 * A mouse click, or with `type`, one mouse event, at a place in the page. `type` is `{ event, extra }`:
 * `event` is `mouseMoved`, `mousePressed` or `mouseReleased`, and `extra` has `button` (`left`, `right`),
 * `buttons` and `clickCount`.
 */
export const mouse = (browser, x, y, type) => browser.mouse(x, y, type);

/** Two quick left clicks at a place in the page. */
export const doubleClick = (browser, x, y) => browser.doubleClick(x, y);

/**
 * Stands in for the browser's file dialog, which a script cannot operate: `showOpenFilePicker` gives a
 * PNG named `name` (kept in the page's private file system) and counts its calls in `window.__picks`.
 * It is a plain 40 × 30 px picture, too small to make seamless, unless `width` and `height` say
 * otherwise; with `textured` it has detail, so that making it seamless has something to blend.
 * Returns what restores the dialog.
 */
export async function standInImagePicker(
  browser,
  name = 'a11y-bricks.png',
  { width = 40, height = 30, textured = false } = {},
) {
  await browser.evaluate(`(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = ${width};
    canvas.height = ${height};
    const context = canvas.getContext('2d');
    context.fillStyle = '#c04020';
    context.fillRect(0, 0, ${width}, ${height});
    for (let i = 0; ${textured} && i < 600; i++) {
      context.fillStyle = 'hsl(' + ((i * 37) % 40) + ' 60% ' + (25 + ((i * 13) % 40)) + '%)';
      context.fillRect((i * 7919) % ${width}, (i * 6101) % ${height}, 5, 4);
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(${JSON.stringify(name)}, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    window.__pickerBefore = window.showOpenFilePicker;
    window.__picks = 0;
    window.showOpenFilePicker = async () => {
      window.__picks++;
      return [handle];
    };
  })()`);
  return () => browser.evaluate(`window.showOpenFilePicker = window.__pickerBefore`);
}

/**
 * Stands in for the file dialog with a list of files, which `showOpenFilePicker` gives one by one, a
 * call each (and a cancel once the list is used up), counting the calls in `window.__picks`. A file is
 * `{ name, png: { width, height } }` (a plain picture), `{ name, pdf: true }` (a few lines that start
 * like a PDF; `locked` adds an `/Encrypt` entry) or `{ name, text }`. They are kept in the page's
 * private file system. Returns what restores the dialog.
 */
export async function standInFilePicker(browser, files) {
  await browser.evaluate(`(async () => {
    const root = await navigator.storage.getDirectory();
    const handles = [];
    for (const file of ${JSON.stringify(files)}) {
      let blob;
      if (file.png) {
        const canvas = document.createElement('canvas');
        canvas.width = file.png.width;
        canvas.height = file.png.height;
        const context = canvas.getContext('2d');
        context.fillStyle = '#3070c0';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#f0c040';
        context.fillRect(canvas.width / 4, canvas.height / 4, canvas.width / 2, canvas.height / 2);
        blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      } else if (file.pdf) {
        blob = new Blob([
          '%PDF-1.7\\n1 0 obj\\n<< /Type /Catalog >>\\nendobj\\n' + (file.locked ? '<< /Encrypt 5 0 R >>\\n' : '') + '%%EOF\\n',
          new Uint8Array(file.size ?? 0),
        ]);
      } else blob = new Blob([file.text ?? '']);
      const handle = await root.getFileHandle(file.name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      handles.push(handle);
    }
    window.__pickerBefore = window.showOpenFilePicker;
    window.__picks = 0;
    window.showOpenFilePicker = async () => {
      const handle = handles[window.__picks++];
      if (!handle) throw new DOMException('cancelled', 'AbortError');
      return [handle];
    };
  })()`);
  return () => browser.evaluate(`window.showOpenFilePicker = window.__pickerBefore`);
}
