// The updating checks of `npm run check:a11y`: Help → Check for Updates…, the dialogs of an update
// (the offer, the progress, the restart question and the messages), and the Preferences option, on the
// built app in headless Chromium with a scripted desktop bridge in place of Electron's preload.
import { readFileSync } from 'node:fs';
import { appActions } from './app-actions.mjs';
import { press, settle, waitFor } from './a11y-cdp.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/**
 * The page's script for a desktop app whose shell is scripted: `window.boxelinoDesktop` as the preload
 * would put it, with files in memory, and `window.__fake` for the checks to steer it and read what
 * the page asked. Seeds settings once per tab, so a reload keeps what the page stored.
 */
function fakeShell({ supported, theme, scale, seed, found }) {
  return `(() => {
  if (!sessionStorage.getItem('__seeded')) {
    sessionStorage.setItem('__seeded', '1');
    for (const [key, value] of Object.entries(${JSON.stringify(seed)})) localStorage.setItem(key, value);
  }
  localStorage.setItem('boxelino.theme', ${JSON.stringify(theme)});
  localStorage.setItem('boxelino.uiScale', ${JSON.stringify(String(scale))});
  const files = new Map();
  const folders = new Set();
  const parent = (path) => path.slice(0, path.lastIndexOf('\\\\'));
  const fake = (window.__fake = {
    calls: [],
    menus: [],
    supported: ${supported},
    check: ${JSON.stringify(found)},
    checkError: null,
    finish: null,
    emit: () => {},
    click: () => {},
    mayClose: async () => true,
  });
  const record = (name, result) => async () => (fake.calls.push(name), result);
  window.boxelinoDesktop = Object.freeze({
    appDataDir: async () => 'C:\\\\fake\\\\data',
    sep: '\\\\',
    pickOpen: async () => null,
    pickSave: async () => null,
    ask: async () => true,
    readFile: async (path) => {
      if (!files.has(path)) throw new Error('ENOENT');
      return files.get(path);
    },
    writeFile: async (path, bytes) => void files.set(path, bytes),
    exists: async (path) => files.has(path) || folders.has(path),
    rename: async (from, to) => {
      files.set(to, files.get(from));
      files.delete(from);
    },
    remove: async (path) => void files.delete(path),
    mkdir: async (path) => void folders.add(path),
    readDir: async (path) => [...files.keys()].filter((p) => parent(p) === path).map((p) => p.slice(path.length + 1)),
    setMenu: async (submenus) => void fake.menus.push(submenus),
    onMenuClick: (handler) => void (fake.click = handler),
    setTheme: async () => {},
    onCloseRequested: (handler) => void (fake.mayClose = handler),
    takeOpenedFiles: async () => [],
    onFileOpened: () => {},
    updatesSupported: record('supported', fake.supported),
    updatesCheck: async () => {
      fake.calls.push('check');
      if (fake.checkError) throw new Error(fake.checkError);
      return fake.check;
    },
    updatesDownload: () =>
      new Promise((resolve) => {
        fake.calls.push('download');
        fake.finish = resolve;
      }),
    updatesCancel: async () => {
      fake.calls.push('cancel');
      fake.finish?.({ result: 'cancelled' });
    },
    updatesInstallOnQuit: record('installOnQuit'),
    updatesQuitAndInstall: record('quitAndInstall'),
    onUpdateProgress: (handler) => void (fake.emit = handler),
  });
})()`;
}

/** The scripted shell's Help menu, as the page last sent it to the native menu bar. */
const NATIVE_MENU = (menu) => `(() => {
  const last = window.__fake.menus.at(-1);
  const submenu = last?.find((s) => s.text === ${JSON.stringify(menu)});
  return submenu ? submenu.items.filter((i) => i.text).map((i) => i.text) : null;
})()`;

/** "Clicks" a native menu item: the shell tells the page the id of the item. */
const clickNative = (browser, menu, text) =>
  browser.evaluate(`(() => {
    const submenu = window.__fake.menus.at(-1).find((s) => s.text === ${JSON.stringify(menu)});
    const item = submenu.items.find((i) => i.text === ${JSON.stringify(text)});
    window.__fake.click(item.id);
    return true;
  })()`);

const DIALOG_TEXT = `document.querySelector('dialog[open]:not(.update-progress)')?.innerText ?? ''`;
const hasDialog = (text) => `${DIALOG_TEXT}.includes(${JSON.stringify(text)})`;
const clickButton = (browser, text) =>
  browser.evaluate(`(() => {
    const button = [...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)});
    button?.click();
    return !!button;
  })()`);
const calls = (browser) => browser.evaluate(`window.__fake.calls.join(',')`);

/**
 * Runs the updating checks. `serverUrl` is where the built app is served; `shot(name)` is called at
 * each step worth a picture (a script that looks at them passes one), and by default does nothing.
 */
export async function updateChecks({
  browser,
  check,
  checkNames,
  serverUrl,
  theme,
  scale = 100,
  fitOnly = false,
  shot = async () => {},
}) {
  let script = null;
  const origin = new URL(serverUrl).origin;

  /** A fresh app with the scripted shell (or none), its storage empty apart from `seed`. */
  async function start({ shell = true, supported = true, seed = {}, found = { result: 'newest' } } = {}) {
    if (script) await browser.removeScript(script);
    script = null;
    await browser.clearSiteData(origin);
    if (shell) {
      // Metres, which the typed sizes of the unsaved-work step are in.
      script = await browser.addScript(
        fakeShell({ supported, theme, scale, seed: { 'boxelino.units': '{"unit":"m"}', ...seed }, found }),
      );
    } else {
      script = await browser.addScript(
        `localStorage.setItem('boxelino.theme', ${JSON.stringify(theme)}); localStorage.setItem('boxelino.uiScale', '${scale}');`,
      );
    }
    await browser.navigate(serverUrl);
    await waitFor(
      browser,
      shell ? `window.__fake?.menus.length > 0` : `!!document.querySelector('.menubar .menu-title')`,
      { required: true, timeout: 15000, what: 'the app' },
    );
    if (shell && supported) {
      await waitFor(browser, `${NATIVE_MENU('Help')}?.includes('Check for Updates…')`, {
        required: true,
        what: 'the update item in the Help menu',
      });
    }
    await settle(browser, 4);
  }

  /**
   * Presses Tab `n` times and returns the names of what in the open modal dialog got the focus. The
   * browser may take the focus out of the page for a press at the end of the dialog; the dialog is
   * modal, so the page behind it cannot be reached otherwise. Firefox also stops on the dialog itself, which
   * is not one of its controls.
   */
  async function tabbedTo(n) {
    const reached = new Set();
    for (let i = 0; i < n; i++) {
      await press(browser, 'Tab');
      const name = await browser.evaluate(
        `(() => { const el = document.activeElement; return el?.closest('dialog[open]:not(.update-progress)') && !el.matches('dialog') ? el.textContent.trim() : null; })()`,
      );
      if (name) reached.add(name);
    }
    return [...reached].sort();
  }

  /** Opens the offer for 1.3.0 through Help → Check for Updates…. */
  async function offer() {
    await browser.evaluate(`window.__fake.check = { result: 'available', version: '1.3.0' }`);
    await clickNative(browser, 'Help', 'Check for Updates…');
    await waitFor(browser, hasDialog('1.3.0 is available'), { required: true, what: 'the offer' });
    await settle(browser, 4);
  }

  const fits = (selector = 'dialog[open]') => `(() => {
    const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
    return !!r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  })()`;

  /** The three dialogs of an update, at a large UI scale: each must fit in the window. */
  if (fitOnly) {
    await start();
    await offer();
    await shot(`offer-${scale}`);
    check(`At ${scale} % the offer fits in the window`, await browser.evaluate(fits()));
    await clickButton(browser, 'Download');
    await waitFor(browser, `!!window.__fake.finish && !!document.querySelector('.update-progress[open]')`, {
      required: true,
      what: 'a download',
    });
    await browser.evaluate(`window.__fake.emit({ percent: 42, transferred: 50000000, total: 120000000 })`);
    await settle(browser, 4);
    await shot(`progress-${scale}`);
    check(`At ${scale} % the progress box fits in the window`, await browser.evaluate(fits('.update-progress')));
    await browser.evaluate(`window.__fake.finish({ result: 'done' })`);
    await waitFor(browser, hasDialog('has been downloaded'), { required: true, what: 'the restart question' });
    await settle(browser, 4);
    await shot(`restart-${scale}`);
    check(`At ${scale} % the restart question fits in the window`, await browser.evaluate(fits()));
    await clickButton(browser, 'Later');
    return;
  }

  // ------------------------------------------------ where it exists
  await start({ shell: false });
  const helpInApp = await browser.evaluate(
    `[...document.querySelectorAll('.menu-item')].map((e) => e.children[1]?.textContent)`,
  );
  check(
    'In a browser Help has no Check for Updates…',
    helpInApp.includes('About Boxelino') && !helpInApp.includes('Check for Updates…'),
    helpInApp.join(', '),
  );
  await browser.evaluate(
    `[...document.querySelectorAll('.menu-item')].find((e) => e.children[1]?.textContent === 'Preferences…').click()`,
  );
  await waitFor(browser, `!!document.querySelector('#pref-uiScale')`, { required: true, what: 'Preferences' });
  check(
    'In a browser Preferences has no Updates section',
    await browser.evaluate(`![...document.querySelectorAll('dialog h3')].some((h) => h.textContent === 'Updates')`),
  );

  await start({ supported: false });
  await waitFor(browser, `window.__fake.calls.includes('supported')`, { required: true, what: 'the support question' });
  await settle(browser, 4);
  check(
    'Where the shell says the install cannot update (Linux, started from source) Help has no Check for Updates…',
    !(await browser.evaluate(NATIVE_MENU('Help'))).includes('Check for Updates…'),
  );
  await clickNative(browser, 'Edit', 'Preferences…');
  await waitFor(browser, `!!document.querySelector('#pref-uiScale')`, { required: true, what: 'Preferences' });
  check(
    'and Preferences has no Updates section',
    await browser.evaluate(`![...document.querySelectorAll('dialog h3')].some((h) => h.textContent === 'Updates')`),
  );

  // ------------------------------------------------ the Preferences option
  await start();
  await clickNative(browser, 'Edit', 'Preferences…');
  await waitFor(browser, `!!document.querySelector('#pref-checkUpdates')`, {
    required: true,
    what: 'the Updates section',
  });
  await settle(browser, 4);
  await shot('preferences');
  const option = await browser.evaluate(`(() => {
    const box = document.querySelector('#pref-checkUpdates');
    return { checked: box.checked, label: box.labels[0]?.textContent, heading: !![...document.querySelectorAll('dialog h3')].find((h) => h.textContent === 'Updates') };
  })()`);
  check(
    'In the installed Windows app Preferences has an Updates section with "Check for updates when Boxelino starts", unticked',
    option.heading && !option.checked && option.label === 'Check for updates when Boxelino starts',
    JSON.stringify(option),
  );
  await checkNames(browser, 'Preferences with the Updates section');
  await browser.evaluate(`document.querySelector('#pref-checkUpdates').click()`);
  await clickButton(browser, 'OK');
  await waitFor(browser, `!document.querySelector('dialog[open]')`, { required: true, what: 'Preferences to close' });
  await browser.reload();
  await waitFor(browser, `${NATIVE_MENU('Help')}?.includes('Check for Updates…')`, {
    required: true,
    what: 'the app again',
  });
  await clickNative(browser, 'Edit', 'Preferences…');
  await waitFor(browser, `!!document.querySelector('#pref-checkUpdates')`, {
    required: true,
    what: 'the Updates section',
  });
  check(
    'the option is remembered after a restart',
    await browser.evaluate(`document.querySelector('#pref-checkUpdates').checked`),
  );
  await clickButton(browser, 'Cancel');

  // ------------------------------------------------ check on request
  await start();
  await clickNative(browser, 'Help', 'Check for Updates…');
  await waitFor(browser, hasDialog('is the newest version'), { required: true, what: 'the newest-version message' });
  await settle(browser, 4);
  await shot('newest');
  check(
    'Check for Updates… says that this version is the newest',
    (await browser.evaluate(DIALOG_TEXT)).includes(`Boxelino ${VERSION} is the newest version.`),
    await browser.evaluate(DIALOG_TEXT),
  );
  await checkNames(browser, 'The newest-version message');
  await press(browser, 'Escape');
  await waitFor(browser, `!document.querySelector('dialog[open]')`, { required: true, what: 'Esc to close it' });

  await browser.evaluate(`window.__fake.checkError = 'offline'`);
  await clickNative(browser, 'Help', 'Check for Updates…');
  await waitFor(browser, hasDialog('could not be made'), { required: true, what: 'the failure message' });
  await settle(browser, 4);
  await shot('check-failed');
  await clickButton(browser, 'OK');
  check(
    'Offline, the check says it could not be made, and nothing was downloaded',
    !(await calls(browser)).includes('download'),
    await calls(browser),
  );

  // ------------------------------------------------ the offer
  await start();
  await offer();
  await shot('offer');
  const offered = await browser.evaluate(`(() => {
    const dialog = document.querySelector('dialog[open]');
    return {
      text: dialog.innerText,
      name: dialog.getAttribute('aria-labelledby') && document.getElementById(dialog.getAttribute('aria-labelledby')).textContent,
      buttons: [...dialog.querySelectorAll('button')].map((b) => b.textContent),
      modal: dialog.matches(':modal'),
      focus: document.activeElement.textContent,
      link: dialog.querySelector('a')?.href,
    };
  })()`);
  check(
    'The offer names the new version and the installed one, and has Download and Not now',
    offered.text.includes('1.3.0') &&
      offered.text.includes(`You have ${VERSION}`) &&
      offered.buttons.join() === 'Not now,Download',
    JSON.stringify(offered),
  );
  check(
    'The offer is named, modal, starts on Download, and links to what is new',
    offered.name === 'Boxelino 1.3.0 is available' &&
      offered.modal &&
      offered.focus === 'Download' &&
      offered.link === 'https://github.com/ivanpankov/boxelino/releases/tag/v1.3.0',
    JSON.stringify(offered),
  );
  await checkNames(browser, 'The offer');
  const reached = await tabbedTo(6);
  check(
    'Tab reaches every control of the offer, and the offer is modal, so the page behind it is not reached',
    reached.join('|') === 'Download|Not now|What is new in 1.3.0',
    reached.join('|'),
  );
  check('The offer fits in the window', await browser.evaluate(fits()));
  await press(browser, 'Escape');
  await waitFor(browser, `!document.querySelector('dialog[open]')`, { required: true, what: 'Esc to close the offer' });
  check('Esc is Not now: nothing is downloaded', !(await calls(browser)).includes('download'), await calls(browser));

  // ------------------------------------------------ download, progress, cancel
  await offer();
  await clickButton(browser, 'Download');
  await waitFor(browser, `!!document.querySelector('.update-progress[open]')`, {
    required: true,
    what: 'the progress box',
  });
  await settle(browser, 4);
  await shot('progress');
  const box = await browser.evaluate(`(() => {
    const el = document.querySelector('.update-progress');
    const canvas = document.querySelector('.viewport-canvas').getBoundingClientRect();
    const middle = document.elementFromPoint(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    return { modal: el.matches(':modal'), onCanvas: middle?.classList.contains('viewport-canvas'), name: document.getElementById(el.getAttribute('aria-labelledby'))?.textContent };
  })()`);
  check(
    'The progress is a box that does not block the app: the 3D view is still under the pointer',
    !box.modal && box.onCanvas && box.name === 'Downloading Boxelino 1.3.0',
    JSON.stringify(box),
  );
  await browser.evaluate(`(async () => {
    window.__announced = [];
    new MutationObserver(() => window.__announced.push(document.querySelector('.update-progress [role=status]').textContent))
      .observe(document.querySelector('.update-progress [role=status]'), { childList: true, characterData: true, subtree: true });
    for (let p = 1; p <= 35; p++) {
      window.__fake.emit({ percent: p, transferred: p * 1048576, total: 100 * 1048576 });
      await Promise.resolve(); // the screen reader's turn: one change per event, as they come a quarter second apart
    }
  })()`);
  await settle(browser, 4);
  await shot('progress-35');
  const progress = await browser.evaluate(`(() => {
    const el = document.querySelector('.update-progress');
    return { value: el.querySelector('progress').value, size: el.querySelector('.update-progress-size').textContent, announced: window.__announced };
  })()`);
  check(
    'The bar and the size follow the progress',
    progress.value === 35 && progress.size === '35.0 of 100.0 MB (35 %)',
    JSON.stringify(progress),
  );
  check(
    'A screen reader is told at each tenth, not at every percent',
    progress.announced.join('|') === '10 % downloaded.|20 % downloaded.|30 % downloaded.',
    progress.announced.join('|'),
  );
  await checkNames(browser, 'The progress box');
  await browser.evaluate(`document.querySelector('.update-progress button').focus()`);
  await press(browser, 'Escape');
  check(
    'Esc puts the progress box away, and Check for Updates… brings it back',
    await (async () => {
      const gone = !(await browser.evaluate(`document.querySelector('.update-progress').open`));
      await clickNative(browser, 'Help', 'Check for Updates…');
      await waitFor(browser, `document.querySelector('.update-progress')?.open`, { what: 'the box to come back' });
      return gone && (await browser.evaluate(`document.querySelector('.update-progress').open`));
    })(),
  );
  await clickButton(browser, 'Cancel download');
  await waitFor(browser, `!document.querySelector('.update-progress')`, { required: true, what: 'the box to close' });
  check(
    'Cancel stops the download, with no message, and installs nothing',
    (await calls(browser)).includes('cancel') && !(await browser.evaluate(`!!document.querySelector('dialog[open]')`)),
    await calls(browser),
  );

  // ------------------------------------------------ a download that fails, then works
  await offer();
  await clickButton(browser, 'Download');
  await waitFor(browser, `!!window.__fake.finish && !!document.querySelector('.update-progress[open]')`, {
    required: true,
    what: 'a download',
  });
  await browser.evaluate(`window.__fake.finish({ result: 'checksum' })`);
  await waitFor(browser, hasDialog('could not be installed'), { required: true, what: 'the checksum message' });
  await settle(browser, 4);
  await shot('checksum');
  check(
    'A download that does not match its checksum says it could not be installed, and offers Try again',
    (await browser.evaluate(
      `[...document.querySelectorAll('dialog[open] button')].map((b) => b.textContent).join()`,
    )) === 'Close,Try again',
  );
  await checkNames(browser, 'The checksum message');
  const downloadsBefore = (await calls(browser)).split(',').filter((c) => c === 'download').length;
  await clickButton(browser, 'Try again');
  await waitFor(
    browser,
    `document.querySelector('.update-progress[open]') && window.__fake.calls.filter((c) => c === 'download').length === ${downloadsBefore + 1}`,
    {
      required: true,
      what: 'the second download',
    },
  );
  await browser.evaluate(`window.__fake.finish({ result: 'failed' })`);
  await waitFor(browser, hasDialog('could not be downloaded'), { required: true, what: 'the failed-download message' });
  await clickButton(browser, 'Close');
  check(
    'A failed download says so, and Close leaves the installed version alone',
    !(await calls(browser)).includes('quitAndInstall') && !(await calls(browser)).includes('installOnQuit'),
    await calls(browser),
  );

  // ------------------------------------------------ restart: later
  await offer();
  await clickButton(browser, 'Download');
  await waitFor(browser, `!!window.__fake.finish && !!document.querySelector('.update-progress[open]')`, {
    required: true,
    what: 'a download',
  });
  await browser.evaluate(`window.__fake.finish({ result: 'done' })`);
  await waitFor(browser, hasDialog('has been downloaded'), { required: true, what: 'the restart question' });
  await settle(browser, 4);
  await shot('restart');
  check(
    'When the download is complete the person is asked: Restart now or Later',
    (await browser.evaluate(
      `[...document.querySelectorAll('dialog[open] button')].map((b) => b.textContent).join()`,
    )) === 'Later,Restart now',
  );
  await checkNames(browser, 'The restart question');
  await press(browser, 'Escape');
  await waitFor(browser, `!document.querySelector('dialog[open]')`, { required: true, what: 'Esc to close it' });
  const later = await calls(browser);
  check(
    'Esc is Later: the update is set to install on quit, and the app is not restarted',
    later.endsWith('installOnQuit') && !later.includes('quitAndInstall'),
    later,
  );

  // ------------------------------------------------ restart now, with unsaved work
  const actions = await appActions(browser);
  await actions.box(2, 1.5, 1);
  await waitFor(browser, `window.__fake.mayClose && true`, { required: true, what: 'the close handler' });
  await browser.evaluate(`window.__fake.calls.length = 0`);
  await offer();
  await clickButton(browser, 'Download');
  await waitFor(browser, `!!window.__fake.finish && !!document.querySelector('.update-progress[open]')`, {
    required: true,
    what: 'a download',
  });
  await browser.evaluate(`window.__fake.finish({ result: 'done' })`);
  await waitFor(browser, hasDialog('has been downloaded'), { required: true, what: 'the restart question' });
  await clickButton(browser, 'Restart now');
  await waitFor(browser, hasDialog('Save changes'), { required: true, what: 'the question about unsaved work' });
  await settle(browser, 4);
  await shot('unsaved');
  check(
    'Restart now with unsaved work asks to save, discard or cancel first, and has not restarted',
    (await browser.evaluate(
      `[...document.querySelectorAll('dialog[open] button')].map((b) => b.textContent).join()`,
    )) === "Save,Don't save,Cancel" && !(await calls(browser)).includes('quitAndInstall'),
    await calls(browser),
  );
  await clickButton(browser, 'Cancel');
  await waitFor(browser, `!document.querySelector('dialog[open]')`, { required: true, what: 'the question to close' });
  const cancelled = await calls(browser);
  check(
    'Cancel at that question keeps the app open and installs on the next quit',
    cancelled.endsWith('installOnQuit') && !cancelled.includes('quitAndInstall'),
    cancelled,
  );

  await browser.evaluate(`window.__fake.calls.length = 0`);
  await offer();
  await clickButton(browser, 'Download');
  await waitFor(browser, `!!window.__fake.finish && !!document.querySelector('.update-progress[open]')`, {
    required: true,
    what: 'a download',
  });
  await browser.evaluate(`window.__fake.finish({ result: 'done' })`);
  await waitFor(browser, hasDialog('has been downloaded'), { required: true, what: 'the restart question' });
  await clickButton(browser, 'Restart now');
  await waitFor(browser, hasDialog('Save changes'), { required: true, what: 'the question about unsaved work' });
  await clickButton(browser, "Don't save");
  await waitFor(browser, `window.__fake.calls.includes('quitAndInstall')`, { required: true, what: 'the restart' });
  check('Discarding at that question restarts into the new version', true);

  // ------------------------------------------------ start-up
  await start({
    seed: { 'boxelino.updates': '{"checkAtStart":true}' },
    found: { result: 'available', version: '1.3.0' },
  });
  const atStart = await waitFor(browser, hasDialog('1.3.0 is available'), { what: 'the offer at start-up' });
  check(
    'With the option on and a newer version, the offer appears at start-up, by itself',
    !!atStart,
    await calls(browser),
  );
  check(
    'and only the check was made: nothing is downloaded before a yes',
    (await calls(browser)).replace('supported,', '') === 'check',
    await calls(browser),
  );
  await press(browser, 'Escape');

  for (const [what, found] of [
    ['the newest version', { result: 'newest' }],
    ['no network', { result: 'failed' }],
  ]) {
    await start({ seed: { 'boxelino.updates': '{"checkAtStart":true}' }, found });
    await waitFor(browser, `window.__fake.calls.includes('check')`, { required: true, what: 'the start-up check' });
    await settle(browser, 6);
    check(
      `With the option on and ${what}, no dialog appears at start-up`,
      !(await browser.evaluate(`!!document.querySelector('dialog[open]')`)),
    );
  }

  await start();
  await settle(browser, 10);
  check(
    'With the option off the app contacts no update address on its own',
    !(await calls(browser)).includes('check') && !(await calls(browser)).includes('download'),
    await calls(browser),
  );
}
