/* sw.js - offline shell + same-origin cache for the RBI Weekly Dashboard.
 *
 * Strategy:
 *   - App shell (index.html, icons, manifest, stylesheet, every script in
 *     boot.js plus theme-init.js): precached in SHELL and kept network-first
 *     with a cache fallback, so a deploy ships immediately online and the
 *     shell still opens offline.
 *   - Every successful same-origin GET is written to the cache. That keeps the
 *     scripts, styles, icons and data files the page actually loaded.
 *   - Data files (rbi-data.json, macro-snapshot.json, external-debt.json,
 *     fii-dii-history.json, sentiment-history.json): network-first. When the
 *     network is unreachable the request answers with a real offline error
 *     (Response.error()), not a stale cached body and not an empty JSON body.
 *   - Fonts (the only external fetch): cache-first with an opportunistic cache
 *     write. Everything else scripts-side is vendored in /vendor/.
 *
 * Bump CACHE_VERSION whenever the shell's asset list changes.
 */
const CACHE_VERSION = 'rbi-dash-v9';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
  './icons.js',
  './site.css',
  './theme-init.js',
  './boot.js',
  './glide-select.js',
  './jelly-radio.js',
  './rubber-segment.js',
  './analytics-chart.js',
  './gooey-nav.js',
  './time-undo.js',
  './stepper.js',
  './fund-widget.js',
  './dynamic-button.js',
  './week-changes.js',
  './chart-gate.js',
  './app.js',
  './squish-switch.js',
  './state-machine.js',
  './app-machines.js',
];
const DATA_URLS = ['rbi-data.json', 'macro-snapshot.json', 'external-debt.json', 'fii-dii-history.json', 'sentiment-history.json'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // Individually tolerate a partial shell - a miss must never fail install.
    await Promise.all(SHELL.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE_VERSION).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    // Cross-origin: Google Fonts. Cached opportunistically on success, but
    // always network-first (the shell renders fine without them).
    if (/fonts\.(googleapis|gstatic)\.com/.test(url.hostname)) {
      event.respondWith((async () => {
        const cache = await caches.open(CACHE_VERSION);
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) cache.put(req, fresh.clone());
          return fresh;
        } catch (_) {
          const hit = await cache.match(req);
          return hit || Response.error();
        }
      })());
    }
    return; // The live function endpoints and everything else: browser default
  }

  // Data files: network-first; offline is a real network error, not a stale
  // cached body or an empty JSON stand-in.
  if (DATA_URLS.includes(url.pathname.split('/').pop())) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) cache.put(req, fresh.clone());
        return fresh;
      } catch (_) {
        return Response.error();
      }
    })());
    return;
  }

  // Every other same-origin GET: network-first, cache every success, and use
  // the cache when the network is down. A navigation falls back to the shell.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok) cache.put(req, fresh.clone());
      return fresh;
    } catch (_) {
      const hit = await cache.match(req);
      if (hit) return hit;
      if (req.mode === 'navigate' || req.headers.get('accept')?.includes('text/html')) {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return Response.error();
    }
  })());
});
