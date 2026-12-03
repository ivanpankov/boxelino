import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitepress';

/** Where the site is served: the repository's GitHub Pages address. The app is published below it, in `app/`. */
const BASE = '/boxelino/';

/** The app's small mark as the tab icon, taken from the app's own artwork so that there is one copy of it. */
const icon = readFileSync(new URL('../../src/assets/app-icon-small.svg', import.meta.url), 'utf8');

/**
 * A link to the published app. The app is not a page of the guide, so the link names a target:
 * the guide's router then leaves it alone and the browser loads it as a full page.
 */
const OPEN_APP = { text: 'Open Boxelino', link: '/app/', target: '_self' };

export default defineConfig({
  base: BASE,
  lang: 'en-US',
  title: 'Boxelino',
  titleTemplate: ':title | Boxelino user guide',
  description: 'The user guide for Boxelino, a push/pull 3D modeller that runs in the browser.',
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: `data:image/svg+xml,${encodeURIComponent(icon)}` }]],
  themeConfig: {
    nav: [OPEN_APP],
    sidebar: [{ text: 'User guide', items: [{ text: 'Home', link: '/' }] }],
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/ivanpankov/boxelino' }],
  },
});
