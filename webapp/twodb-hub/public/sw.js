// The hub has no service worker. The app that used this domain before had one at this address, and
// browsers that know it would show that app forever. They look here for a new version, find this
// one, and it removes itself and everything the old one had saved.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) await caches.delete(name);
      await self.registration.unregister();
      for (const page of await self.clients.matchAll({ type: "window" })) page.navigate(page.url);
    })(),
  );
});
