import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vitepress';
import { previewTags, structuredData } from './headTags';
import { APP_URL, BASE, SITE_URL } from './site';
import { readVideoList } from './videoList';
import { videoPage } from './videoPage';
import { watchLinks } from './watchLinks';

/** The app's small mark as the tab icon, taken from the app's own artwork so that there is one copy of it. */
const icon = readFileSync(new URL('../../src/assets/app-icon-small.svg', import.meta.url), 'utf8');

/** The app's version, for the front page's structured data. */
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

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
      { text: 'Touch and pen', link: '/touch' },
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
    text: 'Tutorials',
    items: [
      { text: 'All tutorials', link: '/tutorials/' },
      { text: 'A bookshelf', link: '/tutorials/bookshelf' },
      { text: 'A box for 3D printing', link: '/tutorials/print-box' },
      { text: 'Videos', link: '/videos' },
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
      { text: 'Privacy', link: '/privacy' },
    ],
  },
];

export default defineConfig({
  base: BASE,
  // Addresses without `.html`, the ones the sitemap and the canonical links give. GitHub Pages serves both.
  cleanUrls: true,
  lang: 'en-US',
  title: 'Boxelino',
  titleTemplate: ':title | Boxelino user guide',
  description: 'The user guide for Boxelino, a push/pull 3D modeller that runs in the browser.',
  // Code colours that keep 4.5:1 on the code blocks, comments included.
  markdown: {
    theme: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
    // A link to the tutorial video, where a section has one published.
    config: (md) => {
      const videos = readVideoList();
      watchLinks(md, videos);
      videoPage(md, videos);
    },
  },
  // Snippets that pages include; not pages of their own.
  srcExclude: ['parts/**'],
  // The canonical link and preview tags of every page, and the front page's structured data.
  transformHead: ({ pageData, title, description }) => [
    ...previewTags({ title, description, relativePath: pageData.relativePath }),
    ...(pageData.relativePath === 'index.md' ? [structuredData(version)] : []),
  ],
  // The sitemap lists the pages, and the app, which is no page of the guide; not the "not found" page.
  sitemap: {
    hostname: SITE_URL,
    transformItems: (items) => [...items.filter((item) => !/(^|\/)404(\.html)?$/.test(item.url)), { url: APP_URL }],
  },
  // Crawlers may read everything, and the sitemap is named. It is written here, not kept as a file, so that
  // its address is the site's one address.
  buildEnd: ({ outDir }) =>
    writeFileSync(join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`),
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: `data:image/svg+xml,${encodeURIComponent(icon)}` }]],
  themeConfig: {
    // The front page has no side menu, so the same list is also in the top bar of every page.
    nav: [{ text: 'Contents', items: PAGES }, OPEN_APP],
    sidebar: PAGES,
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/ivanpankov/boxelino' }],
  },
});
