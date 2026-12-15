/*
 * Journaler service worker. Makes the app open without a connection and installable.
 *
 *  - The app shell (HTML, scripts, styles, fonts, dictionaries) is precached at install.
 *    Files unchanged since the previous version are copied from the old cache, so an
 *    update only downloads what changed.
 *  - Page loads go to the network first (so a new deploy is picked up), falling back to
 *    the cached shell when offline.
 *  - /assets/* are content-hashed and never change: served from cache when present.
 *  - Encrypted images (/api/images/<id>) never change either: cached on first view so
 *    entries read offline show their pictures. They're ciphertext; the page clears this
 *    cache on sign-out.
 *  - All other API calls go straight to the network. Entries are cached (encrypted) by
 *    the app itself, in IndexedDB.
 *
 * vite.config.ts fills in BUILD and PRECACHE when building.
 */

const BUILD = "__BUILD__";
const PRECACHE = self.__PRECACHE__;
const SHELL = `journaler-shell-${BUILD}`;
const ASSETS = "journaler-assets";
const IMAGES = "journaler-images";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      await Promise.all(
        PRECACHE.map(async (url) => {
          // Hashed files from an earlier version can be reused; index.html always reloads.
          const previous = url.startsWith("/assets/") ? await caches.match(url) : undefined;
          const response = previous ?? (await fetch(url, { cache: "reload" }));
          if (!response.ok) throw new Error(`Precaching ${url} failed: ${response.status}`);
          await cache.put(url, response);
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("journaler-shell-") && name !== SHELL) await caches.delete(name);
      }
      // Runtime-cached files belonged to the previous version; start afresh.
      await caches.delete(ASSETS);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") void self.skipWaiting();
  if (event.data === "clearImages") event.waitUntil(caches.delete(IMAGES));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (/^\/api\/images\/[0-9a-f-]{36}$/.test(url.pathname)) {
    event.respondWith(cacheFirst(request, IMAGES));
  } else if (url.pathname.startsWith("/api/")) {
    return;
  } else if (request.mode === "navigate") {
    event.respondWith(networkFirstShell(request));
  } else {
    event.respondWith(cacheFirst(request, ASSETS));
  }
});

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const copy = response.clone();
    void caches.open(cacheName).then((cache) => cache.put(request, copy));
  }
  return response;
}

async function networkFirstShell(request) {
  try {
    const response = await fetch(request);
    // A proxy in front of a stopped server answers 502–504: the cached app does better.
    if (response.status < 502) return response;
    return (await caches.match("/index.html")) ?? response;
  } catch (error) {
    const shell = await caches.match("/index.html");
    if (shell) return shell;
    throw error;
  }
}
