// The number keypad's checks of `npm run check:a11y`: names, roles, keyboard operation, focus return and
// contrast of the keypad that opens above the measurements box. A mouse click does not open it, so
// these open it from the keyboard, as a person without a touch screen would.
import { focusPageStart, press, settle, waitFor } from './a11y-cdp.mjs';
import { faintText } from './a11y-guide.mjs';

/** `axTree(browser)` is the page as assistive technology gets it. */
export async function keypadChecks({ browser, check, checkNames, axTree }) {
  const { evaluate } = browser;
  const pad = `document.querySelector('.keypad')`;
  const box = `document.querySelector('.vcb')`;
  const isOpen = () => evaluate(`!${pad}.hidden`);
  const focused = () =>
    evaluate(`(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        name: el.getAttribute('aria-label') ?? el.textContent,
        inPad: !!el.closest('.keypad'),
        isBox: el.classList.contains('vcb'),
        outline: s.outlineStyle,
        width: parseFloat(s.outlineWidth),
        visible: el.matches(':focus-visible'),
        tag: el.tagName,
      };
    })()`);
  const tabToBox = async () => {
    await focusPageStart(browser);
    for (let i = 0; i < 250; i++) {
      await press(browser, 'Tab');
      if ((await focused())?.isBox) return true;
    }
    return false;
  };
  const typed = () => evaluate(`document.querySelector('.vcb-value').textContent`);

  // ------------------------------------------------ closed, and the box that opens it
  check('The keypad is closed until it is asked for, so it is out of the accessibility tree', !(await isOpen()));
  check('Tab reaches the measurements box', await tabToBox());
  const state = await evaluate(
    `({ role: ${box}.getAttribute('role'), popup: ${box}.getAttribute('aria-haspopup'), expanded: ${box}.getAttribute('aria-expanded') })`,
  );
  check(
    'The box is a button that has a popup and says it is collapsed',
    state.role === 'button' && state.popup === 'true' && state.expanded === 'false',
    JSON.stringify(state),
  );
  const at = await focused();
  check(
    'It shows a focus outline when reached by Tab',
    !!at && at.visible && at.outline !== 'none' && at.width >= 2,
    JSON.stringify(at),
  );

  // ------------------------------------------------ open from the keyboard
  await press(browser, 'Enter');
  await settle(browser);
  check('Enter on the box opens the keypad', await isOpen());
  check(
    'The box says it is expanded, and the focus is on the first key',
    (await evaluate(`${box}.getAttribute('aria-expanded')`)) === 'true' && (await focused())?.name === '7',
    JSON.stringify(await focused()),
  );
  const tree = await axTree(browser);
  const groups = tree.filter((n) => n.role?.value === 'group').map((n) => String(n.name?.value ?? ''));
  check('The keypad is a group named "Number keypad"', groups.includes('Number keypad'), groups.join());
  await checkNames(browser, 'The keypad');
  const names = await evaluate(
    `[...${pad}.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)`,
  );
  const wanted = [
    '0',
    '9',
    'Decimal point',
    'Comma',
    'Minus',
    'mm',
    'cm',
    'm',
    's',
    'x',
    'Divide',
    'Open bracket',
    'Close bracket',
    'Backspace',
    'Enter',
  ];
  check(
    'Its keys are named',
    wanted.every((n) => names.includes(n)),
    names.join(', '),
  );

  // ------------------------------------------------ typing with the keys
  await press(browser, 'Tab');
  check('Tab moves to the next key', (await focused())?.name === '8', JSON.stringify(await focused()));
  const key = await focused();
  check(
    'A key shows a focus outline',
    !!key && key.visible && key.outline !== 'none' && key.width >= 2 && key.tag === 'BUTTON',
    JSON.stringify(key),
  );
  // Back to the first key, then 2 . 4 by Enter and Space, as a keyboard presses buttons.
  const press_ = async (name) => {
    await evaluate(
      `[...${pad}.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === ${JSON.stringify(name)}).focus()`,
    );
    await press(browser, 'Enter');
    await settle(browser);
  };
  await press_('2');
  await press_('Decimal point');
  await press_('4');
  check('Enter on keys types into the measurements box', (await typed()) === '2.4', await typed());
  await press_('Backspace');
  check('Backspace takes a character off', (await typed()) === '2.', await typed());
  check('No text field takes the focus', (await focused())?.tag === 'BUTTON');

  // ------------------------------------------------ contrast
  const faint = await evaluate(faintText(pad));
  check('The keys have enough contrast', !faint.length, [...new Set(faint)].join('\n'));

  // ------------------------------------------------ closing
  await press(browser, 'Escape');
  await settle(browser);
  const back = await focused();
  check(
    'Esc closes the keypad and returns the focus to the box',
    !(await isOpen()) && !!back?.isBox && (await evaluate(`${box}.getAttribute('aria-expanded')`)) === 'false',
    JSON.stringify(back),
  );
  check('...and does not cancel what was typed', (await typed()) === '2.', await typed());
  await press(browser, ' ');
  await settle(browser);
  check('Space on the box opens it again', await isOpen());
  await evaluate(`document.querySelector('.tool-button').focus()`);
  await waitFor(browser, `${pad}.hidden`, { what: 'the keypad to close when the focus leaves it' });
  check('Moving the focus out of the keypad closes it', !(await isOpen()));
}
