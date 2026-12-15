// `npm run icons`: exports the icons from the artwork in src/assets/: the desktop installers' into
// electron/resources/ and the web app's into public/icons/, rendering with headless Chromium. The
// exported files are committed, so a build does not need this.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromePath } from './a11y-cdp.mjs';
import { icns, ico } from './icon-containers.mjs';

const FULL = 'src/assets/app-icon.svg';
const SMALL = 'src/assets/app-icon-small.svg';
/** The largest size drawn from the plain small version. */
const SMALL_UP_TO = 32;

const ICO_SIZES = [16, 24, 32, 48, 64, 256];
/** The `.icns` entry types that hold a PNG, with the pixel size of each. */
const ICNS_ENTRIES = [
  ['icp4', 16],
  ['icp5', 32],
  ['ic11', 32], // 16 at 2x
  ['ic12', 64], // 32 at 2x
  ['ic07', 128],
  ['ic08', 256],
  ['ic13', 256], // 128 at 2x
  ['ic09', 512],
  ['ic14', 512], // 256 at 2x
  ['ic10', 1024], // 512 at 2x
];

const chrome = chromePath();
const work = mkdtempSync(join(tmpdir(), 'boxelino-icons-'));
const rendered = new Map();

/** The mark as a PNG of `size` by `size` pixels, transparent outside its tile. */
function png(size) {
  let data = rendered.get(size);
  if (!data) {
    const source = resolve(size <= SMALL_UP_TO ? SMALL : FULL);
    const out = join(work, `${size}.png`);
    execFileSync(
      chrome,
      [
        '--headless=new',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        '--default-background-color=00000000',
        `--user-data-dir=${join(work, 'profile')}`,
        '--no-first-run',
        // A page rather than the SVG itself: Chromium makes no window narrower than a few hundred
        // pixels, but it does screenshot the size asked for, from the page's top left corner.
        `--window-size=${size},${size}`,
        `--screenshot=${out}`,
        page(source, size),
      ],
      { stdio: 'ignore' },
    );
    data = readFileSync(out);
    const [width, height] = [data.readUInt32BE(16), data.readUInt32BE(20)];
    if (width !== size || height !== size) throw new Error(`Rendered ${width}x${height} instead of ${size}x${size}`);
    rendered.set(size, data);
  }
  return data;
}

/** A file URL of a page that draws `source` at `size` in its top left corner. */
function page(source, size) {
  const file = join(work, `${size}.html`);
  const image = `<img src="${pathToFileURL(source)}" width="${size}" height="${size}">`;
  writeFileSync(file, `<!doctype html><style>html,body{margin:0;overflow:hidden}img{display:block}</style>${image}`);
  return pathToFileURL(file).href;
}

try {
  writeFileSync('electron/resources/icon.png', png(512));
  writeFileSync('electron/resources/icon.ico', ico(ICO_SIZES.map((size) => ({ size, data: png(size) }))));
  writeFileSync('electron/resources/icon.icns', icns(ICNS_ENTRIES.map(([type, size]) => ({ type, data: png(size) }))));
  console.log('Wrote electron/resources/icon.png, icon.ico and icon.icns');
  // The web app's: the manifest's two sizes and the one iOS puts on the home screen.
  mkdirSync('public/icons', { recursive: true });
  writeFileSync('public/icons/icon-192.png', png(192));
  writeFileSync('public/icons/icon-512.png', png(512));
  writeFileSync('public/icons/apple-touch-icon.png', png(180));
  console.log('Wrote public/icons/icon-192.png, icon-512.png and apple-touch-icon.png');
} finally {
  rmSync(work, { recursive: true, force: true });
}
