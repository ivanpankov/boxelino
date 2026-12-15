// The modifier bar's checks of `npm run check:a11y`: names, roles, states, keyboard operation, visible
// focus and contrast of the bar that touch and pen use. A mouse does not show it, so these start by
// turning it on from the View menu. With a mouse its Undo and Redo are left out (the view bar above has
// them); the touch emulation at the end brings them back.
import { focusPageStart, press, settle, waitFor } from './a11y-cdp.mjs';
import { faintText } from './a11y-guide.mjs';

const COMMANDS = ['Finish', 'Cancel', 'Delete', 'Select All', 'Deselect'];
const HISTORY = ['Undo', 'Redo'];

/** `menu(browser, item)` runs a menu item by its label; `axTree(browser)` is the page as assistive technology gets it. */
export async function modifierBarChecks({ browser, check, checkNames, axTree, menu }) {
  const { evaluate } = browser;
  const bar = `document.querySelector('.modifierbar')`;
  const button = (name) =>
    `[...${bar}.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === ${JSON.stringify(name)})`;
  const shown = () => evaluate(`!${bar}.hidden && ${bar}.offsetHeight > 0`);
  const names = () =>
    evaluate(
      `[...${bar}.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label') ?? b.textContent)`,
    );
  const pressed = (name) => evaluate(`${button(name)}?.getAttribute('aria-pressed') ?? null`);
  /** The focused control inside the bar, as the checks read it. */
  const focused = () =>
    evaluate(`(() => {
      const el = document.activeElement;
      if (!el || !el.closest('.modifierbar')) return null;
      const s = getComputedStyle(el);
      return {
        name: el.getAttribute('aria-label') ?? el.textContent,
        outline: s.outlineStyle,
        width: parseFloat(s.outlineWidth),
        visible: el.matches(':focus-visible'),
      };
    })()`);
  /** Presses Tab from the start of the page until the focus is on the named button of the bar. */
  const tabTo = async (name) => {
    await focusPageStart(browser);
    for (let i = 0; i < 250; i++) {
      await press(browser, 'Tab');
      if ((await focused())?.name === name) return true;
    }
    return false;
  };
  const toolName = () =>
    evaluate(`document.querySelector('.tool-button[aria-pressed="true"]')?.getAttribute('aria-label')`);
  /** Switches tools by key from the page, not from a button. */
  const useTool = async (key) => {
    await focusPageStart(browser);
    await press(browser, key);
    await settle(browser);
  };

  // ------------------------------------------------ shown on request
  const before = await axTree(browser);
  check(
    'The modifier bar is not shown for a mouse, and so is not in the accessibility tree',
    !(await shown()) && !before.some((n) => n.name?.value === 'Modifier bar'),
  );
  await menu(browser, 'Modifier Bar');
  await waitFor(browser, `!${bar}.hidden && ${bar}.offsetHeight > 0`, { required: true, what: 'the modifier bar' });
  await settle(browser);
  const tree = await axTree(browser);
  const toolbars = tree.filter((n) => n.role?.value === 'toolbar').map((n) => String(n.name?.value ?? ''));
  check(
    'View → Modifier Bar shows it as a toolbar named "Modifier bar"',
    toolbars.includes('Modifier bar'),
    toolbars.join(),
  );
  const groups = tree.filter((n) => n.role?.value === 'group').map((n) => String(n.name?.value ?? ''));
  const wantedGroups = ['Operation', 'Selection', 'Input'];
  check(
    'Its buttons are in named groups, without the History group of Undo and Redo',
    wantedGroups.every((g) => groups.includes(g)) && !groups.includes('History'),
    groups.join(),
  );
  await checkNames(browser, 'The modifier bar');

  // ------------------------------------------------ what it offers
  await useTool(' ');
  check('The Select tool is active', (await toolName()) === 'Select', String(await toolName()));
  let offered = await names();
  check(
    'With the Select tool it offers Add, Toggle and Subtract, then Finish, Cancel, Delete, Select All and Deselect',
    ['Add', 'Toggle', 'Subtract', ...COMMANDS].every((n) => offered.includes(n)),
    offered.join(', '),
  );
  check(
    'With a mouse it offers no Undo or Redo: the view bar above has them',
    HISTORY.every((n) => !offered.includes(n)),
    offered.join(', '),
  );
  check(
    'The selection modes say they are not pressed until they are, and the commands are plain buttons',
    (await Promise.all(['Add', 'Toggle', 'Subtract'].map(pressed))).every((p) => p === 'false') &&
      (await Promise.all(COMMANDS.map(pressed))).every((p) => p === null),
  );
  await useTool('m');
  offered = await names();
  check(
    'With the Move tool it offers Copy, the three axis locks, Parallel, Lock inference and Place freely',
    ['Copy', 'Red', 'Green', 'Blue', 'Parallel', 'Lock inference', 'Place freely'].every((n) => offered.includes(n)),
    offered.join(', '),
  );
  await useTool('l');
  offered = await names();
  check(
    'The Add toggle is gone with the Line tool, and the commands stay',
    !offered.includes('Add') && COMMANDS.every((n) => offered.includes(n)),
    offered.join(', '),
  );
  check(
    "The bar's Undo and Redo are out of the page's flow with a mouse, so out of the Tab order",
    (await evaluate(`${button('Undo')}.offsetParent === null && ${button('Redo')}.offsetParent === null`)) === true,
  );

  // ------------------------------------------------ the keyboard
  await useTool(' ');
  check('Tab reaches the Add button', await tabTo('Add'));
  const at = await focused();
  check(
    'A button of the bar shows a focus outline when reached by Tab',
    !!at && at.visible && at.outline !== 'none' && at.width >= 2,
    JSON.stringify(at),
  );
  await press(browser, 'Enter');
  await settle(browser);
  check(
    'Enter on Add turns it on, and the focus stays on it',
    (await pressed('Add')) === 'true' && (await focused())?.name === 'Add',
    `pressed ${await pressed('Add')}, focus ${JSON.stringify(await focused())}`,
  );
  await press(browser, 'Tab');
  await press(browser, ' ');
  await settle(browser);
  check(
    'Space on Toggle turns it on and Add off: one selection mode at a time',
    (await pressed('Toggle')) === 'true' && (await pressed('Add')) === 'false',
    `Add ${await pressed('Add')}, Toggle ${await pressed('Toggle')}`,
  );
  await press(browser, ' ');
  await settle(browser);
  check('Space on it again turns it off', (await pressed('Toggle')) === 'false');
  const tree2 = await axTree(browser);
  const state = (name) =>
    tree2
      .find((n) => n.role?.value === 'button' && n.name?.value === name)
      ?.properties?.find((p) => p.name === 'pressed')?.value.value;
  check(
    'Assistive technology gets the pressed state of the toggles',
    String(state('Add')) === 'false' && String(state('Toggle')) === 'false',
    `Add ${state('Add')}, Toggle ${state('Toggle')}`,
  );

  // A toggle is let go when the tool changes.
  await useTool('m');
  check('Tab reaches the Copy button', await tabTo('Copy'));
  await press(browser, 'Enter');
  await settle(browser);
  check('Enter on Copy turns it on', (await pressed('Copy')) === 'true');
  await useTool('l');
  await useTool('m');
  check('Copy is off again after another tool was used', (await pressed('Copy')) === 'false');

  // The Pen toggle is the person's, not the tool's: it stays through a tool change.
  check(
    'The Pen toggle is offered with every tool and is not pressed until it is turned on',
    (await pressed('Pen')) === 'false',
  );
  check('Tab reaches the Pen button', await tabTo('Pen'));
  await press(browser, 'Enter');
  await settle(browser);
  check(
    'Enter on Pen turns pen mode on, and the focus stays on it',
    (await pressed('Pen')) === 'true' && (await focused())?.name === 'Pen',
    `pressed ${await pressed('Pen')}, focus ${JSON.stringify(await focused())}`,
  );
  await useTool('l');
  check('Pen stays on when the tool changes', (await pressed('Pen')) === 'true');
  const tree3 = await axTree(browser);
  check(
    'Assistive technology gets the pressed state of Pen',
    String(
      tree3
        .find((n) => n.role?.value === 'button' && n.name?.value === 'Pen')
        ?.properties?.find((p) => p.name === 'pressed')?.value.value,
    ) === 'true',
  );
  await tabTo('Pen');
  await press(browser, ' ');
  await settle(browser);
  check('Space on Pen turns it off again', (await pressed('Pen')) === 'false');

  // ------------------------------------------------ contrast
  const faint = await evaluate(faintText(bar));
  check("The bar's text has enough contrast, pressed or not", !faint.length, [...new Set(faint)].join('\n'));
  await press(browser, 'Escape');
  await tabTo('Copy');
  await press(browser, 'Enter');
  await settle(browser);
  const faintPressed = await evaluate(faintText(bar));
  check('...with a toggle pressed', !faintPressed.length, [...new Set(faintPressed)].join('\n'));

  // ------------------------------------------------ a touch screen has them
  const historyShown = () =>
    evaluate(`(() => {
      const group = ${bar}.querySelector('.modbar-history');
      return !!group && group.offsetParent !== null;
    })()`);
  const historyOff = (await historyShown()) === false;
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await waitFor(browser, `matchMedia('(pointer: coarse)').matches && ${bar}.offsetHeight > 0`, {
    required: true,
    what: 'the touch layout',
  });
  await waitFor(browser, `!!${bar}.querySelector('.modbar-history')?.offsetParent`, {
    what: "the bar's Undo and Redo to appear",
  });
  await settle(browser, 3);
  offered = await names();
  check(
    'With a touch screen, switched on while the app is open, Undo and Redo appear on the bar',
    historyOff && HISTORY.every((n) => offered.includes(n)),
    `before: ${historyOff ? 'hidden' : 'shown'}; now: ${offered.join(', ')}`,
  );
  const touchTree = await axTree(browser);
  const touchGroups = touchTree.filter((n) => n.role?.value === 'group').map((n) => String(n.name?.value ?? ''));
  check('...in a group named "History"', touchGroups.includes('History'), touchGroups.join());
  await checkNames(browser, 'The modifier bar with a touch screen');
  const viewBarState = (name) => evaluate(`document.querySelector('.viewbar button[aria-label="${name}"]')?.disabled`);
  const barState = (name) => evaluate(`${button(name)}.disabled`);
  check(
    "They are disabled when the view bar's are, with nothing to undo or redo",
    (await barState('Undo')) === true &&
      (await barState('Redo')) === true &&
      (await viewBarState('Undo')) === true &&
      (await viewBarState('Redo')) === true,
    `bar ${await barState('Undo')}/${await barState('Redo')}, view bar ${await viewBarState('Undo')}/${await viewBarState('Redo')}`,
  );
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await waitFor(
    browser,
    `!matchMedia('(pointer: coarse)').matches && !${bar}.querySelector('.modbar-history').offsetParent`,
    {
      what: "the bar's Undo and Redo to go again",
    },
  );
  check('With the touch emulation off they are gone again', (await historyShown()) === false);

  // ------------------------------------------------ hiding it again
  await menu(browser, 'Modifier Bar');
  await settle(browser);
  check('View → Modifier Bar again hides it', !(await shown()));
}
