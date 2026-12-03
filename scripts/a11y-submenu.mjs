// The File → Recent submenu checks of `npm run check:a11y`.
import { focusPageStart, mouse, press, settle, waitFor } from './a11y-cdp.mjs';

/**
 * Puts files into the app's recent list, the first of `names` newest. A headless browser cannot pick
 * a file, so their handles lead nowhere: opening one gives the message for a file that has gone.
 */
export const seedRecent = (browser, names) =>
  browser.evaluate(`new Promise((resolve, reject) => {
    const open = indexedDB.open('boxelino', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('handles', 'readwrite');
      ${JSON.stringify(names)}.forEach((name, i) =>
        tx.objectStore('handles').put({ ref: { id: 'seed-' + i, name }, handle: {}, usedAt: Date.now() - i }, 'seed-' + i));
      tx.oncomplete = () => { open.result.close(); resolve(true); };
      tx.onerror = () => reject(tx.error);
    };
  })`);

export async function submenuChecks({ browser, check, checkNames, axTree }) {
  const { evaluate } = browser;
  const key = async (name) => {
    await press(browser, name);
    await settle(browser);
  };
  const focused = () =>
    evaluate(
      `(() => { const el = document.activeElement; return !el || el === document.body ? 'BODY' : (el.querySelector('.menu-label') ?? el).textContent; })()`,
    );
  /** Which menu is open, and whether the submenu is. */
  const shown = () =>
    evaluate(`(() => {
      const open = (el) => getComputedStyle(el).display !== 'none';
      const menus = [...document.querySelectorAll('.menu')].filter((m) => open(m.querySelector('.menu-dropdown'))).map((m) => m.querySelector('.menu-title').textContent);
      const submenu = [...document.querySelectorAll('.menu-submenu')].some(open);
      return menus.join() + (submenu ? ' + submenu' : '');
    })()`);
  /** Opens File; the list is read as the menu opens, and Recent is then enabled when there are `files`. */
  const openFile = async (files = true) => {
    await focusPageStart(browser);
    await evaluate(`document.querySelector('#menu-title-file').focus()`);
    await waitFor(browser, `${recent}?.disabled === ${!files}`);
    await settle(browser);
  };
  const downTo = async (label) => {
    const walked = [];
    for (let i = 0; i < 12 && walked.at(-1) !== label; i++) {
      await key('ArrowDown');
      walked.push(await focused());
    }
    return walked;
  };
  const recent = `[...document.querySelectorAll('.menu-item')].find((e) => e.getAttribute('aria-haspopup') === 'menu')`;
  /** Recent, and the submenus there are, as assistive technology gets them. */
  const reported = async () => {
    const tree = await axTree(browser);
    const item = tree.find((n) => n.role?.value === 'menuitem' && n.name?.value === 'Recent');
    const of = (name) => item?.properties?.find((p) => p.name === name)?.value.value;
    return {
      hasPopup: of('hasPopup'),
      expanded: of('expanded'),
      menus: tree.filter((n) => n.role?.value === 'menu' && n.name?.value === 'Recent').length,
    };
  };

  // ------------------------------------------------ nothing recent
  await openFile(false);
  const disabled = await evaluate(`${recent}.disabled`);
  let walked = await downTo('Save');
  check(
    'With no recent files Recent is disabled, and the arrows pass from Open… to Save (A disabled submenu)',
    disabled && walked.join() === 'New,Open…,Save',
    `disabled=${disabled}; ${walked.join(' → ')}`,
  );
  await key('Escape');

  // ------------------------------------------------ in and out by keyboard
  const names = Array.from({ length: 10 }, (_, i) => `model-${i + 1}.boxe`);
  await seedRecent(browser, names);
  await openFile();
  walked = await downTo('Recent');
  const closed = await reported();
  const steps = [];
  await key('ArrowRight');
  steps.push(`${await focused()} (${await shown()})`);
  const opened = await reported();
  await checkNames(browser, 'With the Recent submenu open');
  await key('ArrowDown');
  steps.push(`${await focused()} (${await shown()})`);
  await key('End');
  steps.push(`${await focused()} (${await shown()})`);
  await key('ArrowRight');
  steps.push(`${await focused()} (${await shown()})`);
  await key('ArrowLeft');
  steps.push(`${await focused()} (${await shown()})`);
  check(
    'Right opens the submenu on its first file, the arrows and End stay in it, Left returns to Recent (In and out)',
    walked.at(-1) === 'Recent' &&
      steps.join('; ') ===
        'model-1.boxe (File + submenu); model-2.boxe (File + submenu); model-10.boxe (File + submenu); model-10.boxe (File + submenu); Recent (File)',
    steps.join('; '),
  );
  check(
    'Recent says it has a submenu and whether it is open, and the open one is a menu named after it (What is reported)',
    closed.hasPopup === 'menu' &&
      closed.expanded === false &&
      closed.menus === 0 &&
      opened.expanded === true &&
      opened.menus === 1,
    JSON.stringify({ closed, opened }),
  );
  await key('ArrowDown');
  check(
    'Down from Recent goes on down the File menu, not into the files',
    (await focused()) === 'Save',
    await focused(),
  );
  await key('ArrowRight');
  check(
    'Right on another item still opens the menu beside (Other items keep their arrows)',
    (await shown()) === 'Edit',
    await shown(),
  );
  await key('Escape');

  // ------------------------------------------------ Escape twice, during a line
  const canvas = await evaluate(
    `(() => { const r = document.querySelector('.viewport-canvas').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
  );
  const move = async (fx) => {
    await mouse(browser, canvas.x + canvas.width * fx, canvas.y + canvas.height * 0.9, { event: 'mouseMoved' });
    await settle(browser);
    return evaluate(`document.querySelector('.vcb-value').textContent`);
  };
  await focusPageStart(browser);
  await press(browser, 'l');
  await mouse(browser, canvas.x + canvas.width * 0.3, canvas.y + canvas.height * 0.85);
  await openFile();
  await downTo('Recent');
  await key('Enter');
  const inside = `${await focused()} (${await shown()})`;
  await key('Escape');
  const first = `${await focused()} (${await shown()})`;
  await key('Escape');
  const second = `${await focused()} (${await shown()})`;
  const lengths = [await move(0.5), await move(0.7)];
  check(
    'Enter opens the submenu; Escape closes only it, again closes the menu, and the line goes on (Escape twice)',
    inside === 'model-1.boxe (File + submenu)' &&
      first === 'Recent (File)' &&
      second === 'BODY ()' &&
      lengths[0] !== '' &&
      lengths[0] !== lengths[1],
    `${inside}; ${first}; ${second}; lengths ${lengths.join(' → ')}`,
  );
  await press(browser, 'Escape');
  await press(browser, ' ');

  // ------------------------------------------------ Space, then open a file
  await openFile();
  await downTo('Recent');
  await key(' ');
  const bySpace = `${await focused()} (${await shown()})`;
  check('Space opens the submenu too', bySpace === 'model-1.boxe (File + submenu)', bySpace);
  await key('Enter');
  await waitFor(browser, `/save/i.test(document.querySelector('dialog')?.textContent ?? '')`);
  const dialog = () => evaluate(`document.querySelector('dialog')?.textContent ?? ''`);
  const asked = await dialog();
  const menus = await shown();
  await evaluate(
    `[...document.querySelectorAll('dialog button')].find((b) => /Don.t save/i.test(b.textContent))?.click()`,
  );
  await waitFor(browser, `(document.querySelector('dialog')?.textContent ?? '').includes('could not be opened')`);
  const told = await dialog();
  check(
    'Enter on a file runs it and closes the menus: it asks about unsaved work, then says the file has gone (Open a file)',
    menus === '' && /save/i.test(asked) && told.includes('model-1.boxe could not be opened'),
    `menus open: "${menus}"\nasked: ${asked}\ntold: ${told}`,
  );
  await evaluate(`document.querySelector('dialog button')?.click()`);
  await waitFor(browser, `!document.querySelector('dialog')`);
}
