const cacheName = "hm-BUILD_HASH";
const assets = ["/", "/app.js", "/style.css"];
self.oninstall = (e) =>
  e.waitUntil(caches.open(cacheName).then((c) => c.addAll(assets)));
self.onactivate = (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("hm-") && k !== cacheName)
            .map((k) => caches.delete(k)),
        ),
      ),
  );
self.onfetch = (e) => {
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && assets.includes(url.pathname))
    e.respondWith(
      caches
        .open(cacheName)
        .then((c) => c.match(url.pathname))
        .then((r) => r || fetch(e.request)),
    );
};
