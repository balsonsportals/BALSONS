/* BALSONS Enterprise Command Portal v2027 — Service Worker (Phase 8)
 * Hosting target: GitHub Pages subpath (strictly relative ./ paths)
 * Strategy:
 *   - Pre-cache ALL local HTML, CSS, js/**, vendor/*, assets/*, manifest.json
 *   - Network-only (no caching) for Apps Script / Google APIs & non-GET requests
 *   - Cache-first with background refresh for local app shell assets
 *   - Graceful offline fallback for navigation requests
 */
'use strict';

var CACHE_NAME = 'balsons-v2027-v1';

var PRECACHE_ASSETS = [
  './',
  './index.html',
  './admin.html',
  './hr.html',
  './hr-register.html',
  './hr-verify.html',
  './gate.html',
  './store.html',
  './manifest.json',
  './assets/favicon.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/logo.png',
  './css/tokens.css',
  './css/app.css',
  './css/print.css',
  './js/core/config.js',
  './js/core/schema.js',
  './js/core/storage.js',
  './js/core/idgen.js',
  './js/core/csv.js',
  './js/core/auth.js',
  './js/core/sync.js',
  './js/core/qr.js',
  './js/core/vault.js',
  './js/core/pwa.js',
  './js/data/store-seed.js',
  './js/modules/admin.js',
  './js/modules/dossier.js',
  './js/modules/hr-i18n.js',
  './js/modules/hr.js',
  './js/modules/gate.js',
  './js/modules/store.js',
  './js/modules/bridge.js',
  './vendor/chart.umd.min.js',
  './vendor/html5-qrcode.min.js',
  './vendor/lucide.min.js',
  './vendor/qrcode.min.js'
];

var OPTIONAL_ASSETS = [
  './docs/user-manual/index.html',
  './docs/user-manual/quick-cards/gate-guard-card.html',
  './docs/user-manual/quick-cards/storekeeper-card.html',
  './docs/user-manual/quick-cards/hr-assistant-card.html',
  './js/tools/migrate-v3.js'
];

function isApiHost(hostname) {
  var h = String(hostname || '').toLowerCase();
  return h.indexOf('script.google.com') !== -1 ||
    h.indexOf('script.googleusercontent.com') !== -1 ||
    h.indexOf('googleapis.com') !== -1 ||
    h.indexOf('wa.me') !== -1;
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(PRECACHE_ASSETS).then(function () {
        return Promise.all(OPTIONAL_ASSETS.map(function (url) {
          return cache.add(url).catch(function () { return null; });
        }));
      });
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf('balsons-v2027-') === 0 && k !== CACHE_NAME) {
          return caches.delete(k);
        }
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (e) { return; }

  // Ignore non-http(s) schemes (chrome-extension://, data:, blob:)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never cache Google Apps Script or API calls (always live network)
  if (isApiHost(url.hostname)) {
    event.respondWith(fetch(req));
    return;
  }

  // Only cache same-origin app shell assets
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first, fall back to cached page or index.html
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(req, { ignoreSearch: true }).then(function (cached) {
          return cached || caches.match('./index.html');
        });
      })
    );
    return;
  }

  // Static assets: cache-first with quiet background refresh
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      var networkFetch = fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return cached; });
      return cached || networkFetch;
    })
  );
});
