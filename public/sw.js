/* STB app-shell worker. Audio files and APK/release feeds never pass through this cache. */
const VERSION = 'stb-shell-v0.2.0-b1';
const SHELL = [
  '/',
  '/index.html',
  '/documents',
  '/convert',
  '/link-scanner',
  '/focus',
  '/clips',
  '/catcher',
  '/downloader',
  '/offline-videos',
  '/code-generator',
  '/music',
  '/phone',
  '/download',
  '/manifest.webmanifest',
  '/icons/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
];

async function precacheShell(cache) {
  await Promise.allSettled(SHELL.map((url) => cache.add(url)));
  // Also pin the current hashed entry JS/CSS referenced by index.html so an offline cold start works.
  try {
    const response = await fetch('/index.html', { cache: 'no-cache' });
    if (!response.ok) return;
    const html = await response.text();
    const assets = [...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g)].map((match) => match[1]);
    await Promise.allSettled([...new Set(assets)].map((url) => cache.add(url)));
  } catch {
    // Offline install still keeps whatever SHELL entries succeeded.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => precacheShell(cache))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('stb-shell-') && key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/releases.json' || url.pathname.endsWith('.apk')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match(request)) || (await caches.match('/'))),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      })),
    );
  }
});
