const CACHE_NAME = 'calculadora-de-obra-shell-v1';
const STATIC_PATHS = [
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const rootUrl = new URL('/', self.location.origin);
    const response = await fetch(rootUrl);
    if (!response.ok) throw new Error(`Não foi possível carregar o app shell: HTTP ${response.status}`);

    const html = await response.clone().text();
    const cache = await caches.open(CACHE_NAME);
    await cache.put(rootUrl, response);

    const assetPaths = [...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/g)]
      .map((match) => match[1]);
    const paths = [...new Set([...STATIC_PATHS, ...assetPaths])];
    await cache.addAll(paths.map((path) => new URL(path, self.location.origin)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('calculadora-de-obra-') && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok && url.pathname === '/') {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        return (await caches.match(request))
          || (await caches.match(new URL('/', self.location.origin)))
          || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/') || STATIC_PATHS.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreVary: true });
      if (cached) return cached;

      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});
