/*
 * Kiosk service worker — keeps the app shell available when the in-store network
 * blips, so an unattended terminal can reload from cache instead of showing a
 * white screen. Third-party Travelpayouts hosts are never cached (always live).
 *
 * Bump CACHE_VERSION when the caching strategy changes to purge old caches.
 */
const CACHE_PREFIX = "kiosk-";
const CACHE_VERSION = `${CACHE_PREFIX}v2`;
const SHELL = "/";

const isStatic = (url) =>
  url.origin === self.location.origin &&
  (url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/manifest.webmanifest");

// Errors and redirects must never be kept: they would be replayed offline.
const isCacheable = (res) => res.ok && !res.redirected;

// The page's own static files, read from its HTML (their names change at every
// build). Third-party scripts are filtered out by isStatic.
function shellFiles(html) {
  const files = new Set();
  for (const [, ref] of html.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
    try {
      const url = new URL(ref.replaceAll("&amp;", "&"), self.location.origin);
      if (isStatic(url)) files.add(url.href);
    } catch {
      // Not a URL: nothing to cache.
    }
  }
  return [...files];
}

async function cacheFile(cache, url) {
  try {
    if (await cache.match(url)) return true;
    const res = await fetch(url);
    if (!isCacheable(res)) return false;
    await cache.put(url, res);
    return true;
  } catch {
    return false;
  }
}

// Files first, page last: until the new page is complete, the previous copy
// stays in place. An incomplete page is only kept when there is nothing better.
// Once a complete page is in place, whatever it does not use (older builds) goes.
async function replaceShell(res) {
  const html = await res.clone().text();
  const cache = await caches.open(CACHE_VERSION);
  const files = shellFiles(html);
  const cached = await Promise.all(files.map((url) => cacheFile(cache, url)));
  const complete = cached.every(Boolean);
  if (!complete && (await cache.match(SHELL))) return;
  await cache.put(SHELL, res);
  if (!complete) return;

  const used = new Set([new URL(SHELL, self.location.origin).href, ...files]);
  const old = (await cache.keys()).filter((request) => !used.has(request.url));
  await Promise.all(old.map((request) => cache.delete(request)));
}

// One at a time: two tabs on different builds must not delete each other's
// files halfway through.
let lastStore = Promise.resolve();
function storeShell(res) {
  const store = lastStore.then(() => replaceShell(res));
  lastStore = store.catch(() => {});
  return store;
}

async function install() {
  const res = await fetch(SHELL, { cache: "reload" });
  // Without a good page, fail: the browser keeps the current worker and retries.
  if (!isCacheable(res)) throw new Error(`App shell unavailable (${res.status})`);
  await storeShell(res);
  await self.skipWaiting();
}

self.addEventListener("install", (event) => event.waitUntil(install()));

self.addEventListener("activate", (event) => {
  // Other apps may share this origin: only purge our own old caches.
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_VERSION)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

const fromCache = (request) =>
  caches.open(CACHE_VERSION).then((cache) => cache.match(request));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only handle same-origin GETs. Cross-origin (Travelpayouts widget, Drive,
  // Aviasales…) falls through to the network and is never cached.
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Kiosk page: network-first (fresh HTML when online) with cache fallback so
  // the shell still loads offline. `?ref=` is read from the address bar, so one
  // copy serves every shop. Other pages are left to the browser: offline, a
  // partner's /embed frame must never show the whole kiosk instead.
  if (request.mode === "navigate") {
    if (url.pathname !== SHELL) return;
    const response = fetch(request);
    event.waitUntil(
      response
        .then((res) => (isCacheable(res) ? storeShell(res.clone()) : undefined))
        .catch(() => {})
    );
    event.respondWith(response.catch(async () => (await fromCache(SHELL)) || Response.error()));
    return;
  }

  // Hashed static assets: cache-first (immutable). Only storeShell writes to the
  // cache, so it holds the files of the stored page and nothing piles up.
  if (isStatic(url)) {
    event.respondWith(fromCache(request).then((cached) => cached || fetch(request)));
    return;
  }

  // Everything else same-origin: network-first, cache fallback.
  event.respondWith(
    fetch(request).catch(async () => (await fromCache(request)) || Response.error())
  );
});
