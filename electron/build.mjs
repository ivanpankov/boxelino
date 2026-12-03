// Bundles the desktop shell: `electron/main.ts` and `electron/preload.ts` into `electron/dist/` as
// self-contained CommonJS files. A sandboxed preload cannot load other files, so nothing is split;
// the packaged app needs no node_modules.
//   node electron/build.mjs
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

await build({
  entryPoints: { main: `${here}main.ts`, preload: `${here}preload.ts` },
  outdir: `${here}dist`,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: 'linked',
  logLevel: 'warning',
});
