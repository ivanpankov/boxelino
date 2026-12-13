/**
 * What the site tells search engines and link previews: the canonical link and preview tags of a page, and
 * the front page's structured data. The built site is read by `npm run check:site`, which also publishing runs.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  fillAppHead,
  previewTags,
  renderTag,
  softwareApplication,
  structuredData,
  type Tag,
} from '../guide/.vitepress/headTags';
import {
  APP_DESCRIPTION,
  APP_TITLE,
  APP_URL,
  pageAddress,
  PREVIEW_IMAGE,
  SITE_URL,
  SLOGAN,
} from '../guide/.vitepress/site';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
  description: string;
};

/** The content of the tag with this property or name, or undefined. */
const content = (tags: Tag[], key: string) =>
  tags.find(([, attributes]) => attributes.property === key || attributes.name === key)?.[1].content;

const draw = {
  title: 'Draw tools | Boxelino user guide',
  description: 'Rectangles, circles and arcs.',
  relativePath: 'tools/draw.md',
};

describe('page addresses', () => {
  it('are clean: no extension, and the front page is the site itself', () => {
    expect(pageAddress('tools/draw.md')).toBe(`${SITE_URL}tools/draw`);
    expect(pageAddress('getting-started.md')).toBe(`${SITE_URL}getting-started`);
    expect(pageAddress('index.md')).toBe(SITE_URL);
    expect(pageAddress('tutorials/index.md')).toBe(`${SITE_URL}tutorials/`);
  });

  it('name the app below the site', () => {
    expect(APP_URL).toBe(`${SITE_URL}app/`);
  });
});

describe('canonical link and preview tags', () => {
  const tags = previewTags(draw);

  it('name the page’s own address as canonical', () => {
    expect(tags).toContainEqual(['link', { rel: 'canonical', href: `${SITE_URL}tools/draw` }]);
  });

  it('give Open Graph the title, description, address, site name and a large picture with its text', () => {
    expect(content(tags, 'og:title')).toBe(draw.title);
    expect(content(tags, 'og:description')).toBe(draw.description);
    expect(content(tags, 'og:url')).toBe(`${SITE_URL}tools/draw`);
    expect(content(tags, 'og:site_name')).toBe('Boxelino');
    expect(content(tags, 'og:image')).toBe(PREVIEW_IMAGE.url);
    expect(content(tags, 'og:image:width')).toBe('1200');
    expect(content(tags, 'og:image:height')).toBe('630');
    expect(content(tags, 'og:image:alt')).toBe(PREVIEW_IMAGE.alt);
  });

  it('give Twitter the large card with the same text and picture', () => {
    expect(content(tags, 'twitter:card')).toBe('summary_large_image');
    expect(content(tags, 'twitter:title')).toBe(draw.title);
    expect(content(tags, 'twitter:description')).toBe(draw.description);
    expect(content(tags, 'twitter:image')).toBe(PREVIEW_IMAGE.url);
  });

  it('are left off the “not found” page', () => {
    expect(previewTags({ ...draw, relativePath: '404.md' })).toEqual([]);
  });

  it('say the picture is 1200 × 630 and have text for it', () => {
    expect([PREVIEW_IMAGE.width, PREVIEW_IMAGE.height]).toEqual([1200, 630]);
    expect(PREVIEW_IMAGE.alt.length).toBeGreaterThan(20);
  });
});

describe('structured data of the front page', () => {
  const [name, attributes, text = ''] = structuredData(manifest.version);
  const data = JSON.parse(text);

  it('is a JSON script tag', () => {
    expect([name, attributes]).toEqual(['script', { type: 'application/ld+json' }]);
  });

  it('describes free software: its name, the slogan, address, category, systems, price and version', () => {
    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'Boxelino',
      description: SLOGAN,
      url: SITE_URL,
      applicationCategory: 'DesignApplication',
      softwareVersion: manifest.version,
      offers: { '@type': 'Offer', price: '0' },
    });
    expect(data.operatingSystem).toContain('Windows');
    expect(data.operatingSystem).toContain('Web browser');
  });

  it('cannot be closed early by text in it', () => {
    const [, , script = ''] = structuredData('1.0.0</script><b>');
    expect(script).not.toContain('</script>');
    expect(JSON.parse(script).softwareVersion).toBe('1.0.0</script><b>');
    expect(softwareApplication('2.0.0').softwareVersion).toBe('2.0.0');
  });
});

describe('the slogan', () => {
  it('is the one in package.json', () => {
    expect(manifest.description).toBe(SLOGAN);
  });
});

describe('the app page', () => {
  const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const page = fillAppHead(source);

  it('has the title and description of the app, from one place', () => {
    expect(source).toContain('<title>%APP_TITLE%</title>');
    expect(page).toContain(`<title>${APP_TITLE}</title>`);
    expect(page).toContain(`<meta name="description" content="${APP_DESCRIPTION}" />`);
    expect(page).not.toContain('%APP_');
    expect(APP_DESCRIPTION.length).toBeLessThanOrEqual(160);
  });

  it('names its own address as canonical, and carries the preview tags', () => {
    expect(page).toContain(`<link rel="canonical" href="${APP_URL}" />`);
    expect(page).toContain(`<meta property="og:url" content="${APP_URL}" />`);
    expect(page).toContain(`<meta property="og:image" content="${PREVIEW_IMAGE.url}" />`);
    expect(page).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(page.indexOf('og:url')).toBeLessThan(page.indexOf('</head>'));
  });

  it('lets the page be zoomed', () => {
    expect(page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1" />');
    expect(page).not.toMatch(/user-scalable|maximum-scale/);
  });
});

describe('tags written as HTML', () => {
  it('escape what could end an attribute or a tag', () => {
    expect(renderTag(['meta', { property: 'og:title', content: 'A "b" & <c>' }])).toBe(
      '<meta property="og:title" content="A &quot;b&quot; &amp; &lt;c>" />',
    );
  });
});
