import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

/** The worker's file name in `dist/`. It is registered from the page that sits beside it. */
export const WORKER_FILE = 'sw.js';

/**
 * The files the worker keeps, as addresses relative to the worker: the start page and every built
 * file but the worker itself and source maps. `./` is the start page's own address.
 */
export function precacheList(files: readonly string[]): string[] {
  const kept = files
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file !== WORKER_FILE && !file.endsWith('.map'))
    .sort();
  return ['./', ...kept.map((file) => `./${file}`)];
}

/** The worker's source: the template with its store's name and file list filled in. */
export function workerSource(template: string, cache: string, list: readonly string[]): string {
  return template.replace('__CACHE__', cache).replace('__FILES__', JSON.stringify(list, null, 2));
}

function listFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)));
}

/**
 * Writes the service worker into the output folder after the build, with the version and a hash of
 * the built files in the store's name, so that a changed build is a new store.
 */
export function pwa(version: string): Plugin {
  let outDir = 'dist';
  return {
    name: 'boxelino-pwa',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    writeBundle() {
      const files = listFiles(outDir).filter((file) => file.replaceAll('\\', '/') !== WORKER_FILE);
      const hash = createHash('sha256');
      for (const file of files.map((f) => f.replaceAll('\\', '/')).sort()) {
        hash.update(file).update(readFileSync(join(outDir, file)));
      }
      const cache = `boxelino-${version}-${hash.digest('hex').slice(0, 10)}`;
      const template = readFileSync(new URL('./sw.template.js', import.meta.url), 'utf8');
      writeFileSync(join(outDir, WORKER_FILE), workerSource(template, cache, precacheList(files)));
    },
  };
}
