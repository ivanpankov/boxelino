// `npm run check:touch`: works the built app in headless Chromium with fingers (DevTools touch
// emulation) and checks drawing by aim-and-lift and the camera gestures. Run `npm run build` first.
// Set CHROME_PATH to use another Chromium. With `-- --shots <folder>`, it saves pictures of the loupe
// there, in the light and dark themes.
//
// What is under a place on the screen is read as a person reads it: a finger aims there with the Line
// tool, and the snap tooltip names what is there ("On Face", "Endpoint"…) or nothing on empty ground;
// the finger then slides off the 3D view and lifts, which clicks nothing. The view cube's turn shows the
// camera's orientation.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, serve, settle, sleep, waitFor } from './a11y-cdp.mjs';
import { appActions } from './app-actions.mjs';

const shotsAt = process.argv.indexOf('--shots');
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });

const SIZE = { width: 1200, height: 900 };
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
};

const { url, close } = await serve();
const browser = await launch(SIZE);
try {
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await browser.send('Page.navigate', { url });
  await waitFor(browser, `!!document.querySelector('.empty-hint:not([hidden])')`, {
    required: true,
    timeout: 15000,
    what: 'the empty app',
  });
  await settle(browser, 4);
  const { view, key, counts } = await appActions(browser);

  // ------------------------------------------------------------------ fingers

  const points = (list) => list.map(([x, y], i) => ({ x, y, id: i }));
  const touch = (type, list) => browser.send('Input.dispatchTouchEvent', { type, touchPoints: points(list) });
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  /** Fingers that start at `from` and slide to `to` (one point each), in steps; they stay down. */
  async function slide(from, to, steps = 8) {
    await touch('touchStart', from);
    for (let i = 1; i <= steps; i++)
      await touch(
        'touchMove',
        from.map((f, k) => lerp(f, to[k], i / steps)),
      );
    await settle(browser);
  }
  const liftAll = async () => {
    await touch('touchEnd', []);
    await settle(browser);
  };
  /** One finger lands at `from`, slides to `to` and lifts there: a click at `to`. */
  const aimAndLift = async (from, to) => {
    await slide([from], [to]);
    await liftAll();
  };
  /** A quick tap with this many fingers. */
  async function tap(fingers) {
    const list = Array.from({ length: fingers }, (_, i) => [view.x + 200 + i * 70, view.y + 150]);
    await touch('touchStart', list);
    await touch('touchEnd', []);
    await settle(browser);
  }
  /** Two fingers around a centre, `spread` px either side, turned `deg` degrees. */
  const pair = ([cx, cy], spread, deg = 0) => {
    const a = (deg * Math.PI) / 180;
    const ox = Math.cos(a) * spread;
    const oy = Math.sin(a) * spread;
    return [
      [cx - ox, cy - oy],
      [cx + ox, cy + oy],
    ];
  };
  const centre = [view.x + view.width / 2, view.y + view.height / 2];
  /** Off the 3D view, to the left: a finger lifted there clicks nothing. */
  const offView = (y) => [view.x - 30, y];

  /** What the snap tooltip says with a finger aiming at a place, with the Line tool. Clicks nothing. */
  async function under(place) {
    await key('l');
    await slide([[place[0] + 12, place[1] + 12]], [place], 3);
    const text = await browser.evaluate(
      `(() => { const t = document.querySelector('.overlay-tooltip'); return t && !t.hidden ? t.textContent : ''; })()`,
    );
    await touch('touchMove', [offView(place[1])]);
    await liftAll();
    await key('Escape');
    return text;
  }
  /** Whether the model is under a place on the screen. */
  const onModel = async (place) => (await under(place)) !== '';
  /** How far from the middle the model reaches in a direction, in px, found by halving. */
  async function reach(dir) {
    let lo = 0;
    let hi = Math.min(view.width, view.height) / 2 - 20;
    for (let i = 0; i < 6; i++) {
      const m = (lo + hi) / 2;
      if (await onModel([centre[0] + dir[0] * m, centre[1] + dir[1] * m])) lo = m;
      else hi = m;
    }
    return lo;
  }
  const cubeTurn = () => browser.evaluate(`document.querySelector('.vc-cube').style.transform`);
  /**
   * The screen angle of the model's red (X) axis, in degrees, from the view cube: the first two values
   * of its `matrix3d` are where that axis points on screen (x right, y down), so the angle grows as
   * the model turns clockwise on screen.
   */
  const redAxisAngle = async () => {
    const [x, y] = (await cubeTurn())
      .match(/-?[\d.e-]+/g)
      .slice(1, 3)
      .map(Number);
    return (Math.atan2(y, x) * 180) / Math.PI;
  };
  const entityTitle = () =>
    browser.evaluate(`document.querySelector('.panel h2, .panel h3, .panel .panel-title')?.textContent ?? ''`);
  const panelText = () => browser.evaluate(`document.querySelector('.panel')?.innerText ?? ''`);
  const nothingSelected = async () => /Nothing selected/.test(await panelText());

  // ------------------------------------------------------- draw by aim-and-lift

  // A rectangle in two touches: each finger lands off the corner, slides onto it and lifts.
  await key('r');
  const c1 = [view.x + view.width * 0.35, view.y + view.height * 0.55];
  const c2 = [view.x + view.width * 0.65, view.y + view.height * 0.75];
  await aimAndLift([c1[0] - 40, c1[1] - 30], c1);
  check(
    'one touch, slid and lifted, only places the first corner (it is not a press–drag–release)',
    /Edges\s+0\b/.test(await panelText()),
  );
  await aimAndLift([c2[0] - 40, c2[1] - 30], c2);
  await counts(4, 1);
  check('a rectangle is drawn by two aim-and-lifts', true);

  // ---------------------------------------------------------------- the loupe
  /** The loupe as the page has it: shown, where, and how much of it holds pixels of the view. */
  const loupe = () =>
    browser.evaluate(`(() => {
      const l = document.querySelector('.loupe');
      if (!l || l.hidden) return { shown: false };
      const r = l.getBoundingClientRect();
      const data = l.getContext('2d').getImageData(0, 0, l.width, l.height).data;
      let filled = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) filled++;
      return { shown: true, left: r.left, top: r.top, size: r.width, filled: filled / (data.length / 4) };
    })()`);
  // The rectangle's first corner is where that finger lifted: aim at it with the Line tool.
  for (const theme of ['light', 'dark']) {
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-color-scheme', value: theme },
      ],
    });
    await settle(browser, 3);
    await key('l');
    await slide([[c1[0] + 25, c1[1] + 20]], [c1], 4);
    const l = await loupe();
    const tip = await browser.evaluate(`document.querySelector('.overlay-tooltip')?.textContent`);
    const clear =
      l.shown &&
      (c1[0] < l.left - 30 || c1[0] > l.left + l.size + 30 || c1[1] < l.top - 30 || c1[1] > l.top + l.size + 30);
    check(
      `${theme}: while a finger aims at a corner, the loupe shows the view beside it, clear of the finger`,
      l.shown && l.filled > 0.9 && clear && tip === 'Endpoint',
      `${JSON.stringify(l)}, tooltip ${tip}`,
    );
    if (shots && l.shown) {
      const x = Math.max(0, Math.min(l.left, c1[0]) - 30);
      const y = Math.max(0, Math.min(l.top, c1[1]) - 30);
      const clip = {
        x,
        y,
        width: Math.max(l.left + l.size, c1[0]) + 30 - x,
        height: Math.max(l.top + l.size, c1[1]) + 30 - y,
        scale: 2,
      };
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip });
      writeFileSync(join(shots, `loupe-${theme}.png`), Buffer.from(data, 'base64'));
    }
    await touch('touchMove', [offView(c1[1])]);
    await liftAll();
    await key('Escape');
    check(`${theme}: the loupe goes when the finger lifts`, !(await loupe()).shown);
  }
  await browser.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-motion', value: 'reduce' },
      { name: 'prefers-color-scheme', value: 'light' },
    ],
  });
  await counts(4, 1);

  // Push/Pull in two touches: lift on the face to take it, then aim up and lift.
  await key('p');
  const mid = lerp(c1, c2, 0.5);
  await aimAndLift([mid[0] + 20, mid[1] + 20], mid);
  await aimAndLift(mid, [mid[0], mid[1] - 160]);
  await counts(12, 6);
  const undoTitle = await browser.evaluate(`document.querySelector('button[title^="Undo"]')?.title`);
  check(
    'the push by aim-and-lift is one undo step named Push/Pull',
    (undoTitle ?? '').startsWith('Undo Push/Pull'),
    undoTitle,
  );

  // Two- and three-finger taps.
  await tap(2);
  await counts(4, 1);
  check('a two-finger tap undoes the push', true);
  await tap(3);
  await counts(12, 6);
  check('a three-finger tap redoes it', true);

  // Frame the box, so that its middle is in the middle of the view.
  await key('Z', { shift: true });
  await settle(browser, 4);

  // --------------------------------------------- a pan between a line's clicks
  await key('l');
  const top1 = [centre[0] - 40, centre[1] - 10];
  await aimAndLift([top1[0] - 20, top1[1] + 20], top1);
  await slide(pair(centre, 120), pair([centre[0] + 60, centre[1]], 120));
  await liftAll();
  const top2 = [centre[0] + 100, centre[1] - 10];
  await aimAndLift([top2[0] + 20, top2[1] + 20], top2);
  await key('Escape');
  await counts(13, 6);
  check('after a two-finger pan between clicks, the next lift continues the line (one more edge)', true);
  await key('Z', { shift: true });
  await settle(browser, 4);

  // ------------------------------------------------------------ pinch and pan
  const dir = [Math.SQRT1_2, -Math.SQRT1_2];
  const edge = await reach(dir);
  const near = [centre[0] + dir[0] * edge * 0.85, centre[1] + dir[1] * edge * 0.85];
  const before = [await onModel(centre), await onModel(near)];
  check(
    'before the pinch, the box is under the middle and under a place near its edge',
    edge > 80 && before.every(Boolean),
    `reaches ${Math.round(edge)} px; ${before}`,
  );
  await slide(pair(centre, 240), pair(centre, 70), 10); // pinch in: zoom out about the middle
  await liftAll();
  const pinched = [await onModel(centre), await onModel(near)];
  check(
    'a pinch zooms out about its centre: the middle stays on the box, the place near its edge leaves it',
    pinched[0] && !pinched[1],
    String(pinched),
  );
  const right = [centre[0] + 260, centre[1]];
  await slide(pair(centre, 100), pair(right, 100), 10);
  await liftAll();
  const panned = [await onModel(centre), await onModel(right)];
  check(
    'a two-finger drag pans: the box leaves the middle and is under the fingers on the right',
    !panned[0] && panned[1],
    String(panned),
  );

  // ------------------------------------------------------ twist and the view cube
  await key('Z', { shift: true });
  await settle(browser, 4);
  let turn = await cubeTurn();
  const angle = await redAxisAngle();
  await slide(pair(centre, 120), pair(centre, 120, 40), 12); // 40° clockwise on screen
  await liftAll();
  let turned = await cubeTurn();
  const turnedBy = (await redAxisAngle()) - angle;
  check(
    'a clockwise two-finger twist turns the model clockwise on screen',
    turnedBy > 10 && turnedBy < 60,
    `the red axis turned ${turnedBy.toFixed(1)}°`,
  );

  turn = turned;
  await slide(pair(centre, 120), pair([centre[0] - 80, centre[1] + 40], 120), 8);
  await liftAll();
  check('a two-finger pan does not turn the view', (await cubeTurn()) === turn);

  // One finger on empty ground with the Line tool: the view does not move.
  await key('l');
  const edgesBefore = await panelText();
  const empty = [view.x + 60, view.y + view.height - 60];
  await slide([empty], [[empty[0] + 150, empty[1] - 60]]);
  check('one finger in the view with the Line tool does not turn the view', (await cubeTurn()) === turn);
  await touch('touchMove', [offView(empty[1])]);
  await liftAll();
  await key('Escape');
  check('...and draws nothing when lifted off the view', (await panelText()) === edgesBefore);

  // One finger on the view cube orbits; the Line tool gets nothing.
  const cube = await browser.evaluate(
    `(() => { const r = document.querySelector('.vc-scene').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
  );
  await key('l');
  await slide([cube], [[cube[0] - 60, cube[1] + 10]], 8);
  await liftAll();
  turned = await cubeTurn();
  check('a one-finger drag on the view cube orbits', turned !== turn);
  check('...and the Line tool receives nothing', (await panelText()) === edgesBefore);
  await key('Escape');

  // The Orbit tool orbits with one finger.
  await key('o');
  turn = await cubeTurn();
  await slide([centre], [[centre[0] + 120, centre[1]]], 8);
  await liftAll();
  check('with the Orbit tool, one finger orbits', (await cubeTurn()) !== turn);

  // ------------------------------------------------------- window select by finger
  await key('Z', { shift: true });
  await settle(browser, 4);
  await key(' ');
  // Below the scene tabs, which sit over the view's top left corner.
  const topLeft = [view.x + 15, view.y + 70];
  await slide([topLeft], [[view.x + view.width - 15, view.y + view.height - 15]], 12);
  await liftAll();
  const selected = await entityTitle();
  check('a window drawn by a finger selects', !(await nothingSelected()), selected);

  // A second finger during another window keeps the selection.
  // A small window over empty ground, which would select nothing if it were finished.
  const small = [topLeft[0] + 60, topLeft[1] + 40];
  await slide([topLeft], [small], 6);
  await touch('touchStart', [small, [view.x + 300, view.y + 300]]);
  await liftAll();
  check('a second finger during a window select keeps the old selection', (await entityTitle()) === selected);

  // -------------------------------------------------- a long-press selects no text
  await slide([centre], [centre], 1);
  await sleep(800); // holding still is the gesture itself
  const text = await browser.evaluate(`getSelection()?.toString() ?? ''`);
  await liftAll();
  check('a long-press on the view selects no page text', text === '', JSON.stringify(text));

  check('the page raised no errors', browser.errors.length === 0, browser.errors.join(' | '));
} finally {
  await browser.close();
  await close();
}

console.log(failed ? `${failed} check${failed === 1 ? '' : 's'} failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
