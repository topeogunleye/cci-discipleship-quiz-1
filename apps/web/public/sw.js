/* DiscipleOS v2 Service Worker — offline-first shell & pipeline content caching.
 * Mirrors v1 privacy/licensing guardrails: never caches /api/esv-passage, /api/videos,
 * /api/auth/*, /api/tutor, /api/sync, or raw /transcripts/*.
 */
'use strict';

const SHELL_CACHE = 'discipleos-v2-shell-v2';
const CONTENT_CACHE = 'discipleos-v2-content-v1';

// Populated at build time by apps/web/vite.config.ts with emitted /assets/* bundles.
const BUILD_SHELL_ASSETS = [];

const SHELL_ASSETS = [
  './',
  'index.html',
  ...BUILD_SHELL_ASSETS,
];

const CORE_CONTENT_ASSETS = [
  'content/manifest.json',
  'content/lesson-videos.json',
  'content/lesson-transcripts.json',
  'content/transcript-index.json',
  'content/curricula/discipleship-nationals.json',
  'content/curricula/plug-podcast.json',
  'content/curricula/triumph30.json',
];

function resolveAsset(path) {
  return new URL(path, self.registration.scope).href;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .open(SHELL_CACHE)
        .then((cache) => Promise.allSettled(SHELL_ASSETS.map((p) => cache.add(resolveAsset(p))))),
      caches
        .open(CONTENT_CACHE)
        .then((cache) =>
          Promise.allSettled(CORE_CONTENT_ASSETS.map((p) => cache.add(resolveAsset(p)))),
        ),
    ]).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                k.startsWith('discipleos-v2-') && k !== SHELL_CACHE && k !== CONTENT_CACHE,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache protected, licensed, or real-time API endpoints.
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws/') ||
    url.pathname.startsWith('/transcript/') ||
    url.pathname.startsWith('/transcripts/')
  ) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(
        () =>
          new Response(JSON.stringify({ error: 'Offline: online service unavailable.' }), {
            status: 503,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          }),
      ),
    );
    return;
  }

  // Pipeline content artifacts: network-first with cache fallback
  const scopePath = new URL(self.registration.scope).pathname.replace(/\/?$/, '/');
  if (url.pathname.startsWith(`${scopePath}content/`) || url.pathname.startsWith('/content/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CONTENT_CACHE);
        try {
          const response = await fetch(request);
          if (response.ok) {
            await cache.put(request, response.clone());
          }
          return response;
        } catch {
          const cached =
            (await cache.match(request, { ignoreVary: true })) ||
            (await caches.match(request, { ignoreVary: true }));
          if (cached) return cached;
          return new Response(JSON.stringify({ error: 'Offline and content not cached.' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  // Navigation: network-first, falling back to cached index.html for SPA offline boot
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const response = await fetch(request);
          if (response.ok) await cache.put(request, response.clone());
          return response;
        } catch {
          return (
            (await cache.match(request, { ignoreVary: true })) ||
            (await cache.match(resolveAsset('index.html'), { ignoreVary: true })) ||
            (await cache.match(resolveAsset('./'), { ignoreVary: true })) ||
            new Response('Offline', { status: 503 })
          );
        }
      })(),
    );
    return;
  }

  // Static JS/CSS/WASM/icon assets: cache-first, populate on miss
  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      const cached = await cache.match(request, { ignoreVary: true });
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return new Response('Offline', { status: 503 });
      }
    })(),
  );
});
