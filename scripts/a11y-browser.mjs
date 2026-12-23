// Which browser `npm run check:a11y` drives: `--browser=chromium` (the default) or `--browser=firefox`.
// Both drivers give the sections the same browser interface (see the top of a11y-cdp.mjs); what only
// one of them can do is a capability, which a section lists in its `needs`.
import { launch as launchChromium } from './a11y-cdp.mjs';
import { launch as launchFirefox } from './a11y-firefox.mjs';

/** What each driver can do beyond the shared interface. */
export const CAPABILITIES = {
  chromium: {
    axTree: 'the accessibility tree',
    touch: 'touch emulation',
  },
  firefox: {},
};

const requested = process.argv.find((arg) => arg.startsWith('--browser='))?.split('=')[1] ?? 'chromium';
if (!(requested in CAPABILITIES)) {
  console.error(`--browser is chromium or firefox, not "${requested}"`);
  process.exit(2);
}

/** `chromium` or `firefox`. */
export const browserName = requested;
/** The name to print for the chosen browser. */
export const browserTitle = { chromium: 'Chromium', firefox: 'Firefox' }[requested];
/** What a capability is, in words. */
export const describe = (need) => CAPABILITIES.chromium[need] ?? need;
/** Starts a fresh browser of the chosen kind with one blank page. */
export const launch = requested === 'firefox' ? launchFirefox : launchChromium;

/** The capabilities (`needs`) of `browser` that its driver lacks. */
export const missing = (needs = [], browser = requested) => needs.filter((need) => !(need in CAPABILITIES[browser]));
/** The browsers that have everything a section needs. */
export const browsersFor = (needs = []) =>
  Object.keys(CAPABILITIES).filter((browser) => !missing(needs, browser).length);
