// What the site tells search engines and link previews, written into each page's head at build time
// from the page's own title and description, so that no page needs its tags written by hand.
// It uses nothing but plain data, so that the tests can read it without VitePress.
import {
  APP_DESCRIPTION,
  APP_TITLE,
  APP_URL,
  pageAddress,
  PREVIEW_IMAGE,
  SITE_NAME,
  SITE_URL,
  SLOGAN,
} from './site.ts';

/** A tag of the page's head: its name, its attributes and, for a script, its text. */
export type Tag =
  [name: string, attributes: Record<string, string>] | [name: string, attributes: Record<string, string>, text: string];

/** What a page says about itself: the title and description it shows, and its file below `guide/`. */
export interface PageHead {
  title: string;
  description: string;
  relativePath: string;
}

const meta = (property: string, content: string, key: 'property' | 'name' = 'property'): Tag => [
  'meta',
  { [key]: property, content },
];

/**
 * The canonical link and the Open Graph and Twitter card tags of a page: its title, description and clean
 * address, the site's name and the large preview picture. The "not found" page has none.
 */
export function previewTags({ title, description, relativePath }: PageHead): Tag[] {
  if (relativePath === '404.md') return [];
  const address = pageAddress(relativePath);
  return [
    ['link', { rel: 'canonical', href: address }],
    meta('og:type', 'website'),
    meta('og:site_name', SITE_NAME),
    meta('og:title', title),
    meta('og:description', description),
    meta('og:url', address),
    meta('og:image', PREVIEW_IMAGE.url),
    meta('og:image:width', String(PREVIEW_IMAGE.width)),
    meta('og:image:height', String(PREVIEW_IMAGE.height)),
    meta('og:image:alt', PREVIEW_IMAGE.alt),
    meta('twitter:card', 'summary_large_image', 'name'),
    meta('twitter:title', title, 'name'),
    meta('twitter:description', description, 'name'),
    meta('twitter:image', PREVIEW_IMAGE.url, 'name'),
    meta('twitter:image:alt', PREVIEW_IMAGE.alt, 'name'),
  ];
}

/** Boxelino as software, in schema.org's words, for the front page. */
export function softwareApplication(version: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    description: SLOGAN,
    url: SITE_URL,
    image: PREVIEW_IMAGE.url,
    applicationCategory: 'DesignApplication',
    operatingSystem: 'Web browser, Windows, Linux',
    softwareVersion: version,
    isAccessibleForFree: true,
    license: 'https://www.apache.org/licenses/LICENSE-2.0',
    installUrl: APP_URL,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
}

/** The script tag that holds the structured data. A `<` is escaped, so that no text can close the tag. */
export const structuredData = (version: string): Tag => [
  'script',
  { type: 'application/ld+json' },
  JSON.stringify(softwareApplication(version)).replaceAll('<', '\\u003c'),
];

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** A tag as HTML, for pages that are not made by VitePress. */
export function renderTag([name, attributes, text]: Tag): string {
  const attrs = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escape(value)}"`)
    .join('');
  return text === undefined ? `<${name}${attrs} />` : `<${name}${attrs}>${text}</${name}>`;
}

/**
 * The app's page, `index.html`: the title and description take the place of `%APP_TITLE%` and `%APP_DESCRIPTION%`,
 * and the canonical link and preview tags are added, with the app's address below the site's.
 */
export function fillAppHead(html: string): string {
  const tags = previewTags({ title: APP_TITLE, description: APP_DESCRIPTION, relativePath: 'app/index.md' });
  return html
    .replaceAll('%APP_TITLE%', escape(APP_TITLE))
    .replaceAll('%APP_DESCRIPTION%', escape(APP_DESCRIPTION))
    .replace('</head>', `${tags.map((tag) => `  ${renderTag(tag)}\n`).join('')}  </head>`);
}
