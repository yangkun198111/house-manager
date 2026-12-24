const cacheName = "hm-BUILD_HASH";
const assets = ["/", "/app.js", "/style.css"];

self.oninstall = (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(assets.map(path => new Request(path, { cache: "reload" })));
    await self.skipWaiting();
  })());
};

self.onactivate = (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith("hm-") && k !== cacheName)
      .map(k => caches.delete(k)));
  })());
};

// Online sign-in forms must track the API. Only use the installed bundle offline.
self.onfetch = (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin ||
      !assets.includes(url.pathname)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request, { cache: "no-cache" });
      if (response.ok) return response;
    } catch {
      // A disconnected client can still open the last installed release.
    }
    const cache = await caches.open(cacheName);
    return (await cache.match(url.pathname)) || Response.error();
  })());
};
