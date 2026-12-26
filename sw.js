/*
 * Leaf City service worker. It caches only the static shell so the app keeps working
 * offline. Same-origin GET requests for shell files are network first with a cache
 * fallback. Everything else is left to the network and is never cached.
 */
(function () {
  'use strict';

  const CACHE_PREFIX = 'leaf-city-shell-';
  const CACHE_NAME = 'leaf-city-shell-v4';
  const SHELL_ENTRIES = ['./', './index.html', './styles.css', './src/app.js', './src/canopy_engine.js', './sw.js'];

  // Cache keys drop any query or hash so versioned and plain URLs share one entry.
  function cacheKey(url) {
    const parsed = new URL(url);
    parsed.search = '';
    parsed.hash = '';
    return parsed.href;
  }

  function shellKeys() {
    const scope = self.registration.scope;
    return new Set(SHELL_ENTRIES.map((entry) => cacheKey(new URL(entry, scope).href)));
  }

  // Only complete same-origin 200 responses may enter the cache.
  function isCacheable(response) {
    return Boolean(response) && response.status === 200 && response.type === 'basic';
  }

  self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE_NAME);
      const scope = self.registration.scope;
      await Promise.all(SHELL_ENTRIES.map(async (entry) => {
        const url = new URL(entry, scope).href;
        const request = new Request(url, { cache: 'reload' });
        const response = await fetch(request);
        if (isCacheable(response)) await cache.put(cacheKey(url), response.clone());
      }));
    })());
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
      const names = await caches.keys();
      await Promise.all(names
        .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
        .map((name) => caches.delete(name)));
      await self.clients.claim();
    })());
  });

  async function networkFirst(request, key) {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (isCacheable(response)) await cache.put(key, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(key);
      if (cached) return cached;
      throw error;
    }
  }

  self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    const key = cacheKey(url.href);
    if (!shellKeys().has(key)) return;
    event.respondWith(networkFirst(request, key));
  });
}());
