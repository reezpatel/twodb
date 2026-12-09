/*
 * TwoDB Console static shell worker.
 *
 * CACHE_VERSION is replaced with a content hash by Vite's closeBundle hook.
 * Only the allow-listed public shell may enter Cache Storage. In particular,
 * /api/*, authenticated navigations, and arbitrary runtime URLs are never
 * cached. Only immutable, exact-version public plugin code is cached. The server must send `Service-Worker-Allowed: /` for
 * /assets/sw.js because this worker intentionally controls the root scope.
 */

const CACHE_VERSION = "__TWODB_SHELL_VERSION__";
const SHELL_CACHE = `twodb-console-shell-${CACHE_VERSION}`;
const CACHE_PREFIX = "twodb-console-shell-";
const PLUGIN_CACHE = "twodb-console-plugin-assets-v1";
const PLUGIN_ASSET = /^\/plugin-assets\/([a-z][a-z0-9-]{0,62})\/(ui\.js|ui\.css|icon\.svg)$/;
const ARTIFACT_VERSION = /^[a-f0-9]{64}$/;
const SHELL = Object.freeze([
  "/assets/main.js",
  "/assets/styles.css",
  "/assets/manifest.webmanifest",
  "/assets/offline.html",
  "/assets/icon-192.png",
  "/assets/icon-512.png",
]);

const staticShellPaths = new Set(SHELL);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Keep the install event pending until every response is durably in the
      // cache. Sequential writes avoid browser/cache-storage races during an
      // atomic install and leave a partially populated cache only on failure.
      for (const path of SHELL) {
        const request = new Request(path, { cache: "reload", credentials: "omit" });
        const response = await fetch(request);
        if (!response.ok || response.type === "opaqueredirect") {
          throw new Error(`Unable to precache ${path}: HTTP ${response.status}`);
        }
        if (response.redirected) {
          throw new Error(`Unable to precache ${path}: unexpected redirect`);
        }
        await cache.put(path, response);
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "CLEAR_PLUGIN_CACHE") event.waitUntil(caches.delete(PLUGIN_CACHE));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Belt and suspenders: these paths bypass even if this allow-list changes.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkWithOfflineFallback(request));
    return;
  }

  if (!staticShellPaths.has(url.pathname)) {
    if (isVersionedPluginAsset(url)) event.respondWith(cacheVersionedPlugin(request, url));
    return;
  }
  event.respondWith(cacheOnlyShell(request, url.pathname));
});

function isVersionedPluginAsset(url) {
  return PLUGIN_ASSET.test(url.pathname) && ARTIFACT_VERSION.test(url.searchParams.get("v") ?? "") && url.search === `?v=${url.searchParams.get("v")}`;
}

async function cacheVersionedPlugin(request, url) {
  const cache = await caches.open(PLUGIN_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    // Authentication is still checked by the server on a cache miss. Cache
    // Storage remains private to this browser profile and is never shared.
    const response = await fetch(request, { credentials: "include" });
    const contentType = response.headers.get("content-type") ?? "";
    const validType = url.pathname.endsWith(".js")
      ? /(?:text|application)\/javascript/i.test(contentType)
      : url.pathname.endsWith(".svg")
        ? /image\/svg\+xml/i.test(contentType)
        : /text\/css/i.test(contentType);
    const privateResponse = /(?:^|,)\s*private(?:\s|,|$)/i.test(response.headers.get("cache-control") ?? "");
    if (response.ok && !response.redirected && response.type !== "opaqueredirect" && validType && privateResponse) {
      await cache.put(request, response.clone());
      // An exact version is immutable. Once its successor is available, older
      // code for this plugin asset need not consume disk indefinitely.
      const requests = await cache.keys();
      await Promise.all(
        requests
          .filter((candidate) => {
            const other = new URL(candidate.url);
            return other.pathname === url.pathname && other.search !== url.search && isVersionedPluginAsset(other);
          })
          .map((candidate) => cache.delete(candidate)),
      );
    }
    return response;
  } catch {
    return new Response("This plugin version is unavailable offline", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
}

async function networkWithOfflineFallback(request) {
  try {
    // Never store a navigation response: its HTML may embed deployment config,
    // and an authenticated shell route is not proof that data may be cached.
    return await fetch(request);
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    return (
      (await cache.match("/assets/offline.html")) ??
      new Response("TwoDB Console is offline", {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      })
    );
  }
}

async function cacheOnlyShell(request, path) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(path);
  if (cached) return cached;

  try {
    const response = await fetch(request, { cache: "no-store", credentials: "omit" });
    if (response.ok && response.type !== "opaqueredirect") await cache.put(path, response.clone());
    return response;
  } catch {
    return new Response("Static console shell asset is unavailable offline", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
}
