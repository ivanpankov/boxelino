// `npm run texture-packs -- <folder>`: makes the public texture packs and the starter set from the
// app's own code, in headless Chromium. For each of the 26 built-in textures it draws 512 px,
// encodes a JPEG the way Import Image does, and gives it the library's name, group and size. It writes,
// from one run so that the pictures are the same byte for byte everywhere:
//
//   <folder>/index.json         the list of packs, as Get Textures… reads it
//   <folder>/<group>.boxe       one pack per group (wood.boxe, masonry.boxe, …): a valid .boxe with no geometry
//   src/textures/starter.boxe   the eight textures the list starts with
//
// The folder is the one that is published to the textures repository (docs/releasing.md). Set
// CHROME_PATH to use another Chromium.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { launch, waitFor } from './a11y-cdp.mjs';

const out = process.argv[2];
if (!out) {
  console.error('Usage: npm run texture-packs -- <output folder>');
  process.exit(2);
}

/** The eight textures a list starts with, in the order they are shown by group. */
const STARTER = ['oak', 'pine', 'red-brick', 'ceramic-tile', 'concrete', 'granite', 'brushed-steel', 'fabric'];

/**
 * What the page makes: every pack and the starter set as text, from the same pictures. It runs in the
 * browser with the app's own modules, so it may not use anything from this file.
 */
async function makeInPage(starterIds) {
  const { TEXTURES, TEXTURE_GROUPS, generate } = await import('/src/textures/catalogue.ts');
  const { createImageCodec } = await import('/src/render/imageCodec.ts');
  const { averageColour } = await import('/src/textures/imageFile.ts');
  const { Model } = await import('/src/core/Model.ts');
  const { write } = await import('/src/io/format.ts');
  const SIZE = 512;
  const codec = createImageCodec();
  const view = {
    unit: 'm',
    precision: { mm: 0, cm: 1, m: 3 },
    camera: { target: [0, 0, 0], yaw: 0.8, elevation: 0.5, distance: 5000, mode: 'perspective' },
  };
  const pictures = new Map();
  for (const info of TEXTURES) {
    const pixels = generate(info.id, SIZE);
    pictures.set(info.id, {
      image: codec.encodeJpeg({ width: SIZE, height: SIZE, pixels }),
      average: averageColour(pixels),
    });
  }
  /** A model with no geometry whose materials are these textures: a pack. */
  const pack = (ids) => {
    const model = new Model();
    model.registry.materials.clear();
    for (const id of ids) {
      const info = TEXTURES.find((t) => t.id === id);
      const { image, average } = pictures.get(id);
      const material = model.root.addMaterial(info.name, '#ffffff');
      model.root.updateMaterial(material.id, {
        group: info.group,
        texture: { image, width: info.width, height: info.height, average },
      });
    }
    return write(model, view);
  };
  return {
    packs: TEXTURE_GROUPS.map((group) => {
      const ids = TEXTURES.filter((t) => t.group === group).map((t) => t.id);
      return { group, textures: ids.length, text: pack(ids) };
    }),
    starter: pack(starterIds),
  };
}

const server = await createServer({
  logLevel: 'error',
  server: { port: 4190, strictPort: false },
  optimizeDeps: { include: ['three'] },
  plugins: [
    {
      name: 'blank-page',
      configureServer(vite) {
        vite.middlewares.use('/blank', (_request, response) => {
          response.setHeader('Content-Type', 'text/html');
          response.end('<!doctype html><title>packs</title>');
        });
      },
    },
  ],
});
await server.listen();
const base = server.resolvedUrls.local[0];

const browser = await launch({ width: 600, height: 400 });
try {
  await browser.send('Page.navigate', { url: `${base}blank` });
  await waitFor(browser, `document.readyState === 'complete'`, { required: true, what: 'the blank page' });
  const made = await browser.evaluate(`(${makeInPage.toString()})(${JSON.stringify(STARTER)})`);
  const { starter } = made;
  if (browser.errors.length > 0) throw new Error(`The page reported errors:\n${browser.errors.join('\n')}`);

  const folder = resolve(out);
  mkdirSync(folder, { recursive: true });
  const index = { format: 'boxelino-texture-packs', version: 1, packs: [] };
  for (const { group, textures, text } of made.packs) {
    const file = `${group.toLowerCase()}.boxe`;
    writeFileSync(resolve(folder, file), text);
    index.packs.push({ name: group, file, textures, bytes: Buffer.byteLength(text) });
    console.log(`  ${file}: ${textures} textures, ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
  }
  writeFileSync(resolve(folder, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  writeFileSync(new URL('../src/textures/starter.boxe', import.meta.url), starter);
  console.log(`  index.json: ${index.packs.length} packs`);
  console.log(
    `  src/textures/starter.boxe: ${STARTER.length} textures, ${(Buffer.byteLength(starter) / 1024).toFixed(0)} KB`,
  );
} finally {
  await browser.close();
  await server.close();
}
