/* ============================================================
   Prevue — Progressive Web App (PWA) Service Worker
   Enables offline inspection, asset caching, and WASM persistence.
   ============================================================ */

const CACHE_NAME = 'prevue-static-v1';

// Critical static assets and WebAssembly binaries to pre-cache on install
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/ifc-lite_bg.wasm',
  '/rhino3dm.wasm',
  '/rhino3dm.js',
  '/fragments-worker.mjs'
];

// Domains and endpoints that must NEVER be intercepted by the Service Worker
const BYPASS_DOMAINS = [
  'supabase.co',
  'accounts.google.com',
  'apis.google.com',
  'googleapis.com',
  'workers.dev',
  'clarity.ms',
  'google-analytics.com',
  'googletagmanager.com'
];

// 1. Service Worker Installation
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Cache core assets safely using Promise.allSettled
      await Promise.allSettled(
        PRECACHE_ASSETS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn(`[ServiceWorker] Pre-cache skipped for ${url}:`, err.message);
          })
        )
      );
      return self.skipWaiting();
    })
  );
});

// 2. Service Worker Activation & Cache Cleanup
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            console.info(`[ServiceWorker] Purging legacy cache: ${key}`);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Network Fetch Handler
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Only handle HTTP/HTTPS GET requests
  if (req.method !== 'GET' || !url.protocol.startsWith('http')) {
    return;
  }

  // Bypass non-cacheable external API domains (Auth, Supabase, Analytics, Proxies)
  if (BYPASS_DOMAINS.some((domain) => url.hostname.includes(domain))) {
    return;
  }

  // Bypass Vite internal development paths and HMR
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.includes('__vite') ||
    url.pathname.includes('node_modules')
  ) {
    return;
  }

  // Bypass range requests or custom download streams
  if (req.headers.has('range') || url.pathname.startsWith('/downloads/')) {
    return;
  }

  // Strategy A: Navigation requests (App Shell) -> Network First, Fallback to Cache
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const resClone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
          }
          return networkRes;
        })
        .catch(async () => {
          const cachedApp = await caches.match('/index.html') || await caches.match('/');
          if (cachedApp) return cachedApp;
          return new Response('Prevue is currently offline. Please reconnect to load new sessions.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
    );
    return;
  }

  // Strategy B: WASM, Fonts, and Static Bundles -> Stale-While-Revalidate (Fast Cache, Background Refresh)
  const isStaticOrWasm =
    url.pathname.endsWith('.wasm') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.mjs') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png') ||
    url.pathname.includes('/assets/');

  if (isStaticOrWasm) {
    event.respondWith(
      caches.match(req).then((cachedResponse) => {
        const fetchPromise = fetch(req)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const resClone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
            }
            return networkResponse;
          })
          .catch(() => {
            return cachedResponse || new Response(null, { status: 404, statusText: 'Not Found' });
          });

        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // Strategy C: Generic Fetch -> Network first, cache fallback
  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200) {
          const resClone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
        }
        return networkRes;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        return new Response(null, { status: 504, statusText: 'Gateway Timeout' });
      })
  );
});
