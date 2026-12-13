// The picture a shared link to the site shows, 1200 × 630: the app's mark, its name and slogan, and a
// picture of the app. `npm run guide:screenshots` makes it with the guide's other pictures, from a
// screenshot of the app it has just drawn in, so the card shows the app as it is.
import { readFileSync } from 'node:fs';
import { launch, settle, waitFor } from './a11y-cdp.mjs';

export const CARD = { width: 1200, height: 630 };

const MARK = readFileSync(new URL('../src/assets/app-icon.svg', import.meta.url), 'utf8').replace(/<!--[^]*?-->/g, '');
const { description: SLOGAN } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** The card as a page: the mark and the words on the left, the picture of the app breaking out at the right. */
export const cardPage = (appPicture) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Boxelino</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: ${CARD.width}px; height: ${CARD.height}px; overflow: hidden; }
  body {
    position: relative;
    font-family: 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif;
    color: #fff;
    background: linear-gradient(120deg, #0f2557 0%, #17408f 60%, #2f6fed 100%);
  }
  .mark { position: absolute; left: 72px; top: 72px; width: 128px; height: 128px; }
  .mark svg { width: 100%; height: 100%; display: block; }
  h1 { position: absolute; left: 72px; top: 226px; margin: 0; font-size: 104px; font-weight: 700; letter-spacing: -2px; line-height: 1; }
  .slogan { position: absolute; left: 72px; top: 356px; width: 520px; margin: 0; font-size: 44px; font-weight: 600; line-height: 1.2; color: #e4edff; }
  .plain { position: absolute; left: 72px; top: 520px; margin: 0; font-size: 28px; color: #a9c4fb; }
  .app {
    position: absolute; left: 640px; top: 96px; width: 640px; height: 460px;
    border-radius: 18px; overflow: hidden; background: #fff;
    box-shadow: 0 24px 60px rgba(4, 12, 40, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.25);
  }
  .app img { display: block; width: 100%; height: 100%; }
</style>
<body>
  <div class="mark">${MARK}</div>
  <h1>Boxelino</h1>
  <p class="slogan">${SLOGAN}</p>
  <p class="plain">In your browser. No install, no account.</p>
  <div class="app"><img alt="" src="data:image/png;base64,${appPicture}"></div>
</body></html>`;

/** Draws the card around a PNG of the app, given as base64, and returns the card as a PNG buffer. */
export async function drawCard(appPicture) {
  const browser = await launch(CARD);
  try {
    await browser.send('Emulation.setDeviceMetricsOverride', { ...CARD, deviceScaleFactor: 1, mobile: false });
    await browser.send('Page.navigate', {
      url: `data:text/html;charset=utf-8,${encodeURIComponent(cardPage(appPicture))}`,
    });
    await waitFor(browser, `document.querySelector('.app img')?.complete === true`, {
      required: true,
      what: 'the picture of the app in the card',
    });
    await browser.evaluate(`document.fonts.ready.then(() => true)`);
    await settle(browser, 3);
    const { data } = await browser.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, ...CARD, scale: 1 },
    });
    return Buffer.from(data, 'base64');
  } finally {
    await browser.close();
  }
}
