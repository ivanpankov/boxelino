// The Customize Toolbar checks of `npm run check:a11y`. They start with every tool shown.
import { focusPageStart, mouse, press, settle, waitFor } from './a11y-cdp.mjs';

/** The tool buttons in palette order, with "|" for a separator. */
const ALL =
  'Select, Line, Eraser, |, Rectangle, Circle, Polygon, Arc, |, Push/Pull, Move, Rotate, Align, Scale, Fillet, |, ' +
  'Offset, Follow Me, Tape Measure, Protractor, Section Plane, |, Dimension, Text, |, Paint Bucket, |, Orbit, Pan, Zoom';
const NAMES = ALL.split(', ').filter((name) => name !== '|');
/** The palette without these buttons, its separators as they are with every group still there. */
const without = (...gone) =>
  ALL.split(', ')
    .filter((name) => !gone.includes(name))
    .join(', ');
const KEY = 'boxelino.toolbarHidden';

/** `menu(browser, item)` runs a menu item by its label; `reload()` reloads, keeping what is stored. */
export async function toolbarChecks({ browser, check, checkNames, axTree, menu, reload }) {
  const { evaluate } = browser;
  const dialog = `document.querySelector('dialog')`;
  const labelOf = (name) =>
    `[...document.querySelectorAll('dialog label')].find((l) => l.textContent === ${JSON.stringify(name)})`;
  const buttonOf = (name) => `document.querySelector('.toolbar button[aria-label=${JSON.stringify(name)}]')`;

  /** What the palette shows, as `ALL` writes it. */
  const palette = () =>
    evaluate(
      `[...document.querySelector('.toolbar').children].filter((e) => e.getClientRects().length).map((e) => e.classList.contains('toolbar-sep') ? '|' : e.getAttribute('aria-label')).join(', ')`,
    );
  /** The buttons shown as active, whether or not they can be seen, as "name" or "name (hidden)". */
  const highlighted = () =>
    evaluate(
      `[...document.querySelectorAll('.toolbar button')].filter((b) => b.classList.contains('active')).map((b) => b.getAttribute('aria-label') + (b.getClientRects().length ? '' : ' (hidden)')).join()`,
    );
  const visiblyHighlighted = async () => (await highlighted()).replace(/^.* \(hidden\)$/, '');
  const status = () => evaluate(`document.querySelector('.status-text[role=status]').textContent`);
  const title = () => evaluate(`${dialog}?.querySelector('h2')?.textContent ?? ''`);
  const centre = (expression) =>
    evaluate(
      `(() => { const el = ${expression}; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.y }; })()`,
    );
  const click = async (expression) => {
    const { x, y } = await centre(expression);
    await mouse(browser, x, y);
  };
  const open = async () => {
    await menu(browser, 'Customize Toolbar…');
    await waitFor(browser, `${dialog}?.querySelector('h2')?.textContent === 'Customize Toolbar'`, {
      required: true,
      what: 'the Customize Toolbar dialog',
    });
  };
  const close = async () => {
    await evaluate(`[...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Close').click()`);
    await waitFor(browser, `!${dialog}`, { required: true, what: 'the dialog to close' });
  };
  /** Ticks or unticks tools in the open dialog. */
  const toggle = async (...names) => {
    for (const name of names) await evaluate(`${labelOf(name)}.querySelector('input').click()`);
    await settle(browser);
  };
  const reset = async () => {
    await evaluate(`[...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Reset').click()`);
    await settle(browser);
  };
  /** The dialog's boxes that are not ticked. */
  const unticked = () =>
    evaluate(
      `[...document.querySelectorAll('dialog label')].filter((l) => !l.querySelector('input').checked).map((l) => l.textContent).join(', ')`,
    );
  /** Sets the palette back to every tool shown, through the dialog. */
  const showAll = async () => {
    await open();
    await reset();
    await close();
  };

  // ------------------------------------------------ first start
  check(
    'On first start all 23 tool buttons are on the palette (First start)',
    (await palette()) === ALL,
    await palette(),
  );

  // ------------------------------------------------ what the dialog is
  await open();
  const shape = await evaluate(`(() => {
    const d = ${dialog};
    return {
      title: d.querySelector('h2').textContent,
      headings: [...d.querySelectorAll('h3')].map((h) => h.textContent).join(', '),
      rows: [...d.querySelectorAll('label')].map((l) => l.textContent).join(', '),
      icons: d.querySelectorAll('label svg').length,
      buttons: [...d.querySelectorAll('button')].map((b) => b.textContent).join(', '),
      top: d.scrollTop,
    };
  })()`);
  check(
    'The dialog lists every tool with its icon under the palette’s groups, with Reset and Close, from its top',
    shape.title === 'Customize Toolbar' &&
      shape.headings === 'Basic, Draw, Modify, Construction, Annotation, Materials, Camera' &&
      shape.rows === NAMES.join(', ') &&
      shape.icons === NAMES.length &&
      shape.buttons === 'Reset, Close' &&
      shape.top === 0,
    JSON.stringify(shape),
  );
  let tree = await axTree(browser);
  const boxes = tree.filter((n) => n.role?.value === 'checkbox' && NAMES.includes(n.name?.value));
  const state = (node, name) => String(node?.properties?.find((p) => p.name === name)?.value?.value);
  check(
    'Every checkbox is named after its tool',
    boxes.map((n) => n.name.value).join(', ') === NAMES.join(', '),
    boxes.map((n) => n.name.value).join(', '),
  );
  const select = boxes.find((n) => n.name.value === 'Select');
  await click(`${labelOf('Select')}`);
  check(
    'Select’s checkbox is reported checked and unavailable, and a click leaves it so (Select cannot be hidden)',
    state(select, 'checked') === 'true' &&
      state(select, 'disabled') === 'true' &&
      (await evaluate(`${labelOf('Select')}.querySelector('input').checked`)) &&
      (await palette()) === ALL,
    `checked=${state(select, 'checked')} disabled=${state(select, 'disabled')}`,
  );
  await checkNames(browser, 'In the Customize Toolbar dialog');

  // ------------------------------------------------ hide and show, by mouse
  const arcBefore = (await centre(buttonOf('Arc'))).top;
  const polygonBefore = (await centre(buttonOf('Polygon'))).top;
  await click(labelOf('Polygon'));
  const arcAfter = (await centre(buttonOf('Arc'))).top;
  check(
    'Unticking Polygon takes its button away at once, the dialog stays open and the Draw buttons close up (Hide a tool)',
    (await palette()) === without('Polygon') && (await title()) === 'Customize Toolbar' && arcAfter === polygonBefore,
    `${await palette()}\nArc ${arcBefore} → ${arcAfter}; Polygon was at ${polygonBefore}`,
  );
  await click(labelOf('Polygon'));
  check(
    'Ticking it again puts Polygon back between Circle and Arc (Show it again)',
    (await palette()) === ALL && (await centre(buttonOf('Arc'))).top === arcBefore,
    await palette(),
  );

  // ------------------------------------------------ reset
  await toggle('Line', 'Arc', 'Text', 'Zoom');
  const some = await palette();
  await click(`[...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Reset')`);
  check(
    'Reset ticks every box and puts all 23 buttons back (Reset)',
    some === without('Line', 'Arc', 'Text', 'Zoom') && (await unticked()) === '' && (await palette()) === ALL,
    `before: ${some}\nafter: ${await palette()}; unticked: "${await unticked()}"`,
  );

  // ------------------------------------------------ empty groups
  await toggle('Offset', 'Follow Me', 'Tape Measure', 'Protractor', 'Section Plane', 'Dimension', 'Text');
  let shown = await palette();
  check(
    'With the construction and annotation tools hidden, one separator stands between Fillet and Paint Bucket (Hide a whole group)',
    shown ===
      'Select, Line, Eraser, |, Rectangle, Circle, Polygon, Arc, |, Push/Pull, Move, Rotate, Align, Scale, Fillet, |, Paint Bucket, |, Orbit, Pan, Zoom',
    shown,
  );
  await reset();
  await toggle('Orbit', 'Pan', 'Zoom');
  shown = await palette();
  check(
    'With Orbit, Pan and Zoom hidden the palette ends with Paint Bucket and no separator (Last group hidden)',
    shown.endsWith('Text, |, Paint Bucket'),
    shown,
  );
  await reset();
  await toggle(...NAMES.slice(1));
  shown = await palette();
  check('With every other tool hidden only Select is left, with no separator', shown === 'Select', shown);
  await reset();
  await close();

  // ------------------------------------------------ right click
  await evaluate(
    `window.__contextMenus = []; window.addEventListener('contextmenu', (e) => window.__contextMenus.push(e.defaultPrevented))`,
  );
  const rightClick = async ({ x, y }) => {
    await mouse(browser, x, y, { event: 'mouseMoved' });
    await mouse(browser, x, y, { event: 'mousePressed', extra: { button: 'right', buttons: 2, clickCount: 1 } });
    await mouse(browser, x, y, { event: 'mouseReleased', extra: { button: 'right', clickCount: 1 } });
    await settle(browser);
  };
  const empty = await evaluate(`(() => {
    const bar = document.querySelector('.toolbar').getBoundingClientRect();
    const last = ${buttonOf('Zoom')}.getBoundingClientRect();
    const place = { x: bar.x + bar.width / 2, y: (last.bottom + bar.bottom) / 2 };
    return { ...place, room: bar.bottom - last.bottom, hit: document.elementFromPoint(place.x, place.y).className };
  })()`);
  for (const [where, place] of [
    ['a button', await centre(buttonOf('Rectangle'))],
    ['an empty part of the palette', empty],
  ]) {
    await evaluate(`window.__contextMenus = []`);
    await rightClick(place);
    const opened = await title();
    const dialogs = await evaluate(`document.querySelectorAll('dialog').length`);
    const menus = await evaluate(`window.__contextMenus.join()`);
    const active = await highlighted();
    check(
      `A right click on ${where} opens the dialog, activates no tool and cancels the browser menu (Right-click)`,
      opened === 'Customize Toolbar' && dialogs === 1 && menus === 'true' && active === 'Select',
      `dialog: "${opened}" (${dialogs}); default prevented: ${menus}; active: ${active}; empty part: ${JSON.stringify(empty)}`,
    );
    await close();
  }

  // ------------------------------------------------ keyboard
  await focusPageStart(browser);
  await press(browser, 'r');
  await open();
  const focused = () =>
    evaluate(
      `(() => { const el = document.activeElement; return !el?.closest('dialog') ? el.tagName : el.tagName === 'INPUT' ? el.closest('label').textContent : el.textContent; })()`,
    );
  const walked = [await focused()];
  await press(browser, ' ');
  const spaced = await palette();
  await press(browser, ' ');
  const spacedBack = await palette();
  for (let i = 0; i < 30 && walked.at(-1) !== 'Close'; i++) {
    await press(browser, 'Tab');
    walked.push(await focused());
  }
  check(
    'Tab moves through the checkboxes, Reset and Close, past Select’s',
    walked.join(', ') === [...NAMES.slice(1), 'Reset', 'Close'].join(', '),
    walked.join(', '),
  );
  await press(browser, 'Tab', { shift: true });
  await press(browser, 'Tab', { shift: true });
  await press(browser, ' ');
  const last = await palette();
  await press(browser, ' ');
  for (const key of ['l', 'q', 'e']) await press(browser, key);
  const during = await highlighted();
  await press(browser, 'Escape');
  await settle(browser);
  check(
    'Space unticks and ticks the focused box, Esc closes, and no key reaches the tools (Keyboard)',
    spaced === without('Line') &&
      spacedBack === ALL &&
      last === without('Zoom') &&
      during === 'Rectangle' &&
      (await highlighted()) === 'Rectangle' &&
      (await title()) === '',
    `after Space: ${spaced}\nafter Space on Zoom: ${last}\nactive in the dialog: ${during}; after: ${await highlighted()}`,
  );

  // ------------------------------------------------ hidden tools still work
  await focusPageStart(browser);
  await press(browser, 'q');
  await settle(browser);
  const rotate = await status();
  await press(browser, ' ');
  await open();
  await toggle('Rotate');
  await close();
  await focusPageStart(browser);
  await press(browser, 'q');
  await settle(browser);
  check(
    'Q activates the hidden Rotate tool: the status shows its instructions and no button is highlighted (Shortcut of a hidden tool)',
    (await status()) === rotate && (await visiblyHighlighted()) === '',
    `"${await status()}"; highlighted: "${await highlighted()}"`,
  );
  await press(browser, ' ');
  await showAll();

  const canvas = await evaluate(
    `(() => { const r = document.querySelector('.viewport-canvas').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
  );
  const at = (fx, fy) => ({ x: canvas.x + canvas.width * fx, y: canvas.y + canvas.height * fy });
  const length = async (fx) => {
    const place = at(fx, 0.9);
    await mouse(browser, place.x, place.y, { event: 'mouseMoved' });
    await settle(browser);
    return evaluate(`document.querySelector('.vcb-value').textContent`);
  };
  const canUndo = () => evaluate(`!document.querySelector('.viewbar button[aria-label="Undo"]').disabled`);
  const undoBefore = await canUndo();
  await focusPageStart(browser);
  await press(browser, 'l');
  const start = at(0.3, 0.85);
  await mouse(browser, start.x, start.y);
  const drawing = await status();
  await open();
  await toggle('Line');
  await close();
  const hiddenLine = { status: await status(), highlighted: await visiblyHighlighted() };
  const lengths = [await length(0.5), await length(0.7)];
  const end = at(0.7, 0.9);
  await mouse(browser, end.x, end.y);
  await settle(browser);
  const undoAfter = await canUndo();
  await open();
  await toggle('Line');
  await close();
  check(
    'Hiding the active Line leaves it drawing, and showing it again highlights its button (Hiding the active tool)',
    hiddenLine.status === drawing &&
      hiddenLine.highlighted === '' &&
      lengths[0] !== '' &&
      lengths[0] !== lengths[1] &&
      !undoBefore &&
      undoAfter &&
      (await highlighted()) === 'Line',
    `status kept: ${hiddenLine.status === drawing}; highlighted: "${hiddenLine.highlighted}"; lengths ${lengths.join(' → ')}; undo ${undoBefore} → ${undoAfter}; then: ${await highlighted()}`,
  );
  await press(browser, 'Escape');
  await press(browser, ' ');

  await focusPageStart(browser);
  await press(browser, 'a');
  await settle(browser);
  const arc = await status();
  await press(browser, ' ');
  await open();
  await toggle('Arc');
  await close();
  const item = await evaluate(`(() => {
    const draw = [...document.querySelectorAll('.menu')].find((m) => m.querySelector('.menu-title').textContent === 'Draw');
    const el = [...draw.querySelectorAll('.menu-item')].find((e) => e.querySelector('.menu-label').textContent === 'Arc');
    const found = el && { key: el.querySelector('.menu-shortcut').textContent, disabled: el.disabled };
    el?.click();
    return found;
  })()`);
  await settle(browser);
  check(
    'With Arc hidden, Draw → Arc is listed with its key and activates the tool (Menu of a hidden tool)',
    item?.key === 'A' && !item.disabled && (await status()) === arc && (await visiblyHighlighted()) === '',
    `${JSON.stringify(item)}; "${await status()}"; highlighted: "${await highlighted()}"`,
  );
  for (const entry of ['Keyboard Shortcuts', 'Keyboard Shortcuts…']) {
    await menu(browser, entry);
    await waitFor(browser, `!!${dialog}`);
    const listed = await evaluate(
      `[...(${dialog}?.querySelectorAll('*') ?? [])].some((e) => !e.children.length && e.textContent === 'Arc')`,
    );
    check(`With Arc hidden, ${entry} (from the menu) still lists it`, listed);
    await evaluate(`${dialog}?.dispatchEvent(new Event('cancel', { cancelable: true }))`);
    await waitFor(browser, `!${dialog}`);
  }
  await press(browser, ' ');
  await showAll();

  // ------------------------------------------------ remembered
  await open();
  await toggle('Offset', 'Follow Me');
  await close();
  // A hidden button is out of the Tab order and out of what assistive technology gets.
  await focusPageStart(browser);
  await evaluate(`${buttonOf('Select')}.focus()`);
  const stops = ['Select'];
  for (let i = 0; i < 30; i++) {
    await press(browser, 'Tab');
    const next = await evaluate(
      `document.activeElement.closest('.toolbar') && document.activeElement.getAttribute('aria-label')`,
    );
    if (!next) break;
    stops.push(next);
  }
  tree = await axTree(browser);
  const reported = tree.filter((n) => n.role?.value === 'button' && n.name?.value === 'Offset').length;
  check(
    'A hidden palette button is out of the Tab order and the accessibility tree',
    stops.join() === NAMES.filter((n) => n !== 'Offset' && n !== 'Follow Me').join() && reported === 0,
    `${stops.join(', ')}; buttons named Offset: ${reported}`,
  );
  await focusPageStart(browser);

  await reload();
  const reloaded = await palette();
  await open();
  const boxesAfter = await unticked();
  await close();
  check(
    'After a reload the palette is still without Offset and Follow Me (Reload)',
    reloaded === without('Offset', 'Follow Me') && boxesAfter === 'Offset, Follow Me',
    `${reloaded}\nunticked: ${boxesAfter}`,
  );

  await evaluate(`localStorage.setItem(${JSON.stringify(KEY)}, '["offset"')`);
  await reload();
  check(
    'With a remembered choice that cannot be read, every tool is shown (Damaged setting)',
    (await palette()) === ALL,
    await palette(),
  );
  await evaluate(`localStorage.removeItem(${JSON.stringify(KEY)})`);
}
