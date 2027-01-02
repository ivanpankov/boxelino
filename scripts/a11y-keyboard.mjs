// The keyboard checks of `npm run check:a11y`: real key presses in the built app.
import {
  doubleClick,
  focusPageStart,
  mouse,
  press,
  settle,
  standInFilePicker,
  standInImagePicker,
  steady,
  waitFor,
} from './a11y-cdp.mjs';

/** What has the focus, as the checks read it. */
const AT = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return { tag: 'BODY', name: '', role: '', panel: '', cls: '' };
  return {
    tag: el.tagName,
    name: el.getAttribute('aria-label') || el.textContent.trim(),
    role: el.getAttribute('role') || '',
    panel: el.closest('.panel')?.querySelector('.panel-header').textContent || '',
    cls: el.className,
    expanded: el.getAttribute('aria-expanded'),
    selected: el.getAttribute('aria-selected'),
    outline: getComputedStyle(el).outlineStyle,
  };
})()`;

export async function keyboardChecks({ browser, check }) {
  const { evaluate } = browser;
  const at = () => evaluate(AT);
  const describe = (a) => `${a.role || a.tag} "${a.name}"`;

  /**
   * Presses Tab (Shift+Tab with `back`) until what has the focus passes `want`. A Tab that leaves the page for the
   * browser's own controls loses a headless Firefox the page's focus for good, so go back where it is nearer.
   */
  const tabTo = async (want, what, { back = false } = {}) => {
    for (let i = 0; i < 250; i++) {
      await press(browser, 'Tab', { shift: back });
      const a = await at();
      if (want(a)) return a;
    }
    throw new Error(`Tab never reached ${what}`);
  };
  const fromStart = () => focusPageStart(browser);

  /** The middle of the first element matching `selector`. */
  const middleOf = (selector, text) =>
    evaluate(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((e) => ${text === undefined} || (e.getAttribute('aria-label') ?? e.textContent) === ${JSON.stringify(text ?? '')});
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
  const clickOn = async (selector, text) => {
    const { x, y } = await middleOf(selector, text);
    await mouse(browser, x, y);
  };
  const canvas = await evaluate(`(() => { const r = document.querySelector('.viewport-canvas').getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const inView = (fx, fy) => ({ x: canvas.x + canvas.width * fx, y: canvas.y + canvas.height * fy });
  const activeTool = () =>
    evaluate(`document.querySelector('.tool-button[aria-pressed="true"]')?.getAttribute('aria-label')`);
  const tooltip = () =>
    evaluate(
      `(() => { const t = document.querySelector('.overlay-tooltip'); return t.hidden ? '' : t.textContent; })()`,
    );
  const cube = () => evaluate(`document.querySelector('.vc-cube').style.transform`);
  const picture = () => browser.screenshot();

  // ------------------------------------------------ the mouse leaves no focus
  await clickOn('.tool-button', 'Line');
  let a = await at();
  check(
    'A mouse click on a tool button leaves no focus or outline on it (Click a tool button)',
    a.tag === 'BODY',
    describe(a),
  );
  await clickOn('.outline-name');
  check(
    'A mouse click on an Outliner name leaves the focus on the page',
    (await at()).tag === 'BODY',
    describe(await at()),
  );
  await clickOn('.panel-button', 'Edges');
  check(
    'A mouse click on a panel button leaves the focus on the page',
    (await at()).tag === 'BODY',
    describe(await at()),
  );
  await clickOn('.panel-button', 'Edges');
  for (const [what, selector] of [
    ['the "In model" checkbox', '.panel-check input'],
    ['the Shadows checkbox', '.panel input[type=checkbox]:not(.panel-check input)'],
  ]) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
    await clickOn(selector);
    check(`A mouse click on ${what} leaves the focus on the page`, (await at()).tag === 'BODY', describe(await at()));
    await clickOn(selector);
  }
  // The browser shows the focus outline on a list to choose from even after a mouse press, so the
  // app tells a choice by mouse from one by keyboard by the keys pressed on the list.
  const unit = await middleOf('#unit-select');
  await mouse(browser, unit.x, unit.y);
  const pressed = await evaluate(`document.activeElement.id`);
  await evaluate(
    `(() => { const s = document.querySelector('#unit-select'); s.value = 'cm'; s.dispatchEvent(new Event('change')); })()`,
  );
  a = await at();
  check(
    'After choosing a unit with the mouse the keys are the shortcuts again',
    pressed === 'unit-select' && a.tag === 'BODY',
    `after the press: ${pressed}; after the choice: ${describe(a)}`,
  );
  await press(browser, 'Escape');
  await focusPageStart(browser);
  await tabTo((x) => x.tag === 'SELECT' && x.cls === 'bar-select' && x.panel === '', 'the unit list');
  const was = await evaluate(`document.activeElement.value`);
  await press(browser, 'm'); // typing a unit's first letter chooses it
  await settle(browser);
  const now = await evaluate(`document.activeElement?.value ?? ''`);
  a = await at();
  check(
    'After choosing a unit by keyboard the focus stays on the list',
    a.tag === 'SELECT' && now !== was,
    `${was} → ${now}; focus: ${describe(a)}`,
  );
  await focusPageStart(browser);

  // ------------------------------------------------ Tab shows the outline
  await fromStart();
  a = await tabTo((x) => x.tag === 'SELECT' && x.panel === 'Shadows', 'a panel field');
  check('Tab to a panel field shows the focus outline (Tab into a panel field)', a.outline === 'solid', a.outline);

  // ------------------------------------------------ menus
  await fromStart();
  await press(browser, 'Tab');
  const first = await at();
  await press(browser, 'ArrowRight');
  const second = await at();
  await press(browser, 'ArrowDown');
  const item = await at();
  await press(browser, 'ArrowDown');
  const next = await at();
  await press(browser, 'End');
  const last = await at();
  check(
    'The menu bar: Right changes menu, Down goes in and on, End goes to the last item',
    first.name === 'File' &&
      second.name === 'Edit' &&
      item.cls === 'menu-item' &&
      next.name !== item.name &&
      /Preferences/.test(last.name),
    [first, second, item, next, last].map(describe).join(' → '),
  );
  await press(browser, 'Escape');
  check('Escape closes the menu', (await at()).tag === 'BODY', describe(await at()));
  await press(browser, 'Tab', { shift: false });
  await fromStart();
  await press(browser, 'Tab');
  await press(browser, 'Tab');
  a = await at();
  check('The menu bar is one Tab stop', !/menu-(title|item)/.test(a.cls), describe(a));

  // The page's own window.open is stood in for: the checks must not reach the published site.
  await evaluate(
    `(() => { window.realOpen = window.open; window.askedToOpen = []; window.open = (...args) => (window.askedToOpen.push(args), null); })()`,
  );
  await evaluate(`document.querySelector('#menu-title-help').focus()`);
  await press(browser, 'ArrowDown');
  const guide = await at();
  await press(browser, 'Enter');
  const asked = await evaluate(`window.askedToOpen`);
  a = await at();
  await evaluate(`window.open = window.realOpen`);
  check(
    'Help → User Guide by keyboard: Enter asks for the guide in a new tab without an opener, and the keys are the shortcuts again',
    guide.role === 'menuitem' &&
      guide.name === 'User Guide' &&
      JSON.stringify(asked) === JSON.stringify([['https://boxelino.com/', '_blank', 'noopener']]) &&
      a.tag === 'BODY',
    `${describe(guide)}; asked: ${JSON.stringify(asked)}; focus after: ${describe(a)}`,
  );

  // ------------------------------------------------ Outliner: walk, open, select
  await fromStart();
  const root = await tabTo((x) => x.role === 'treeitem', 'the Outliner');
  await press(browser, 'ArrowDown');
  const house = await at();
  await press(browser, 'ArrowRight');
  const opened = await at();
  await press(browser, 'Enter');
  await settle(browser);
  const chosen = await at();
  check(
    'The Outliner: Down moves, Right opens a closed group, Enter selects it and the focus stays (Walk the Outliner)',
    root.name === 'Model' &&
      house.name !== 'Model' &&
      house.expanded === 'false' &&
      opened.expanded === 'true' &&
      chosen.name === house.name &&
      chosen.selected === 'true',
    [root, house, opened, chosen].map((x) => `${describe(x)} expanded=${x.expanded} selected=${x.selected}`).join('\n'),
  );
  await press(browser, 'ArrowRight');
  const child = await at();
  await press(browser, 'ArrowLeft');
  const back = await at();
  check(
    'Right steps into an open group and Left back out',
    child.name !== house.name && back.name === house.name,
    [child, back].map(describe).join(' → '),
  );
  const through = [];
  for (let i = 0; i < 8; i++) {
    await press(browser, 'Tab');
    const x = await at();
    through.push(x);
    if (x.panel !== 'Outliner') break;
  }
  const inside = through.filter((x) => x.panel === 'Outliner').map((x) => x.name);
  check(
    "Tab from a row goes through that row's buttons, then leaves the tree (A row's buttons)",
    inside.length === 5 && through.every((x) => x.role !== 'treeitem') && through.at(-1).panel === 'Materials',
    through.map((x) => `${x.panel}: ${describe(x)}`).join('\n'),
  );

  // ------------------------------------------------ arrows in the tree during a line
  await clickOn('.tool-button', 'Line');
  const start = inView(0.25, 0.8);
  await mouse(browser, start.x, start.y);
  const aside = inView(0.55, 0.9);
  await mouse(browser, aside.x, aside.y, { event: 'mouseMoved' });
  await settle(browser);
  await fromStart();
  await tabTo((x) => x.role === 'treeitem', 'the Outliner');
  await press(browser, 'ArrowRight');
  await settle(browser);
  const inTree = await tooltip();
  await fromStart();
  await press(browser, 'ArrowRight'); // the control: on the page the same key locks the red axis
  await settle(browser);
  const onPage = await tooltip();
  check(
    'Right in the Outliner during a line does not lock the axis (Arrows in the Outliner during a line)',
    !/Red Axis/.test(inTree) && /Red Axis/.test(onPage),
    `tooltip with focus in the tree: "${inTree}"; with focus on the page: "${onPage}"`,
  );
  await press(browser, 'ArrowRight');
  await press(browser, 'Escape');

  // ------------------------------------------------ Space on a button
  await clickOn('.tool-button', 'Line');
  const centre = inView(0.5, 0.5);
  for (let i = 0; i < 6; i++) await browser.wheel(centre.x, centre.y, 0, 200);
  await settle(browser);
  await fromStart();
  await tabTo((x) => x.cls === 'vc-zoom', 'Zoom Extents');
  const farOff = await picture();
  await press(browser, ' ');
  await settle(browser, 4);
  a = await at();
  const tool = await activeTool();
  check(
    'Space on the focused Zoom Extents button runs it and keeps the tool (Space on a focused button)',
    tool === 'Line' && a.cls === 'vc-zoom' && (await picture()) !== farOff,
    `tool: ${tool}; focus: ${describe(a)}`,
  );

  // ------------------------------------------------ a press on the view takes the keys back
  const spot = inView(0.5, 0.92);
  await mouse(browser, spot.x, spot.y);
  check('A press on the 3D view takes the focus off a control', (await at()).tag === 'BODY', describe(await at()));
  await press(browser, 'Escape');
  await press(browser, ' ');
  check('Space then selects the Select tool again', (await activeTool()) === 'Select', await activeTool());

  // ------------------------------------------------ Fillet, from the keyboard alone
  const readout = () =>
    evaluate(`({
      label: document.querySelector('.vcb-label')?.textContent ?? '',
      status: document.querySelector('.status-text')?.textContent ?? '',
    })`);
  await press(browser, 'i');
  await waitFor(
    browser,
    `document.querySelector('.tool-button[aria-pressed="true"]')?.getAttribute('aria-label') === 'Fillet'`,
    {
      timeout: 2000,
    },
  );
  let fillet = await readout();
  check(
    'The key I makes Fillet the active tool, and the measurements box is labelled Radius (Fillet by keyboard)',
    (await activeTool()) === 'Fillet' && fillet.label === 'Radius',
    `${await activeTool()}; ${fillet.label}`,
  );
  // With every edge selected and a radius of zero typed, the refusal is in the status line, which is announced.
  await press(browser, 'a', { ctrl: true });
  await press(browser, '0');
  await press(browser, 'Enter');
  await waitFor(browser, `document.querySelector('.status-text').textContent.includes('above zero')`, {
    timeout: 2000,
  });
  fillet = await readout();
  check(
    'A radius of zero is refused with its reason in the status line (Fillet by keyboard)',
    /above zero/.test(fillet.status),
    fillet.status,
  );
  // A radius typed with every edge selected rounds them or says why not in the status line; Ctrl+Z undoes a fillet.
  await press(browser, '1');
  await press(browser, 'Enter');
  await settle(browser);
  const outcome = (await readout()).status;
  check(
    'A radius typed with edges selected is applied or refused in words, never silently (Fillet by keyboard)',
    outcome.length > 0,
    outcome,
  );
  await press(browser, 'z', { ctrl: true });
  await press(browser, 'Escape');
  await press(browser, ' ');

  // ------------------------------------------------ Loop Cut, from the keyboard
  const statusSays = (text) =>
    waitFor(browser, `document.querySelector('.status-text').textContent.includes(${JSON.stringify(text)})`, {
      timeout: 2000,
    });
  const undoName = () => evaluate(`document.querySelector('.viewbar button[aria-label="Undo"]').title`);
  const type = async (text) => {
    for (const key of text) await press(browser, key);
    await press(browser, 'Enter');
  };
  await press(browser, 'u');
  await waitFor(
    browser,
    `document.querySelector('.tool-button[aria-pressed="true"]')?.getAttribute('aria-label') === 'Loop Cut'`,
    { timeout: 2000 },
  );
  let loopCut = await readout();
  check(
    'The key U makes Loop Cut the active tool, and the measurements box is labelled Cuts (Loop Cut by keyboard)',
    (await activeTool()) === 'Loop Cut' && loopCut.label === 'Cuts',
    `${await activeTool()}; ${loopCut.label}`,
  );
  await type('3');
  await statusSays('make 3 cuts');
  loopCut = await readout();
  check(
    'A number typed sets the number of cuts for the next click, and the status line says so (Loop Cut by keyboard)',
    /make 3 cuts/.test(loopCut.status),
    loopCut.status,
  );
  await press(browser, 'Escape');
  await press(browser, 'a', { ctrl: true });
  // A fraction is a length, never a number of cuts.
  await type('0.5');
  await statusSays('one edge');
  loopCut = await readout();
  check(
    'With everything selected, a typed distance is refused in the status line, which asks for one edge (Loop Cut by keyboard)',
    /Select one edge/.test(loopCut.status),
    loopCut.status,
  );
  // The mouse only draws a four-sided face on the ground and selects one of its edges. Its slanted sides
  // stay clear of the axis directions, which would lift a corner off the ground.
  await press(browser, ' ');
  await press(browser, 'Escape');
  await press(browser, 'l');
  const corners = [inView(0.15, 0.84), inView(0.4, 0.84), inView(0.35, 0.95), inView(0.2, 0.95)];
  for (const corner of [...corners, corners[0]]) {
    await mouse(browser, corner.x, corner.y, { event: 'mouseMoved' });
    await settle(browser);
    await mouse(browser, corner.x, corner.y);
    await settle(browser);
  }
  await press(browser, 'Escape');
  await press(browser, ' ');
  const side = inView(0.275, 0.84);
  await mouse(browser, side.x, side.y);
  await settle(browser);
  await press(browser, 'u');
  // With a fraction, so that it is a distance even with the pointer resting on the edge.
  await type('1000.5');
  await statusSays('shorter than the edge');
  loopCut = await readout();
  check(
    'A distance longer than the selected edge is refused with its reason in the status line (Loop Cut by keyboard)',
    /shorter than the edge/.test(loopCut.status),
    loopCut.status,
  );
  const before = await undoName();
  await type('0.3');
  await statusSays('Cut made');
  const made = await undoName();
  await press(browser, 'z', { ctrl: true });
  await waitFor(
    browser,
    `document.querySelector('.viewbar button[aria-label="Undo"]').title === ${JSON.stringify(before)}`,
    { timeout: 2000 },
  );
  check(
    'A distance typed with one edge selected cuts from it without the pointer, and Ctrl+Z takes the cut back (Loop Cut by keyboard)',
    /Loop Cut/.test(made) && !/Loop Cut/.test(await undoName()),
    `${before} → ${made} → ${await undoName()}`,
  );
  // The four lines of the face.
  for (let i = 0; i < 4; i++) await press(browser, 'z', { ctrl: true });
  await press(browser, ' ');

  // ------------------------------------------------ scene tabs
  await fromStart();
  const tab = await tabTo((x) => x.role === 'tab', 'the scene tabs');
  const view = await cube();
  await press(browser, 'ArrowRight');
  await settle(browser);
  const other = await at();
  const still = (await cube()) === view;
  await press(browser, 'Enter');
  await waitFor(browser, `document.querySelector('.vc-cube').style.transform !== ${JSON.stringify(view)}`, {
    timeout: 3000,
  });
  const shown = await at();
  check(
    'Scene tabs: Right moves without showing the scene, Enter shows it and the focus stays (Scene tabs do not switch on arrows)',
    tab.name !== other.name &&
      still &&
      (await cube()) !== view &&
      shown.name === other.name &&
      shown.selected === 'true',
    [tab, other, shown].map(describe).join(' → '),
  );

  // The buttons beside the tabs: Update and Rename are icons, reached in turn and used by key.
  await press(browser, 'Tab');
  const sceneAdd = await at();
  await press(browser, 'Tab');
  const sceneUpdate = await at();
  await press(browser, 'Tab');
  const sceneRename = await at();
  const looksFocused = sceneRename.outline !== 'none';
  await press(browser, 'Enter');
  await waitFor(browser, `!!document.querySelector('.scene-rename input')`, { timeout: 2000 });
  const sceneField = await at();
  const sceneName = await evaluate(`document.querySelector('.scene-rename input').value`);
  await evaluate(`document.querySelector('.scene-rename input').value = ${JSON.stringify(`${sceneName} (renamed)`)}`);
  await press(browser, 'Enter');
  await waitFor(browser, `!document.querySelector('.scene-rename input')`, { timeout: 2000 });
  const afterSceneRename = await at();
  const sceneRenamed = await evaluate(`document.querySelector('.scene-tab.active').textContent`);
  await press(browser, 'z', { ctrl: true });
  await settle(browser);
  check(
    'Scene buttons: Tab reaches Add, Update and Rename in turn (Update and Rename are icons named "Update scene" and "Rename scene" with a visible focus), Enter on Rename opens the name field, and Enter in it renames and returns the focus to Rename',
    sceneAdd.name === 'Add scene' &&
      sceneUpdate.name === 'Update scene' &&
      sceneRename.name === 'Rename scene' &&
      looksFocused &&
      sceneField.name === 'Scene name' &&
      sceneRenamed === `${sceneName} (renamed)` &&
      afterSceneRename.name === 'Rename scene' &&
      (await evaluate(`document.querySelector('.scene-tab.active').textContent`)) === sceneName,
    [sceneAdd, sceneUpdate, sceneRename, sceneField, afterSceneRename].map(describe).join(' → ') + ` / ${sceneRenamed}`,
  );

  // Enter on the current tab deselects it: the view stays, and the buttons for the current scene go away.
  await evaluate(`document.querySelector('.scene-tab.active').focus()`);
  // The view may still be on its way to the scene shown a moment ago.
  await steady(browser, `document.querySelector('.vc-cube').style.transform`);
  const viewBeforeDeselect = await cube();
  const activeTitle = await evaluate(`document.querySelector('.scene-tab.active').title`);
  await press(browser, 'Enter');
  await waitFor(browser, `!document.querySelector('.scene-tab.active')`, { timeout: 2000 });
  const afterDeselect = await at();
  check(
    'Scene tabs: Enter on the current tab deselects it, with the focus kept, the view unchanged and no Update or Rename button left',
    activeTitle.startsWith('Deselect the scene') &&
      afterDeselect.role === 'tab' &&
      afterDeselect.selected === 'false' &&
      (await cube()) === viewBeforeDeselect &&
      (await evaluate(`!document.querySelector('.scene-tabs [aria-label="Update scene"]')`)),
    `${activeTitle} → ${describe(afterDeselect)} selected=${afterDeselect.selected}; view ${(await cube()) === viewBeforeDeselect ? 'kept' : `changed: ${viewBeforeDeselect} → ${await cube()}`}; Update scene ${(await evaluate(`!document.querySelector('.scene-tabs [aria-label="Update scene"]')`)) ? 'gone' : 'still there'}`,
  );

  // ------------------------------------------------ materials
  await fromStart();
  const swatch = await tabTo((x) => x.role === 'option', 'the Materials list');
  await press(browser, 'ArrowRight');
  const beside = await at();
  await press(browser, 'Enter');
  await settle(browser);
  const current = await at();
  await press(browser, 'Enter');
  await settle(browser);
  await press(browser, 'Tab');
  const toggle = await at();
  await press(browser, 'Tab');
  const field = await at();
  check(
    'Materials: arrows move, Enter chooses, Enter again opens the properties, Tab passes Properties (expanded) and goes into them (Edit a material without a pointer)',
    beside.name !== swatch.name &&
      current.name === beside.name &&
      current.selected === 'true' &&
      toggle.name === 'Properties' &&
      toggle.expanded === 'true' &&
      field.tag === 'INPUT',
    [swatch, beside, current, toggle, field].map(describe).join(' → '),
  );
  await press(browser, 'Tab', { shift: true });
  await press(browser, 'Enter');
  await settle(browser);
  const closed = await at();
  const fieldsAfterClose = await evaluate(`document.querySelectorAll('.material-editor').length`);
  await press(browser, 'Enter');
  await settle(browser);
  const reopened = await at();
  const fieldsAfterOpen = await evaluate(`document.querySelectorAll('.material-editor').length`);
  check(
    'Materials: Enter on Properties hides the properties and Enter again shows them, the focus staying on the button (Show and hide)',
    closed.name === 'Properties' &&
      closed.expanded === 'false' &&
      fieldsAfterClose === 0 &&
      reopened.name === 'Properties' &&
      reopened.expanded === 'true' &&
      fieldsAfterOpen === 1,
    `${describe(closed)} expanded=${closed.expanded}, ${fieldsAfterClose} editors; ${describe(reopened)} expanded=${reopened.expanded}, ${fieldsAfterOpen} editors`,
  );

  // ------------------------------------------------ the texture library
  {
    await fromStart();
    const toggle = await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Textures', 'the texture library button');
    const closed = toggle.expanded;
    await press(browser, 'Enter');
    await waitFor(browser, `document.querySelectorAll('.texture-swatch').length > 0`, { timeout: 3000 });
    const opened = await at();
    // The four buttons of the section come first, in the order the section shows them.
    const buttons = [];
    for (let n = 0; n < 4; n++) buttons.push((await tabTo((x) => x.tag === 'BUTTON', 'a button of the section')).name);
    const group = await tabTo((x) => x.tag === 'SELECT' && x.panel === 'Materials', 'the texture group list');
    const first = await tabTo((x) => x.role === 'option' && x.cls.includes('texture-swatch'), 'the textures');
    const stops = await evaluate(`document.querySelectorAll('.texture-swatch[tabindex="0"]').length`);
    await press(browser, 'ArrowRight');
    const next = await at();
    await press(browser, 'End');
    const last = await at();
    await press(browser, 'Home');
    const home = await at();
    await press(browser, 'Enter');
    await settle(browser);
    const chosen = await at();
    const wanted = await evaluate(`document.querySelectorAll('.texture-swatch').length`);
    check(
      'Textures: a button opens the section, Tab visits Get Textures…, Import from .boxe…, Import Image… and Remove Textures… and then the group filter, the list is one Tab stop, the arrows, Home and End move, Enter chooses (Choose a texture without a pointer)',
      closed === 'false' &&
        opened.expanded === 'true' &&
        buttons.join() === 'Get Textures,Import from .boxe,Import Image,Remove Textures' &&
        group.tag === 'SELECT' &&
        stops === 1 &&
        /^[^,]+, [^,]+$/.test(first.name) &&
        next.name !== first.name &&
        last.name !== next.name &&
        home.name === first.name &&
        chosen.name === first.name &&
        chosen.selected === 'true' &&
        wanted === 8, // the starter set
      `${[toggle, opened, group, first, next, last, home, chosen].map(describe).join(' → ')}; buttons ${buttons.join(' / ')}`,
    );
    // The choice made a material in the model: one step back removes it.
    await press(browser, 'z', { ctrl: true });
    await settle(browser);
    check(
      'Textures: choosing is one undo step',
      (await evaluate(`document.querySelectorAll('.texture-swatch[aria-selected="true"]').length`)) === 0,
      describe(await at()),
    );
  }

  // ------------------------------------------------ Import Image…
  {
    await fromStart();
    await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Textures', 'the texture library button');
    if ((await evaluate(`document.querySelectorAll('.texture-swatch').length`)) === 0) {
      await press(browser, 'Enter');
      await waitFor(browser, `document.querySelectorAll('.texture-swatch').length > 0`, { timeout: 3000 });
    }
    const materials = `document.querySelectorAll('.swatches[aria-label="Materials"] .swatch').length`;
    const before = await evaluate(materials);
    const button = await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Import Image', 'the Import Image button');
    // A picture large enough to be made seamless, with detail to blend.
    const restore = await standInImagePicker(browser, 'a11y-bricks.png', { width: 160, height: 120, textured: true });
    const dialogOpen = `!!document.querySelector('dialog.import-dialog[open]')`;
    const dialogGone = `!document.querySelector('dialog.import-dialog')`;
    /** What has the focus in the Import Image dialog, by its label or its own text; "outside" for anything else. */
    const inDialog = () =>
      evaluate(`(() => {
        const e = document.activeElement;
        return e?.closest('dialog.import-dialog') ? e.labels?.[0]?.textContent.trim() || e.getAttribute('aria-label') || e.textContent.trim() : 'outside';
      })()`);
    /**
     * Presses Tab until the dialog's control `name` has the focus; the browser's own controls may come between.
     * Shift+Tab goes back from Import, which stays in the dialog: a headless Firefox that Tab has taken out of
     * the page does not give it its focus back, so Space on a checkbox would do nothing there.
     */
    const tabToControl = async (name) => {
      for (let i = 0; i < 10; i++) {
        await press(browser, 'Tab', { shift: true });
        if ((await inDialog()) === name) return;
      }
      throw new Error(`Tab never reached ${name} in the Import Image dialog`);
    };
    /** The control of the dialog that Tab (or Shift+Tab) goes to next, passing the browser's own. */
    const nextControl = async (shift = false) => {
      for (let i = 0; i < 4; i++) {
        await press(browser, 'Tab', { shift });
        const name = await inDialog();
        if (name !== 'outside') return name;
      }
      return 'outside';
    };

    // Enter on the button opens the Import Image dialog, with the focus on Import.
    await press(browser, 'Enter');
    await waitFor(browser, dialogOpen, { timeout: 5000 });
    const opened = await inDialog();
    // The settings under Make seamless are skipped by Tab until it is checked, and then reached.
    await tabToControl('Make seamless');
    const skipped = await nextControl();
    const back = await nextControl(true);
    await press(browser, ' ');
    const checked = await evaluate(`document.querySelector('dialog.import-dialog input[type="checkbox"]').checked`);
    const settings = [await nextControl(), await nextControl()];
    for (let n = 0; n < 8; n++) await press(browser, 'ArrowRight');
    const width = await evaluate(`document.querySelector('dialog.import-dialog output').textContent`);
    const rest = [await nextControl(), await nextControl()];
    check(
      'Import Image: the dialog opens with the focus on Import; Tab skips the settings until Make seamless is checked with Space, then visits Even out lighting, Seam width, Cancel and Import (Import Image dialog by keyboard)',
      opened === 'Import' &&
        skipped === 'Cancel' &&
        back === 'Make seamless' &&
        checked &&
        settings.join() === 'Even out lighting,Seam width' &&
        width === '20 %' &&
        rest.join() === 'Cancel,Import',
      JSON.stringify({ opened, skipped, back, checked, settings, width, rest }),
    );
    // Enter on Make seamless imports, as Import does.
    await tabToControl('Make seamless');
    await press(browser, 'Enter');
    await waitFor(browser, dialogGone, { timeout: 5000 });
    await waitFor(browser, `document.activeElement?.dataset?.focusKey === 'import image'`, { timeout: 5000 });
    const onButton = await at();
    const afterEnter = { picks: await evaluate('window.__picks'), added: (await evaluate(materials)) - before };
    // Typing the width and then the height keeps both: the panel does not draw again under a field
    // being typed in, so the height edit must start from the width just set. The In model checkbox
    // draws the panel from the model again, to read what the model has.
    await evaluate(`document.querySelector('[aria-label="Texture width"]').focus()`);
    await press(browser, 'a', { ctrl: true });
    await press(browser, '2');
    await press(browser, 'Tab');
    await press(browser, 'a', { ctrl: true });
    await press(browser, '1');
    await press(browser, 'Tab');
    await settle(browser);
    for (let n = 0; n < 2; n++) {
      await evaluate(`document.querySelector('.panel-check input').click()`);
      await settle(browser);
    }
    const typed = await evaluate(
      `['Texture width', 'Texture height'].map((l) => parseFloat(document.querySelector('[aria-label="' + l + '"]').value))`,
    );
    check(
      'Import Image: typing a width and then a height in the texture fields keeps both (Set the size of an image)',
      typed[1] > 0 && typed[0] === 2 * typed[1],
      `width ${typed[0]}, height ${typed[1]}`,
    );
    // Space does the same as a click; here the dialog is asked again, starts over from its defaults and
    // Enter imports the image as it is.
    await evaluate(`document.querySelector('[data-focus-key="import image"]').focus()`);
    await press(browser, ' ');
    await waitFor(browser, `window.__picks === 2`, { timeout: 5000 });
    await waitFor(browser, dialogOpen, { timeout: 5000 });
    const again = await evaluate(`(() => {
      const d = document.querySelector('dialog.import-dialog');
      const boxes = d.querySelectorAll('input[type="checkbox"]');
      return { seamless: boxes[0].checked, lighting: boxes[1].checked, width: d.querySelector('output').textContent, settingsOff: d.querySelector('fieldset').disabled };
    })()`);
    // Group, Width and Height are text fields: the size starts as the picture's tile (160 × 120 px is 4:3),
    // and a width typed in sets the height in proportion when the field is left.
    const fieldOf = (label) =>
      `[...document.querySelectorAll('dialog.import-dialog input')].find((x) => x.labels?.[0]?.textContent.trim() === ${JSON.stringify(label)})`;
    const startsAs = await evaluate(
      `({ group: ${fieldOf('Group')}.value, width: parseFloat(${fieldOf('Width')}.value), height: parseFloat(${fieldOf('Height')}.value) })`,
    );
    await evaluate(`${fieldOf('Width')}.focus()`);
    await press(browser, 'a', { ctrl: true });
    await press(browser, '2');
    await press(browser, 'Tab');
    const linked = await evaluate(`parseFloat(${fieldOf('Height')}.value)`);
    check(
      'Import Image: the dialog has Group, Width and Height fields; leaving Width after typing 2 sets Height in proportion',
      startsAs.group === '' && startsAs.width > 0 && startsAs.height > 0 && linked === 1.5,
      JSON.stringify({ startsAs, linked }),
    );
    await press(browser, 'Enter'); // Enter in a field imports, as Import does
    await waitFor(browser, dialogGone, { timeout: 5000 });
    await waitFor(browser, `document.activeElement?.dataset?.focusKey === 'import image'`, { timeout: 5000 });
    const afterSpace = { picks: await evaluate('window.__picks'), added: (await evaluate(materials)) - before };
    check(
      'Import Image: Tab reaches the button after Import from .boxe…, Enter and Space open the file dialog and then the Import Image dialog, and after an image is added the focus is back on Import Image… (Import an image texture)',
      button.tag === 'BUTTON' &&
        afterEnter.picks === 1 &&
        afterEnter.added === 1 &&
        onButton.name === 'Import Image' &&
        afterSpace.picks === 2 &&
        afterSpace.added === 2,
      `${describe(button)}; Enter: ${JSON.stringify(afterEnter)} → ${describe(onButton)}; Space: ${JSON.stringify(afterSpace)}`,
    );
    check(
      'Import Image: a dialog opened after one with Seam width 20 % starts over with Make seamless off, Even out lighting on and Seam width 12 % (Settings start over)',
      !again.seamless && again.lighting && again.width === '12 %' && again.settingsOff,
      JSON.stringify(again),
    );
    // Esc closes the dialog, adds nothing and puts the focus back on the button.
    await evaluate(`document.querySelector('[data-focus-key="import image"]').focus()`);
    await press(browser, 'Enter');
    await waitFor(browser, dialogOpen, { timeout: 5000 });
    await press(browser, 'Escape');
    await waitFor(browser, dialogGone, { timeout: 5000 });
    await waitFor(browser, `document.activeElement?.dataset.focusKey === 'import image'`, { timeout: 5000 });
    const afterEsc = await at();
    check(
      'Import Image: Esc in the dialog adds nothing and puts the focus back on Import Image… (Cancelling the Import Image dialog)',
      afterEsc.tag === 'BUTTON' && afterEsc.name === 'Import Image' && (await evaluate(materials)) - before === 2,
      `${describe(afterEsc)}; ${(await evaluate(materials)) - before} added`,
    );
    // Each import is one undo step: the last one, and then the typed width and height and the first
    // import, which are three steps more.
    await focusPageStart(browser);
    const undo = async () => {
      await press(browser, 'z', { ctrl: true });
      await settle(browser);
      return evaluate(materials);
    };
    const afterOne = (await undo()) - before;
    await undo();
    await undo();
    const afterAll = (await undo()) - before;
    check(
      'Import Image: each import is one undo step (the last one removes one material, and three steps more bring back the start)',
      afterOne === 1 && afterAll === 0,
      `after one undo ${afterOne} added, after four ${afterAll}`,
    );
    await restore();
  }

  // ------------------------------------------------ a redraw keeps the keyboard's place
  await fromStart();
  await tabTo((x) => x.panel === 'Styles' && x.name === 'Edges', 'the Edges switch');
  await press(browser, 'Enter');
  await settle(browser);
  a = await at();
  check(
    'Pressing a panel switch by keyboard keeps the focus on it',
    a.panel === 'Styles' && a.name === 'Edges',
    describe(a),
  );
  await press(browser, 'Enter');

  // ------------------------------------------------ Textures: group, save, choose and remove by keyboard
  {
    const own = 'a11y'; // a group of its own: it sorts after the known ones
    const savedCount = `[...document.querySelectorAll('.texture-swatch')].filter((e) => e.getAttribute('aria-label').endsWith(', ${own}')).length`;
    const total = `document.querySelectorAll('.texture-swatch').length`;
    const focusKey = () => evaluate(`document.activeElement?.dataset?.focusKey ?? ''`);
    const checklistOpen = `!!document.querySelector('dialog.checklist-dialog[open]')`;
    const checklistGone = `!document.querySelector('dialog.checklist-dialog')`;
    const questionOpen = `!!document.querySelector('dialog[open]:not(.checklist-dialog)')`;
    /** The label of what has the focus in the checklist: its text, or for a button its own. */
    const inChecklist = () =>
      evaluate(
        `document.activeElement?.closest('dialog.checklist-dialog') ? document.activeElement.labels?.[0]?.textContent.trim() ?? document.activeElement.textContent.trim() : 'outside'`,
      );
    const library = (x) => x.role === 'option' && x.cls.includes('texture-swatch');

    // The section is open (it stays open); a texture of the list is made current with Enter.
    await fromStart();
    await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Textures', 'the Textures button');
    if (!(await evaluate(`${total} > 0`))) {
      await press(browser, 'Enter');
      await waitFor(browser, `${total} > 0`, { timeout: 3000 });
    }
    const before = await evaluate(total);
    const chooseWith = async (steps) => {
      await tabTo(library, 'a texture of the list');
      await press(browser, 'Home');
      for (let n = 0; n < steps; n++) await press(browser, 'ArrowRight');
      const chosen = await at();
      await press(browser, 'Enter');
      return chosen;
    };
    /** Opens the properties, types the group `own` in the Group field, leaves it and saves with Save to Textures. */
    const saveInGroup = async (count) => {
      await fromStart();
      const properties = await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Properties', 'the Properties button');
      if (properties.expanded !== 'true') await press(browser, 'Enter');
      const field = await tabTo(
        (x) => x.tag === 'INPUT' && x.name === 'Group' && x.panel === 'Materials',
        'the Group field',
      );
      const shown = await evaluate('document.activeElement.value');
      await press(browser, 'a', { ctrl: true });
      for (const key of own) await press(browser, key);
      await press(browser, 'Tab');
      await waitFor(browser, `document.querySelector('[list="material-group-suggestions"]')?.value === '${own}'`, {
        timeout: 3000,
      });
      const kept = await evaluate(`document.querySelector('[list="material-group-suggestions"]')?.value`);
      const button = await tabTo(
        (x) => x.tag === 'BUTTON' && x.name === 'Save to Textures',
        'the Save to Textures button',
      );
      await press(browser, 'Enter');
      // The list has a texture of that name already, so it asks; Keep both has the focus, and Enter keeps both.
      await waitFor(browser, questionOpen, { timeout: 5000 });
      const asked = await evaluate(`document.activeElement?.textContent.trim()`);
      await press(browser, 'Enter');
      await waitFor(browser, `${savedCount} === ${count}`, {
        timeout: 5000,
        required: true,
        what: 'the copy in the list',
      });
      await waitFor(browser, `document.activeElement?.dataset?.focusKey === 'save texture'`, { timeout: 5000 });
      return { field, shown, kept, button, asked, after: await at() };
    };

    const oak = await chooseWith(0);
    const first = await saveInGroup(1);
    check(
      "Group: Tab reaches the Group field after the properties, it shows the texture's group, typing another and leaving it keeps that; Save to Textures asks about the name Oak, Enter on Keep both saves a copy in the new group, and the focus is back on the button",
      oak.name === 'Oak, Wood' &&
        first.shown === 'Wood' &&
        first.kept === own &&
        first.asked === 'Keep both' &&
        first.after.name === 'Save to Textures' &&
        (await evaluate(total)) === before + 1,
      JSON.stringify({
        oak: oak.name,
        shown: first.shown,
        kept: first.kept,
        after: first.after.name,
        count: await evaluate(total),
      }),
    );

    // The copy is in the grid, which is one Tab stop. A group of its own is listed after the known groups and
    // before the textures with no group (Other), which are the last: End and ArrowLeft go along the grid.
    await tabTo(library, 'a texture of the list');
    await press(browser, 'End');
    const last = await at();
    await press(browser, 'ArrowLeft');
    const previous = await at();
    const listed = await evaluate(
      `[...document.querySelectorAll('.texture-swatch')].map((e) => e.getAttribute('aria-label'))`,
    );
    // A second one, from Pine.
    await press(browser, 'Home');
    await press(browser, 'ArrowRight');
    const pine = await at();
    await press(browser, 'Enter');
    await saveInGroup(2);
    check(
      'Textures: the saved copy is named with its group and listed after the known groups and before those with none, End and ArrowLeft go along the list, and a second texture is saved the same way (Choose by keyboard)',
      listed.indexOf(`Oak 2, ${own}`) > listed.indexOf('Fabric, Fabric') &&
        listed.indexOf(`Oak 2, ${own}`) < listed.findIndex((name) => name.endsWith(', Other')) &&
        last.name.endsWith(', Other') &&
        previous.name.endsWith(', Other') &&
        pine.name === 'Pine, Wood' &&
        (await evaluate(savedCount)) === 2,
      JSON.stringify({ last: last.name, previous: previous.name, pine: pine.name, listed }),
    );

    // The group filter lists the new group, and choosing it shows only the two copies.
    await tabTo((x) => x.tag === 'SELECT' && x.panel === 'Materials', 'the group filter');
    for (let n = 0; n < 8; n++) await press(browser, 'ArrowDown'); // All, then the seven known groups, then own
    await waitFor(browser, `${total} === 2`, { timeout: 3000 });
    const names = await evaluate(
      `[...document.querySelectorAll('.texture-swatch')].map((e) => e.getAttribute('aria-label')).join()`,
    );
    await press(browser, 'Home'); // back to All
    await waitFor(browser, `${total} === ${before + 2}`, { timeout: 3000 });
    check(
      'Textures: the group filter lists a group in use after the known ones, and choosing it by arrow keys shows only its textures',
      names === `Oak 2, ${own},Pine 2, ${own}`,
      names,
    );

    // Remove Textures…: Esc leaves everything and returns the focus.
    await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Remove Textures', 'the Remove Textures button', {
      back: true,
    });
    await press(browser, 'Enter');
    await waitFor(browser, checklistOpen, { timeout: 5000 });
    const opened = await inChecklist();
    await press(browser, 'Escape');
    await waitFor(browser, checklistGone, { timeout: 5000 });
    check(
      'Remove Textures: the dialog opens with the focus on Select all, and Esc closes it, removes nothing and puts the focus back on the button (Keyboard removal)',
      opened === 'Select all' && (await focusKey()) === 'remove textures' && (await evaluate(total)) === before + 2,
      `${opened}; focus ${await focusKey()}`,
    );

    // The group's box ticks both copies: Tab goes through them, the button reads Remove 2, and Enter and Enter on Yes remove them.
    await press(browser, 'Enter');
    await waitFor(browser, checklistOpen, { timeout: 5000 });
    await evaluate(
      `[...document.querySelectorAll('dialog.checklist-dialog .checklist-group')].find((l) => l.textContent.trim() === '${own}').querySelector('input').focus()`,
    );
    const groupBox = await evaluate(`document.activeElement.getAttribute('aria-label')`);
    await press(browser, ' ');
    const order = [];
    for (let n = 0; n < 2; n++) {
      await press(browser, 'Tab');
      order.push(await inChecklist());
    }
    const remove = await evaluate(
      `(() => { const b = [...document.querySelectorAll('dialog.checklist-dialog button')].find((x) => x.textContent.startsWith('Remove')); b.focus(); return b.textContent; })()`,
    );
    await press(browser, 'Enter');
    await waitFor(browser, questionOpen, { timeout: 5000 });
    await press(browser, 'Enter'); // the question's Yes has the focus
    await waitFor(browser, `${savedCount} === 0`, { timeout: 5000 });
    await waitFor(browser, checklistGone, { timeout: 5000 });
    await waitFor(browser, `document.activeElement?.dataset?.focusKey === 'remove textures'`, { timeout: 5000 });
    check(
      'Remove Textures: a group\'s box (named for the group, "all") ticks its textures with Space, Tab goes on through them, the button reads Remove 2, Enter and Enter on Yes remove them, and the focus is on Remove Textures… (Keyboard removal)',
      groupBox === `${own}, all` &&
        order.join() === 'Oak 2,Pine 2' &&
        remove === 'Remove 2' &&
        (await focusKey()) === 'remove textures' &&
        (await evaluate(total)) === before,
      JSON.stringify({ groupBox, order, remove, count: await evaluate(total) }),
    );

    // Everything: Select all with Space, and the focus ends on the Textures button; the section then says it is empty.
    await press(browser, 'Enter');
    await waitFor(browser, checklistOpen, { timeout: 5000 });
    await press(browser, ' '); // Select all
    await evaluate(
      `[...document.querySelectorAll('dialog.checklist-dialog button')].find((b) => b.textContent.startsWith('Remove '))?.focus()`,
    );
    const atRemove = await inChecklist();
    await press(browser, 'Enter');
    await waitFor(browser, questionOpen, { timeout: 5000 });
    await press(browser, 'Enter');
    await waitFor(browser, `${total} === 0`, { timeout: 5000 });
    await waitFor(browser, `document.activeElement?.dataset?.focusKey === 'texture library'`, { timeout: 5000 });
    check(
      'Remove Textures: removing every texture takes the button away, puts the focus on the Textures button and leaves a hint that the list is empty (Last one removed)',
      atRemove === `Remove ${before}` &&
        (await focusKey()) === 'texture library' &&
        (await evaluate(`!document.querySelector('[data-focus-key="remove textures"]')`)) &&
        (await evaluate(`document.body.innerText.includes('No textures.')`)),
      `${atRemove}; focus ${await focusKey()}`,
    );
  }

  // ------------------------------------------------ Get Textures… and Import from .boxe… by keyboard
  {
    const focusKey = () => evaluate(`document.activeElement?.dataset?.focusKey ?? ''`);
    const base = 'https://raw.githubusercontent.com/ivanpankov/boxelino-textures/';
    // The packs are not reachable from here, and a check should not depend on them: the page's fetch
    // answers for them with a list of two packs (and the same list for a pack, which is not a pack).
    await evaluate(`(() => {
      window.__packMode = 'online';
      const real = window.fetch.bind(window);
      window.fetch = async (url, init) => {
        if (!String(url).startsWith(${JSON.stringify(base)})) return real(url, init);
        if (window.__packMode === 'offline') throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify({ format: 'boxelino-texture-packs', version: 1, packs: [
          { name: 'Test pack', file: 'test-pack.boxe', textures: 2, bytes: 2048 },
          { name: 'Other pack', file: 'other-pack.boxe', textures: 1, bytes: 900 },
        ] }));
      };
    })()`);
    const getOpen = `!!document.querySelector('dialog.get-dialog[open]')`;
    const getGone = `!document.querySelector('dialog.get-dialog')`;
    const status = () => evaluate(`document.querySelector('dialog.get-dialog [role="status"]')?.textContent ?? ''`);
    const inGet = () =>
      evaluate(
        `(() => { const e = document.activeElement; return e?.closest('dialog.get-dialog') ? (e.getAttribute('role') ?? e.tagName.toLowerCase()) + ' ' + e.textContent.trim() : 'outside'; })()`,
      );

    await fromStart();
    await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Get Textures', 'the Get Textures button');
    await press(browser, 'Enter');
    await waitFor(browser, `${getOpen} && document.querySelectorAll('.pack-option').length === 2`, { timeout: 5000 });
    const onPack = await inGet();
    const stops = await evaluate(`document.querySelectorAll('.pack-option[tabindex="0"]').length`);
    const live = await evaluate(
      `document.querySelector('dialog.get-dialog [role="status"]').getAttribute('aria-live') ?? 'implicit'`,
    );
    await press(browser, 'ArrowDown');
    const second = await inGet();
    await press(browser, 'Escape');
    await waitFor(browser, getGone, { timeout: 5000 });
    await waitFor(browser, `document.activeElement?.dataset?.focusKey === 'get textures'`, { timeout: 5000 });
    check(
      'Get Textures: Enter opens a dialog with the focus on a pack, the packs are one Tab stop moved by the arrows, and Esc closes it and puts the focus back on Get Textures…',
      onPack.startsWith('option Test pack') &&
        stops === 1 &&
        second.startsWith('option Other pack') &&
        (await focusKey()) === 'get textures',
      JSON.stringify({ onPack, stops, second, live, focus: await focusKey() }),
    );

    // Offline: the dialog says so, the focus is on Try again, and Enter on it asks again.
    await evaluate(`window.__packMode = 'offline'`);
    await press(browser, 'Enter');
    await waitFor(
      browser,
      `${getOpen} && /could not be reached/.test(document.querySelector('dialog.get-dialog [role="status"]').textContent)`,
      { timeout: 5000 },
    );
    const offline = { status: await status(), focus: await inGet() };
    await evaluate(`window.__packMode = 'online'`);
    await press(browser, 'Enter'); // Try again
    await waitFor(browser, `document.querySelectorAll('.pack-option').length === 2`, { timeout: 5000 });
    // A pack that is not a pack: the dialog says it is damaged and offers Try again.
    await press(browser, 'Enter');
    await waitFor(
      browser,
      `/damaged|not a Boxelino|could not be read/i.test(document.querySelector('dialog.get-dialog [role="status"]').textContent)`,
      { timeout: 5000 },
    );
    const damaged = { status: await status(), focus: await inGet() };
    await press(browser, 'Escape');
    await waitFor(browser, getGone, { timeout: 5000 });
    check(
      'Get Textures: offline the dialog says the textures could not be reached with the focus on Try again; Enter asks again and lists the packs; a pack that is not a pack is reported with Try again focused; Esc closes',
      /could not be reached/.test(offline.status) &&
        offline.focus === 'button Try again' &&
        /damaged|not a Boxelino|could not be read/i.test(damaged.status) &&
        damaged.focus === 'button Try again' &&
        (await focusKey()) === 'get textures',
      JSON.stringify({ offline, damaged, focus: await focusKey() }),
    );

    // Import from .boxe…: a file that is not a Boxelino file is reported in a question that Enter closes,
    // and the focus is back on the button.
    await evaluate(`(async () => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle('a11y-broken.boxe', { create: true });
      const writable = await handle.createWritable();
      await writable.write('{}');
      await writable.close();
      window.showOpenFilePicker = async () => [handle];
    })()`);
    await fromStart();
    await tabTo((x) => x.tag === 'BUTTON' && x.name === 'Import from .boxe', 'the Import from .boxe button');
    await press(browser, 'Enter');
    await waitFor(browser, `!!document.querySelector('dialog[open]')`, { timeout: 5000 });
    const message = await evaluate(`document.querySelector('dialog[open]').innerText`);
    await press(browser, 'Enter');
    await waitFor(browser, `!document.querySelector('dialog[open]')`, { timeout: 5000 });
    await waitFor(browser, `document.activeElement?.dataset?.focusKey === 'import boxe'`, { timeout: 5000 });
    check(
      'Import from .boxe: Enter opens the file dialog, a file that is not a Boxelino file is reported by name, Enter closes the message and the focus is back on the button',
      /a11y-broken\.boxe/.test(message) && /not a Boxelino file/.test(message) && (await focusKey()) === 'import boxe',
      `${JSON.stringify(message)}; focus ${await focusKey()}`,
    );
  }

  // ------------------------------------------------ attaching files to an assistant message
  {
    const restorePicker = await standInFilePicker(browser, [
      { name: 'a11y-chair.png', png: { width: 80, height: 60 } },
    ]);
    const waitingNames = `[...document.querySelectorAll('.assistant-files li .assistant-file-name')].map((n) => n.textContent).join()`;
    await evaluate(`document.querySelector('.assistant-input textarea').focus()`);
    await press(browser, 'Tab');
    const attach = await at();
    check(
      'Assistant: Tab from the message box reaches the Attach button, with a visible focus outline',
      attach.tag === 'BUTTON' && attach.name === 'Attach' && attach.outline === 'solid',
      `${describe(attach)} outline ${attach.outline}`,
    );
    await press(browser, 'Enter');
    await waitFor(browser, `${waitingNames} === 'a11y-chair.png'`, { timeout: 10000 });
    const picked = await evaluate(
      `({ picks: window.__picks, waiting: ${waitingNames}, listShown: !document.querySelector('.assistant-files').hidden })`,
    );
    check(
      'Assistant: Enter on Attach opens the file dialog; the file waits above the message box and the focus stays on Attach',
      picked.picks === 1 && picked.waiting === 'a11y-chair.png' && picked.listShown && (await at()).name === 'Attach',
      `${JSON.stringify(picked)}; focus ${describe(await at())}`,
    );
    await evaluate(`document.querySelector('.assistant-input textarea').focus()`);
    await press(browser, 'Tab', { shift: true });
    const remove = await at();
    check(
      "Assistant: Shift+Tab from the message box reaches the file's Remove button, named with the file",
      remove.tag === 'BUTTON' && remove.name === 'Remove a11y-chair.png',
      describe(remove),
    );
    await press(browser, 'Enter');
    await waitFor(browser, `document.querySelector('.assistant-files').hidden`, { timeout: 5000 });
    const after = await at();
    check(
      'Assistant: Enter on Remove takes the file away and puts the focus in the message box',
      after.tag === 'TEXTAREA' && (await evaluate(waitingNames)) === '',
      `${describe(after)}; waiting "${await evaluate(waitingNames)}"`,
    );
    await restorePicker();

    // Ctrl+K from the message box closes the pane and is kept from the browser (its address bar); typing stays.
    await evaluate(
      `window.__ctrlK = []; window.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'k') window.__ctrlK.push(e.defaultPrevented); });`,
    );
    await evaluate(`document.querySelector('.assistant-input textarea').focus()`);
    await press(browser, 'k', { ctrl: true });
    await waitFor(browser, `document.querySelector('.assistant').hidden`, { timeout: 5000 });
    const kept = await evaluate(`window.__ctrlK.join()`);
    await press(browser, 'k', { ctrl: true });
    await waitFor(browser, `!document.querySelector('.assistant').hidden`, { timeout: 5000 });
    check(
      'Assistant: Ctrl+K typed in the message box closes the pane, is not left to the browser, and opens the pane again with the focus in the box',
      kept === 'true' && (await at()).tag === 'TEXTAREA',
      `defaultPrevented ${kept}; ${describe(await at())}`,
    );
  }
}

/** The same widgets still work with the mouse as before. */
export async function mouseChecks({ browser, check }) {
  const { evaluate } = browser;
  const middle = (expression) =>
    evaluate(
      `(() => { const el = ${expression}; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
  const click = async (expression) => {
    const { x, y } = await middle(expression);
    await mouse(browser, x, y);
  };
  const doubleClickOn = async (expression) => {
    const { x, y } = await middle(expression);
    await doubleClick(browser, x, y);
    await settle(browser);
  };
  const title = (name) => `[...document.querySelectorAll('.menu-title')].find((t) => t.textContent === '${name}')`;
  const openMenu = () =>
    evaluate(
      `[...document.querySelectorAll('.menu')].filter((m) => getComputedStyle(m.querySelector('.menu-dropdown')).display !== 'none').map((m) => m.querySelector('.menu-title').textContent).join()`,
    );
  const focusTag = () => evaluate(`document.activeElement.tagName`);

  await click(title('Edit'));
  const opened = await openMenu();
  const over = await middle(title('View'));
  await mouse(browser, over.x, over.y, { event: 'mouseMoved' });
  await settle(browser);
  const hovered = await openMenu();
  await click(title('View'));
  const closed = await openMenu();
  await click(title('Tools'));
  await click(`[...document.querySelectorAll('.menu-item')].find((e) => e.children[1].textContent === 'Eraser')`);
  const ran = await evaluate(`document.querySelector('.tool-button[aria-pressed="true"]').getAttribute('aria-label')`);
  check(
    'With the mouse: a title opens its menu, pointing moves to the next, a second click closes it, an item runs',
    opened === 'Edit' &&
      hovered === 'View' &&
      closed === '' &&
      ran === 'Eraser' &&
      (await openMenu()) === '' &&
      (await focusTag()) === 'BODY',
    JSON.stringify({ opened, hovered, closed, ran }),
  );

  await click(`document.querySelector('.scene-tab')`);
  await settle(browser);
  check(
    'With the mouse: a scene tab shows its scene and leaves the focus on the page',
    (await evaluate(`document.querySelector('.scene-tab').getAttribute('aria-selected')`)) === 'true' &&
      (await focusTag()) === 'BODY',
    await focusTag(),
  );

  // Hidden first, so that the double-click has something to open.
  const propertiesButton = `document.querySelector('.panel-disclosure[aria-label="Properties"]')`;
  if (await evaluate(`${propertiesButton}.getAttribute('aria-expanded') === 'true'`)) await click(propertiesButton);
  await waitFor(browser, `!document.querySelector('.material-editor')`, { timeout: 2000 });
  await doubleClickOn(`document.querySelectorAll('.swatch')[2]`);
  await waitFor(browser, `!!document.querySelector('.material-editor input[type=text]')?.value`, { timeout: 2000 });
  const editor = await evaluate(`document.querySelector('.material-editor input[type=text]')?.value ?? ''`);
  const third = await evaluate(`document.querySelectorAll('.swatch')[2].getAttribute('aria-label')`);
  const expanded = await evaluate(`${propertiesButton}.getAttribute('aria-expanded')`);
  check(
    'With the mouse: a double-click on a swatch makes it current and shows its properties (Double-click opens them)',
    editor === third && expanded === 'true',
    `${editor} (swatch ${third}), expanded=${expanded}`,
  );

  await doubleClickOn(`document.querySelector('.outline-row[aria-label="House"] .outline-name')`);
  await waitFor(browser, `document.querySelector('.outline-row.active')?.getAttribute('aria-label') === 'House'`, {
    timeout: 5000,
  });
  const editing = await evaluate(`document.querySelector('.outline-row.active')?.getAttribute('aria-label')`);
  check(
    'With the mouse: a double-click on a group in the Outliner edits it',
    editing === 'House' && (await focusTag()) === 'BODY',
    `editing: ${editing}`,
  );
}
