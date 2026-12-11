import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitepress';
import { readVideoList } from './videoList';
import { watchLinks } from './watchLinks';

/** Where the site is served: the repository's GitHub Pages address. The app is published below it, in `app/`. */
const BASE = '/boxelino/';

/** The app's small mark as the tab icon, taken from the app's own artwork so that there is one copy of it. */
const icon = readFileSync(new URL('../../src/assets/app-icon-small.svg', import.meta.url), 'utf8');

/**
 * A link to the published app. The app is not a page of the guide, so the link names a target:
 * the guide's router then leaves it alone and the browser loads it as a full page.
 */
const OPEN_APP = { text: 'Open Boxelino', link: '/app/', target: '_self' };

/** Every page of the guide, in its groups. */
const PAGES = [
  {
    text: 'Start here',
    items: [
      { text: 'Home', link: '/' },
      { text: 'Getting started', link: '/getting-started' },
      { text: 'The basics', link: '/basics' },
    ],
  },
  {
    text: 'Tools',
    items: [
      { text: 'Basic', link: '/tools/basic' },
      { text: 'Draw', link: '/tools/draw' },
      { text: 'Modify', link: '/tools/modify' },
      { text: 'Construction', link: '/tools/construction' },
      { text: 'Annotation', link: '/tools/annotation' },
      { text: 'Materials', link: '/tools/materials' },
      { text: 'Camera', link: '/tools/camera' },
    ],
  },
  {
    text: 'Your model',
    items: [
      { text: 'Organising', link: '/organising' },
      { text: 'Presenting', link: '/presenting' },
      { text: 'Files', link: '/files' },
    ],
  },
  {
    text: 'Claude',
    items: [
      { text: 'AI assistant', link: '/ai-assistant' },
      { text: 'Claude Code', link: '/claude-code' },
    ],
  },
  {
    text: 'Reference',
    items: [
      { text: 'Preferences', link: '/preferences' },
      { text: 'Accessibility', link: '/accessibility' },
      { text: 'Desktop app', link: '/desktop-app' },
      { text: 'Keyboard shortcuts', link: '/shortcuts' },
    ],
  },
];

export default defineConfig({
  base: BASE,
  lang: 'en-US',
  title: 'Boxelino',
  titleTemplate: ':title | Boxelino user guide',
  description: 'The user guide for Boxelino, a push/pull 3D modeller that runs in the browser.',
  // Code colours that keep 4.5:1 on the code blocks, comments included.
  markdown: {
    theme: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
    // A link to the tutorial video, where a section has one published.
    config: (md) => watchLinks(md, readVideoList()),
  },
  // Snippets that pages include; not pages of their own.
  srcExclude: ['parts/**'],
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: `data:image/svg+xml,${encodeURIComponent(icon)}` }]],
  themeConfig: {
    // The front page has no side menu, so the same list is also in the top bar of every page.
    nav: [{ text: 'Contents', items: PAGES }, OPEN_APP],
    sidebar: PAGES,
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/ivanpankov/boxelino' }],
  },
});
