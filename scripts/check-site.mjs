// Reads the built site (`npm run build` in guide/) as a search engine or a link preview would, and fails when
// a page lacks what the spec asks of it: the title and description, the canonical link, the preview tags, the
// sitemap, robots.txt, the front page's structured data and the preview picture. Publishing runs it too.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const SITE = 'guide/.vitepress/dist';
const root = (path) => fileURLToPath(new URL(path, import.meta.url));
const { SITE_URL, APP_URL, APP_TITLE, APP_DESCRIPTION, PREVIEW_IMAGE, SLOGAN, pageAddress } = (
  await runnerImport(root('../guide/.vitepress/site.ts'))
).module;

const problems = [];
const expect = (condition, message) => condition || problems.push(message);

if (!existsSync(`${SITE}/index.html`)) throw new Error(`No ${SITE}/index.html: run \`npm run build\` in guide/ first`);

/** Every page of the built guide below the site, as its file; the app and the "not found" page are no pages of the guide. */
const files = readdirSync(SITE, { recursive: true })
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => path.endsWith('.html') && !path.startsWith('app/') && path !== '404.html');

/** The content of a tag of the head: `<meta property="og:title" content="…">`, or a link's `href`. */
function tag(html, pattern, attribute) {
  const found = new RegExp(`<${pattern}[^>]*>`).exec(html)?.[0];
  return (
    found && new RegExp(`${attribute}="([^"]*)"`).exec(found)?.[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&')
  );
}
const decode = (text) => text?.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&');

const descriptions = new Map();
const addresses = [];
for (const file of files) {
  const html = readFileSync(`${SITE}/${file}`, 'utf8');
  const address = pageAddress(file.replace(/\.html$/, '.md'));
  addresses.push(address);
  const at = `${file}:`;
  expect(tag(html, 'link rel="canonical"', 'href') === address, `${at} canonical link is not ${address}`);
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1];
  const description = decode(tag(html, 'meta name="description"', 'content'));
  expect(title, `${at} no title`);
  expect(description, `${at} no description`);
  expect(descriptions.get(description) === undefined, `${at} same description as ${descriptions.get(description)}`);
  descriptions.set(description, file);
  const og = (property) => decode(tag(html, `meta property="${property}"`, 'content'));
  expect(og('og:title') === decode(title), `${at} og:title is not the title`);
  expect(og('og:description') === description, `${at} og:description is not the description`);
  expect(og('og:url') === address, `${at} og:url is not ${address}`);
  expect(og('og:site_name') === 'Boxelino', `${at} og:site_name is not Boxelino`);
  expect(og('og:image') === PREVIEW_IMAGE.url, `${at} og:image is not the preview picture`);
  expect(og('og:image:alt'), `${at} no og:image:alt`);
  expect(
    tag(html, 'meta name="twitter:card"', 'content') === 'summary_large_image',
    `${at} twitter:card is not summary_large_image`,
  );
}

// The front page.
const front = readFileSync(`${SITE}/index.html`, 'utf8');
const frontDescription = decode(tag(front, 'meta name="description"', 'content')) ?? '';
expect(
  /<title>Boxelino: free 3D modelling software for hobby enthusiasts<\/title>/.test(front),
  'index.html: the title is not "Boxelino: free 3D modelling software for hobby enthusiasts"',
);
expect(
  frontDescription.length <= 160,
  `index.html: the description is ${frontDescription.length} characters, over 160`,
);
for (const word of ['free', 'browser', 'no account', 'Windows'])
  expect(
    frontDescription.toLowerCase().includes(word.toLowerCase()),
    `index.html: the description does not say "${word}"`,
  );
const ld = /<script type="application\/ld\+json">([^<]*)<\/script>/.exec(front)?.[1];
if (!ld) problems.push('index.html: no structured data');
else {
  const data = JSON.parse(ld);
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(
    data['@type'] === 'SoftwareApplication' && data.name === 'Boxelino',
    'index.html: structured data is not Boxelino as SoftwareApplication',
  );
  expect(data.description === SLOGAN, 'index.html: structured data does not carry the slogan');
  expect(data.offers?.price === '0', 'index.html: structured data has no price of 0');
  expect(data.operatingSystem?.includes('Windows'), 'index.html: structured data does not name Windows');
  expect(data.softwareVersion === version, `index.html: structured data version is not ${version}`);
}

// The sitemap: every page once, the app, and no "not found" page.
const sitemap = existsSync(`${SITE}/sitemap.xml`) ? readFileSync(`${SITE}/sitemap.xml`, 'utf8') : '';
const listed = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
expect(sitemap !== '', 'no sitemap.xml');
for (const address of [...addresses, APP_URL])
  expect(listed.filter((entry) => entry === address).length === 1, `sitemap.xml does not list ${address} exactly once`);
for (const entry of listed) {
  expect(!/404/.test(entry), `sitemap.xml lists ${entry}`);
  expect([...addresses, APP_URL].includes(entry), `sitemap.xml lists ${entry}, which is no page`);
}

// robots.txt.
const robots = existsSync(`${SITE}/robots.txt`) ? readFileSync(`${SITE}/robots.txt`, 'utf8') : '';
expect(
  /^User-agent: \*$/m.test(robots) && /^Allow: \/$/m.test(robots) && !/^Disallow: ./m.test(robots),
  'robots.txt does not allow every page',
);
expect(robots.includes(`Sitemap: ${SITE_URL}sitemap.xml`), `robots.txt does not name ${SITE_URL}sitemap.xml`);

// The app's page, `dist/index.html`, which `npm run build` makes and the site carries as `app/`.
if (!existsSync('dist/index.html')) problems.push('no dist/index.html: run `npm run build` first');
else {
  const app = readFileSync('dist/index.html', 'utf8');
  const at = 'the app page:';
  expect(new RegExp(`<title>${APP_TITLE}</title>`).test(app), `${at} the title is not "${APP_TITLE}"`);
  expect(
    decode(tag(app, 'meta name="description"', 'content')) === APP_DESCRIPTION,
    `${at} the description is not the app's`,
  );
  expect(tag(app, 'link rel="canonical"', 'href') === APP_URL, `${at} the canonical link is not ${APP_URL}`);
  expect(tag(app, 'meta property="og:url"', 'content') === APP_URL, `${at} og:url is not ${APP_URL}`);
  expect(
    tag(app, 'meta property="og:image"', 'content') === PREVIEW_IMAGE.url,
    `${at} og:image is not the preview picture`,
  );
  expect(
    tag(app, 'meta name="twitter:card"', 'content') === 'summary_large_image',
    `${at} twitter:card is not summary_large_image`,
  );
  const viewport = tag(app, 'meta name="viewport"', 'content') ?? '';
  expect(!/user-scalable|maximum-scale/.test(viewport), `${at} the viewport forbids zooming: ${viewport}`);
}

// The preview picture is 1200 × 630.
const picture = `${SITE}/social-card.png`;
if (!existsSync(picture)) problems.push('no social-card.png');
else {
  const png = readFileSync(picture);
  const size = [png.readUInt32BE(16), png.readUInt32BE(20)];
  expect(
    size[0] === PREVIEW_IMAGE.width && size[1] === PREVIEW_IMAGE.height,
    `social-card.png is ${size.join(' × ')}, not 1200 × 630`,
  );
}

if (problems.length) {
  console.error(`The built site has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `The built site is as the spec asks: ${files.length} pages with their tags, the sitemap, robots.txt and the preview picture.`,
);
