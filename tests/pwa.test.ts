import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_DESCRIPTION } from '../guide/.vitepress/site';
import { precacheList, workerSource } from '../pwa/plugin';
import { shouldRegisterWorker } from '../src/app/registerWorker';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('the service worker registration', () => {
  const web = { production: true, supported: true, desktop: false, protocol: 'https:' };

  it('registers in a production web build, on http or https', () => {
    expect(shouldRegisterWorker(web)).toBe(true);
    expect(shouldRegisterWorker({ ...web, protocol: 'http:' })).toBe(true);
  });

  it('never registers under the dev server, in the desktop shell, or where there are no workers', () => {
    expect(shouldRegisterWorker({ ...web, production: false })).toBe(false);
    expect(shouldRegisterWorker({ ...web, desktop: true })).toBe(false);
    expect(shouldRegisterWorker({ ...web, supported: false })).toBe(false);
  });

  it('never registers for pages that are not http: the desktop shell loads files or its own protocol', () => {
    for (const protocol of ['file:', 'app:', 'boxelino:'])
      expect(shouldRegisterWorker({ ...web, protocol })).toBe(false);
  });
});

describe('the service worker', () => {
  const template = read('pwa/sw.template.js');

  it('lists the start page and every built file but itself and the source maps, relative to itself', () => {
    expect(
      precacheList(['index.html', 'sw.js', 'assets\\a-1.js', 'assets/a-1.js.map', 'manifest.webmanifest']),
    ).toEqual(['./', './assets/a-1.js', './index.html', './manifest.webmanifest']);
  });

  it('is written with its store name and file list, and is valid script', () => {
    const source = workerSource(template, 'boxelino-1.0.0-abc', precacheList(['index.html', 'assets/x.js']));
    expect(source).toContain("const CACHE = 'boxelino-1.0.0-abc';");
    expect(source).toContain('"./assets/x.js"');
    expect(source).not.toContain('__');
    expect(() => new Function(source)).not.toThrow();
  });

  it('lets a new version wait for the next start, so that a session never mixes versions', () => {
    const code = template
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//'))
      .join('\n');
    expect(code).not.toContain('skipWaiting');
    expect(code).not.toContain('clients.claim');
  });

  it('leaves other origins and anything but a GET to the network', () => {
    expect(template).toContain("request.method !== 'GET'");
    expect(template).toContain('url.origin !== self.location.origin');
  });
});

describe('the manifest', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
    name: string;
    description: string;
    start_url: string;
    display: string;
    icons: { src: string; sizes: string; type: string }[];
  };

  it('names the app, starts it standalone from its own folder and describes it as the site does', () => {
    expect(manifest.name).toBe('Boxelino');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    expect(manifest.description).toBe(APP_DESCRIPTION);
  });

  it('has icons of 192 and 512 px that exist', () => {
    expect(manifest.icons.map((i) => i.sizes).sort()).toEqual(['192x192', '512x512']);
    for (const icon of manifest.icons) expect(existsSync(new URL(`../public/${icon.src}`, import.meta.url))).toBe(true);
  });

  it('is linked from the page, with the home-screen icon', () => {
    const html = read('index.html');
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('rel="apple-touch-icon"');
  });
});
