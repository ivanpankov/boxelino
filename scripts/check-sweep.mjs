// `npm run check:sweep`: works the built app in headless Chromium and checks that the Sweep tool is
// called Sweep wherever a person sees it, that W still starts it, that a sweep is one undo step named
// "Sweep", and that what a person saved under the tool's stored id (`followMe`: a changed key, a hidden
// button) still applies. Run `npm run build` first. Set CHROME_PATH to use another Chromium.
import { launch, serve, settle, waitFor } from './a11y-cdp.mjs';
import { appActions } from './app-actions.mjs';

const SIZE = { width: 1200, height: 1040 };
/** What a person saved before the tool was renamed: its button hidden and its key changed to J. */
const SAVED_UNDER_THE_OLD_NAME = `try {
  localStorage.setItem('boxelino.toolbarHidden', '["followMe"]');
  localStorage.setItem('boxelino.keymap', JSON.stringify({ 'tool:followMe': [{ key: 'j' }] }));
} catch {}`;

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
};

/** The app in a fresh browser, with animation off. `beforeLoad` runs in the page before the app does. */
async function open(url, beforeLoad) {
  const browser = await launch(SIZE);
  await browser.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  if (beforeLoad) await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: beforeLoad });
  await browser.send('Page.navigate', { url });
  await waitFor(browser, `!!document.querySelector('.empty-hint:not([hidden])')`, {
    required: true,
    timeout: 15000,
    what: 'the empty app',
  });
  await settle(browser, 4);
  return browser;
}

const menuItem = (name) =>
  `[...document.querySelectorAll('.menu-item')].find((e) => e.children[1]?.textContent === ${JSON.stringify(name)})`;
/** The labels of every menu item, with its key: "Sweep|W". */
const menuItems = (browser) =>
  browser.evaluate(
    `[...document.querySelectorAll('.menu-item')].map((e) => e.children[1]?.textContent + '|' + (e.children[2]?.textContent ?? ''))`,
  );
const dialogOpen = (browser, what) =>
  waitFor(browser, `!!document.querySelector('dialog[open]')`, { required: true, what });
/** Clicks the dialog's closing button and waits for the dialog to go. */
async function closeDialog(browser) {
  await browser.evaluate(
    `[...document.querySelectorAll('dialog[open] button')].find((b) => /^(Close|Done|OK)$/.test(b.textContent.trim()))?.click()`,
  );
  await waitFor(browser, `!document.querySelector('dialog[open]')`, { required: true, what: 'the dialog to close' });
}
const activeTool = (browser) =>
  browser.evaluate(
    `[...document.querySelectorAll('.toolbar button')].filter((b) => b.classList.contains('active')).map((b) => b.getAttribute('aria-label')).join()`,
  );

const { url, close } = await serve();
try {
  // A fresh start: the name, the key, the menus and the dialogs.
  const browser = await open(url);
  const button = await browser.evaluate(
    `(() => { const b = document.querySelector('.tool-button[aria-label="Sweep"]'); return b ? { title: b.title, shown: b.getClientRects().length > 0 } : null; })()`,
  );
  check('the palette has a Sweep button whose tooltip is "Sweep (W)"', button?.title === 'Sweep (W)' && button.shown);
  check(
    'no palette button is called Follow Me',
    await browser.evaluate(
      `![...document.querySelectorAll('.tool-button')].some((b) => /follow/i.test(b.getAttribute('aria-label') + b.title))`,
    ),
  );

  await browser.evaluate(`document.querySelector('#menu-title-tools').click()`);
  await settle(browser, 3);
  const items = await menuItems(browser);
  check('the Tools menu lists Sweep with W', items.includes('Sweep|W'));
  check('no menu item says Follow Me', !items.some((item) => /follow/i.test(item)));
  await browser.evaluate(`document.activeElement?.blur()`);

  for (const [name, item] of [
    ['Help → Keyboard Shortcuts', 'Keyboard Shortcuts'],
    ['Edit → Keyboard Shortcuts', 'Keyboard Shortcuts…'],
  ]) {
    await browser.evaluate(`${menuItem(item)}.click()`);
    await dialogOpen(browser, name);
    const text = await browser.evaluate(`document.querySelector('dialog[open]').innerText`);
    check(`${name} says Sweep, not Follow Me`, /Sweep/.test(text) && !/follow/i.test(text));
    await closeDialog(browser);
  }

  await browser.evaluate(`${menuItem('Customize Toolbar…')}.click()`);
  await waitFor(browser, `document.querySelector('dialog')?.querySelector('h2')?.textContent === 'Customize Toolbar'`, {
    required: true,
    what: 'Customize Toolbar',
  });
  const labels = await browser.evaluate(`[...document.querySelectorAll('dialog label')].map((l) => l.textContent)`);
  check(
    'Customize Toolbar lists Sweep, not Follow Me',
    labels.includes('Sweep') && !labels.some((l) => /follow/i.test(l)),
  );
  await closeDialog(browser);

  // A sweep as a person does it: a path, a circle at its end, the path selected, then W and a click.
  const { key, click, hover, enter, zoomExtents, park, counts } = await appActions(browser);
  const height = 400;
  await key('l');
  await enter('0,0,0.4');
  await key('ArrowRight');
  await enter('2');
  await key('ArrowLeft');
  await enter('1.5');
  await key('Escape');
  await key('c');
  await key('ArrowRight');
  await click([0, 0, height]);
  await hover([0, 0, height + 150]);
  await enter('0.15');
  await counts(26, 1);
  await zoomExtents([0, -150, height - 150], [2000, 1500, height + 150]);
  await key(' ');
  await click([1000, 0, height]);
  await click([2000, 750, height], { shift: true });
  await park();
  await key('w');
  check('W makes Sweep the active tool', (await activeTool(browser)) === 'Sweep');
  await click([0, -60, height + 60]);
  await counts(122, 50);
  const undo = await browser.evaluate(`document.querySelector('button[title^="Undo"]')?.title`);
  check('after a sweep the Undo tooltip reads "Undo Sweep (Ctrl+Z)"', undo === 'Undo Sweep (Ctrl+Z)', String(undo));
  check('the page raised no errors', browser.errors.length === 0, browser.errors.join(' | '));
  await browser.close();

  // What was saved under the old stored id still applies.
  const saved = await open(url, SAVED_UNDER_THE_OLD_NAME);
  const shown = await saved.evaluate(
    `[...document.querySelectorAll('.tool-button')].filter((b) => b.getClientRects().length).map((b) => b.getAttribute('aria-label'))`,
  );
  check(
    'a button hidden under the old id stays hidden: no Sweep on the palette',
    !shown.includes('Sweep') && shown.includes('Offset'),
  );

  await saved.evaluate(`${menuItem('Customize Toolbar…')}.click()`);
  await dialogOpen(saved, 'Customize Toolbar');
  const ticked = await saved.evaluate(
    `[...document.querySelectorAll('dialog label')].find((l) => l.textContent === 'Sweep')?.querySelector('input').checked`,
  );
  check('Customize Toolbar shows Sweep unticked', ticked === false, String(ticked));
  await closeDialog(saved);

  await saved.evaluate(`${menuItem('Keyboard Shortcuts…')}.click()`);
  await waitFor(saved, `!!document.querySelector('dialog[open] .shortcut-label')`, {
    required: true,
    what: 'the shortcut editor',
  });
  const row = await saved.evaluate(
    `[...document.querySelectorAll('dialog .shortcut-label')].find((e) => e.textContent === 'Sweep')?.parentElement.innerText.replace(/\\s+/g, ' ')`,
  );
  check('the shortcut editor lists the saved key J against Sweep', /\bJ\b/.test(row ?? ''), String(row));
  await closeDialog(saved);

  await saved.evaluate(`document.activeElement?.blur()`);
  for (const type of ['keyDown', 'keyUp']) await saved.send('Input.dispatchKeyEvent', { type, key: 'j', text: 'j' });
  await waitFor(
    saved,
    `[...document.querySelectorAll('.toolbar button.active')].some((b) => b.getAttribute('aria-label') === 'Sweep')`,
    {
      what: 'Sweep to become active',
    },
  );
  check('the saved key J starts Sweep although its button is hidden', /Sweep/.test(await activeTool(saved)));
  await saved.close();
} finally {
  await close();
}

console.log(failed ? `${failed} check${failed === 1 ? '' : 's'} failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
