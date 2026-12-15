// The user guide's checks of `npm run check:a11y`: keyboard, picture alternatives, contrast and
// reduced motion on the built guide (`npm run build` in guide/).
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preview, runnerImport } from 'vite';
import { focusPageStart, press, settle, steady, waitFor } from './a11y-cdp.mjs';
import { emulate } from './a11y-motion.mjs';

const SITE = 'guide/.vitepress/dist';
/** Where the guide is published, from the same file as its configuration. */
const { BASE } = (await runnerImport(fileURLToPath(new URL('../guide/.vitepress/site.ts', import.meta.url)))).module;
/** Below the width at which the side menu slides off the page. */
const NARROW = { width: 700, height: 900 };

/** Serves the built guide under its published base. */
async function serveGuide() {
  if (!existsSync(`${SITE}/index.html`))
    throw new Error(`No ${SITE}/index.html: run \`npm run build\` in guide/ first`);
  const server = await preview({
    configFile: false,
    root: 'guide',
    base: BASE,
    appType: 'mpa',
    build: { outDir: '.vitepress/dist' },
    preview: { port: 4280, strictPort: false },
    logLevel: 'silent',
  });
  return { url: server.resolvedUrls.local[0], close: () => server.close() };
}

/** Every page of the built guide, the front page first and the "not found" page last. */
function builtPages() {
  const pages = readdirSync(SITE, { recursive: true })
    .map((path) => path.replaceAll('\\', '/'))
    // `app/` is there once the site has been assembled: it is the app, not a page of the guide.
    .filter((path) => path.endsWith('.html') && !path.startsWith('app/') && !['index.html', '404.html'].includes(path))
    .sort();
  return ['', ...pages, '404.html'];
}

/** What has the focus. */
const FOCUSED = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  return {
    name: (el.getAttribute('aria-label') || el.textContent.trim() || el.title).slice(0, 60),
    tag: el.tagName,
    region: ['VPNavScreen', 'VPFlyout', 'VPSidebar', 'VPLocalNav', 'VPNav', 'VPContent']
      .find((name) => el.closest('.' + name)) ?? '',
    seen: el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    outline: getComputedStyle(el).outlineStyle,
  };
})()`;

/**
 * Text with less contrast than WCAG AA asks of it, found by this script run in the page: all of the page, or
 * what is inside `root` (a JavaScript expression for an element).
 */
export const faintText = (root = 'document.body') => `(() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = (colour) => {
    g.clearRect(0, 0, 1, 1);
    g.fillStyle = colour;
    g.fillRect(0, 0, 1, 1);
    const d = g.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const luminance = (colour) => {
    const [r, gr, b] = colour.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  const background = (element) => {
    const layers = [];
    for (let e = element; e; e = e.parentElement) {
      const layer = rgba(getComputedStyle(e).backgroundColor);
      if (layer[3] > 0) layers.push(layer);
      if (layer[3] >= 1) break;
    }
    const page = rgba(getComputedStyle(document.body).backgroundColor);
    return layers.reverse().reduce((under, layer) => over(layer, under), page[3] ? page.slice(0, 3) : [255, 255, 255]);
  };
  const faint = [];
  const test = (element, colour, text) => {
    const style = getComputedStyle(element);
    const ink = rgba(colour);
    for (let e = element; e; e = e.parentElement) ink[3] *= Number(getComputedStyle(e).opacity);
    const under = background(element);
    const size = parseFloat(style.fontSize);
    const needed = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const got = ratio(over(ink, under), under);
    if (got < needed) faint.push(element.tagName.toLowerCase() + '.' + element.classList[0] + ' "' + text.slice(0, 30) + '" ' + got.toFixed(2) + ':1');
  };
  const walker = document.createTreeWalker(${root}, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    const text = node.textContent.trim();
    if (!text || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (element.closest('.visually-hidden, .VPSkipLink')) continue;
    // WCAG 1.4.3 exempts text of inactive (disabled) controls.
    if (element.closest(':disabled, [aria-disabled="true"]')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || box.right <= 0) continue;
    test(element, getComputedStyle(element).webkitTextFillColor, text);
  }
  for (const input of ${root}.querySelectorAll('input[placeholder]'))
    if (input.checkVisibility() && !input.value) test(input, getComputedStyle(input, '::placeholder').color, input.placeholder);
  return faint;
})()`;
const FAINT = faintText();

/** Elements with a transition, an animation or smooth scrolling of their own. */
const MOVING = `(() => {
  const lasts = (list) => list.split(',').some((time) => parseFloat(time) > 0.001);
  const found = new Set();
  for (const element of document.querySelectorAll('*'))
    for (const part of [null, '::before', '::after']) {
      const style = getComputedStyle(element, part);
      if (part && style.content === 'none') continue;
      if (lasts(style.transitionDuration) || (style.animationName !== 'none' && lasts(style.animationDuration)) || style.scrollBehavior === 'smooth')
        found.add(element.tagName.toLowerCase() + '.' + element.classList[0] + (part ?? ''));
    }
  return [...found];
})()`;

export async function guideChecks({ browser, check, checkNames, theme }) {
  const server = await serveGuide();
  try {
    await checks({ browser, check, checkNames, theme, url: server.url });
  } finally {
    await server.close();
  }
}

async function checks({ browser, check, checkNames, theme, url }) {
  const { evaluate } = browser;
  const need = (expression, what) => waitFor(browser, expression, { required: true, timeout: 15000, what });
  const visit = async (page) => {
    await browser.send('Page.navigate', { url: 'about:blank' });
    await browser.send('Page.navigate', { url: url + page });
    await need(`document.readyState === 'complete' && !!document.querySelector('#app .Layout')`, `the page ${page}`);
    await evaluate(`document.fonts.ready.then(() => true)`);
    await settle(browser, 4);
  };
  const key = async (name, held) => {
    await press(browser, name, held);
    await settle(browser);
  };
  /** Stops passed on the way that cannot be seen or show no outline. */
  const unseen = new Set();
  const tabTo = async (want, what) => {
    for (let i = 0; i < 120; i++) {
      await key('Tab');
      const at = await evaluate(FOCUSED);
      if (!at) continue;
      if (!at.seen || at.outline === 'none') unseen.add(`${at.region} ${at.tag} "${at.name}"`);
      if (want(at)) return at;
    }
    throw new Error(`Tab never reached ${what}`);
  };
  const named = (name, region) => (at) => at.name.startsWith(name) && (!region || at.region === region);
  /** The button that opens Contents; it belongs to its own fly-out, not to the bar around it. */
  const contents = (at) => at.tag === 'BUTTON' && at.name.startsWith('Contents');
  const focusShown = (where) => {
    check(`Guide, ${where}: every Tab stop is on screen with a focus outline`, !unseen.size, [...unseen].join('\n'));
    unseen.clear();
  };
  const contrast = async (where) => {
    // Colours may be on their way to the theme's.
    await steady(browser, `getComputedStyle(document.body).backgroundColor`);
    const faint = await evaluate(FAINT);
    check(`Guide, ${where}: text has enough contrast`, !faint.length, [...new Set(faint)].join('\n'));
  };
  const still = async (where) => {
    const moving = await evaluate(MOVING);
    check(`Guide, ${where}: nothing animates with reduced motion`, !moving.length, moving.join('\n'));
  };

  await emulate(browser, { 'prefers-color-scheme': theme, 'prefers-reduced-motion': 'reduce' });

  // ------------------------------------------------ every page
  const pictures = [];
  const withoutLink = [];
  /** The pages that link to a tutorial video: there are some once videos are published. */
  const withVideo = [];
  for (const page of builtPages()) {
    const where = page || 'front page';
    await visit(page);
    await contrast(where);
    await still(where);
    await checkNames(browser, `Guide, ${where}`);
    pictures.push(
      ...(await evaluate(`Promise.all([...document.querySelectorAll('.vp-doc img, .VPHero img')].map((image) =>
        image.decode().then(() => '', () => 'does not load: ').then((fault) =>
          fault || !image.alt.trim() ? ${JSON.stringify(`${where}: `)} + (fault || 'no alternative: ') + image.src : '')))
        .then((found) => found.filter(Boolean))`)),
    );
    const offers = await evaluate(`!!document.querySelector('.VPNavBarMenuLink[href="${BASE}app/"][target="_self"]')`);
    if (!offers) withoutLink.push(where);
    if (await evaluate(`!!document.querySelector('.vp-doc a[href^="https://www.youtube.com/watch"]')`))
      withVideo.push(page);
  }
  check('Guide: every picture loads and has a text alternative', !pictures.length, pictures.join('\n'));
  check('Guide: every page offers "Open Boxelino"', !withoutLink.length, withoutLink.join(', '));

  // ------------------------------------------------ the front page, the tutorials and the Videos page
  await visit('');
  const hero = await evaluate(`(() => {
    const image = document.querySelector('.VPHero img');
    const download = [...document.querySelectorAll('.VPHero a')].find((a) => a.textContent.trim() === 'Download for Windows');
    return { alt: image?.alt ?? '', download: download?.href ?? '', actions: [...document.querySelectorAll('.VPHero a')].map((a) => a.textContent.trim()) };
  })()`);
  check('Guide, front page: the picture of the app has a text alternative', hero.alt.length > 20, hero.alt);
  check(
    'Guide, front page: the app, the Windows download and Getting started are offered',
    hero.actions.join('|') === 'Open Boxelino|Download for Windows|Getting started' &&
      hero.download.includes('/releases/latest'),
    hero.actions.join(', '),
  );
  await focusPageStart(browser);
  await tabTo(named('Download for Windows', 'VPContent'), 'Download for Windows');
  await visit('videos.html');
  check(
    'Guide, Videos page: it lists the videos or says they are coming, and loads no player',
    await evaluate(
      `!document.querySelector('iframe, video') && (document.querySelectorAll('.vp-doc li a[href^="https://www.youtube.com/watch"]').length > 0 || /on their way/.test(document.querySelector('.vp-doc').innerText))`,
    ),
  );
  await visit('tutorials/index.html');
  check(
    'Guide, Tutorials: the page links to both tutorials',
    await evaluate(
      `['bookshelf', 'print-box'].every((name) => !!document.querySelector('.vp-doc a[href$="/tutorials/' + name + '"], .vp-doc a[href$="./' + name + '"]'))`,
    ),
  );

  // ------------------------------------------------ by keyboard
  await visit('');
  await focusPageStart(browser);
  await tabTo(contents, 'Contents');
  await key('Enter');
  await contrast('Contents open');
  await tabTo(named('Getting started', 'VPFlyout'), 'Getting started in Contents');
  await tabTo(named('Open Boxelino', 'VPNav'), '"Open Boxelino"');
  await focusPageStart(browser);
  await tabTo(contents, 'Contents');
  await key('Enter');
  await tabTo(named('Getting started', 'VPFlyout'), 'Getting started in Contents');
  await key('Enter');
  const opened = await waitFor(browser, `/\\/getting-started(\\.html)?$/.test(location.pathname)`);
  check('Guide: Tab and Enter open a page from Contents on the front page', opened);

  await focusPageStart(browser);
  await tabTo(named('Search', 'VPNav'), 'Search');
  await key('Enter');
  await need(`document.activeElement?.id === 'localsearch-input'`, 'the search box');
  await key('Escape');
  const back = await waitFor(browser, `document.activeElement?.classList.contains('DocSearch-Button')`);
  check('Guide: closing the search gives the focus back to its button', back);
  await key('Enter');
  await need(`document.activeElement?.id === 'localsearch-input'`, 'the search box');
  for (const character of 'push') await press(browser, character);
  await need(`!!document.querySelector('.VPLocalSearchBox a.result.selected')`, 'search results');
  const chosen = () => evaluate(`document.querySelector('a.result.selected')?.getAttribute('href')`);
  const first = await chosen();
  await key('ArrowDown');
  const second = await chosen();
  await key('ArrowUp');
  await contrast('search results');
  await still('search results');
  await key('Enter');
  const found = await waitFor(browser, `/\\/tools\\/modify(\\.html)?$/.test(location.pathname)`);
  check('Guide: the arrow keys and Enter work the search results', found && second !== first, `${first}, ${second}`);

  await focusPageStart(browser);
  await tabTo(named('Files', 'VPSidebar'), 'Files in the side menu');
  await key('Enter');
  const files = await waitFor(browser, `/\\/files(\\.html)?$/.test(location.pathname)`);
  check('Guide: Tab and Enter open a page from the side menu', files);
  // ------------------------------------------------ by keyboard: the links to videos
  for (const page of withVideo) {
    await visit(page);
    await focusPageStart(browser);
    // A section's link starts "Watch:"; the Videos page's links end with the video's length.
    const isLink = (at) =>
      at.region === 'VPContent' &&
      (page === 'videos.html' ? /\(\d+:\d\d\)$/.test(at.name) : at.name.startsWith('Watch:'));
    await tabTo(isLink, `a video link on ${page}`);
  }

  focusShown('wide window');

  // ------------------------------------------------ narrow: the menus
  await browser.send('Emulation.setDeviceMetricsOverride', { ...NARROW, deviceScaleFactor: 1, mobile: false });
  await visit('tools/draw.html');
  await focusPageStart(browser);
  await tabTo(named('Menu', 'VPLocalNav'), 'Menu');
  await key('Enter');
  await need(`!!document.querySelector('.VPSidebar.open')`, 'the side menu');
  await contrast('narrow side menu');
  await tabTo(named('Files', 'VPSidebar'), 'Files in the side menu');
  await key('Escape');
  await need(`!document.querySelector('.VPSidebar.open')`, 'the side menu to close');
  await key('Tab');
  const after = await evaluate(FOCUSED);
  check(
    'Guide, narrow window: the closed side menu takes no focus',
    after?.seen && after.region !== 'VPSidebar',
    JSON.stringify(after),
  );
  await focusPageStart(browser);
  await tabTo(named('mobile navigation'), 'the top menu');
  await key('Enter');
  await need(`!!document.querySelector('.VPNavScreen')`, 'the top menu');
  await tabTo(named('Contents', 'VPNavScreen'), 'Contents in the top menu');
  await key('Enter');
  await tabTo(named('Files', 'VPNavScreen'), 'Files in Contents');
  await tabTo(named('Open Boxelino', 'VPNavScreen'), '"Open Boxelino" in the top menu');
  await contrast('narrow top menu');
  await still('narrow top menu');
  focusShown('narrow window');

  // ------------------------------------------------ scrolling from script
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: 1400,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  /** Clicks a heading's own link and returns how many scroll positions were drawn after. */
  const headingJump = async () => {
    await visit('tools/draw.html');
    const link = `document.querySelectorAll('.vp-doc h2')[1].querySelector('.header-anchor')`;
    await evaluate(`scrollTo(0, ${link}.getBoundingClientRect().top + scrollY - 500)`);
    await steady(browser, `scrollY`);
    await evaluate(`(() => {
      window.__positions = new Set([scrollY]);
      addEventListener('scroll', () => __positions.add(scrollY));
      ${link}.click();
    })()`);
    await steady(browser, `scrollY`, { frames: 20 });
    return evaluate(`__positions.size`);
  };
  const jumped = await headingJump();
  check("Guide: with reduced motion a heading's link jumps", jumped === 2, `${jumped} scroll positions`);
  await emulate(browser, { 'prefers-color-scheme': theme, 'prefers-reduced-motion': 'no-preference' });
  const glided = await headingJump();
  check('Guide: without it the same link glides', glided > 3, `${glided} scroll positions`);
}
