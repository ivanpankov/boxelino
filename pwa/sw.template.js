// The service worker of the web app, written into dist/ as sw.js by the build (pwa/plugin.ts), which
// fills in the cache's name and the list of built files. It keeps the app working without a network:
// every built file is stored when the worker installs, and answered from the store.
//
// A new version waits until the old one has no page left (no skipWaiting), and so takes over at the
// next start: a session never mixes the files of two versions. The old store goes then.

const CACHE = '__CACHE__';
const FILES = __FILES__;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names.filter((name) => name.startsWith('boxelino-') && name !== CACHE).map((name) => caches.delete(name)),
        ),
      ),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // anything else goes to the network
  // A page of the app, whatever its query (?bench): the start page.
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match(new URL('./index.html', self.location.href).href).then((hit) => hit || fetch(request)),
    );
    return;
  }
  event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
});
