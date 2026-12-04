// `npm run guide:screenshots`: draws the user guide's pictures into `guide/images/`, by working the
// built app in headless Chromium with mouse and keys, as a person does. Run `npm run build` first.
// The pictures are committed: look at them before committing. Set CHROME_PATH to use another Chromium.
//
//   npm run guide:screenshots              every picture
//   npm run guide:screenshots -- scale     only the scenes whose name has one of these words
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Plane, Raycaster, Vector2, Vector3, Box3 } from 'three';
import { runnerImport } from 'vite';
import { launch, mouse, press, serve, settle, waitFor } from './a11y-cdp.mjs';

const OUT = new URL('../guide/images/', import.meta.url);
/** Pixels in a picture per CSS pixel: sharp on dense screens without making large files. */
const PIXELS = 1.25;
/** Tall enough for the whole tool palette. */
const WHOLE_PALETTE = { width: 1200, height: 1040 };
/** A small window, so that what a picture shows stays readable in the width of a guide page. */
const WINDOW = { width: 1000, height: 720 };

// The app's own camera, to find where a point of the model is on the screen.
const { module } = await runnerImport(fileURLToPath(new URL('../src/render/CameraController.ts', import.meta.url)));
const { CameraController } = module;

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

  /** Waits for a condition, and on a time-out says what the app showed instead. */
  const expect = async (expression, what) => {
    try {
      await waitFor(browser, expression, { required: true, timeout: 15000, what });
    } catch (error) {
      const shown = await browser.evaluate(
        `[document.querySelector('.statusbar')?.innerText, document.querySelector('.panel')?.innerText].join('\\n')`,
      );
      throw new Error(`${error.message}\n${shown}`);
    }
  };
  await expect(`!!document.querySelector('.empty-hint:not([hidden])')`, 'the empty app');
  await browser.evaluate(`document.fonts.ready.then(() => true)`);
  await settle(browser, 4);

  const view = await browser.evaluate(`(() => {
    const r = document.querySelector('.viewport-canvas').getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);
  const camera = new CameraController();
  camera.setViewport(view.width, view.height);

  /** Where a point of the model (millimetres) is in the page. */
  const onScreen = ([x, y, z]) => {
    camera.camera.updateMatrixWorld();
    const p = new Vector3(x, y, z).project(camera.camera);
    return { x: view.x + ((p.x + 1) / 2) * view.width, y: view.y + ((1 - p.y) / 2) * view.height };
  };
  /** The point of the ground seen at a place in the view, given as shares of its width and height. */
  const groundAt = (fx, fy) => {
    camera.camera.updateMatrixWorld();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(fx * 2 - 1, 1 - fy * 2), camera.camera);
    return ray.ray.intersectPlane(new Plane(new Vector3(0, 0, 1)), new Vector3()).toArray();
  };

  const hover = async (point) => {
    const { x, y } = onScreen(point);
    if (x < view.x || y < view.y || x > view.x + view.width || y > view.y + view.height)
      throw new Error(`The point ${point} is outside the 3D view`);
    await mouse(browser, x, y, { event: 'mouseMoved' });
    await settle(browser);
  };
  const click = async (point, { shift = false } = {}) => {
    await hover(point);
    const { x, y } = onScreen(point);
    const held = { button: 'left', clickCount: 1, modifiers: shift ? 8 : 0 };
    await mouse(browser, x, y, { event: 'mousePressed', extra: { ...held, buttons: 1 } });
    await mouse(browser, x, y, { event: 'mouseReleased', extra: held });
    await settle(browser);
  };
  /** Takes the pointer to empty ground in the bottom left corner, so that nothing is under it. */
  const park = async () => {
    await mouse(browser, view.x + 5, view.y + view.height - 5, { event: 'mouseMoved' });
    await settle(browser);
  };
  const key = async (name, held) => {
    await press(browser, name, held);
    await settle(browser);
  };
  /** Types a value into the measurements box, without entering it. */
  const type = async (value) => {
    for (const character of value) await press(browser, character);
    await expect(
      `document.querySelector('.vcb-value').textContent === ${JSON.stringify(value)}`,
      `"${value}" in the measurements box`,
    );
  };
  const enter = async (value) => {
    await type(value);
    await key('Enter');
  };
  const tool = async (label) => {
    await browser.evaluate(`document.querySelector('.tool-button[aria-label="${label}"]').click()`);
    await settle(browser);
  };
  /** Shift+Z on a model that fills the box from `min` to `max`. */
  const zoomExtents = async (a, b) => {
    await key('Z', { shift: true });
    camera.zoomExtents(new Box3().setFromPoints([new Vector3(...a), new Vector3(...b)]), false);
  };
  /** Waits until Entity Info counts this many edges and faces: the steps so far did what they should. */
  const counts = (edges, faces) =>
    expect(
      `/Edges\\s+${edges}\\s+Faces\\s+${faces}\\b/.test(document.querySelector('.panel').innerText)`,
      `${edges} edges and ${faces} faces`,
    );

  /**
   * Writes `guide/images/<name>.png` once two shots in a row are alike. It shows the whole window, or
   * with `viewOnly` the 3D view.
   */
  const picture = async (name, { viewOnly = false } = {}) => {
    const clip = viewOnly ? view : { x: 0, y: 0, ...size };
    let last;
    for (let i = 0; i < 40; i++) {
      await settle(browser, 3);
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
      if (data === last) {
        writeFileSync(new URL(`${name}.png`, OUT), Buffer.from(data, 'base64'));
        console.log(`  ${name}.png`);
        return;
      }
      last = data;
    }
    throw new Error(`${name}: the picture never came to rest`);
  };

  /** Draws a rectangle on the ground from the origin and pulls it up. Sizes are typed, in metres. */
  const box = async (width, depth, height) => {
    const [w, d, h] = [width, depth, height].map((metres) => metres * 1000);
    await key('r');
    await click([0, 0, 0]);
    // The pointer only shows which way the typed sizes go.
    await hover([w / 4, d / 4, 0]);
    await enter(`${width},${depth}`);
    await key('p');
    await click([w / 2, d / 2, 0]);
    await hover([w / 2, d / 2, h]);
    await enter(`${height}`);
    await counts(12, 6);
  };

  return {
    ...{ hover, click, park, key, type, enter, tool, box, zoomExtents, counts, expect, groundAt, picture },
    errors: browser.errors,
    close: browser.close,
  };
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
    name: 'follow-me',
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
      await picture('follow-me-before', { viewOnly: true });
      await tool('Follow Me');
      await click([0, -60, height + 60]);
      await key(' ');
      await key('Escape');
      await park();
      await picture('follow-me-after', { viewOnly: true });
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
