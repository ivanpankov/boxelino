// The panel sheet's checks of `npm run check:a11y`: on a touch screen the dock is a sheet that a
// Panels button opens. A desktop page has none of it, so these turn on touch emulation, which makes
// the primary pointer coarse, and turn it off again at the end.
import { focusPageStart, press, settle, waitFor } from './a11y-cdp.mjs';
import { faintText } from './a11y-guide.mjs';

/** `axTree(browser)` is the page as assistive technology gets it. */
export async function sheetChecks({ browser, check, checkNames, axTree }) {
  const { evaluate, send } = browser;
  const dock = `document.querySelector('.dock')`;
  const toggle = `document.querySelector('.sheet-toggle')`;
  const focused = () =>
    evaluate(`(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        name: el.getAttribute('aria-label') ?? el.textContent,
        inDock: !!el.closest('.dock'),
        isToggle: el.classList.contains('sheet-toggle'),
        outline: s.outlineStyle,
        width: parseFloat(s.outlineWidth),
        visible: el.matches(':focus-visible'),
      };
    })()`);
  const landmarks = async () =>
    (await axTree(browser)).filter((n) => n.role?.value === 'complementary').map((n) => String(n.name?.value ?? ''));
  const tabToToggle = async () => {
    await focusPageStart(browser);
    for (let i = 0; i < 250; i++) {
      await press(browser, 'Tab');
      if ((await focused())?.isToggle) return true;
    }
    return false;
  };

  // ------------------------------------------------ a desktop pointer has no sheet
  check(
    'With a mouse there is no Panels button, and the panels are in the page as the side dock',
    (await evaluate(`getComputedStyle(${toggle}).display`)) === 'none' && !(await evaluate(`${dock}.inert`)),
  );
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await waitFor(browser, `matchMedia('(pointer: coarse)').matches && ${dock}.inert`, {
    required: true,
    what: 'the touch layout',
  });
  await settle(browser, 3);

  // ------------------------------------------------ closed
  check(
    'On a touch screen the sheet is closed at first: the dock is inert, so its panels are out of the tab order and the accessibility tree',
    !(await landmarks()).includes('Panels'),
    (await landmarks()).join(),
  );
  check('Tab reaches the Panels button', await tabToToggle());
  const state = await evaluate(
    `({ expanded: ${toggle}.getAttribute('aria-expanded'), controls: ${toggle}.getAttribute('aria-controls'), text: ${toggle}.textContent })`,
  );
  check(
    'It is named Panels, controls the dock and says it is collapsed',
    state.text === 'Panels' && state.controls === 'dock' && state.expanded === 'false',
    JSON.stringify(state),
  );
  const at = await focused();
  check(
    'It shows a focus outline when reached by Tab',
    !!at && at.visible && at.outline !== 'none' && at.width >= 2,
    JSON.stringify(at),
  );

  // ------------------------------------------------ open
  await press(browser, 'Enter');
  await settle(browser);
  check(
    'Enter opens the sheet: the button says it is expanded and the focus goes to its Close button',
    (await evaluate(`${toggle}.getAttribute('aria-expanded')`)) === 'true' &&
      (await focused())?.name === 'Close panels',
    JSON.stringify(await focused()),
  );
  check(
    'The panels are a landmark named "Panels" again',
    (await landmarks()).includes('Panels'),
    (await landmarks()).join(),
  );
  await checkNames(browser, 'The panel sheet');
  const close = await focused();
  check(
    'The Close button shows a focus outline',
    !!close && close.inDock && close.visible && close.outline !== 'none' && close.width >= 2,
    JSON.stringify(close),
  );
  await press(browser, 'Tab');
  check(
    'Tab goes on into the panels',
    !!(await focused())?.inDock && (await focused())?.name !== 'Close panels',
    JSON.stringify(await focused()),
  );
  const faint = await evaluate(faintText(`document.querySelector('.sheet-bar')`));
  check('The sheet bar has enough contrast', !faint.length, [...new Set(faint)].join('\n'));

  // ------------------------------------------------ close
  await press(browser, 'Escape');
  await settle(browser);
  const back = await focused();
  check(
    'Esc closes the sheet and returns the focus to the Panels button',
    (await evaluate(`${dock}.inert`)) &&
      !!back?.isToggle &&
      (await evaluate(`${toggle}.getAttribute('aria-expanded')`)) === 'false',
    JSON.stringify(back),
  );
  await press(browser, ' ');
  await settle(browser);
  check('Space on the button opens it again', !(await evaluate(`${dock}.inert`)));
  await press(browser, 'Enter'); // the focus is on Close
  await settle(browser);
  check(
    'Enter on Close closes it',
    (await evaluate(`${dock}.inert`)) && !!(await focused())?.isToggle,
    JSON.stringify(await focused()),
  );

  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await waitFor(browser, `!matchMedia('(pointer: coarse)').matches && !${dock}.inert`, {
    what: 'the desktop layout to come back',
  });
  check('With the touch emulation off the dock is the side dock again', !(await evaluate(`${dock}.inert`)));
}
