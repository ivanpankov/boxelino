// Where the site is served. One place, read by the guide's configuration, by the checks that serve the
// built guide, and by the tests that keep the app's link to it in step.

/** The site's address, with its closing slash. The app is published below it, in `app/`. */
export const SITE_URL = 'https://ivanpankov.github.io/boxelino/';

/** The path the site is served under: `/` on a domain of its own, a folder on a project page. */
export const BASE = new URL(SITE_URL).pathname;

/** The name of the site, as shown when a link to it is previewed. */
export const SITE_NAME = 'Boxelino';

/** The address of a page of the site, given its path below `guide/` without the extension. */
export function pageAddress(page: string): string {
  const clean = page.replace(/\.md$/, '').replace(/(^|\/)index$/, '$1');
  return new URL(clean, SITE_URL).href;
}

/** The address of the app. */
export const APP_URL = new URL('app/', SITE_URL).href;

/** The slogan: said on the front page, in the app's About box and to search engines. */
export const SLOGAN = 'Free 3D software for hobby enthusiasts.';

/** The picture a shared link shows, made by `npm run guide:screenshots`: its address, size and what it shows. */
export const PREVIEW_IMAGE = {
  url: new URL('social-card.png', SITE_URL).href,
  width: 1200,
  height: 630,
  alt: 'Boxelino, free 3D software for hobby enthusiasts, with a box being pulled up in the app.',
};

/** The app page's title and description, which search engines show for `app/`. */
export const APP_TITLE = 'Boxelino: free 3D modelling in your browser';
export const APP_DESCRIPTION =
  'Boxelino is a free 3D modeller that runs in your browser. Draw a shape, pull it into a solid and type exact sizes. No install, no account.';
