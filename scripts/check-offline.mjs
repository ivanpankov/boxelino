// `npm run check:offline` (after `npm run build`): loads the built app once in headless Chromium, takes
// the network away, and starts it again. It checks that the service worker lists every built file and
// has stored them, that the app starts and edits with no network, and that Save still writes a file.
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, serve, settle, waitFor } from './a11y-cdp.mjs';
import { appActions } from './app-actions.mjs';

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
};

if (!existsSync('dist/sw.js')) throw new Error('No dist/sw.js: run `npm run build` first');
/** Every file of dist/ but the worker, as the worker names it. */
const built = readdirSync('dist', { recursive: true })
  .map((p) => p.replaceAll('\\', '/'))
  .filter((p) => p !== 'sw.js' && statSync(join('dist', p)).isFile())
  .map((p) => `./${p}`);
const worker = readFileSync('dist/sw.js', 'utf8');
const listed = JSON.parse(/const FILES = (\[[\s\S]*?\]);/.exec(worker)[1]);
check(
  'the worker lists the start page and every built file',
  listed.includes('./') && built.every((f) => listed.includes(f)),
  `${built.length} built, ${listed.length} listed; missing: ${built.filter((f) => !listed.includes(f)).join(', ') || 'none'}`,
);

const { url, close } = await serve();
const browser = await launch({ width: 1200, height: 900 });
const downloads = mkdtempSync(join(tmpdir(), 'boxelino-offline-'));
try {
  await browser.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await browser.send('Page.navigate', { url });
  await waitFor(browser, `!!document.querySelector('.empty-hint:not([hidden])')`, {
    required: true,
    timeout: 15000,
    what: 'the app online',
  });
  const stored = await waitFor(
    browser,
    `(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active || reg.active.state !== 'activated') return 0;
      const [name] = await caches.keys();
      return name ? (await (await caches.open(name)).keys()).length : 0;
    })()`,
    { timeout: 20000 },
  );
  check(
    'after one load the worker is active and has stored the files',
    stored === listed.length,
    `${stored} stored of ${listed.length}`,
  );

  // No network: every request the page makes now has to be answered by the worker.
  await browser.send('Network.enable');
  await browser.send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await browser.send('Page.reload');
  const started = await waitFor(browser, `!!document.querySelector('.empty-hint:not([hidden])')`, { timeout: 15000 });
  check('with the network off the app starts', !!started);
  check('the page is answered by the worker', await browser.evaluate(`!!navigator.serviceWorker.controller`));
  await settle(browser, 4);

  // The starter textures are part of the app, so the list has them with no network.
  await browser.evaluate(
    `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Textures')?.click()`,
  );
  const starter = await waitFor(browser, `document.querySelectorAll('.texture-swatch').length === 8`, {
    timeout: 10000,
  });
  check('with the network off the Textures list has the eight starter textures', !!starter);

  // Editing and saving work as online.
  const { key, click, hover, enter, counts } = await appActions(browser);
  await key('r');
  await click([0, 0, 0]);
  await hover([125, 125, 0]);
  await enter('0.5,0.5');
  await counts(4, 1);
  check('a rectangle can be drawn offline', true);
  await browser.evaluate(
    `Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }) && true`,
  );
  await key('s', { ctrl: true });
  const saved = await (async () => {
    for (let i = 0; i < 100; i++) {
      const files = readdirSync(downloads).filter((f) => !f.endsWith('.crdownload'));
      if (files.length) return files[0];
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  })();
  check('Save writes a file offline', !!saved, saved ?? 'no file');
  if (saved) {
    const size = statSync(join(downloads, saved)).size;
    check('...and it holds the model', size > 100, `${saved}, ${size} bytes`);
  }
  check('the page raised no errors', browser.errors.length === 0, browser.errors.join(' | '));
} finally {
  await browser.close();
  await close();
}

console.log(failed ? `${failed} check${failed === 1 ? '' : 's'} failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
