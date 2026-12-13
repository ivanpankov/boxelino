// The notice about the move of `npm run check:a11y`: the dialog the app shows at its old address, once.
// A headless browser is told that the old host is this machine, so the page really runs "at" it.
import { preview } from 'vite';
import { launch, press, settle, waitFor } from './a11y-cdp.mjs';

const OLD_HOST = 'ivanpankov.github.io';
const OPEN = `(() => { const d = document.querySelector('dialog[open]'); return d ? d.innerText.replace(/\\s+/g, ' ') : null; })()`;

export async function moveNoticeChecks({ check, checkNames }) {
  const server = await preview({
    preview: { port: 4184, strictPort: false, host: '127.0.0.1', allowedHosts: true },
    logLevel: 'silent',
  });
  const port = new URL(server.resolvedUrls.local[0]).port;
  const browser = await launch({ flags: [`--host-resolver-rules=MAP ${OLD_HOST} 127.0.0.1`] });
  try {
    const open = async () => {
      await browser.send('Page.navigate', { url: `http://${OLD_HOST}:${port}/` });
      await waitFor(browser, `!!document.querySelector('.empty-hint')`, {
        required: true,
        timeout: 15000,
        what: 'the app',
      });
      await settle(browser, 4);
    };

    await open();
    await waitFor(browser, `!!document.querySelector('dialog[open]')`, { required: true, what: 'the notice' });
    const text = await browser.evaluate(OPEN);
    check(
      'move notice: shown at the old address, with the new address and the advice to save a file',
      /boxelino\.com/.test(text) && /Save your work as a file/.test(text),
      text ?? '',
    );
    check(
      'move notice: the dialog has a name',
      await browser.evaluate(`!!document.querySelector('dialog[open]')?.getAttribute('aria-labelledby')`),
    );
    const focus = await browser.evaluate(
      `document.activeElement?.tagName + ':' + document.activeElement?.textContent.trim()`,
    );
    check('move notice: focus starts on its OK button', focus === 'BUTTON:OK', focus);
    await checkNames(browser, 'move notice');

    await press(browser, 'Escape');
    await settle(browser, 3);
    check('move notice: Escape closes it', (await browser.evaluate(OPEN)) === null);

    await open();
    await settle(browser, 10);
    check('move notice: not shown again at the next visit', (await browser.evaluate(OPEN)) === null);
  } finally {
    await browser.close();
    await server.close();
  }
}
