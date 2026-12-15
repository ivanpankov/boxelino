// The long-press menu's checks of `npm run check:a11y`: role, names, keyboard operation, visible focus,
// focus return and contrast of the menu a finger resting on the view opens in the Select tool. It is
// opened as a finger does, with touch events at the middle of the view, where the camera looks at the model.
import { focusPageStart, press, settle, waitFor } from './a11y-cdp.mjs';
import { faintText } from './a11y-guide.mjs';

/** `axTree(browser)` is the page as assistive technology gets it. */
export async function contextMenuChecks({ browser, check, checkNames, axTree }) {
  const { evaluate, send } = browser;
  const open = `!!document.querySelector('.context-menu:not([hidden])')`;
  const menu = `document.querySelector('.context-menu')`;
  const isOpen = () => evaluate(open);
  const focused = () =>
    evaluate(`(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        name: el.textContent.replace(/\\s+/g, ' ').trim(),
        inMenu: !!el.closest('.context-menu'),
        outline: s.outlineStyle,
        width: parseFloat(s.outlineWidth),
        visible: el.matches(':focus-visible'),
      };
    })()`);
  const items = () =>
    evaluate(
      `[...${menu}.querySelectorAll('[role=menuitem]')].map((i) => ({ name: i.querySelector('.menu-label').textContent, disabled: i.disabled }))`,
    );
  /** A finger rests in the middle of the view until the menu opens, then lifts. */
  const longPress = async () => {
    const at = await evaluate(
      `(() => { const r = document.querySelector('.viewport').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y, id: 0 }] });
    await waitFor(browser, open, { required: true, what: 'the menu a long-press opens' });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await settle(browser);
  };

  // ------------------------------------------------ closed
  await focusPageStart(browser);
  await press(browser, ' '); // the Select tool
  await settle(browser);
  const before = await axTree(browser);
  check(
    'The menu is closed until a long-press, so it is not in the accessibility tree',
    !(await isOpen()) && !before.some((n) => n.role?.value === 'menu' && n.name?.value === 'Selection'),
  );

  // ------------------------------------------------ open
  await longPress();
  check('A long-press on the model opens the menu', await isOpen());
  const tree = await axTree(browser);
  const found = tree.find((n) => n.role?.value === 'menu' && n.name?.value === 'Selection');
  check(
    'It is a menu named "Selection"',
    !!found,
    tree
      .filter((n) => n.role?.value === 'menu')
      .map((n) => n.name?.value)
      .join(),
  );
  await checkNames(browser, 'The long-press menu');
  const list = await items();
  check(
    'Its items are Select connected, Group, Erase and Entity Info',
    ['Select connected', 'Group', 'Erase', 'Entity Info'].every((n, i) => list[i]?.name === n),
    JSON.stringify(list),
  );
  const first = list.find((i) => !i.disabled);
  const at = await focused();
  check(
    'The focus moves to the first item that can be used',
    !!at && at.inMenu && at.name.startsWith(first.name),
    JSON.stringify(at),
  );
  check('It shows a focus outline', !!at && at.visible && at.outline !== 'none' && at.width >= 2, JSON.stringify(at));

  // ------------------------------------------------ the arrow keys
  const usable = list.filter((i) => !i.disabled).map((i) => i.name);
  await press(browser, 'ArrowDown');
  check(
    'Down moves to the next item that can be used',
    usable.length < 2 || (await focused())?.name.startsWith(usable[1]),
    JSON.stringify(await focused()),
  );
  await press(browser, 'End');
  check(
    'End goes to the last item',
    (await focused())?.name.startsWith('Entity Info'),
    JSON.stringify(await focused()),
  );
  await press(browser, 'ArrowDown');
  check('Down at the last item stays there', (await focused())?.name.startsWith('Entity Info'));
  await press(browser, 'Home');
  check('Home goes to the first item that can be used', (await focused())?.name.startsWith(first.name));
  await press(browser, 'ArrowUp');
  check('Up at the first item stays there', (await focused())?.name.startsWith(first.name));

  // ------------------------------------------------ contrast
  const faint = await evaluate(faintText(menu));
  check('The items have enough contrast', !faint.length, [...new Set(faint)].join('\n'));

  // ------------------------------------------------ closing
  await press(browser, 'Escape');
  await settle(browser);
  check(
    'Esc closes the menu and leaves the focus outside it',
    !(await isOpen()) && !(await focused())?.inMenu,
    JSON.stringify(await focused()),
  );
  await longPress();
  await press(browser, 'End');
  await press(browser, 'Enter');
  await settle(browser);
  check('Enter on an item runs it and closes the menu', !(await isOpen()));
  await longPress();
  await evaluate(`document.querySelector('.tool-button').focus()`);
  await waitFor(browser, `!(${open})`, { what: 'the menu to close when the focus leaves it' });
  check('Moving the focus out of the menu closes it', !(await isOpen()));
}
