// `npm run guide:screenshots`: draws the user guide's pictures into `guide/images/`, by working the
// built app in headless Chromium with mouse and keys, as a person does. Run `npm run build` first.
// The pictures are committed: look at them before committing. Set CHROME_PATH to use another Chromium.
//
//   npm run guide:screenshots              every picture
//   npm run guide:screenshots -- scale     only the scenes whose name has one of these words
import { mkdirSync, writeFileSync } from 'node:fs';
import { appActions } from './app-actions.mjs';
import { launch, serve, settle, waitFor } from './a11y-cdp.mjs';
import { drawCard } from './social-card.mjs';

const OUT = new URL('../guide/images/', import.meta.url);
/** Files the site serves as they are: the picture a shared link shows. */
const PUBLIC = new URL('../guide/public/', import.meta.url);
/** Pixels in a picture per CSS pixel: sharp on dense screens without making large files. */
const PIXELS = 1.25;
/** Tall enough for the whole tool palette. */
const WHOLE_PALETTE = { width: 1200, height: 1040 };
/** A small window, so that what a picture shows stays readable in the width of a guide page. */
const WINDOW = { width: 1000, height: 720 };

/** The app in a fresh browser, with the light theme and no animation, and what a scene does with it. */
async function openStudio(url, size) {
  const browser = await launch(size);
  await browser.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: PIXELS, mobile: false });
  await browser.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: 'light' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  });
  await browser.send('Page.navigate', { url });

  await waitFor(browser, `!!document.querySelector('.empty-hint:not([hidden])')`, {
    required: true,
    timeout: 15000,
    what: 'the empty app',
  });
  await browser.evaluate(`document.fonts.ready.then(() => true)`);
  await settle(browser, 4);
  const actions = await appActions(browser);

  /** A PNG, as base64, once two shots in a row are alike. It shows the whole window, or with `viewOnly` the 3D view. */
  const snapshot = async (name, { viewOnly = false } = {}) => {
    const clip = viewOnly ? actions.view : { x: 0, y: 0, ...size };
    let last;
    for (let i = 0; i < 40; i++) {
      await settle(browser, 3);
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
      if (data === last) return data;
      last = data;
    }
    throw new Error(`${name}: the picture never came to rest`);
  };

  /** Writes `guide/images/<name>.png`, as `snapshot` shows it. */
  const picture = async (name, options) => {
    writeFileSync(new URL(`${name}.png`, OUT), Buffer.from(await snapshot(name, options), 'base64'));
    console.log(`  ${name}.png`);
  };

  /** Chooses a texture of Textures for painting, as a person does: opens Textures and clicks it. */
  const texture = async (name) => {
    await browser.evaluate(
      `[...document.querySelectorAll('summary, button')].find((e) => e.textContent.trim() === 'Textures')?.click()`,
    );
    await actions.expect(`!!document.querySelector('[aria-label="Textures"] [role=option]')`, 'the Textures section');
    await browser.evaluate(
      `[...document.querySelectorAll('[aria-label="Textures"] [role=option]')].find((o) => o.getAttribute('aria-label').startsWith(${JSON.stringify(`${name},`)})).click()`,
    );
  };

  return { ...actions, snapshot, picture, texture, browser, errors: browser.errors, close: browser.close };
}

/** Clicks a menu item by its name, as a script click. */
const menuItem = (browser, name) =>
  browser.evaluate(`(() => {
    const item = [...document.querySelectorAll('.menu-item')].find((e) => e.children[1]?.textContent === ${JSON.stringify(name)});
    item?.click();
    return !!item;
  })()`);

/**
 * Stands in for the file dialog a headless browser cannot work: the page's next "save" is kept in
 * `window.__saved` instead, as its name and bytes (base64).
 */
const catchSaves = (browser) =>
  browser.evaluate(`(() => {
    window.showSaveFilePicker = async (options) => ({
      name: options.suggestedName,
      createWritable: async () => {
        const parts = [];
        return {
          write: async (data) => void parts.push(data instanceof Blob ? data : new Blob([data])),
          close: async () => {
            const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
            let text = '';
            for (const byte of bytes) text += String.fromCharCode(byte);
            window.__saved = { name: options.suggestedName, base64: btoa(text) };
          },
        };
      },
    });
  })()`);

/** The corners of a binary or ASCII STL, as [width, depth, height] of its bounding box. */
function stlSize(bytes) {
  const points = [];
  const text = bytes.toString('latin1', 0, 5);
  if (text === 'solid' && bytes.toString('latin1').includes('vertex')) {
    for (const [, x, y, z] of bytes.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g))
      points.push([+x, +y, +z]);
  } else {
    const count = bytes.readUInt32LE(80);
    for (let i = 0; i < count; i++)
      for (let v = 0; v < 3; v++) {
        const at = 84 + i * 50 + 12 + v * 12;
        points.push([bytes.readFloatLE(at), bytes.readFloatLE(at + 4), bytes.readFloatLE(at + 8)]);
      }
  }
  return [0, 1, 2].map((axis) => {
    const values = points.map((point) => point[axis]);
    return Math.max(...values) - Math.min(...values);
  });
}

const SCENES = [
  {
    name: 'start',
    size: WHOLE_PALETTE,
    async draw({ picture }) {
      await picture('app-start');
    },
  },
  {
    // The first steps of the Getting started page.
    name: 'getting-started',
    async draw({ groundAt, click, hover, park, key, type, zoomExtents, counts, picture }) {
      const corner = groundAt(0.62, 0.75);
      // "Up and to the left" on the screen is back along red and on along green, and the typed sizes
      // go the way the pointer went.
      const from = ([x, y, z]) => [corner[0] - x, corner[1] + y, z];
      await key('r');
      await click(corner);
      await hover(from([2600, 1950, 0]));
      await type('4,3');
      await picture('getting-started-rectangle');
      await key('Enter');
      await counts(4, 1);

      await key('p');
      const middle = from([2000, 1500, 0]);
      await click(middle);
      await hover(from([2000, 1500, 900]));
      await type('2.5');
      await picture('getting-started-push-pull');
      await key('Enter');
      await counts(12, 6);

      await key(' ');
      await zoomExtents(corner, from([4000, 3000, 2500]));
      await park();
      await picture('getting-started-box', { viewOnly: true });
    },
  },
  {
    // The front page's picture of the app, and the card a shared link to the site shows, which has it in it.
    name: 'site',
    async draw({ box, park, key, zoomExtents, snapshot }) {
      await box(2, 1.5, 1);
      await key(' ');
      await zoomExtents([0, 0, 0], [2000, 1500, 1000]);
      await park();
      const app = await snapshot('site');
      writeFileSync(new URL('home-app.png', PUBLIC), Buffer.from(app, 'base64'));
      writeFileSync(new URL('social-card.png', PUBLIC), await drawCard(app));
      console.log('  home-app.png, social-card.png (in guide/public/)');
    },
  },
  {
    // The bookshelf tutorial: two sides and five boards, all groups, painted with a wood.
    name: 'bookshelf',
    async draw({ box, click, tripleClick, hover, park, key, type, expect, zoomExtents, picture, texture }) {
      const fit = () => zoomExtents([0, 0, 0], [800, 300, 1800]);
      await box(0.018, 0.3, 1.8);
      await key('a', { ctrl: true });
      await key('g');
      await key('m');
      await click([0, 0, 0]);
      await hover([400, 0, 0]);
      await key('Control');
      await type('0.782');
      await key('Enter');
      await key('Escape');
      await key(' ');
      await fit();
      await park();
      await picture('bookshelf-sides', { viewOnly: true });

      await key('r');
      await click([18, 0, 0]);
      await hover([400, 150, 0]);
      await type('0.764,0.3');
      await key('Enter');
      await key('p');
      await click([400, 150, 0]);
      await hover([400, 150, 18]);
      await type('0.018');
      await key('Enter');
      await key(' ');
      await tripleClick([400, 150, 18]);
      await key('g');
      await fit();
      await park();
      await picture('bookshelf-board', { viewOnly: true });

      await key('m');
      await click([18, 0, 0]);
      await hover([18, 0, 600]);
      await key('Control');
      await type('1.782');
      await key('Enter');
      await type('/4');
      await key('Enter');
      await key('Escape');
      await key(' ');
      await expect(
        `document.querySelectorAll('.outline-row[aria-label="Group"]').length === 7`,
        'two sides and five boards in the Outliner',
      );
      await fit();
      await park();
      await picture('bookshelf-boards', { viewOnly: true });

      await texture('Pine');
      await key('a', { ctrl: true });
      await key('b');
      await click([800, 150, 900]);
      await key('Escape');
      await key(' ');
      await fit();
      await park();
      await picture('bookshelf-wood');
    },
  },
  {
    // The 3D printing tutorial: a box 60 × 40 × 30 mm with round corners and 2 mm walls, exported as STL.
    name: 'print-box',
    async draw({ browser, click, hover, park, key, type, expect, zoomExtents, picture }) {
      await browser.evaluate(`(() => {
        const select = document.querySelector('#unit-select');
        select.value = 'mm';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await key('r');
      await click([0, 0, 0]);
      await hover([15, 10, 0]);
      await type('60,40');
      await key('Enter');
      await zoomExtents([0, 0, 0], [60, 40, 0]);
      await key('i');
      for (const [x, y] of [
        [0, 0],
        [60, 0],
        [60, 40],
        [0, 40],
      ]) {
        await click([x, y, 0]);
        await hover([x ? x - 3 : 3, y ? y - 3 : 3, 0]);
        await type('4');
        await key('Enter');
      }
      await key(' ');
      await park();
      await picture('print-box-corners', { viewOnly: true });

      await key('p');
      await click([30, 20, 0]);
      await hover([30, 20, 30]);
      await type('30');
      await key('Enter');
      await zoomExtents([0, 0, 0], [60, 40, 30]);
      await park();
      await picture('print-box-solid', { viewOnly: true });

      await key('f');
      await click([30, 20, 30]);
      await hover([25, 20, 30]);
      await type('2');
      await key('Enter');
      await key('p');
      await click([30, 20, 30]);
      await hover([30, 20, 20]);
      await type('28');
      await key('Enter');
      await key(' ');
      await park();
      await picture('print-box-hollow', { viewOnly: true });

      await catchSaves(browser);
      await menuItem(browser, 'Export…');
      await expect(
        `!!document.querySelector('dialog[open] input[value="stl"]:checked')`,
        'the Export dialog with STL chosen',
      );
      await picture('print-box-export');
      await browser.evaluate(`document.querySelector('dialog[open] button[type="submit"]').click()`);
      await expect(`!!window.__saved`, 'the STL file');
      const saved = await browser.evaluate(`window.__saved`);
      const size = stlSize(Buffer.from(saved.base64, 'base64'));
      console.log(`  ${saved.name}: ${size.map((value) => value.toFixed(2)).join(' × ')} mm`);
      if (!saved.name.endsWith('.stl') || size.some((value, axis) => Math.abs(value - [60, 40, 30][axis]) > 0.01))
        throw new Error(`The STL is ${saved.name}, ${size.join(' × ')}: not 60 × 40 × 30 mm`);
    },
  },
  {
    name: 'sweep',
    async draw({ click, hover, park, key, tool, enter, zoomExtents, counts, picture }) {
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
      await picture('sweep-before', { viewOnly: true });
      await tool('Sweep');
      await click([0, -60, height + 60]);
      await key(' ');
      await key('Escape');
      await park();
      await picture('sweep-after', { viewOnly: true });
    },
  },
  {
    // A box turned about the middle of its top, before the new direction is clicked.
    name: 'rotate',
    async draw({ box, click, hover, key, expect, picture }) {
      await box(1.6, 1.1, 0.7);
      await key('a', { ctrl: true });
      await key('q');
      await click([800, 550, 700]);
      await click([1600, 550, 700]);
      await hover([1493, 950, 700]);
      await expect(`document.querySelector('.vcb-value').textContent === '30.0°'`, 'an angle of 30°');
      // The whole window: the angle is in the measurements box.
      await picture('rotate');
    },
  },
  {
    name: 'scale',
    async draw({ box, hover, key, zoomExtents, picture }) {
      await box(2, 1.5, 1);
      await zoomExtents([0, 0, 0], [2000, 1500, 1000]);
      await key('a', { ctrl: true });
      await key('s');
      await hover([2000, 0, 1000]);
      await picture('scale-grips', { viewOnly: true });
    },
  },
  {
    // A loop being placed on a box, off the middle, before the second click.
    name: 'loop-cut',
    async draw({ box, click, hover, key, expect, zoomExtents, picture }) {
      await box(2, 1.5, 1);
      await zoomExtents([0, 0, 0], [2000, 1500, 1000]);
      await key('u');
      await hover([1000, 0, 1000]);
      await click([1000, 0, 1000]);
      await hover([500, 0, 1000]);
      await expect(`document.querySelector('.overlay-tooltip').textContent.startsWith('0.5')`, 'a distance of 0.5 m');
      await picture('loop-cut', { viewOnly: true });
    },
  },
  {
    // A room with walls, cut open from the front.
    name: 'section-plane',
    async draw({ click, hover, park, key, tool, enter, zoomExtents, counts, expect, picture }) {
      await key('r');
      await click([0, 0, 0]);
      await hover([900, 600, 0]);
      await enter('3,2');
      await key('f');
      await click([1500, 600, 0]);
      await hover([1500, 700, 0]);
      await enter('0.2');
      await counts(8, 2);
      await key('p');
      await click([100, 1000, 0]);
      await hover([100, 1000, 800]);
      await enter('1.2');
      await counts(24, 10);
      await zoomExtents([0, 0, 0], [3000, 2000, 1200]);
      await tool('Section Plane');
      await click([1500, 0, 600]);
      await enter('0.7');
      await expect(`!!document.querySelector('.outline-row[aria-label="Section 1"]')`, 'the section plane');
      await key(' ');
      await park();
      await picture('section-plane', { viewOnly: true });
    },
  },
];

const words = process.argv.slice(2);
const chosen = SCENES.filter((scene) => !words.length || words.some((word) => scene.name.includes(word)));
if (!chosen.length) throw new Error(`No scene named like that: ${SCENES.map((scene) => scene.name).join(', ')}`);

mkdirSync(OUT, { recursive: true });
mkdirSync(PUBLIC, { recursive: true });
const server = await serve();
try {
  for (const scene of chosen) {
    console.log(scene.name);
    const studio = await openStudio(server.url, scene.size ?? WINDOW);
    try {
      await scene.draw(studio);
      if (studio.errors.length) throw new Error(`The app reported errors:\n${studio.errors.join('\n')}`);
    } finally {
      await studio.close();
    }
  }
} finally {
  await server.close();
}
