// What a script does with the app in a browser, with mouse and keys as a person does: the guide's
// pictures are drawn with these. An observer can watch each action, to show it as it happens.
import { fileURLToPath } from 'node:url';
import { Box3, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { runnerImport } from 'vite';
import { mouse, press, settle as settleFrames, waitFor } from './a11y-cdp.mjs';

const load = async (path) => (await runnerImport(fileURLToPath(new URL(path, import.meta.url)))).module;
// The app's own camera, to find where a point of the model is on the screen.
const { CameraController } = await load('../src/render/CameraController.ts');
const { glidePath } = await load('./pointer-motion.ts');

/**
 * What an observer is told, all of it optional and awaited, so that it can take its time:
 *
 * - `frame(at)`: the pointer is one frame further on its way. With this given the pointer glides,
 *   and goes to a toolbar button to click it; without it, it jumps.
 * - `press(at, held)`, `release(at, held)`: the button is about to go down, and has come up.
 * - `key(name, held)`: a key was pressed.
 * - `typed(text)`: a character was typed into the measurements box; `text` is the value so far.
 *
 * @typedef {{ x: number, y: number }} Point
 * @typedef {{ shift?: boolean, ctrl?: boolean }} Held
 * @typedef {object} Observer
 * @property {(at: Point) => unknown} [frame]
 * @property {(at: Point, held: Held) => unknown} [press]
 * @property {(at: Point, held: Held) => unknown} [release]
 * @property {(name: string, held: Held) => unknown} [key]
 * @property {(text: string) => unknown} [typed]
 */

/**
 * The actions on an app that is loaded and starts at the top left of the browser's page.
 *
 * `browser` sends DevTools commands and evaluates in the app's window. `settle` waits until what was
 * just done is drawn, and `until` for a condition in the app; both can be replaced by a script that
 * keeps its own time.
 *
 * @param {object} browser
 * @param {object} [options]
 * @param {Observer} [options.observer]
 * @param {() => Promise<unknown>} [options.settle]
 * @param {(expression: string, what: string) => Promise<unknown>} [options.until] rejects on a time-out
 */
export async function appActions(
  browser,
  {
    observer = {},
    settle = () => settleFrames(browser),
    until = (expression, what) => waitFor(browser, expression, { required: true, timeout: 15000, what }),
  } = {},
) {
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

  /** Waits for a condition, and on a time-out says what the app showed instead. */
  const expect = async (expression, what) => {
    try {
      await until(expression, what);
    } catch (error) {
      const shown = await browser.evaluate(
        `[document.querySelector('.statusbar')?.innerText, document.querySelector('.panel')?.innerText].join('\\n')`,
      );
      throw new Error(`${error.message}\n${shown}`, { cause: error });
    }
  };

  /** Where the pointer is, for a glide to start from. */
  let pointer = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
  const moveTo = async (to) => {
    const path = observer.frame ? glidePath(pointer, to).slice(1) : [to];
    for (const at of path) {
      await mouse(browser, at.x, at.y, { event: 'mouseMoved' });
      pointer = at;
      await observer.frame?.(at);
    }
  };
  const clickHere = async (held = {}) => {
    const { x, y } = pointer;
    const button = { button: 'left', clickCount: 1, modifiers: held.shift ? 8 : 0 };
    await observer.press?.(pointer, held);
    await mouse(browser, x, y, { event: 'mousePressed', extra: { ...button, buttons: 1 } });
    await mouse(browser, x, y, { event: 'mouseReleased', extra: button });
    await observer.release?.(pointer, held);
  };

  /** Three quick clicks at a point: with the Select tool, everything connected to what is there is selected. */
  const tripleClick = async (point) => {
    await hover(point);
    const { x, y } = pointer;
    for (const clickCount of [1, 2, 3]) {
      await mouse(browser, x, y, { event: 'mousePressed', extra: { button: 'left', buttons: 1, clickCount } });
      await mouse(browser, x, y, { event: 'mouseReleased', extra: { button: 'left', clickCount } });
    }
    await settle();
  };

  const hover = async (point) => {
    const at = onScreen(point);
    if (at.x < view.x || at.y < view.y || at.x > view.x + view.width || at.y > view.y + view.height)
      throw new Error(`The point ${point} is outside the 3D view`);
    await moveTo(at);
    await settle();
  };
  const click = async (point, { shift = false } = {}) => {
    await hover(point);
    await clickHere({ shift });
    await settle();
  };
  /** Takes the pointer to empty ground in the bottom left corner, so that nothing is under it. */
  const park = async () => {
    await moveTo({ x: view.x + 5, y: view.y + view.height - 5 });
    await settle();
  };
  const key = async (name, held = {}) => {
    await press(browser, name, held);
    await observer.key?.(name, held);
    await settle();
  };
  /** Types a value into the measurements box, without entering it. */
  const type = async (value) => {
    let typed = '';
    for (const character of value) {
      await press(browser, character);
      typed += character;
      await observer.typed?.(typed);
    }
    await expect(
      `document.querySelector('.vcb-value').textContent === ${JSON.stringify(value)}`,
      `"${value}" in the measurements box`,
    );
  };
  const enter = async (value) => {
    await type(value);
    await key('Enter');
  };
  /** Picks a tool in the toolbar by its name. */
  const tool = async (label) => {
    const button = `document.querySelector('.tool-button[aria-label="${label}"]')`;
    if (observer.frame) {
      // A pointer that is seen goes to the button, which may first need to be scrolled into view.
      await moveTo(
        await browser.evaluate(`(() => {
          const button = ${button};
          button.scrollIntoView({ block: 'nearest' });
          const r = button.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`),
      );
      await clickHere();
    } else await browser.evaluate(`${button}.click()`);
    await settle();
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
    view,
    hover,
    click,
    tripleClick,
    park,
    key,
    type,
    enter,
    tool,
    box,
    zoomExtents,
    counts,
    expect,
    groundAt,
    onScreen,
  };
}
