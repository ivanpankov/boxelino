// `npm run check:a11y`: checks the built app in headless Chromium (or Firefox) for what unit tests,
// which have no DOM, cannot see. Run `npm run build` first, and for the user guide's section also in
// guide/. It exits 1 when a check fails. Set CHROME_PATH to use another Chromium, FIREFOX_PATH to use
// another Firefox (else the installed one, else Playwright's cached one).
//
// On Firefox (`--browser=firefox`, driven over WebDriver BiDi) the sections that need the accessibility
// tree or touch emulation are Chromium-only: names, roles, submenu, toolbar, modifierbar, keypad,
// contextmenu and sheet. Each is printed as SKIPPED with the missing capability and counted in the
// summary, never passed; `--list` shows the browsers that run each section. The sections that run
// leave out their accessible-name checks on Firefox. Reduced motion and forced colours start a new
// Firefox for each setting, since BiDi cannot emulate media.
//
//   npm run check:a11y                       every section
//   npm run check:a11y -- --browser=firefox  the sections Firefox can run, the rest skipped
//   npm run check:a11y -- toolbar keyboard   only the sections whose id or title has one of these words
//   npm run check:a11y -- --theme=dark       every section in the dark theme only
//   npm run check:a11y -- --all-themes       every section in both themes, not only those that look at colours
//   npm run check:a11y -- --jobs=1           one browser at a time (default 3)
//   npm run check:a11y -- --list             the sections, and the themes each runs in
import { readFileSync } from 'node:fs';
import { forcedColorChecks, uiScaleChecks } from './a11y-display.mjs';
import { guideChecks } from './a11y-guide.mjs';
import { keyboardChecks, mouseChecks } from './a11y-keyboard.mjs';
import { contextMenuChecks } from './a11y-contextmenu.mjs';
import { keypadChecks } from './a11y-keypad.mjs';
import { modifierBarChecks } from './a11y-modifierbar.mjs';
import { motionChecks } from './a11y-motion.mjs';
import { nameChecks } from './a11y-names.mjs';
import { sheetChecks } from './a11y-sheet.mjs';
import { submenuChecks } from './a11y-submenu.mjs';
import { toolbarChecks } from './a11y-toolbar.mjs';
import { updateChecks } from './a11y-updates.mjs';
import { browserTitle, browsersFor, describe, launch, missing } from './a11y-browser.mjs';
import { focusPageStart, press, serve, settle, waitFor } from './a11y-cdp.mjs';

const FIXTURE = readFileSync(new URL('./a11y-fixture.json', import.meta.url), 'utf8');

/** Clicks the first element matching `selector` whose text is `text` (a script click, not the mouse). */
const clickText = async (browser, selector, text) => {
  const found = await browser.evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)});
    el?.click();
    return !!el;
  })()`);
  if (!found) throw new Error(`No ${selector} with the text "${text}"`);
  await settle(browser);
};

const menu = (browser, item) =>
  browser.evaluate(`(() => {
    const el = [...document.querySelectorAll('.menu-item')].find((e) => e.children[1].textContent === ${JSON.stringify(item)});
    el?.click();
    return !!el;
  })()`);

const RESTORE_OFFERED = `[...document.querySelectorAll('dialog button')].some((b) => b.textContent.trim() === 'Restore')`;
/** The fixture is in the Outliner, no dialog is open and the Styles and Shadows panels are shown. */
const READY = `(() => {
  const headers = [...document.querySelectorAll('.panel-header')].map((h) => h.textContent);
  return !document.querySelector('dialog[open]') && !!document.querySelector('.outline-row[aria-label="House"]')
    && headers.includes('Styles') && headers.includes('Shadows');
})()`;

/** Answers the offer to restore, shows the Styles and Shadows panels, and waits until the app is ready. */
async function restore(browser) {
  await waitFor(browser, RESTORE_OFFERED, { required: true, timeout: 15000, what: 'the offer to restore' });
  await clickText(browser, 'dialog button', 'Restore');
  for (const panel of ['Styles', 'Shadows']) await menu(browser, panel);
  await waitFor(browser, READY, { required: true, what: 'the restored model and the panels' });
  await settle(browser);
}

/** Opens the app with the fixture restored, every panel shown and the assistant pane open. */
async function openApp(browser, url, preferences = {}) {
  await browser.navigate(url);
  // The app makes its database when it starts; the fixture can go in once it is there.
  await waitFor(browser, `indexedDB.databases().then((all) => all.some((d) => d.name === 'boxelino'))`, {
    required: true,
    timeout: 15000,
    what: "the app's database",
  });
  const entry = { id: 'a11y', text: FIXTURE, name: 'a11y', savedAt: Date.now() };
  const stored = { 'boxelino.assistant': JSON.stringify({ paneOpen: true }), ...preferences };
  await browser.evaluate(`new Promise((resolve, reject) => {
    for (const [key, value] of Object.entries(${JSON.stringify(stored)})) localStorage.setItem(key, value);
    const open = indexedDB.open('boxelino', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('autosave', 'readwrite');
      tx.objectStore('autosave').put(${JSON.stringify(entry)}, 'a11y');
      tx.oncomplete = () => { open.result.close(); resolve(true); };
      tx.onerror = () => reject(tx.error);
    };
  })`);
  await browser.reload();
  await restore(browser);
}

/** Reloads the page, keeping what is stored, and answers the offer to restore. */
async function reload(browser) {
  await browser.reload();
  await restore(browser);
}

/** Sets the UI scale as the person does, in Preferences. */
async function chooseScale(browser, percent) {
  await menu(browser, 'Preferences…');
  await waitFor(browser, `!!document.querySelector('#pref-uiScale')`, { required: true, what: 'Preferences' });
  await browser.evaluate(`document.querySelector('#pref-uiScale').value = '${percent}'`);
  await clickText(browser, 'dialog button', 'OK');
  await waitFor(browser, `!document.querySelector('dialog[open]')`, { required: true, what: 'Preferences to close' });
  await settle(browser);
}

// ---------------------------------------------------------------- names

/** Roles a person operates: each needs a name. */
const INTERACTIVE = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'tab',
  'tablist',
  'tree',
  'treeitem',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'toolbar',
  'dialog',
  'separator',
  'DisclosureTriangle',
  'ColorWell',
  'Date',
  'DateTime',
]);
/** Roles that are interactive only when they can take focus. */
const ONLY_WHEN_FOCUSABLE = new Set(['separator']);

const axTree = async (browser) => {
  await browser.send('Accessibility.enable');
  return (await browser.send('Accessibility.getFullAXTree')).nodes.filter((node) => !node.ignored);
};

const property = (node, name) => node.properties?.find((p) => p.name === name)?.value?.value;

async function describeNode(browser, backendNodeId) {
  try {
    const { node } = await browser.send('DOM.describeNode', { backendNodeId });
    const attributes = node.attributes ?? [];
    const pairs = [];
    for (let i = 0; i < attributes.length; i += 2)
      if (['class', 'type', 'title', 'id'].includes(attributes[i]))
        pairs.push(`${attributes[i]}="${attributes[i + 1]}"`);
    return `<${node.localName} ${pairs.join(' ')}>`;
  } catch {
    return '?';
  }
}

async function unnamed(browser) {
  const out = [];
  for (const node of await axTree(browser)) {
    const role = node.role?.value;
    if (!INTERACTIVE.has(role)) continue;
    if (ONLY_WHEN_FOCUSABLE.has(role) && !property(node, 'focusable')) continue;
    const name = String(node.name?.value ?? '').trim();
    // A sign such as ✕ or + is read as a character, if at all: a name has a letter or a digit.
    if (/[\p{L}\p{N}]/u.test(name)) continue;
    out.push(`${role} ${name && `"${name}" `}${await describeNode(browser, node.backendDOMNodeId)}`);
  }
  return out;
}

/** Repeated lines once, with how many there were. */
function summarise(lines) {
  const counts = new Map();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts].map(([line, n]) => (n > 1 ? `${n} × ${line}` : line)).join('\n');
}

// ---------------------------------------------------------------- Tab

/** What has focus: where it is, what it is, and a number that is the same each time for one element. */
const FOCUSED = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  window.__a11yIds ??= new WeakMap();
  if (!window.__a11yIds.has(el)) window.__a11yIds.set(el, (window.__a11yNext = (window.__a11yNext ?? 0) + 1));
  const panel = el.closest('.panel');
  const region = el.closest('dialog') ? 'dialog'
    : panel ? 'panel ' + panel.querySelector('.panel-header').textContent
    : ['menubar', 'viewbar', 'modifierbar', 'toolbar', 'viewcube', 'scene-tabs', 'assistant', 'statusbar', 'viewport']
        .find((name) => el.closest('.' + name)) ?? 'elsewhere';
  const name = el.getAttribute('aria-label') || el.textContent.trim() || el.title || el.value || '';
  return { id: window.__a11yIds.get(el), region, what: el.tagName.toLowerCase() + ' ' + JSON.stringify(name.slice(0, 40)) };
})()`;

/** Presses Tab from the start of the page until focus comes round again. */
async function tabWalk(browser) {
  await focusPageStart(browser);
  const seen = new Map();
  let empty = 0;
  let last = null;
  for (let i = 0; i < 600; i++) {
    await press(browser, 'Tab');
    const at = await browser.evaluate(FOCUSED);
    if (!at) {
      if (++empty > 2) break;
      continue;
    }
    // Round again: back at the first stop from somewhere else. A date field is several stops of one element.
    if (seen.size > 1 && at.id !== last && at.id === seen.keys().next().value) break;
    last = at.id;
    seen.set(at.id, at);
  }
  return [...seen.values()];
}

function byRegion(stops) {
  const regions = new Map();
  for (const stop of stops) {
    if (!regions.has(stop.region)) regions.set(stop.region, []);
    regions.get(stop.region).push(stop.what);
  }
  return [...regions].map(([region, list]) => `${region} (${list.length}): ${list.join(', ')}`).join('\n');
}

// ---------------------------------------------------------------- sections

/**
 * Each section runs in a fresh browser, with the app open unless it has a site of its own. Most check behaviour that is the same in either theme and run
 * in the light one; `bothThemes` marks those that look at colours or pixels.
 * `needs` lists what the section uses that only some browsers offer (the keys of `CAPABILITIES` in
 * a11y-browser.mjs); `--list` shows the browsers that have it all.
 * `run({ browser, check, checkNames, log, theme })`.
 */
const SECTIONS = [
  {
    id: 'names',
    title: 'Names and Tab',
    needs: ['axTree'],
    run: async ({ browser, check, checkNames, log }) => {
      await checkNames(browser, 'The app');
      const stops = await tabWalk(browser);
      log(`\nTab from the start of the page reaches ${stops.length} controls:\n${byRegion(stops)}\n`);
      const reached = new Set(stops.map((stop) => stop.region));
      const wanted = [
        'menubar',
        'viewbar',
        'toolbar',
        'scene-tabs',
        'viewcube',
        ...['Entity Info', 'Outliner', 'Materials', 'Tags', 'Styles', 'Shadows'].map((name) => `panel ${name}`),
        'assistant',
      ];
      const missing = wanted.filter((region) => !reached.has(region));
      check(
        'Tab reaches the menu bar, toolbars, view cube, scene tabs, every panel and the assistant pane',
        !missing.length,
        `${stops.length} stops; missing: ${missing.join(', ') || 'none'}`,
      );
    },
  },
  {
    id: 'roles',
    title: 'Roles and announcements',
    needs: ['axTree'],
    run: ({ browser, check, checkNames }) =>
      nameChecks({ browser, check, checkNames, axTree, menu, reload: () => reload(browser) }),
  },
  { id: 'keyboard', title: 'Keyboard', run: ({ browser, check }) => keyboardChecks({ browser, check }) },
  {
    id: 'submenu',
    title: 'Recent submenu',
    needs: ['axTree'],
    run: ({ browser, check, checkNames }) => submenuChecks({ browser, check, checkNames, axTree }),
  },
  {
    id: 'toolbar',
    title: 'Customize Toolbar',
    needs: ['axTree'],
    run: ({ browser, check, checkNames }) =>
      toolbarChecks({ browser, check, checkNames, axTree, menu, reload: () => reload(browser) }),
  },
  {
    id: 'modifierbar',
    title: 'Modifier bar',
    needs: ['axTree', 'touch'],
    bothThemes: true,
    run: ({ browser, check, checkNames }) => modifierBarChecks({ browser, check, checkNames, axTree, menu }),
  },
  {
    id: 'keypad',
    title: 'Number keypad',
    needs: ['axTree'],
    bothThemes: true,
    run: ({ browser, check, checkNames }) => keypadChecks({ browser, check, checkNames, axTree }),
  },
  {
    id: 'contextmenu',
    title: 'Long-press menu',
    needs: ['axTree', 'touch'],
    bothThemes: true,
    run: ({ browser, check, checkNames }) => contextMenuChecks({ browser, check, checkNames, axTree }),
  },
  {
    id: 'sheet',
    title: 'Panel sheet',
    needs: ['axTree', 'touch'],
    bothThemes: true,
    run: ({ browser, check, checkNames }) => sheetChecks({ browser, check, checkNames, axTree }),
  },
  { id: 'mouse', title: 'Mouse', run: ({ browser, check }) => mouseChecks({ browser, check }) },
  {
    id: 'motion',
    title: 'Reduced motion',
    run: ({ browser, check, setMedia }) => motionChecks({ browser, check, setMedia, live: !browser.mediaRestarts }),
  },
  {
    id: 'forced-colours',
    title: 'Forced colours',
    bothThemes: true,
    run: ({ browser, check, setMedia, theme }) => forcedColorChecks({ browser, check, setMedia, theme }),
  },
  {
    id: 'ui-scale',
    title: 'UI scale',
    bothThemes: true,
    viewport: { width: 1280, height: 800 },
    run: ({ browser, check, theme }) =>
      uiScaleChecks({ browser, check, chooseScale, reopen: () => reload(browser), theme }),
  },
  {
    id: 'updates',
    title: 'Updating the app',
    bothThemes: true,
    ownSite: true,
    viewport: { width: 1280, height: 800 },
    run: async ({ browser, check, checkNames, theme, serverUrl }) => {
      await updateChecks({ browser, check, checkNames, serverUrl, theme });
      await updateChecks({ browser, check, checkNames, serverUrl, theme, scale: 200, fitOnly: true });
    },
  },
  {
    id: 'guide',
    title: 'User guide',
    bothThemes: true,
    ownSite: true,
    run: ({ browser, check, checkNames, setMedia, theme }) =>
      guideChecks({ browser, check, checkNames, setMedia, theme }),
  },
];

// ---------------------------------------------------------------- command line

const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const flag = (name) => args.includes(`--${name}`);
const words = args.filter((a) => !a.startsWith('--')).map((w) => w.toLowerCase());
const onlyTheme = option('theme');
const jobs = Math.max(1, Number(option('jobs') ?? 3) || 1);

if (onlyTheme && !['light', 'dark'].includes(onlyTheme)) {
  console.error(`--theme is light or dark, not "${onlyTheme}"`);
  process.exit(2);
}
const themesOf = (section) =>
  onlyTheme ? [onlyTheme] : section.bothThemes || flag('all-themes') ? ['light', 'dark'] : ['light'];
const chosen = SECTIONS.filter(
  (s) => !words.length || words.some((w) => s.id.includes(w) || s.title.toLowerCase().includes(w)),
);

if (flag('list') || flag('help')) {
  console.log('Sections (pass any word of an id or title to run only those):');
  console.log(`  ${'id'.padEnd(16)}${'title'.padEnd(26)}${'themes'.padEnd(13)}browsers`);
  for (const s of SECTIONS)
    console.log(
      `  ${s.id.padEnd(16)}${s.title.padEnd(26)}${themesOf(s).join(', ').padEnd(13)}${browsersFor(s.needs).join(', ')}`,
    );
  console.log(
    '\nOptions: --browser=chromium|firefox (default chromium), --theme=light|dark, --all-themes, --jobs=N (default 3), --list',
  );
  process.exit(0);
}
if (!chosen.length) {
  console.error(`No section matches ${words.join(', ')}. Sections: ${SECTIONS.map((s) => s.id).join(', ')}`);
  process.exit(2);
}

// ---------------------------------------------------------------- run

const server = await serve();

/** The line that says a section was not run: a skip is never to be read as a pass. */
const skipLine = (what, lacks) =>
  `SKIPPED (${what}): needs ${lacks.map(describe).join(' and ')}, which ${browserTitle} does not provide here`;

/** Runs a section in a fresh browser and returns its report and its failure and skip counts. */
async function runSection(section, theme) {
  const lacks = missing(section.needs);
  if (lacks.length)
    return {
      text: `\n== ${section.title}, ${theme} theme\n${skipLine(section.title, lacks)}`,
      failures: 0,
      skipped: 1,
      omitted: 0,
    };
  const lines = [];
  let failures = 0;
  const log = (text) => lines.push(text);
  const check = (name, ok, detail = '') => {
    if (!ok) failures++;
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n      ${detail.replaceAll('\n', '\n      ')}` : ''}`);
  };
  /** Notes, once, a check left out for want of a capability: the report and the summary say so. */
  const omissions = new Set();
  const skip = (what, lacking) => {
    if (omissions.has(lacking.join())) return;
    omissions.add(lacking.join());
    log(skipLine(what, lacking));
  };
  const checkNames = async (browser, where) => {
    const lacking = missing(['axTree']);
    if (lacking.length) return skip('the names of interactive nodes', lacking);
    const found = await unnamed(browser);
    check(`${where}: every interactive node has a name`, !found.length, summarise(found));
  };
  const started = Date.now();
  let browser;
  /** Changes what the page sees of the system's settings; a browser that starts again with them gets the app opened again. */
  const setMedia = async (settings) => {
    await browser.setMedia(settings);
    if (browser.mediaRestarts && !section.ownSite) await openApp(browser, server.url, { 'boxelino.theme': theme });
  };
  try {
    browser = await launch();
    // An exact page size: a headless window's own size includes its frame.
    if (section.viewport) await browser.setViewport(section.viewport);
    if (!section.ownSite) await openApp(browser, server.url, { 'boxelino.theme': theme });
    await section.run({ browser, check, checkNames, log, setMedia, theme, serverUrl: server.url });
    check(`${section.title} (${theme}): no page errors`, !browser.errors.length, browser.errors.join('\n'));
  } catch (error) {
    check(`${section.title} (${theme}): the checks ran to the end`, false, error.stack ?? String(error));
  } finally {
    await browser?.close();
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  return {
    text: `\n== ${section.title}, ${theme} theme (${seconds} s)\n${lines.join('\n')}`,
    failures,
    skipped: 0,
    omitted: omissions.size,
  };
}

const runs = chosen.flatMap((section) => themesOf(section).map((theme) => ({ section, theme })));
const results = new Array(runs.length);
let printed = 0;
let next = 0;
/** Prints the reports in the order of the sections, each as soon as those before it are done. */
const flush = () => {
  while (printed < runs.length && results[printed]) console.log(results[printed++].text);
};
const started = Date.now();
try {
  await Promise.all(
    Array.from({ length: Math.min(jobs, runs.length) }, async () => {
      while (next < runs.length) {
        const i = next++;
        results[i] = await runSection(runs[i].section, runs[i].theme);
        flush();
      }
    }),
  );
} finally {
  await server.close();
}
const failures = results.reduce((sum, r) => sum + r.failures, 0);
const skipped = results.reduce((sum, r) => sum + r.skipped, 0);
const omitted = results.reduce((sum, r) => sum + r.omitted, 0);
const seconds = ((Date.now() - started) / 1000).toFixed(0);
const ran = runs.length - skipped;
const counted = `${ran} section${ran === 1 ? '' : 's'} run${skipped ? `, ${skipped} skipped` : ''}${omitted ? `, ${omitted} with checks left out` : ''}, ${seconds} s`;
console.log(
  failures
    ? `\n${failures} check(s) failed (${counted}).`
    : ran
      ? `\nAll checks passed (${counted}).`
      : `\nNo check ran (${counted}).`,
);
process.exit(failures ? 1 : 0);
