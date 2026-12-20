// The name, role and announcement checks of `npm run check:a11y`.
import { focusPageStart, mouse, press, settle, standInImagePicker, waitFor } from './a11y-cdp.mjs';

/**
 * `checkNames(where)` reports the unnamed nodes of what is on screen; `axTree` is the page as
 * assistive technology gets it; `menu(item)` runs a menu item by its label.
 */
export async function nameChecks({ browser, check, checkNames, axTree, menu }) {
  const { evaluate } = browser;
  const nodes = async () => axTree(browser);
  const named = (list, role) => list.filter((n) => n.role?.value === role).map((n) => String(n.name?.value ?? ''));

  // ------------------------------------------------ the 3D view and the roles
  let tree = await nodes();
  const views = tree.filter((n) => n.name?.value === '3D view');
  check(
    'One node is named "3D view" (Reaching the 3D view)',
    views.length === 1 && /^(img|image)$/.test(views[0].role.value),
    views.map((n) => n.role.value).join(),
  );
  const roles = {
    menubar: ['Menu'],
    toolbar: ['View bar', 'Tools'],
    region: ['Entity Info', 'Outliner', 'Materials', 'Tags', 'Styles', 'Shadows'],
    tree: ['Outliner'],
    tablist: ['Scenes'],
    listbox: ['Materials'],
  };
  for (const [role, wanted] of Object.entries(roles)) {
    const have = named(tree, role);
    check(
      `Exposes the ${role} roles by name: ${wanted.join(', ')}`,
      wanted.every((w) => have.includes(w)),
      have.join(', '),
    );
  }
  const state = (role, name, property) =>
    tree.find((n) => n.role?.value === role && n.name?.value === name)?.properties?.find((p) => p.name === property)
      ?.value.value;
  check(
    'The Push/Pull button is named for its command and says whether it is active (Icon button name)',
    String(state('button', 'Push/Pull', 'pressed')) === 'false' &&
      String(state('button', 'Select', 'pressed')) === 'true',
    `Push/Pull pressed=${state('button', 'Push/Pull', 'pressed')}, Select pressed=${state('button', 'Select', 'pressed')}`,
  );
  check(
    'The Fillet button is named for its tool and is not pressed until the tool is active (Icon button name)',
    String(state('button', 'Fillet', 'pressed')) === 'false',
    `Fillet pressed=${state('button', 'Fillet', 'pressed')}`,
  );
  await menu(browser, 'Hidden Geometry');
  await settle(browser);
  tree = await nodes();
  check(
    'The Hidden Geometry icon toggle is named and reports that it is on (Hidden toggle state)',
    String(state('button', 'Hidden Geometry', 'pressed')) === 'true',
    String(state('button', 'Hidden Geometry', 'pressed')),
  );
  await menu(browser, 'Hidden Geometry');

  // ------------------------------------------------ what appears only on use
  const clickButton = (name) =>
    evaluate(
      `(() => { const el = [...document.querySelectorAll('button')].find((e) => (e.getAttribute('aria-label') ?? e.textContent) === ${JSON.stringify(name)}); el?.click(); return !!el; })()`,
    );
  await clickButton('Front'); // a current scene shows its buttons
  await settle(browser);
  await checkNames(browser, 'With a current scene');
  tree = await nodes();
  const sceneButtons = named(tree, 'button');
  const sceneIconText = await evaluate(
    `['Update scene', 'Rename scene'].map((n) => document.querySelector('.scene-tabs [aria-label="' + n + '"]')?.textContent ?? null)`,
  );
  check(
    'With a current scene the strip has buttons named "Update scene" and "Rename scene", drawn as icons with no text (Scene strip buttons)',
    ['Update scene', 'Rename scene'].every((n) => sceneButtons.includes(n)) &&
      sceneIconText.every((text) => text === ''),
    JSON.stringify(sceneIconText),
  );
  // At either end of the strip one Move button is inactive: announced as such, and clicking it moves nothing.
  const showScene = (index) =>
    evaluate(`(() => { const t = [...document.querySelectorAll('.scene-tab')].at(${index});
      if (!t.classList.contains('active')) t.click(); })()`);
  const moveStates = `['Move scene left', 'Move scene right'].map((n) => document.querySelector('.scene-tabs [aria-label="' + n + '"]')?.getAttribute('aria-disabled') === 'true')`;
  const sceneOrder = `[...document.querySelectorAll('.scene-tab')].map((t) => t.textContent).join('|')`;
  await showScene(0);
  await waitFor(browser, `document.querySelector('.scene-tab').classList.contains('active')`, { timeout: 2000 });
  const atFirst = await evaluate(moveStates);
  const orderBefore = await evaluate(sceneOrder);
  await clickButton('Move scene left');
  await settle(browser);
  const orderAfter = await evaluate(sceneOrder);
  await showScene(-1);
  await waitFor(browser, `[...document.querySelectorAll('.scene-tab')].at(-1).classList.contains('active')`, {
    timeout: 2000,
  });
  const atLast = await evaluate(moveStates);
  check(
    'On the first scene Move left is inactive (aria-disabled) and does nothing, on the last Move right is (Scene strip buttons)',
    JSON.stringify(atFirst) === '[true,false]' &&
      JSON.stringify(atLast) === '[false,true]' &&
      orderAfter === orderBefore,
    `first ${JSON.stringify(atFirst)}, last ${JSON.stringify(atLast)}; ${orderBefore} → ${orderAfter}`,
  );
  // A lone scene has no Move buttons: delete down to one scene, look, then undo the deletions.
  const moveButtons = `['Move scene left', 'Move scene right'].filter((n) => document.querySelector('.scene-tabs [aria-label="' + n + '"]')).length`;
  const sceneCount = `document.querySelectorAll('.scene-tab').length`;
  const movesWithMany = await evaluate(moveButtons);
  const scenesBefore = await evaluate(sceneCount);
  for (let n = scenesBefore; n > 1; n--) {
    await evaluate(`document.querySelector('.scene-tab.active') || document.querySelector('.scene-tab').click()`);
    await clickButton('Delete scene');
    await waitFor(browser, `${sceneCount} === ${n - 1}`, { timeout: 2000 });
  }
  await evaluate(`document.querySelector('.scene-tab.active') || document.querySelector('.scene-tab').click()`);
  await waitFor(browser, `!!document.querySelector('.scene-tab.active')`, { timeout: 2000 });
  const movesWithOne = await evaluate(moveButtons);
  const deleteWithOne = await evaluate(`!!document.querySelector('.scene-tabs [aria-label="Delete scene"]')`);
  for (let n = 1; n < scenesBefore; n++) await menu(browser, 'Undo');
  await waitFor(browser, `${sceneCount} === ${scenesBefore}`, { timeout: 2000 });
  check(
    'With several scenes the current one has Move left and Move right buttons; with a single scene they are gone and Delete remains (Scene strip buttons)',
    scenesBefore > 1 && movesWithMany === 2 && movesWithOne === 0 && deleteWithOne,
    `${scenesBefore} scenes: ${movesWithMany} move buttons; 1 scene: ${movesWithOne}, delete ${deleteWithOne}`,
  );
  await clickButton('Textures'); // the texture library
  await waitFor(browser, `document.querySelectorAll('.texture-swatch').length > 0`, { timeout: 3000 });
  tree = await nodes();
  await checkNames(browser, 'With the texture library open');
  check(
    'The texture library is a listbox named "Library textures" of options named for texture and group, and its button says it is expanded (Name a texture)',
    named(tree, 'listbox').includes('Library textures') &&
      named(tree, 'option').includes('Oak, Wood') &&
      String(state('button', 'Textures', 'expanded')) === 'true',
    `${named(tree, 'listbox').join(', ')}; expanded=${state('button', 'Textures', 'expanded')}`,
  );
  // Import Image… is named, and what it adds has a swatch named for the material and named size fields.
  const importNamed = named(tree, 'button').includes('Import Image');
  const dialogOpen = `!!document.querySelector('dialog.import-dialog[open]')`;
  const dialogGone = `!document.querySelector('dialog.import-dialog')`;
  /** What the accessibility tree says of a node: its description and value. */
  const node = (role, name) => tree.find((n) => n.role?.value === role && n.name?.value === name);
  const openImportDialog = async () => {
    await waitFor(browser, `!document.querySelector('[data-focus-key="import image"]')?.disabled`, { timeout: 5000 });
    await clickButton('Import Image');
    await waitFor(browser, dialogOpen, { timeout: 5000 });
    await settle(browser);
    tree = await nodes();
  };
  // A picture too small to make seamless: Make seamless is unavailable, and says why.
  const restoreTiny = await standInImagePicker(browser, 'a11y-tiny.png');
  await openImportDialog();
  const tiny = node('checkbox', 'Make seamless');
  const tinyReason = String(tiny?.description?.value ?? '');
  await checkNames(browser, 'In the Import Image dialog for a picture too small to make seamless');
  check(
    'For a picture under 64 px the Make seamless checkbox is unavailable and its description says the image is too small (Images too small to make seamless)',
    String(state('checkbox', 'Make seamless', 'disabled')) === 'true' && /too small to make seamless/i.test(tinyReason),
    `disabled=${state('checkbox', 'Make seamless', 'disabled')}; description "${tinyReason}"`,
  );
  await press(browser, 'Escape');
  await waitFor(browser, dialogGone, { timeout: 5000 });
  await restoreTiny();
  // A picture that can be made seamless.
  const restorePicker = await standInImagePicker(browser, 'a11y-bricks.png', {
    width: 160,
    height: 120,
    textured: true,
  });
  await openImportDialog();
  await checkNames(browser, 'In the Import Image dialog');
  const preview = tree.find((n) => String(n.name?.value ?? '').startsWith('Preview:'));
  const asItIs = {
    dialog: named(tree, 'dialog').includes('Import Image'),
    seamless: String(state('checkbox', 'Make seamless', 'checked')),
    lightingDisabled: String(state('checkbox', 'Even out lighting', 'disabled')),
    preview: `${preview?.role?.value}: ${preview?.name?.value}`,
  };
  await evaluate(`document.querySelector('dialog.import-dialog input[type="checkbox"]').click()`);
  await waitFor(
    browser,
    `document.querySelector('dialog.import-dialog [role="status"]').textContent === 'Preview ready'`,
    {
      timeout: 10000,
    },
  );
  await settle(browser);
  tree = await nodes();
  const seam = node('slider', 'Seam width');
  const announced = await evaluate(
    `(() => { const s = document.querySelector('dialog.import-dialog [role="status"]'); return s.getAttribute('aria-live') + ':' + s.textContent; })()`,
  );
  const nowSeamless = {
    seamless: String(state('checkbox', 'Make seamless', 'checked')),
    lighting: String(state('checkbox', 'Even out lighting', 'checked')),
    lightingDisabled: String(state('checkbox', 'Even out lighting', 'disabled')),
    seam: String(seam?.value?.value),
    preview: String(tree.find((n) => String(n.name?.value ?? '').startsWith('Preview:'))?.name?.value),
  };
  check(
    'The Import Image dialog is named after its title; Make seamless, Even out lighting and Seam width are named with their states and value, and the preview is an image described as the texture repeated three by three (Named controls)',
    asItIs.dialog &&
      asItIs.seamless === 'false' &&
      asItIs.lightingDisabled === 'true' &&
      /^(img|image): Preview: the texture repeated three by three, as it is$/.test(asItIs.preview) &&
      nowSeamless.seamless === 'true' &&
      nowSeamless.lighting === 'true' &&
      nowSeamless.lightingDisabled !== 'true' &&
      /^12( percent)?$/.test(nowSeamless.seam) &&
      nowSeamless.preview.endsWith('three by three, seamless'),
    JSON.stringify({ asItIs, nowSeamless }),
  );
  check(
    'The dialog tells a screen reader, in a polite live region, when the preview is ready (Import Image dialog by keyboard and screen reader)',
    announced === 'polite:Preview ready',
    announced,
  );
  await clickButton('Import');
  await waitFor(browser, dialogGone, { timeout: 10000 });
  await waitFor(browser, `document.activeElement?.getAttribute('aria-label') === 'Texture width'`, { timeout: 5000 });
  await settle(browser);
  tree = await nodes();
  await checkNames(browser, 'After importing an image texture');
  check(
    'Import Image is a named button, and the imported image has a swatch named for its material and fields named Texture width and Texture height (Name an image texture)',
    importNamed &&
      named(tree, 'option').includes('a11y-bricks') &&
      named(tree, 'textbox').includes('Texture width') &&
      named(tree, 'textbox').includes('Texture height'),
    `import button named: ${importNamed}; options: ${named(tree, 'option').slice(-3).join(', ')}; textboxes: ${named(tree, 'textbox').join(', ')}`,
  );

  // ------------------------------------------------ My Textures: save, the library's group and the removal dialog
  {
    const checklistOpen = `!!document.querySelector('dialog.checklist-dialog[open]')`;
    const checklistGone = `!document.querySelector('dialog.checklist-dialog')`;
    const saveNamed = named(tree, 'button').includes('Save to My Textures');
    await clickButton('Save to My Textures');
    await waitFor(browser, `document.querySelector('.statusbar').innerText.includes('Saved')`, { timeout: 5000 });
    await waitFor(
      browser,
      `[...document.querySelectorAll('.texture-swatch')].some((e) => e.getAttribute('aria-label') === 'a11y-bricks, My Textures')`,
      { timeout: 5000 },
    );
    await settle(browser);
    tree = await nodes();
    await checkNames(browser, 'With a texture saved to My Textures');
    const groups = await evaluate(
      `[...document.querySelector('select[data-focus-key="texture group"]').options].map((o) => o.value).slice(0, 2).join()`,
    );
    check(
      'Save to My Textures is a named button; the library lists the saved texture as an option named for it and its group, My Textures follows All in the Group list, and Remove Textures is a named button (Name a saved texture)',
      saveNamed &&
        named(tree, 'option').includes('a11y-bricks, My Textures') &&
        named(tree, 'combobox').includes('Group') &&
        groups === 'All,My Textures' &&
        named(tree, 'button').includes('Remove Textures'),
      `save button named: ${saveNamed}; groups ${groups}; options: ${named(tree, 'option').slice(0, 2).join(', ')}`,
    );
    const saved = node('option', 'a11y-bricks, My Textures');
    check(
      'The saved texture is the selected option while the material that looks like it is current (Mark the current texture)',
      String(saved?.properties?.find((p) => p.name === 'selected')?.value.value) === 'true',
      JSON.stringify(saved?.properties),
    );

    await clickButton('Remove Textures');
    await waitFor(browser, checklistOpen, { timeout: 5000 });
    await settle(browser);
    tree = await nodes();
    await checkNames(browser, 'In the Remove Textures dialog');
    const untouched = {
      dialog: named(tree, 'dialog').includes('Remove Textures'),
      list: named(tree, 'group').includes('Textures'),
      boxes: named(tree, 'checkbox').filter((n) => n === 'Select all' || n === 'a11y-bricks').sort().join(),
      remove: `${state('button', 'Remove', 'disabled')}`,
    };
    await evaluate(`document.querySelector('dialog.checklist-dialog .checklist-row input').click()`);
    await settle(browser);
    tree = await nodes();
    const ticked = {
      row: String(state('checkbox', 'a11y-bricks', 'checked')),
      all: String(state('checkbox', 'Select all', 'checked')),
      remove: `${state('button', 'Remove 1', 'disabled')}`,
    };
    check(
      'The Remove Textures dialog is named after its title, lists the textures in a group named Textures as checkboxes named for them beside Select all, and Remove is unavailable until one is ticked, then reads Remove 1 (Name the removal dialog)',
      untouched.dialog &&
        untouched.list &&
        untouched.boxes === 'Select all,a11y-bricks' &&
        untouched.remove === 'true' &&
        ticked.row === 'true' &&
        ticked.all === 'true' &&
        ticked.remove !== 'true',
      JSON.stringify({ untouched, ticked }),
    );
    await press(browser, 'Escape');
    await waitFor(browser, checklistGone, { timeout: 5000 });
    // Leave nothing behind: remove the saved texture through the dialog and its question.
    await clickButton('Remove Textures');
    await waitFor(browser, checklistOpen, { timeout: 5000 });
    await evaluate(`document.querySelector('dialog.checklist-dialog .checklist-row input').click()`);
    await clickButton('Remove 1');
    await waitFor(browser, `[...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent === 'Yes')`, {
      timeout: 5000,
    });
    await clickButton('Yes');
    await waitFor(browser, `!document.querySelector('[data-focus-key="remove textures"]')`, { timeout: 5000 });
    await settle(browser);
  }
  await menu(browser, 'Undo');
  await settle(browser);
  await restorePicker();
  await clickButton('Textures');
  await clickButton('Properties');
  await settle(browser);
  tree = await nodes();
  const shownState = String(state('button', 'Properties', 'expanded'));
  await checkNames(browser, 'With the material properties open');
  await colourFieldNameChecks({ browser, check, axTree, clickButton });
  await clickButton('Properties');
  await settle(browser);
  tree = await nodes();
  check(
    'The Properties button says whether the material properties are shown (Show and hide)',
    shownState === 'true' && String(state('button', 'Properties', 'expanded')) === 'false',
    `open: expanded=${shownState}; closed: expanded=${state('button', 'Properties', 'expanded')}`,
  );
  await evaluate(`document.querySelectorAll('.outline-row [data-part="Rename"]')[0].click()`);
  await settle(browser);
  await checkNames(browser, 'While renaming in the Outliner');
  await press(browser, 'Escape');
  await focusPageStart(browser);

  await sectionPlaneChecks({ browser, check, checkNames, axTree });

  for (const [item, title] of [
    ['Preferences…', 'Preferences'],
    ['Keyboard Shortcuts…', 'Keyboard Shortcuts'],
    ['About Boxelino', 'About'],
    ['Export…', 'Export'],
    ['Customize Toolbar…', 'Customize Toolbar'],
  ]) {
    await menu(browser, item);
    await waitFor(browser, `!!document.querySelector('dialog')`);
    await settle(browser, 4); // a menu that took the focus back would have done so by now
    const dialogs = named(await nodes(), 'dialog');
    check(`The ${title} dialog is named by its title`, dialogs.includes(title), dialogs.join(', ') || 'no dialog');
    await checkNames(browser, `In the ${title} dialog`);
    if (title === 'About') {
      const images = (await nodes())
        .filter((n) => /^(img|image)$/.test(n.role?.value))
        .map((n) => String(n.name?.value ?? ''));
      check(
        'The About dialog’s image is named as the logo (About box shows the mark)',
        images.includes('Boxelino logo: a box with its top pulled up'),
        images.join(', ') || 'no image',
      );
      const links = named(await nodes(), 'link');
      check(
        'The About dialog’s links are named by what they lead to (About shows how to reach Boxelino)',
        ['boxelino.com', 'support@boxelino.com', 'GitHub Issues'].every((name) => links.includes(name)),
        links.join(', ') || 'no link',
      );
    }
    // The menu that opened it must not take the focus back: keys would then be shortcuts.
    const inside = await evaluate(`!!document.activeElement.closest('dialog')`);
    check(`The ${title} dialog, opened from the menu, has the focus`, inside);
    await evaluate(
      `(() => { const d = document.querySelector('dialog'); d?.dispatchEvent(new Event('cancel', { cancelable: true })); })()`,
    );
    await waitFor(browser, `!document.querySelector('dialog')`);
  }

  // ------------------------------------------------ announcements
  const live = (selector) =>
    evaluate(
      `!!document.querySelector(${JSON.stringify(selector)})?.closest('[role=status], [role=log], [role=alert], [aria-live]')`,
    );
  const canvas = await evaluate(
    `(() => { const r = document.querySelector('.viewport-canvas').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
  );
  await focusPageStart(browser);
  await press(browser, 'l');
  await mouse(browser, canvas.x + canvas.width * 0.3, canvas.y + canvas.height * 0.85);
  const values = [];
  for (const fx of [0.5, 0.6, 0.7]) {
    await mouse(browser, canvas.x + canvas.width * fx, canvas.y + canvas.height * 0.9, { event: 'mouseMoved' });
    await settle(browser);
    values.push(await evaluate(`document.querySelector('.vcb-value').textContent`));
  }
  check(
    'The live value that follows the pointer is in no live region (Moving the pointer)',
    new Set(values).size > 1 && !(await live('.vcb-value')),
    values.join(' → '),
  );
  const status = () => evaluate(`document.querySelector('.status-text[role=status]').textContent`);
  const before = await status();
  for (const key of ['5', 'x', 'x']) await press(browser, key); // not a length
  await press(browser, 'Enter');
  await waitFor(
    browser,
    `document.querySelector('.status-text[role=status]').textContent.includes('Value not accepted')`,
    {
      timeout: 2000,
    },
  );
  const after = await status();
  check(
    'A rejected value is announced through the status region (Rejected value)',
    !before.includes('Value not accepted') && after.includes('Value not accepted'),
    `before: "${before}"\nafter: "${after}"`,
  );
  await press(browser, 'Escape');
  await press(browser, ' ');
}

/** A section plane's Outliner row and Entity Info. The fixture has one, inactive. */
async function sectionPlaneChecks({ browser, check, checkNames, axTree }) {
  const { evaluate } = browser;
  const ROW = '.outline-row[aria-label="Section 1"]';
  /** The names of the buttons under `selector` with their pressed state, as "Cut=false". */
  const states = (selector) =>
    evaluate(
      `[...document.querySelectorAll(${JSON.stringify(selector)} + ' button')].map((b) => b.getAttribute('aria-label') + (b.hasAttribute('aria-pressed') ? '=' + b.getAttribute('aria-pressed') : '')).join(', ')`,
    );
  const clickIn = async (selector) => {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await settle(browser);
  };

  const row = await states(ROW);
  check(
    "A section plane's row has named buttons, and Visible and Cut say which way they are",
    row === 'Rename, Delete, Visible=true, Cut=false',
    row,
  );
  const items = (await axTree(browser)).filter((n) => n.role?.value === 'treeitem').map((n) => n.name?.value);
  check('The plane is a tree item named after it', items.includes('Section 1'), items.join(', '));
  await clickIn(`${ROW} [data-part="Cut"]`);
  const cut = await states(ROW);
  check('Pressing Cut changes the state it reports', cut.endsWith('Cut=true'), cut);
  await clickIn(`${ROW} [data-part="Cut"]`);

  // The arrow keys, from the Model row down to the plane, which is the last row.
  await evaluate(`document.querySelector('.outline-row').focus()`);
  const focused = () => evaluate(`document.activeElement.getAttribute('aria-label')`);
  const walked = [await focused()];
  for (let i = 0; i < 12 && walked.at(-1) !== 'Section 1'; i++) {
    await press(browser, 'ArrowDown');
    walked.push(await focused());
  }
  check("The arrow keys reach a section plane's row", walked.at(-1) === 'Section 1', walked.join(' → '));
  await press(browser, 'Enter');
  await settle(browser);
  const selected = await evaluate(`document.querySelector(${JSON.stringify(ROW)}).getAttribute('aria-selected')`);
  const info = await states('#panel-entity-info + .panel-body');
  check(
    'Enter selects the plane, and Entity Info offers Rename, Hidden and Active with their states',
    selected === 'true' && info === 'Rename, Hidden=false, Active=false',
    `row selected=${selected}; Entity Info: ${info}`,
  );
  await checkNames(browser, 'With a section plane selected');
  await focusPageStart(browser);
  await press(browser, 'Escape'); // nothing stays selected for the checks that follow
}

/**
 * The colour field of the material properties is named Colour for a plain material and Tint for one
 * with a texture (the colour multiplies it). Expects the Materials panel with the properties open; adds
 * one texture material and undoes it.
 */
export async function colourFieldNameChecks({ browser, check, axTree, clickButton }) {
  const { evaluate } = browser;
  const colourWell = async () => {
    const tree = await axTree(browser);
    const well = tree.find((n) => /^color ?well$/i.test(String(n.role?.value ?? '')));
    return { role: well?.role?.value, name: String(well?.name?.value ?? '') };
  };
  const swatchesOf = `[aria-label="Materials"] > .swatch`;
  // A plain material.
  await evaluate(`[...document.querySelectorAll('${swatchesOf}')].find((s) => s.getAttribute('aria-label') === 'Red').click()`);
  await waitFor(browser, `document.querySelector('.material-editor')?.getAttribute('aria-label') === 'Edit Red'`, { timeout: 3000 });
  const plain = await colourWell();
  check(
    'The colour field of a plain material is named Colour',
    plain.name === 'Colour',
    `${plain.role} "${plain.name}"`,
  );
  // A material with a texture: choosing one in the library makes its material current.
  const libraryWasOpen = await evaluate(`document.querySelectorAll('.texture-swatch').length > 0`);
  if (!libraryWasOpen) await clickButton('Textures');
  await waitFor(browser, `document.querySelectorAll('.texture-grid .texture-swatch').length > 0`, { timeout: 3000 });
  await evaluate(`document.querySelector('.texture-grid .texture-swatch').click()`);
  await waitFor(browser, `/Texture: /.test(document.querySelector('.material-editor')?.textContent ?? '')`, { timeout: 3000 });
  await settle(browser);
  const textured = await colourWell();
  check(
    'The colour field of a material with a texture is named Tint',
    textured.name === 'Tint',
    `${textured.role} "${textured.name}"`,
  );
  // Leave nothing behind: the texture material it added, and the library as it was.
  await evaluate(`[...document.querySelectorAll('button')].find((b) => /^Undo Add Texture Material/.test(b.title))?.click()`);
  await settle(browser);
  if (!libraryWasOpen) await clickButton('Textures');
  await settle(browser);
}
