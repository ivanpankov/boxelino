// The Firefox side of `npm run check:a11y -- --browser=firefox`: headless Firefox driven over WebDriver
// BiDi with Node's built-in WebSocket, behind the same browser interface as the Chromium driver in
// a11y-cdp.mjs. Written against Firefox 162, using only commands of BiDi's stable set.
//
// Firefox offers no accessibility tree or touch emulation over BiDi (see `CAPABILITIES` in a11y-browser.mjs),
// so `send` is absent and what needs it is Chromium-only. It has no media emulation either, but reads the
// operating system's settings from its profile: `setMedia` starts a fresh Firefox with them, so the page is
// gone and the caller opens it again. Nor can it clear an origin's storage, which `clearSiteData` does from a
// page of that origin.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { waitFor } from './a11y-cdp.mjs';

/** Firefox's own start-up noise and the software drawing the 3D view needs where there is no graphics card. */
const PREFERENCES = {
  'webgl.force-enabled': true,
  'layers.acceleration.disabled': true,
  'gfx.webrender.software': true,
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'app.update.auto': false,
  'app.update.enabled': false,
  'network.captive-portal-service.enabled': false,
  'browser.startup.homepage_welcome_url': 'about:blank',
};

/** The profile's `user.js`: what the page sees as the operating system's settings is set here. */
const profilePreferences = ({ reducedMotion, colorScheme, forcedColors }) =>
  Object.entries({
    ...PREFERENCES,
    ...(reducedMotion === 'reduce' && { 'ui.prefersReducedMotion': 1 }),
    ...(colorScheme && { 'ui.systemUsesDarkTheme': colorScheme === 'dark' ? 1 : 0 }),
    ...(forcedColors === 'active' && { 'browser.display.document_color_use': 2 }),
  })
    .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
    .join('\n');

/** Where Playwright keeps the browsers it downloaded. */
const playwrightCache = () =>
  process.env.PLAYWRIGHT_BROWSERS_PATH ??
  (process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright')
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
      : join(homedir(), '.cache', 'ms-playwright'));

/**
 * `FIREFOX_PATH`, or the installed Firefox, or the newest one in Playwright's cache. Playwright's is a
 * patched build that may not speak BiDi, so it is the last resort.
 */
export function firefoxPath() {
  if (process.env.FIREFOX_PATH) {
    if (!existsSync(process.env.FIREFOX_PATH))
      throw new Error(`FIREFOX_PATH is set to ${process.env.FIREFOX_PATH}, which does not exist`);
    return process.env.FIREFOX_PATH;
  }
  const programs =
    process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
          .filter(Boolean)
          .map((folder) => join(folder, 'Mozilla Firefox', 'firefox.exe'))
      : process.platform === 'darwin'
        ? ['/Applications/Firefox.app/Contents/MacOS/firefox']
        : (process.env.PATH ?? '').split(delimiter).map((folder) => join(folder, 'firefox'));
  const installed = programs.find(existsSync);
  if (installed) return installed;
  const cache = playwrightCache();
  const executable = {
    win32: ['firefox', 'firefox.exe'],
    darwin: ['firefox', 'Nightly.app', 'Contents', 'MacOS', 'firefox'],
  }[process.platform] ?? ['firefox', 'firefox'];
  const cached = (existsSync(cache) ? readdirSync(cache) : [])
    .filter((name) => /^firefox-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .map((name) => join(cache, name, ...executable))
    .find(existsSync);
  if (cached) return cached;
  throw new Error('No Firefox found: set FIREFOX_PATH to the firefox executable');
}

/** BiDi's special keys (private-use code points) by the names the checks use; other keys are their own character. */
const KEYS = {
  Tab: '\uE004',
  Enter: '\uE007',
  Escape: '\uE00C',
  End: '\uE010',
  Home: '\uE011',
  ArrowLeft: '\uE012',
  ArrowUp: '\uE013',
  ArrowRight: '\uE014',
  ArrowDown: '\uE015',
  Backspace: '\uE003',
  Delete: '\uE017',
};
const CONTROL = '\uE009';
const SHIFT = '\uE008';
const BUTTONS = { left: 0, middle: 1, right: 2 };

/** A value BiDi serialised, as `Runtime.evaluate` with `returnByValue` would have returned it. */
function fromRemote(remote) {
  switch (remote?.type) {
    case undefined:
    case 'undefined':
      return undefined;
    case 'null':
      return null;
    case 'number':
      return Number(remote.value); // NaN, -0 and the infinities arrive as words
    case 'bigint':
      return BigInt(remote.value);
    case 'array':
    case 'set':
      return (remote.value ?? []).map(fromRemote);
    case 'object':
    case 'map':
      return Object.fromEntries(
        (remote.value ?? []).map(([key, value]) => [
          typeof key === 'string' ? key : fromRemote(key),
          fromRemote(value),
        ]),
      );
    case 'date':
      return remote.value;
    case 'regexp':
      return `/${remote.value.pattern}/${remote.value.flags ?? ''}`;
    case 'node':
    case 'window':
      return null; // what CDP would give by value is an empty object: nothing the checks read
    default:
      return remote.value;
  }
}

/**
 * A fresh Firefox with one blank page. It draws in software. `media` is what the page sees of the operating
 * system's settings (`colorScheme`, `reducedMotion`, `forcedColors`, as `setMedia` takes them); `errors`
 * collects the page's errors.
 */
async function start({ width, height, media, errors }) {
  const profile = mkdtempSync(join(tmpdir(), 'boxelino-a11y-ff-'));
  writeFileSync(join(profile, 'user.js'), profilePreferences(media));
  const firefox = spawn(
    firefoxPath(),
    // Without --wait-for-browser the Windows launcher exits at once, while the real Firefox runs on.
    [
      '--wait-for-browser',
      '--headless',
      '--no-remote',
      '--remote-debugging-port=0',
      '--profile',
      profile,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const exited = new Promise((resolve) => firefox.once('exit', resolve));
  const removeProfile = () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      /* a helper process still held it: the system clears its temporary folder */
    }
  };

  // Firefox says where it listens on stderr.
  const address = await new Promise((resolve, reject) => {
    let seen = '';
    const late = setTimeout(
      () => reject(new Error(`Firefox did not start (said: ${seen.trim().slice(-300)})`)),
      30_000,
    );
    firefox.stderr.on('data', (chunk) => {
      seen += chunk;
      const found = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(seen);
      if (found) {
        clearTimeout(late);
        resolve(found[1]);
      }
    });
    firefox.once('error', (error) => {
      clearTimeout(late);
      reject(error);
    });
    void exited.then(() => {
      clearTimeout(late);
      reject(new Error(`Firefox ended before it was ready (said: ${seen.trim().slice(-300)})`));
    });
  }).catch(async (error) => {
    firefox.kill();
    await exited;
    removeProfile();
    throw error;
  });

  const socket = new WebSocket(`${address.replace(/\/$/, '')}/session`);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error(`Could not open ${address}`)), { once: true });
  }).catch(async (error) => {
    firefox.kill();
    await exited;
    removeProfile();
    throw error;
  });

  let nextId = 0;
  const waiting = new Map();
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const late = setTimeout(() => reject(new Error(`${method}: no answer within 30 s`)), 30_000);
      const done = (finish) => (value) => {
        clearTimeout(late);
        finish(value);
      };
      waiting.set(id, { method, resolve: done(resolve), reject: done(reject) });
      socket.send(JSON.stringify({ id, method, params }));
    });
  socket.addEventListener('message', (message) => {
    const data = JSON.parse(message.data);
    if (data.type === 'success' || data.type === 'error') {
      const call = waiting.get(data.id);
      waiting.delete(data.id);
      if (!call) return;
      if (data.type === 'error') call.reject(new Error(`${call.method}: ${data.error}: ${data.message}`));
      else call.resolve(data.result);
    } else if (data.method === 'browsingContext.userPromptOpened') {
      // A reload with unsaved work asks first: leave, as the checks mean to.
      void send('browsingContext.handleUserPrompt', { context: data.params.context, accept: true }).catch(() => {});
    } else if (data.method === 'log.entryAdded') {
      const entry = data.params;
      if (entry.level === 'error') errors.push(entry.text);
    }
  });

  await send('session.new', { capabilities: {} });
  await send('session.subscribe', { events: ['log.entryAdded', 'browsingContext.userPromptOpened'] });
  // A headless Firefox gives its first page no focus (`document.hasFocus()` is false, and nothing matches
  // `:focus` or `:focus-visible`), but a page opened later and activated has it: use one in its place.
  // Right after start-up Firefox can still replace its first page, and the one it named is gone by the time
  // a tab is made from it: ask again (a wait for the process to settle, as the start-up waits are).
  let context;
  for (let attempt = 1; ; attempt++) {
    try {
      const first = (await send('browsingContext.getTree', {})).contexts[0].context;
      ({ context } = await send('browsingContext.create', { type: 'tab', referenceContext: first }));
      await send('browsingContext.activate', { context });
      await send('browsingContext.close', { context: first });
      break;
    } catch (error) {
      if (attempt === 20 || !/no such frame/.test(error.message)) {
        firefox.kill();
        await exited;
        removeProfile();
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  /** The value of an expression in the page; a promise is awaited. */
  const evaluate = async (expression) => {
    const result = await send('script.evaluate', {
      expression,
      target: { context },
      awaitPromise: true,
      resultOwnership: 'none',
      serializationOptions: { maxObjectDepth: null, maxDomDepth: 0 },
    });
    if (result.type === 'exception') throw new Error(result.exceptionDetails.text);
    return fromRemote(result.result);
  };

  const navigate = (url) => send('browsingContext.navigate', { context, url, wait: 'none' });
  const reload = () => send('browsingContext.reload', { context, wait: 'none' });
  const screenshot = async () =>
    (await send('browsingContext.captureScreenshot', { context, origin: 'viewport' })).data;
  const setViewport = ({ width, height }) =>
    send('browsingContext.setViewport', { context, viewport: { width, height }, devicePixelRatio: 1 });
  const act = (source, actions) => send('input.performActions', { context, actions: [{ ...source, actions }] });
  const wheel = (x, y, deltaX, deltaY) =>
    act({ type: 'wheel', id: 'wheel' }, [
      { type: 'scroll', x: Math.round(x), y: Math.round(y), deltaX, deltaY, origin: 'viewport' },
    ]);

  const press = (key, { ctrl = false, shift = false } = {}) => {
    const value = KEYS[key] ?? key;
    if (!KEYS[key] && key.length > 1) throw new Error(`The Firefox driver does not know the key "${key}"`);
    const held = [...(ctrl ? [CONTROL] : []), ...(shift ? [SHIFT] : [])];
    return act({ type: 'key', id: 'keyboard' }, [
      ...held.map((modifier) => ({ type: 'keyDown', value: modifier })),
      { type: 'keyDown', value },
      { type: 'keyUp', value },
      ...held.reverse().map((modifier) => ({ type: 'keyUp', value: modifier })),
    ]);
  };

  const mouse = async (x, y, type) => {
    const pointer = { type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' } };
    const button = BUTTONS[type?.extra?.button] ?? 0;
    const move = { type: 'pointerMove', x: Math.round(x), y: Math.round(y), origin: 'viewport' };
    // BiDi counts the clicks itself, so `clickCount` is not sent. It counts a double click only when the
    // first click was one call (press and release together), as `mouse(x, y)` does.
    if (!type) return act(pointer, [move, { type: 'pointerDown', button }, { type: 'pointerUp', button }]);
    await act(pointer, [
      move,
      ...(type.event === 'mousePressed' ? [{ type: 'pointerDown', button }] : []),
      ...(type.event === 'mouseReleased' ? [{ type: 'pointerUp', button }] : []),
    ]);
  };

  // A script that runs before the page's own is a preload script, which BiDi wants as a function. Firefox
  // runs it in every document, the blank ones of frames too, where the page's storage is not to be had.
  const addScript = async (source) =>
    (
      await send('script.addPreloadScript', {
        functionDeclaration: `() => {\nif (!location.protocol.startsWith('http')) return;\n${source}\n}`,
      })
    ).script;
  const removeScript = (script) => send('script.removePreloadScript', { script });
  // Storage is emptied from a page of the origin that is not the app: a file of its own, which holds nothing open.
  const clearSiteData = async (origin) => {
    await navigate(`${origin}/sw.js`);
    await waitFor({ evaluate }, `location.origin === ${JSON.stringify(origin)} && document.readyState === 'complete'`, {
      required: true,
      what: 'the page of the origin to clear',
    });
    // One call each: all in one, the call has been seen not to come back.
    for (const step of [
      `localStorage.clear()`,
      `sessionStorage.clear()`,
      `(async () => { for (const { name } of await indexedDB.databases()) await new Promise((done) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => done(); }); })()`,
      `(async () => { for (const key of await caches.keys()) await caches.delete(key); })()`,
      `(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); })()`,
      `(async () => { const root = await navigator.storage.getDirectory(); for await (const name of root.keys()) await root.removeEntry(name, { recursive: true }); })()`,
    ])
      await evaluate(step);
  };
  // BiDi counts clicks itself: two in one call, a pause apart as a person's are, make a double click.
  const doubleClick = (x, y) => {
    const click = [
      { type: 'pointerDown', button: 0 },
      { type: 'pointerUp', button: 0 },
    ];
    return act({ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' } }, [
      { type: 'pointerMove', x: Math.round(x), y: Math.round(y), origin: 'viewport' },
      ...click,
      { type: 'pause', duration: 80 },
      ...click,
    ]);
  };

  const close = async () => {
    // Asked politely first, so Firefox writes nothing more into the profile; then ended.
    void send('browser.close').catch(() => {});
    let timer;
    const ended = await Promise.race([
      exited.then(() => true),
      new Promise((resolve) => (timer = setTimeout(resolve, 5000, false))),
    ]);
    clearTimeout(timer);
    socket.close();
    if (!ended) {
      firefox.kill();
      await exited;
    }
    removeProfile();
  };
  // The page size exactly, as Chromium's window size gives: a window's own size includes its frame.
  await setViewport({ width, height });
  return {
    evaluate,
    close,
    navigate,
    reload,
    screenshot,
    setViewport,
    wheel,
    press,
    mouse,
    doubleClick,
    addScript,
    removeScript,
    clearSiteData,
  };
}

/** A fresh Firefox with one blank page, which `setMedia` can have start again with other settings. */
export async function launch({ width = 1400, height = 1300 } = {}) {
  const errors = [];
  let size = { width, height };
  let media = {};
  let current = await start({ ...size, media, errors });
  const forward =
    (name) =>
    (...args) =>
      current[name](...args);
  return {
    errors,
    evaluate: forward('evaluate'),
    navigate: forward('navigate'),
    reload: forward('reload'),
    screenshot: forward('screenshot'),
    wheel: forward('wheel'),
    press: forward('press'),
    mouse: forward('mouse'),
    doubleClick: forward('doubleClick'),
    addScript: forward('addScript'),
    removeScript: forward('removeScript'),
    clearSiteData: forward('clearSiteData'),
    mediaRestarts: true,
    close: () => current.close(),
    setViewport: (next) => {
      size = next;
      return current.setViewport(next);
    },
    setMedia: async (next) => {
      media = { ...media, ...next };
      await current.close();
      current = await start({ ...size, media, errors });
    },
  };
}
