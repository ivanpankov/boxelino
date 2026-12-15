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
  await browser.send('Page.navigate', { url });
  await waitFor(browser, `!!document.querySelector('.empty-hint:not([hidden])')`, {
    required: true,
    timeout: 15000,
    what: 'the empty app',
  });
  await settle(browser, 4);

  // The modifier bar is not shown for a mouse; once a finger has touched and lifted, it is. It comes
  // before the actions below, which read where the view is.
  const barShown = () =>
    browser.evaluate(
      `(() => { const b = document.querySelector('.modifierbar'); return !!b && !b.hidden && b.offsetHeight > 0; })()`,
    );
  const hiddenAtStart = !(await barShown());
  const first = await browser.evaluate(
    `(() => { const r = document.querySelector('.viewport-canvas').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
  );
  await browser.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: first[0], y: first[1], id: 0 }],
  });
  const shownDuringTouch = await barShown();
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitFor(browser, `!document.querySelector('.modifierbar').hidden`, {
    required: true,
    what: 'the modifier bar after a touch',
  });
  await settle(browser, 4);
  check(
    'the modifier bar is hidden for a mouse and shows once a finger has lifted, not while it is down',
    hiddenAtStart && !shownDuringTouch && (await barShown()),
    `hidden at start: ${hiddenAtStart}; shown while touching: ${shownDuringTouch}`,
  );
  // From here on a touch screen: the primary pointer is coarse, and the bar stays.
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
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
  // Not lower or higher: the corner would snap to an axis and make a flat rectangle.
  const c2 = [view.x + view.width * 0.65, view.y + view.height * 0.6];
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

  // ------------------------------------------------------------- the modifier bar

  /** The bar's button with this name (its label, or its accessible name for the icon buttons). */
  const barButton = (name) =>
    `[...document.querySelectorAll('.modifierbar button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === ${JSON.stringify(name)})`;
  const buttonCentre = (name) =>
    browser.evaluate(
      `(() => { const r = ${barButton(name)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    );
  const buttonState = (name) =>
    browser.evaluate(
      `(() => { const b = ${barButton(name)}; return b ? { pressed: b.getAttribute('aria-pressed'), disabled: b.disabled } : null; })()`,
    );
  /** A finger taps a button of the bar. */
  async function tapButton(name) {
    await waitFor(browser, `!${barButton(name)}.disabled`, { required: true, what: `${name} enabled` });
    const at = await buttonCentre(name);
    await touch('touchStart', [at]);
    await touch('touchEnd', []);
    await settle(browser);
  }
  const buttonNames = () =>
    browser.evaluate(
      `[...document.querySelectorAll('.modifierbar button')].filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label') ?? b.textContent)`,
    );

  // Start from an empty model: undo everything the steps above did.
  await key('Escape');
  while (!(await buttonState('Undo')).disabled) await tapButton('Undo');
  await counts(0, 0);
  check('the Undo button undoes step after step until nothing is left', true);

  // A fresh page, so that the view is the one these actions know, and two squares half a metre wide that do not touch,
  // drawn with the mouse: the bar is what is under test.
  await browser.send('Page.navigate', { url });
  await waitFor(browser, `!!document.querySelector('.empty-hint:not([hidden])')`, {
    required: true,
    timeout: 15000,
    what: 'the empty app again',
  });
  await settle(browser, 4);
  const { click, hover, enter, zoomExtents, onScreen } = await appActions(browser);
  await key('r');
  await click([0, 0, 0]);
  await hover([125, 125, 0]);
  await enter('0.5,0.5');
  await key('r');
  await click([1500, 0, 0]);
  await hover([1625, 125, 0]);
  await enter('0.5,0.5');
  await zoomExtents([0, 0, 0], [2000, 500, 0]);
  await settle(browser, 4);
  await counts(8, 2);
  /** A finger lands off a place, slides onto it and lifts: a tap there that aims first. */
  const tapAt = (to) => aimAndLift([to[0] + 20, to[1] + 12], to);
  const point = (x, y) => {
    const at = onScreen([x, y, 0]);
    return [at.x, at.y];
  };
  const [a, b] = [point(250, 250), point(1750, 250)];

  // Add: two faces that do not touch are both selected.
  await key(' ');
  const names = await buttonNames();
  check(
    'the bar offers Add, Toggle and Subtract with the Select tool, and the commands with every tool',
    ['Add', 'Toggle', 'Subtract', 'Undo', 'Redo', 'Finish', 'Cancel', 'Delete', 'Select All', 'Deselect'].every((n) =>
      names.includes(n),
    ),
    names.join(', '),
  );
  await tapButton('Add');
  check('tapping Add turns it on (aria-pressed)', (await buttonState('Add')).pressed === 'true');
  await tapAt(a);
  await tapAt(b);
  const two = await panelText();
  check(
    'with Add on, two faces that do not touch, tapped one after the other, are both selected',
    /2 faces/i.test(two),
    two.replace(/\s+/g, ' ').slice(0, 120),
  );
  await tapButton('Add');
  check('tapping Add again turns it off', (await buttonState('Add')).pressed === 'false');
  await tapAt(a);
  check(
    'with Add off, a tap replaces the selection',
    /Face\s+Area/.test(await panelText()), // a single face is named, two are counted
    (await panelText()).replace(/\s+/g, ' ').slice(0, 100),
  );

  // Select All and Deselect by button.
  const panelHas = (pattern) => waitFor(browser, `${pattern}.test(document.querySelector('.panel')?.innerText ?? '')`);
  await tapButton('Select All');
  check(
    'the Select All button selects everything',
    !!(await panelHas('/2 faces/')),
    (await panelText()).replace(/\s+/g, ' ').slice(0, 80),
  );
  await tapButton('Deselect');
  check(
    'the Deselect button clears the selection',
    !!(await panelHas('/Nothing selected/')),
    (await panelText()).replace(/\s+/g, ' ').slice(0, 80),
  );

  // Delete by button.
  await tapButton('Add');
  await tapAt(a);
  await tapAt(b);
  await tapButton('Add');
  await tapButton('Delete');
  await waitFor(browser, `/Faces\\s+0\\b/.test(document.querySelector('.panel').innerText)`, {
    required: true,
    what: 'both faces erased',
  });
  check('the Delete button erases the selection', true);
  await tapButton('Undo');
  await counts(8, 2);

  // Redo by button brings back an undone line.
  await key('l');
  const l1 = point(600, -300);
  const l2 = point(1200, -300);
  await aimAndLift([l1[0] - 20, l1[1] + 15], l1);
  await aimAndLift([l2[0] + 20, l2[1] + 15], l2);
  await key('Escape');
  await counts(9, 2);
  await tapButton('Undo');
  await counts(8, 2);
  await tapButton('Redo');
  await counts(9, 2);
  check('the Redo button brings back the undone line', true);
  await tapButton('Undo');
  await counts(8, 2);

  // Copy by button copies a moved face: select face A, then move it with Copy on.
  await key(' ');
  await tapAt(a);
  await key('m');
  const moveNames = await buttonNames();
  check(
    'the Move tool offers Copy, the three axis locks and Parallel',
    ['Copy', 'Red', 'Green', 'Blue', 'Parallel'].every((n) => moveNames.includes(n)),
    moveNames.join(', '),
  );
  await tapButton('Copy');
  check('tapping Copy turns it on', (await buttonState('Copy')).pressed === 'true');
  if (shots) {
    // The bar with the Move tool and Copy on, in both themes.
    for (const theme of ['light', 'dark']) {
      await browser.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-color-scheme', value: theme },
        ],
      });
      await settle(browser, 3);
      const r = await browser.evaluate(
        `(() => { const r = document.querySelector('.modifierbar').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
      );
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 2 } });
      writeFileSync(join(shots, `modifier-bar-${theme}.png`), Buffer.from(data, 'base64'));
    }
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-color-scheme', value: 'light' },
      ],
    });
    await settle(browser, 3);
  }
  await tapAt(a);
  await tapAt(point(1000, 250)); // 750 mm along: clear of both squares
  await tapButton('Deselect'); // the model's counts show with nothing selected
  await counts(12, 3);
  check('with Copy on, moving a face copies it (a third face, no face lost)', true);
  await key('l'); // another tool: what the bar held is let go
  await key('m');
  check('the bar lets go of Copy when the tool changes', (await buttonState('Copy')).pressed === 'false');

  // Lock while a finger aims: the aim goes on.
  await key('l');
  const s1 = point(600, 800);
  const s2 = point(1200, 800);
  await tapAt(s1);
  await slide([[s2[0] + 20, s2[1] + 15]], [s2], 4);
  const aimingBefore = (await loupe()).shown;
  const red = await buttonCentre('Red');
  await touch('touchStart', [s2, red]);
  await touch('touchMove', [s2, red]);
  await settle(browser);
  const aimingAfter = (await loupe()).shown;
  await touch('touchEnd', []);
  await settle(browser);
  await key('Escape');
  check(
    'tapping Lock with a second finger on the bar does not end the finger aiming',
    aimingBefore && aimingAfter,
    `loupe before ${aimingBefore}, after ${aimingAfter}`,
  );

  // ------------------------------------------------------------- the keypad

  const keypadOpen = () =>
    browser.evaluate(`!!document.querySelector('.keypad') && !document.querySelector('.keypad').hidden`);
  const keypadKeyCentre = (name) =>
    browser.evaluate(
      `(() => { const b = [...document.querySelectorAll('.keypad button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === ${JSON.stringify(name)}); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    );
  const tapKeypad = async (name) => {
    const at = await keypadKeyCentre(name);
    await touch('touchStart', [at]);
    await touch('touchEnd', []);
    await settle(browser);
  };
  const vcbCentre = () =>
    browser.evaluate(
      `(() => { const r = document.querySelector('.vcb').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    );
  const tapBox = async () => {
    const at = await vcbCentre();
    await touch('touchStart', [at]);
    await touch('touchEnd', []);
    await settle(browser);
  };
  const vcbText = () => browser.evaluate(`document.querySelector('.vcb-value').textContent`);

  // A push of face A: lift on it, then the height is typed on the keypad.
  await key('p');
  await tapAt(a);
  check('the keypad is closed until the box is tapped', !(await keypadOpen()));
  await tapBox();
  check('a touch on the measurements box opens the keypad', await keypadOpen());
  if (shots) {
    for (const theme of ['light', 'dark']) {
      await browser.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-color-scheme', value: theme },
        ],
      });
      await settle(browser, 3);
      const r = await browser.evaluate(
        `(() => { const k = document.querySelector('.keypad').getBoundingClientRect(); const s = document.querySelector('.statusbar').getBoundingClientRect(); return { x: k.x - 10, y: k.y - 10, width: k.width + 20, height: s.bottom - k.y + 10 }; })()`,
      );
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 2 } });
      writeFileSync(join(shots, `keypad-${theme}.png`), Buffer.from(data, 'base64'));
    }
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-color-scheme', value: 'light' },
      ],
    });
    await settle(browser, 3);
  }
  const box = await browser.evaluate(
    `(() => { const k = document.querySelector('.keypad').getBoundingClientRect(); const v = document.querySelector('.vcb').getBoundingClientRect(); return { keypadBottom: k.bottom, boxTop: v.top, right: k.right, boxRight: v.right }; })()`,
  );
  check(
    'it sits above the box, at its right',
    box.keypadBottom <= box.boxTop && box.right <= box.boxRight + 1,
    JSON.stringify(box),
  );
  for (const name of ['2', 'Decimal point', '4']) await tapKeypad(name);
  check('the keys type into the measurements box', (await vcbText()) === '2.4', await vcbText());
  await tapKeypad('Backspace');
  await tapKeypad('4');
  check(
    'no text field has the focus, so no system keyboard comes up',
    await browser.evaluate(
      `!['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !document.activeElement?.isContentEditable`,
    ),
  );
  await tapKeypad('Enter');
  await settle(browser);
  check('the keypad stays open after Enter, for the next value', await keypadOpen());
  await tapButton('Select All');
  // Three squares of 0.25 m² (A, B and A's copy) make 0.75 m²; face A pushed 2.4 m adds a top of 0.25 and four sides of 0.5 × 2.4.
  const areaText = await panelText();
  check(
    'typing 2.4 and Enter on the keypad pushes the face 2.4 m (the total area is 5.8 m²)',
    /5\.800\s*m²/.test(areaText),
    areaText.replace(/\s+/g, ' ').slice(0, 100),
  );
  const outside = [view.x + view.width * 0.5, view.y + 80];
  await touch('touchStart', [outside]);
  await touch('touchEnd', []);
  await settle(browser);
  check('a tap anywhere else closes it', !(await keypadOpen()));
  await tapBox();
  await key('Escape');
  check('...and Esc closes it too', !(await keypadOpen()));

  // ------------------------------------------------ a long-press opens a menu in Select
  const menuSelector = '.context-menu:not([hidden])';
  const menuOpen = () => browser.evaluate(`!!document.querySelector('${menuSelector}')`);
  const itemCentre = (label) =>
    browser.evaluate(
      `(() => { const b = [...document.querySelectorAll('${menuSelector} .menu-item')].find((i) => i.textContent.includes(${JSON.stringify(label)})); if (!b) return null; const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`,
    );
  /** A finger rests where it lands, until the menu opens or it is clear that none will; it lifts afterwards. */
  async function longPress(at, { expectMenu }) {
    await touch('touchStart', [at]);
    if (expectMenu) await waitFor(browser, `!!document.querySelector('${menuSelector}')`);
    else await sleep(800); // holding still is the gesture itself: there is nothing to wait for
    const opened = await menuOpen();
    await liftAll();
    return opened;
  }
  const facesNow = async () => Number(/Faces\s+(\d+)/.exec(await panelText())?.[1] ?? NaN);

  await key('Escape');
  await tapButton('Deselect');
  await key(' ');
  const faceB = point(1750, 250);
  check('a long-press on a face opens the menu', await longPress(faceB, { expectMenu: true }));
  const menu = await browser.evaluate(
    `(() => { const m = document.querySelector('${menuSelector}'); return { role: m.getAttribute('role'), items: [...m.querySelectorAll('[role=menuitem]')].map((i) => i.textContent.replace(/\\s+/g, ' ').trim()), focus: m.contains(document.activeElement) }; })()`,
  );
  check(
    'it is a menu of Select connected, Group, Erase and Entity Info, with the focus in it',
    menu.role === 'menu' &&
      ['Select connected', 'Group', 'Erase', 'Entity Info'].every((n, i) => menu.items[i]?.startsWith(n)) &&
      menu.focus,
    JSON.stringify(menu),
  );
  if (shots) {
    for (const theme of ['light', 'dark']) {
      await browser.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-color-scheme', value: theme },
        ],
      });
      await settle(browser, 3);
      const r = await browser.evaluate(
        `(() => { const m = document.querySelector('${menuSelector}').getBoundingClientRect(); return { x: m.x - 60, y: m.y - 60, width: m.width + 120, height: m.height + 120 }; })()`,
      );
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 2 } });
      writeFileSync(join(shots, `context-menu-${theme}.png`), Buffer.from(data, 'base64'));
    }
    await browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-color-scheme', value: 'light' },
      ],
    });
    await settle(browser, 3);
  }
  const held = await panelText();
  check('the face under the finger is selected', /Face\s+Area/.test(held), held.replace(/\s+/g, ' ').slice(0, 100));
  // A tap elsewhere only closes it: it selects nothing and draws nothing.
  await touch('touchStart', [[view.x + 40, view.y + view.height - 60]]);
  await touch('touchEnd', []);
  await settle(browser);
  check(
    'a tap elsewhere closes the menu and leaves the selection as it was',
    !(await menuOpen()) && /Face\s+Area/.test(await panelText()),
  );
  check('...and a long-press on the same face opens it again', await longPress(faceB, { expectMenu: true }));
  const eraseAt = await itemCentre('Erase');
  await touch('touchStart', [eraseAt]);
  await touch('touchEnd', []);
  await settle(browser);
  check('tapping Erase closes the menu', !(await menuOpen()));
  await waitFor(browser, `/Nothing selected/.test(document.querySelector('.panel')?.innerText ?? '')`);
  check('...and erases the face', (await facesNow()) === 7, String(await facesNow()));

  await tap(2);
  await waitFor(browser, `/Faces\\s+8\\b/.test(document.querySelector('.panel')?.innerText ?? '')`);
  check(
    'a two-finger tap in Select undoes the erase and opens no menu',
    (await facesNow()) === 8 && !(await menuOpen()),
  );

  check(
    'a long-press on nothing opens no menu',
    !(await longPress([view.x + 40, view.y + view.height - 60], { expectMenu: false })),
  );

  await key('l');
  const vertexB = point(1500, 0);
  check(
    'a long-press on a vertex with the Line tool opens nothing',
    !(await longPress(vertexB, { expectMenu: false })),
  );
  await key('Escape');
  await key(' ');

  // -------------------------------------------------- a long-press selects no text
  await key('l'); // a tool without a menu: in Select the long-press would open one
  await slide([centre], [centre], 1);
  await sleep(800); // holding still is the gesture itself
  const text = await browser.evaluate(`getSelection()?.toString() ?? ''`);
  await liftAll();
  check('a long-press on the view selects no page text', text === '', JSON.stringify(text));

  // ------------------------------------------------ a pen
  await key('Escape'); // the long-press check above left a line started in the middle
  await tapButton('Deselect');
  await key('l');
  /** One pen event, as DevTools sends it: `type` is mouseMoved, mousePressed or mouseReleased. */
  const pen = (type, [x, y]) =>
    browser.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      pointerType: 'pen',
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mousePressed' ? 1 : 0,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    });
  const penClick = async (at) => {
    await pen('mouseMoved', at);
    await pen('mousePressed', at);
    await pen('mouseReleased', at);
    await settle(browser);
  };
  const penPressed = () => buttonState('Pen').then((s) => s?.pressed);
  const edgesNow = async () => Number(/Edges\s+(\d+)/.exec(await panelText())?.[1] ?? NaN);
  // Open ground at the left of the view, clear of the model.
  const ground = (fx, fy) => [view.x + view.width * fx, view.y + view.height * fy];

  const base = await edgesNow();
  check('pen mode is off until a pen is used', (await penPressed()) === 'false');
  await penClick(ground(0.12, 0.8));
  check('the first pen contact turns pen mode on', (await penPressed()) === 'true', String(await penPressed()));
  await pen('mouseMoved', ground(0.3, 0.84));
  await penClick(ground(0.3, 0.84));
  await key('Escape');
  await waitFor(browser, `/Edges\\s+${base + 1}\\b/.test(document.querySelector('.panel')?.innerText ?? '')`);
  check('a hovering pen draws a line by click–move–click', (await edgesNow()) === base + 1, String(await edgesNow()));

  // Past the palm window, so that the finger is a finger and not the palm.
  const penUp = await browser.evaluate('performance.now()');
  await waitFor(browser, `performance.now() - ${penUp} > 700`);
  const turn0 = await cubeTurn();
  await slide([ground(0.5, 0.5)], [ground(0.6, 0.45)], 6);
  await liftAll();
  check('in pen mode a finger drag orbits the view', (await cubeTurn()) !== turn0);
  check('...and draws nothing', (await edgesNow()) === base + 1);

  // The palm beside a pen that is down is ignored.
  await pen('mouseMoved', ground(0.2, 0.7));
  await pen('mousePressed', ground(0.2, 0.7));
  const turn1 = await cubeTurn();
  await slide([ground(0.5, 0.5)], [ground(0.65, 0.4)], 6);
  await liftAll();
  await pen('mouseReleased', ground(0.2, 0.7));
  await key('Escape');
  check('a palm beside the pen while it is down moves nothing', (await cubeTurn()) === turn1);

  await tapButton('Pen');
  check('the Pen button turns it off', (await penPressed()) === 'false');
  const penUp2 = await browser.evaluate('performance.now()');
  await waitFor(browser, `performance.now() - ${penUp2} > 700`);
  await aimAndLift([ground(0.1, 0.6)[0] - 30, ground(0.1, 0.6)[1] - 20], ground(0.1, 0.6));
  await aimAndLift([ground(0.28, 0.62)[0] - 30, ground(0.28, 0.62)[1] - 20], ground(0.28, 0.62));
  await key('Escape');
  await waitFor(browser, `/Edges\\s+${base + 2}\\b/.test(document.querySelector('.panel')?.innerText ?? '')`);
  check(
    'with Pen off a finger draws again, and the pen does not turn it back on',
    (await edgesNow()) === base + 2 && (await penPressed()) === 'false',
  );
  await penClick(ground(0.4, 0.9));
  await key('Escape');
  check('a pen used after the person turned Pen off leaves it off', (await penPressed()) === 'false');

  // ------------------------------------------------ the touch screen layout
  const rect = (selector) =>
    browser.evaluate(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; })()`,
    );
  const media = (theme, motion = 'reduce') =>
    browser.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: motion },
        { name: 'prefers-color-scheme', value: theme },
      ],
    });
  const tapOn = async (selector) => {
    const r = await rect(selector);
    await touch('touchStart', [[r.x + r.width / 2, r.y + r.height / 2]]);
    await touch('touchEnd', []);
    await settle(browser);
  };
  const sheetState = () =>
    browser.evaluate(
      `(() => { const d = document.querySelector('.dock'); const b = document.querySelector('.sheet-toggle'); const f = document.activeElement; return { inert: d.inert, expanded: b.getAttribute('aria-expanded'), focus: f && (d.contains(f) || f === b) ? (f.getAttribute('aria-label') ?? f.textContent) : null, inDock: d.contains(f), onToggle: f === b }; })()`,
    );
  const within = (a, b) => Math.abs(a - b) <= 2;

  async function layout(label, size, upright) {
    await browser.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
    await settle(browser, 4);
    const [win, bar, mods, status, port, buttons] = [
      await browser.evaluate(`({ w: innerWidth, h: innerHeight })`),
      await rect('.toolbar'),
      await rect('.modifierbar'),
      await rect('.statusbar'),
      await rect('.viewport'),
      await browser.evaluate(
        `[...document.querySelectorAll('.tool-button')].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); })`,
      ),
    ];
    check(
      `${label}: the tools are a bar along the bottom, and the tool buttons are at least 44 px`,
      within(bar.bottom, win.h) && bar.width > bar.height * 4 && Math.min(...buttons) >= 44,
      JSON.stringify({ bar, smallest: Math.min(...buttons) }),
    );
    check(
      `${label}: from the top, the view, the measurements box and status bar, the modifier bar, then the tools`,
      port.bottom <= status.y + 1 && status.bottom <= mods.y + 1 && mods.bottom <= bar.y + 1,
      JSON.stringify({ port, status, mods, bar }),
    );
    check(
      `${label}: the tool bar says it runs along a row`,
      (await browser.evaluate(`document.querySelector('.toolbar').getAttribute('aria-orientation')`)) === 'horizontal',
    );
    const closed = await sheetState();
    const dock = await rect('.dock');
    check(
      `${label}: the panels wait off to the side, inert, with no resize handle`,
      closed.inert &&
        closed.expanded === 'false' &&
        (upright ? dock.y >= port.bottom - 1 : dock.x >= port.right - 1) &&
        (await browser.evaluate(`getComputedStyle(document.querySelector('.dock-resize')).display`)) === 'none',
      JSON.stringify({ closed, dock }),
    );
    await tapOn('.sheet-toggle');
    const open = await sheetState();
    const sheet = await rect('.dock');
    check(
      `${label}: the Panels button slides the panels over the view and the focus goes in`,
      !open.inert && open.expanded === 'true' && open.inDock && open.focus === 'Close panels',
      JSON.stringify(open),
    );
    check(
      upright
        ? `${label}: upright, the sheet comes up from the bottom of the view across its width`
        : `${label}: the sheet is at the right of the view, over it`,
      upright
        ? within(sheet.bottom, port.bottom) &&
            within(sheet.x, port.x) &&
            within(sheet.width, port.width) &&
            sheet.y > port.y
        : within(sheet.right, port.right) &&
            sheet.x > port.x &&
            within(sheet.y, port.y) &&
            within(sheet.bottom, port.bottom),
      JSON.stringify({ sheet, port }),
    );
    if (shots) {
      for (const theme of ['light', 'dark']) {
        await media(theme);
        await settle(browser, 3);
        const { data } = await browser.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(
          join(shots, `tablet-${upright ? 'portrait' : 'landscape'}-${theme}.png`),
          Buffer.from(data, 'base64'),
        );
      }
      await media('light');
      await settle(browser, 3);
    }
    await key('Escape');
    await settle(browser);
    const after = await sheetState();
    check(
      `${label}: Esc closes the sheet and the focus goes back to the Panels button`,
      after.inert && after.onToggle,
      JSON.stringify(after),
    );
    await tapOn('.sheet-toggle');
    await tapOn('.sheet-bar button');
    const shut = await sheetState();
    check(`${label}: its Close button closes it too`, shut.inert && shut.onToggle, JSON.stringify(shut));
  }
  await key('Escape');
  await layout('landscape', { width: 1280, height: 800 }, false);
  await layout('portrait', { width: 800, height: 1280 }, true);
  await media('light', 'no-preference');
  const slide_ = await browser.evaluate(`getComputedStyle(document.querySelector('.dock')).transitionDuration`);
  await media('light', 'reduce');
  const cut = await browser.evaluate(`getComputedStyle(document.querySelector('.dock')).transitionDuration`);
  check('the sheet slides, and under reduced motion it cuts', slide_ !== '0s' && cut === '0s', `${slide_} / ${cut}`);
  await browser.send('Emulation.clearDeviceMetricsOverride');

  check('the page raised no errors', browser.errors.length === 0, browser.errors.join(' | '));
} finally {
  await browser.close();
  await close();
}

console.log(failed ? `${failed} check${failed === 1 ? '' : 's'} failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
