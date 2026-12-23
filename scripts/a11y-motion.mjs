// The reduced-motion checks of `npm run check:a11y`, with the operating system's setting changed.
import { focusPageStart, mouse, press, settle, steady, waitFor } from './a11y-cdp.mjs';

const CUBE_TURN = `document.querySelector('.vc-cube').style.transform`;

/** A place on screen where a corner cell of the view cube is on top. */
const CORNER = `(() => {
  for (const cell of document.querySelectorAll('.vc-corner')) {
    const r = cell.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (r.width > 4 && r.height > 4 && document.elementFromPoint(x, y) === cell) return { x, y, key: cell.dataset.key };
  }
  return null;
})()`;

/** Clicks a corner of the view cube and returns the cube's turn in each frame drawn for a while after. */
async function cornerFrames(browser) {
  const corner = await browser.evaluate(CORNER);
  await browser.evaluate(`(() => {
    const cube = document.querySelector('.vc-cube');
    window.__frames = [cube.style.transform];
    const watch = new MutationObserver(() => window.__frames.push(cube.style.transform));
    watch.observe(cube, { attributes: true, attributeFilter: ['style'] });
    window.__watch = watch;
  })()`);
  await mouse(browser, corner.x, corner.y);
  await steady(browser, CUBE_TURN);
  return browser.evaluate(`(() => { window.__watch.disconnect(); return [...new Set(window.__frames)].length; })()`);
}

/**
 * `setMedia(settings)` changes the setting and leaves the app open again. A browser that can change it with the
 * page open (`live`) is also checked on that; one that starts again with it is not.
 */
export async function motionChecks({ browser, check, setMedia, live }) {
  const { evaluate } = browser;
  const rejectStyle = async () => {
    await focusPageStart(browser);
    await press(browser, 'l');
    const canvas = await evaluate(
      `(() => { const r = document.querySelector('.viewport-canvas').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
    );
    await mouse(browser, canvas.x + canvas.width * 0.3, canvas.y + canvas.height * 0.85);
    for (const key of ['5', 'x']) await press(browser, key);
    const caret = await evaluate(`getComputedStyle(document.querySelector('.vcb-value'), '::after').animationName`);
    // The mark lasts 600 ms, which a busy machine can use up before the next call reaches the page: record
    // what it looks like the moment it is set.
    await evaluate(`(() => {
      const box = document.querySelector('.vcb');
      window.__marked = { rejected: false };
      const note = () => {
        if (!box.classList.contains('rejected')) return;
        const s = getComputedStyle(box);
        window.__marked = { rejected: true, animation: s.animationName, border: s.borderTopColor };
        watch.disconnect();
      };
      const watch = new MutationObserver(note);
      watch.observe(box, { attributes: true, attributeFilter: ['class'] });
      note();
    })()`);
    await press(browser, 'Enter');
    await waitFor(browser, `window.__marked.rejected`, { required: true, timeout: 2000, what: 'the rejected mark' });
    const marked = await evaluate(`window.__marked`);
    // The mark goes after the app's own 600 ms.
    await waitFor(browser, `!document.querySelector('.vcb').classList.contains('rejected')`, { timeout: 2000 });
    const later = await evaluate(`document.querySelector('.vcb').classList.contains('rejected')`);
    await press(browser, 'Escape');
    await press(browser, ' ');
    return { caret, ...marked, later };
  };

  await setMedia({ reducedMotion: 'reduce' });
  await settle(browser);
  const still = await cornerFrames(browser);
  check(
    'With reduced motion, a view cube corner click reaches its view with no frames between (Corner view with reduced motion)',
    still === 2,
    `${still} different views drawn, the old one included`,
  );
  const reduced = await rejectStyle();
  const danger = await evaluate(
    `(() => { const probe = document.createElement('i'); probe.style.color = 'var(--danger)'; document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; })()`,
  );
  check(
    'With reduced motion, a rejected value is marked still in the danger colour and the caret does not blink',
    reduced.rejected &&
      reduced.animation === 'none' &&
      reduced.border === danger &&
      reduced.caret === 'none' &&
      !reduced.later,
    JSON.stringify({ ...reduced, danger }),
  );

  // The setting changes while Boxelino is open.
  await setMedia({ reducedMotion: 'no-preference' });
  await settle(browser);
  await evaluate(`document.querySelector('.vc-home').click()`);
  await steady(browser, CUBE_TURN);
  const moving = await cornerFrames(browser);
  check(
    `Once it is turned off, the next view cube click animates again${live ? ' (Setting changes while open)' : ''}`,
    moving > 3,
    `${moving} different views drawn`,
  );
  const shaken = await rejectStyle();
  check(
    'Without it, a rejected value shakes and the caret blinks',
    shaken.animation === 'reject' && shaken.caret === 'blink',
    JSON.stringify(shaken),
  );
}
