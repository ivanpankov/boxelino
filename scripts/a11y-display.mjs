// The forced-colours and UI-scale checks of `npm run check:a11y`.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { focusPageStart, mouse, press, settle, standInImagePicker, steady, waitFor } from './a11y-cdp.mjs';
import { seedRecent } from './a11y-submenu.mjs';

/** A screenshot, kept in the folder `A11Y_SHOTS` names, if it does. */
async function shot(browser, name) {
  const data = await browser.screenshot();
  if (process.env.A11Y_SHOTS) writeFileSync(join(process.env.A11Y_SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  return data;
}

/** How many pixels of a screenshot's rectangle are within 12 of each channel of each colour (`rgb(…)`). */
const countPixels = (browser, data, rect, colors) =>
  browser.evaluate(`(async () => {
    const image = new Image(); image.src = 'data:image/png;base64,${data}'; await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height); const g = canvas.getContext('2d'); g.drawImage(image, 0, 0);
    const r = ${JSON.stringify(rect)};
    const pixels = g.getImageData(Math.floor(r.x), Math.floor(r.y), Math.ceil(r.width), Math.ceil(r.height)).data;
    return ${JSON.stringify(colors)}.map((color) => {
      const want = color.match(/\\d+/g).slice(0, 3).map(Number);
      let n = 0;
      for (let i = 0; i < pixels.length; i += 4) if (want.every((w, k) => Math.abs(pixels[i + k] - w) <= 12)) n++;
      return n;
    });
  })()`);

const rectOf = (browser, expression) =>
  browser.evaluate(
    `(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
  );

const LINE = `document.querySelector('.tool-button[aria-label="Line"]')`;

export async function forcedColorChecks({ browser, check, setMedia, theme }) {
  const { evaluate } = browser;
  const canvasPixel = async () => {
    const r = await rectOf(browser, `document.querySelector('.viewport-canvas')`);
    const data = await shot(browser, `${theme}-canvas`);
    return evaluate(`(async () => { const image = new Image(); image.src = 'data:image/png;base64,${data}'; await image.decode();
      const c = new OffscreenCanvas(image.width, image.height); const g = c.getContext('2d'); g.drawImage(image, 0, 0);
      return [...g.getImageData(${Math.floor(r.x + r.width / 2)}, ${Math.floor(r.y + r.height - 20)}, 1, 1).data].join(); })()`);
  };
  const looks = () =>
    evaluate(`({ cube: getComputedStyle(document.querySelector('.vc-face')).backgroundColor,
      swatches: [...document.querySelectorAll('.swatch-fill')].map((s) => getComputedStyle(s).backgroundColor).join() })`);
  await settle(browser);
  const normal = await looks();
  const normalCanvas = await canvasPixel();

  await setMedia({ forcedColors: 'active' });
  await settle(browser);
  const system = await evaluate(`(() => Object.fromEntries(['Highlight', 'HighlightText', 'ButtonText'].map((name) => {
    const probe = document.createElement('i'); probe.style.cssText = 'forced-color-adjust:none;color:' + name; document.body.append(probe);
    const color = getComputedStyle(probe).color; probe.remove(); return [name, color]; })))()`);

  await evaluate(`${LINE}.click()`);
  await settle(browser);
  // As painted: the emulated Highlight is not opaque, so what shows is it over the page's colour.
  await evaluate(`(() => { const probe = document.createElement('div'); probe.id = 'a11y-probe';
    probe.style.cssText = 'forced-color-adjust:none;position:fixed;left:0;top:0;width:24px;height:24px;z-index:99;background:Canvas';
    probe.innerHTML = '<div style="forced-color-adjust:none;width:24px;height:24px;background:Highlight"></div>';
    document.body.append(probe); })()`);
  await settle(browser);
  const probe = await shot(browser, `${theme}-forced-probe`);
  const painted =
    await evaluate(`(async () => { const image = new Image(); image.src = 'data:image/png;base64,${probe}'; await image.decode();
    const c = new OffscreenCanvas(image.width, image.height); const g = c.getContext('2d'); g.drawImage(image, 0, 0);
    document.getElementById('a11y-probe').remove(); return 'rgb(' + [...g.getImageData(12, 12, 1, 1).data].slice(0, 3).join(', ') + ')'; })()`);
  const rect = await rectOf(browser, LINE);
  const data = await shot(browser, `${theme}-forced-active-tool`);
  const [fill, icon] = await countPixels(browser, data, rect, [painted, system.HighlightText]);
  check(
    'Forced colours: the active tool is filled in the highlight colour, with its icon visible (Pressed tool in forced colours)',
    fill > rect.width * rect.height * 0.4 && icon > 20,
    `${fill} highlight and ${icon} highlight-text pixels of ${Math.round(rect.width * rect.height)}`,
  );
  const pressedBorder = await evaluate(`getComputedStyle(${LINE}).borderTopColor`);
  check(
    'Forced colours: the active tool keeps no colour of the theme on its border',
    pressedBorder === system.Highlight,
    pressedBorder,
  );
  const border = await evaluate(
    `getComputedStyle(document.querySelector('.tool-button[aria-label="Select"]')).borderTopColor`,
  );
  check(
    'Forced colours: a button has a border',
    border === system.ButtonText,
    `${border}, ButtonText ${system.ButtonText}`,
  );

  // The focus outline, on a button that is not pressed and on one that is.
  for (const [what, predicate] of [
    ['a plain button', `el.getAttribute('aria-label') === 'Eraser'`],
    ['the pressed tool', `el.getAttribute('aria-label') === 'Line' && el.classList.contains('tool-button')`],
  ]) {
    await focusPageStart(browser);
    let found = false;
    for (let i = 0; i < 80 && !found; i++) {
      await press(browser, 'Tab');
      found = await evaluate(`(() => { const el = document.activeElement; return ${predicate}; })()`);
    }
    const outline = await evaluate(
      `(() => { const s = getComputedStyle(document.activeElement); return { style: s.outlineStyle, color: s.outlineColor, width: s.outlineWidth }; })()`,
    );
    const box = await rectOf(browser, 'document.activeElement');
    const around = { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: 3 };
    const [ring] = await countPixels(
      browser,
      await shot(browser, `${theme}-forced-focus-${what.split(' ').at(-1)}`),
      around,
      [painted],
    );
    check(
      `Forced colours: the focus outline shows around ${what}`,
      found && outline.style === 'solid' && outline.color === system.Highlight && ring > box.width,
      `${JSON.stringify(outline)}; ${ring} highlight pixels above it`,
    );
  }

  for (const [what, selector] of [
    ['a pressed panel button', '.panel-button.active'],
    ['the current scene tab', '.scene-tab'],
  ]) {
    if (selector === '.scene-tab') await evaluate(`document.querySelector('.scene-tab').click()`);
    await settle(browser);
    const state =
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector === '.scene-tab' ? '.scene-tab.active' : selector)});
      const s = getComputedStyle(el); return { background: s.backgroundColor, color: s.color }; })()`);
    check(
      `Forced colours: ${what} is in the highlight colours`,
      state.background === system.Highlight && state.color === system.HighlightText,
      JSON.stringify(state),
    );
  }
  await evaluate(
    `document.querySelector('.outline-name:not(:empty)') && [...document.querySelectorAll('.outline-name')][1].click()`,
  );
  await settle(browser);
  const row = await evaluate(
    `(() => { const el = document.querySelector('.outline-row.selected'); return el && getComputedStyle(el).backgroundColor; })()`,
  );
  check('Forced colours: a selected Outliner row is in the highlight colour', row === system.Highlight, String(row));

  const forced = await looks();
  check(
    'Forced colours: material swatches and the view cube keep their own colours',
    forced.cube === normal.cube && forced.swatches === normal.swatches,
    JSON.stringify({ normal: normal.cube, forced: forced.cube }),
  );
  await shot(browser, `${theme}-forced`);
  const forcedCanvas = await canvasPixel();
  check(
    'Forced colours: the 3D view keeps its theme colours',
    forcedCanvas === normalCanvas,
    `${normalCanvas} → ${forcedCanvas}`,
  );
}

// ------------------------------------------------------------------ UI scale

const CONTROLS = 'button, input, select, textarea, summary, [role=treeitem]';

/** Scrolls each shown control into view and says which cannot then be clicked, being cut off or covered. */
const unreachable = (browser, scope) =>
  browser.evaluate(`(() => {
    const out = [];
    let count = 0;
    for (const el of document.querySelectorAll(${JSON.stringify(scope)})) {
      for (const control of el.querySelectorAll(${JSON.stringify(CONTROLS)})) {
        if (!control.checkVisibility() || control.disabled) continue;
        count++;
        control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = control.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        const top = document.elementFromPoint(x, y);
        const inside = x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight;
        if (!inside || !(control === top || control.contains(top) || top?.closest('label')?.contains(control)))
          out.push((control.getAttribute('aria-label') || control.textContent.trim() || control.id || control.tagName) + ' at ' + Math.round(x) + ',' + Math.round(y) + (top ? ' under ' + top.className : ''));
      }
    }
    return { count, out };
  })()`);

async function checkReach(browser, check, where, scope) {
  const { count, out } = await unreachable(browser, scope);
  check(
    `At 200 % in 1280 × 800, every control ${where} can be reached (${count})`,
    count > 0 && !out.length,
    out.join('\n'),
  );
}

/** Presses at `from`, moves by `dx`, `dy` in steps and releases. */
async function drag(browser, from, dx, dy = 0) {
  const held = { button: 'left', buttons: 1 };
  await mouse(browser, from.x, from.y, { event: 'mouseMoved' });
  await mouse(browser, from.x, from.y, { event: 'mousePressed', extra: { ...held, clickCount: 1 } });
  for (let i = 1; i <= 8; i++) {
    await mouse(browser, from.x + (dx * i) / 8, from.y + (dy * i) / 8, { event: 'mouseMoved', extra: held });
  }
  await mouse(browser, from.x + dx, from.y + dy, { event: 'mouseReleased', extra: { button: 'left', clickCount: 1 } });
  await settle(browser);
}

const middle = async (browser, expression) => {
  const r = await rectOf(browser, expression);
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};

const CUBE_TURN = `document.querySelector('.vc-cube').style.transform`;

/** How the view cube turns under a drag of 40 × 12 px that starts on it. */
async function cubeDrag(browser) {
  await browser.evaluate(`document.querySelector('.vc-home').click()`);
  await steady(browser, CUBE_TURN);
  const from = await middle(browser, `document.querySelector('.viewcube')`);
  await drag(browser, from, 40, 12);
  await steady(browser, CUBE_TURN);
  return browser.evaluate(
    `document.querySelector('.vc-cube').style.transform.match(/-?[\\d.e-]+/g).slice(1).map((v) => Number(v).toFixed(3)).join()`,
  );
}

const size = (browser) =>
  browser.evaluate(`({ tool: ${LINE}.getBoundingClientRect().height, label: getComputedStyle(document.querySelector('.dimension-label') ?? document.querySelector('.viewport')).fontSize,
    viewportZoom: getComputedStyle(document.querySelector('.viewport')).zoom,
    canvas: (() => { const c = document.querySelector('.viewport-canvas').getBoundingClientRect(); const v = document.querySelector('.viewport'); return [Math.round(c.width), Math.round(c.height), v.clientWidth, v.clientHeight]; })() })`);

/** Runs in a 1280 × 800 window, opened at 100 %. */
export async function uiScaleChecks({ browser, check, chooseScale, reopen, theme }) {
  const { evaluate } = browser;
  const small = await size(browser);
  const turned100 = await cubeDrag(browser);

  await chooseScale(browser, 150);
  const bigger = await size(browser);
  check(
    'Choosing 150 % grows the menus and toolbars at once, and the view and its labels are not zoomed (UI scale applies at once)',
    Math.abs(bigger.tool / small.tool - 1.5) < 0.05 && bigger.viewportZoom === '1' && bigger.label === small.label,
    JSON.stringify({ at100: small, at150: bigger }),
  );
  await chooseScale(browser, 125);
  await reopen();
  const reloaded = await size(browser);
  check(
    '125 % is still there after a reload (Survives reload)',
    Math.abs(reloaded.tool / small.tool - 1.25) < 0.05,
    `${small.tool} → ${reloaded.tool}`,
  );

  await chooseScale(browser, 200);
  await settle(browser);
  const big = await size(browser);
  await shot(browser, `${theme}-scale-200`);
  const [cw, ch, vw, vh] = big.canvas;
  check(
    'At 200 % the 3D view still fills the space left (200 % in a small window)',
    cw === vw && ch === vh && cw >= 200 && ch >= 200,
    `canvas ${cw} × ${ch} in a viewport of ${vw} × ${vh}`,
  );
  const names = await evaluate(
    `[...document.querySelectorAll('.outline-name')].map((n) => Math.round(n.getBoundingClientRect().width))`,
  );
  check(
    'At 200 %, every Outliner name keeps room to be read and clicked',
    names.length > 0 && names.every((w) => w >= 60),
    `widths: ${names.join(', ')}`,
  );
  // Nothing of an area is drawn over the status bar below it.
  const over =
    await evaluate(`(() => { const bar = document.querySelector('.statusbar').getBoundingClientRect(); const out = new Set();
    for (let x = 4; x < innerWidth; x += 24) for (let y = bar.y + 3; y < bar.bottom - 2; y += 8) {
      const el = document.elementFromPoint(x, y); if (el && !el.closest('.statusbar')) out.add(el.className || el.tagName); }
    return [...out]; })()`);
  check('At 200 %, nothing spills over the status bar', !over.length, over.join(', '));
  await checkReach(browser, check, 'of the toolbars', '.viewbar, .toolbar');
  await checkReach(browser, check, 'on the view cube and scene tabs', '.viewcube, .scene-tabs');
  await checkReach(browser, check, 'in the panels', '.dock');
  await checkReach(browser, check, 'of the assistant pane', '.assistant');
  await evaluate(`document.querySelector('.dock').scrollTo(0, 0)`);

  const titles = await evaluate(`[...document.querySelectorAll('.menu-title')].map((t) => t.textContent)`);
  const lost = [];
  let items = 0;
  for (const title of titles) {
    await evaluate(
      `[...document.querySelectorAll('.menu-title')].find((t) => t.textContent === ${JSON.stringify(title)}).focus()`,
    );
    await settle(browser);
    const result = await unreachable(browser, '.menu:focus-within .menu-dropdown');
    items += result.count;
    lost.push(...result.out.map((line) => `${title}: ${line}`));
    await evaluate(`document.activeElement.blur()`);
  }
  await checkReach(browser, check, 'of the menu bar', '.menubar > .menu:first-child');
  check(
    `At 200 %, every menu item can be reached, scrolling the menu where needed (${items})`,
    items > 40 && !lost.length,
    lost.join('\n'),
  );

  // Ten recent files, the most there can be, in File's submenu.
  await seedRecent(
    browser,
    Array.from({ length: 10 }, (_, i) => `model-${i + 1}.boxe`),
  );
  // The list is read when focus comes into the menu from outside: Tab in from the start of the page, as a person does.
  // The menu bar's one Tab stop is the title last focused, so File is made it first.
  await evaluate(`(() => { document.querySelector('.menu-title').focus(); document.activeElement.blur(); })()`);
  await focusPageStart(browser);
  await press(browser, 'Tab');
  await waitFor(browser, `document.querySelector('.menu-item[aria-haspopup="menu"]')?.disabled === false`, {
    required: true,
    what: 'Recent to list the ten files',
  });
  await evaluate(`document.querySelector('.menu-item[aria-haspopup="menu"]').click()`);
  await settle(browser);
  await shot(browser, `${theme}-scale-200-recent`);
  const files = await unreachable(browser, '.menu-submenu.open');
  check(
    `At 200 %, every one of ten recent files can be reached in the submenu (${files.count})`,
    files.count === 10 && !files.out.length,
    files.out.join('\n'),
  );
  await evaluate(`document.activeElement.blur()`);

  for (const item of ['Preferences…', 'Keyboard Shortcuts…']) {
    await evaluate(
      `[...document.querySelectorAll('.menu-item')].find((e) => e.children[1].textContent === ${JSON.stringify(item)}).click()`,
    );
    await waitFor(browser, `!!document.querySelector('dialog')`);
    await settle(browser);
    await shot(browser, `${theme}-scale-200-${item.split(' ')[0].replace('…', '')}`);
    await checkReach(browser, check, `in the ${item.replace('…', '')} dialog`, 'dialog');
    await evaluate(`document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))`);
    await waitFor(browser, `!document.querySelector('dialog')`);
  }

  // The Import Image dialog, with Make seamless checked so that its settings are there to be reached.
  {
    const restorePicker = await standInImagePicker(browser, 'a11y-reach.png', {
      width: 160,
      height: 120,
      textured: true,
    });
    const libraryOpen = `!!document.querySelector('[data-focus-key="import image"]')`;
    if (!(await evaluate(libraryOpen)))
      await evaluate(
        `[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Textures').click()`,
      );
    await waitFor(browser, libraryOpen, { required: true, what: 'the texture library' });
    await evaluate(`document.querySelector('[data-focus-key="import image"]').click()`);
    await waitFor(browser, `!!document.querySelector('dialog.import-dialog[open]')`, {
      required: true,
      what: 'the Import Image dialog',
    });
    await evaluate(`document.querySelector('dialog.import-dialog input[type="checkbox"]').click()`);
    await waitFor(
      browser,
      `document.querySelector('dialog.import-dialog [role="status"]').textContent === 'Preview ready'`,
      {
        required: true,
        timeout: 10000,
        what: 'the preview',
      },
    );
    await settle(browser);
    await shot(browser, `${theme}-scale-200-Import-Image`);
    await checkReach(browser, check, 'in the Import Image dialog', 'dialog');
    await evaluate(`document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))`);
    await waitFor(browser, `!document.querySelector('dialog')`);
    await restorePicker();
  }

  // What measures the layout still follows the pointer.
  const dockWidth = () => evaluate(`document.querySelector('.dock').getBoundingClientRect().width`);
  const before = await dockWidth();
  await drag(browser, await middle(browser, `document.querySelector('.dock-resize')`), -60);
  const wider = await dockWidth();
  check(
    'At 200 %, dragging the dock edge 60 px widens the dock by 60 px',
    Math.abs(wider - before - 60) <= 1.5,
    `${before} → ${wider}`,
  );
  const paneWidth = () => evaluate(`document.querySelector('.assistant').getBoundingClientRect().width`);
  const pane = await paneWidth();
  await drag(browser, await middle(browser, `document.querySelector('.assistant-resize')`), 40);
  const narrower = await paneWidth();
  check(
    'At 200 %, dragging the assistant edge 40 px narrows the pane by 40 px, or to its limit',
    narrower < pane && Math.abs(pane - narrower - 40) <= 1.5,
    `${pane} → ${narrower}`,
  );
  const turned200 = await cubeDrag(browser);
  check(
    'At 200 %, dragging the view cube turns the view as far as the same drag does at 100 %',
    turned200 === turned100,
    `${turned100}\n${turned200}`,
  );
  // The Outliner drags its rows by what is under the pointer.
  await evaluate(`document.querySelector('.assistant-close').click()`);
  const rowAt = async (name) => {
    await evaluate(
      `document.querySelector('.outline-row[aria-label="${'${name}'}"]').scrollIntoView({ block: 'center' })`.replace(
        '${name}',
        name,
      ),
    );
    await settle(browser);
    return middle(browser, `document.querySelector('.outline-row[aria-label="${name}"] .outline-name')`);
  };
  await rowAt('House');
  const from = await rowAt('Shed');
  const to = await middle(browser, `document.querySelector('.outline-row[aria-label="House"] .outline-name')`);
  await drag(browser, from, to.x - from.x, to.y - from.y);
  const level = await evaluate(
    `document.querySelector('.outline-row[aria-label="Shed"]')?.getAttribute('aria-level') ?? 'moved into a closed group'`,
  );
  check('At 200 %, a row dragged onto a group in the Outliner moves into it', level !== '2', `Shed: ${level}`);
}
