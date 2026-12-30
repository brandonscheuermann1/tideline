const APP_CACHE = 'tideline-app-v2';
const TILE_CACHE = 'tideline-tiles-v1';
const MAX_CACHED_TILES = 2500;

const TILE_HOSTS = [
  'gis.ngdc.noaa.gov',
  'gis.charttools.noaa.gov',
  'server.arcgisonline.com',
  'services.arcgisonline.com',
  'tiles.openseamap.org',
  'unpkg.com',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(['/', '/manifest.json']))
      .catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== APP_CACHE && k !== TILE_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

async function trimTileCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length > MAX_CACHED_TILES) {
      const excess = keys.length - MAX_CACHED_TILES;
      for (let i = 0; i < excess; i += 1) {
        await cache.delete(keys[i]);
      }
    }
  } catch {
    // Ignore cache trim errors under storage pressure
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Only handle HTTP(S) requests
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Cache viewed map tiles (cache-first, offline fallback)
  if (TILE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response.ok || response.type === 'opaque') {
            cache
              .put(request, response.clone())
              .then(() => trimTileCache(cache))
              .catch(() => {});
          }
          return response;
        } catch {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // Same-origin static assets & navigation: network-first so phones never get stale/stalled bundles
  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches
                .open(APP_CACHE)
                .then((c) => c.put(request, copy))
                .catch(() => {});
            }
            return response;
          })
          .catch(async () => {
            const cachedReq = await caches.match(request);
            if (cachedReq) return cachedReq;
            const cachedRoot = await caches.match('/');
            return cachedRoot || Response.error();
          })
      );
      return;
    }

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches
              .open(APP_CACHE)
              .then((c) => c.put(request, copy))
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || Response.error())
    );
  }
});
