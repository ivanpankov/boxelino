import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { fillAppHead } from './guide/.vitepress/headTags.ts';
import { pwa } from './pwa/plugin.ts';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  // Relative asset paths: the same dist/ can be hosted anywhere or bundled by the Electron desktop shell.
  base: './',
  // Cross-origin isolation on the local dev and preview servers only: it lets the in-browser
  // benchmark (`?bench`) measure memory with `performance.measureUserAgentSpecificMemory()`. The
  // app loads nothing from other origins, so it changes nothing else.
  server: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
  preview: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
  // The title, description, canonical link and preview tags of the app's page (guide/.vitepress/headTags.ts).
  // The service worker that keeps the web app working offline (pwa/plugin.ts).
  plugins: [{ name: 'app-head', transformIndexHtml: fillAppHead }, pwa(version)],
  // The version shown in Help → About (src/version.ts).
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: {
    // The starter textures (src/textures/starter.boxe) are eight pictures in a chunk of their own, loaded
    // the first time the Textures list is used: data, not code, so it may pass the default 500 kB.
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        // Vendor code in its own chunks, each under the 500 kB warning: three.js
        // core, three.js's renderer and the rest, and three-mesh-bvh. Exporters and importers are
        // split off by dynamic import() in App and load when first used.
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'three-core', test: /node_modules[\\/]three[\\/]build[\\/]three\.core/, priority: 3 },
            { name: 'bvh', test: /node_modules[\\/]three-mesh-bvh[\\/]/, priority: 2 },
            { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
