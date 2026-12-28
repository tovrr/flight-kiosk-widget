import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it, expect } from "vitest";

/**
 * Runs the real `public/sw.js` in a minimal fake browser (Cache Storage, fetch,
 * worker events). `site` maps a path or URL to its body, or to a function
 * returning a Response; anything missing is a 404. No network.
 */
const ORIGIN = "https://kiosk.test";
const SOURCE = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const WIDGET = "https://tpwidg.com/content?shmarker=000000";

const page = (name, ...files) =>
  `<html><head><link rel="stylesheet" href="/_next/static/${name}.css"/>` +
  files.map((f) => `<script src="${f}" async=""></script>`).join("") +
  `</head><body>${name}</body></html>`;

const siteV1 = () => ({
  "/": page("one", "/_next/static/one.js"),
  "/_next/static/one.css": "css one",
  "/_next/static/one.js": "js one",
});
const siteV2 = () => ({
  "/": page("two", "/_next/static/two.js"),
  "/_next/static/two.css": "css two",
  "/_next/static/two.js": "js two",
});

const failing = (status) => () => new Response(`error ${status}`, { status });
const redirected = (body) => () =>
  Object.defineProperty(new Response(body), "redirected", { value: true });

function fakeCaches(fetch) {
  const stores = new Map();
  const abs = (key) => new URL(typeof key === "string" ? key : key.url, ORIGIN).href;
  const open = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      match: async (key) => store.get(abs(key))?.clone(),
      put: async (key, res) => {
        const body = await res.text();
        store.set(abs(key), new Response(body, { status: res.status }));
      },
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (key) => store.delete(abs(key)),
    };
  };
  return {
    stores,
    api: {
      open: async (name) => {
        const cache = open(name);
        cache.addAll = async (keys) => {
          for (const key of keys) {
            const res = await fetch(key);
            if (!res.ok) throw new TypeError("addAll failed");
            await cache.put(key, res);
          }
        };
        return cache;
      },
      keys: async () => [...stores.keys()],
      delete: async (name) => stores.delete(name),
      match: async (key) => {
        for (const name of stores.keys()) {
          const hit = await open(name).match(key);
          if (hit) return hit;
        }
      },
    },
  };
}

function boot(site) {
  const browser = { site, online: true };
  const listeners = {};

  const fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN);
    if (!browser.online) throw new TypeError("Failed to fetch");
    const key = url.origin === ORIGIN ? url.pathname : url.href;
    const entry = browser.site[key];
    if (typeof entry === "function") return entry();
    return entry === undefined ? failing(404)() : new Response(entry);
  };
  const { stores, api } = fakeCaches(fetch);

  const self = {
    location: new URL("/sw.js", ORIGIN),
    addEventListener: (type, fn) => (listeners[type] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  vm.runInNewContext(SOURCE, { self, caches: api, fetch, URL, Response });

  const dispatch = async (type, props = {}) => {
    const pending = [];
    let response;
    listeners[type]({
      ...props,
      waitUntil: (p) => pending.push(p),
      respondWith: (p) => (response = p),
    });
    const res = await response;
    // A copy: reading the body here must not disturb what the worker stores.
    const result = res && { status: res.status, body: await res.clone().text() };
    for (let i = 0; i < pending.length; i++) await pending[i];
    await new Promise((resolve) => setTimeout(resolve, 5));
    return result;
  };

  const request = (path, mode) =>
    dispatch("fetch", { request: { url: new URL(path, ORIGIN).href, method: "GET", mode } });

  return {
    browser,
    stores,
    start: async () => {
      await dispatch("install");
      await dispatch("activate");
    },
    open: (path) => request(path, "navigate"),
    load: (path) => request(path, "no-cors"),
    cachedUrls: () => [...stores.values()].flatMap((s) => [...s.keys()]),
  };
}

async function installed(site = siteV1()) {
  const kiosk = boot(site);
  await kiosk.start();
  return kiosk;
}

/** Offline, the kiosk must show `name` with its own code and styles. */
async function expectOffline(kiosk, name) {
  kiosk.browser.online = false;
  expect((await kiosk.open("/?ref=demo-shop")).body).toContain(`<body>${name}</body>`);
  expect(await kiosk.load(`/_next/static/${name}.js`)).toEqual({ status: 200, body: `js ${name}` });
  expect(await kiosk.load(`/_next/static/${name}.css`)).toEqual({ status: 200, body: `css ${name}` });
}

describe("service worker — install", () => {
  it("caches the page with its own files, never the Travelpayouts widget", async () => {
    const site = siteV1();
    site["/"] = page("one", "/_next/static/one.js", WIDGET);
    site[WIDGET] = "widget";
    const kiosk = await installed(site);

    expect(kiosk.cachedUrls().sort()).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/_next/static/one.css`,
      `${ORIGIN}/_next/static/one.js`,
    ]);
    expect(await kiosk.load(WIDGET)).toBeUndefined(); // left to the browser
    await expectOffline(kiosk, "one");
  });

  it("survives a missing file, and picks it up on a later visit", async () => {
    const site = siteV1();
    delete site["/_next/static/one.css"];
    const kiosk = await installed(site);
    expect(kiosk.cachedUrls().sort()).toEqual([`${ORIGIN}/`, `${ORIGIN}/_next/static/one.js`]);

    kiosk.browser.site = siteV1();
    await kiosk.open("/");
    await expectOffline(kiosk, "one");
  });
});

describe("service worker — the good copy of the kiosk page", () => {
  it("serves the fresh page online, then keeps it with its files", async () => {
    const kiosk = await installed();
    kiosk.browser.site = siteV2();
    expect((await kiosk.open("/?ref=demo-shop")).body).toContain("<body>two</body>");
    await expectOffline(kiosk, "two");
  });

  it("is not replaced by an HTTP error", async () => {
    const kiosk = await installed();
    kiosk.browser.site["/"] = failing(500);
    expect((await kiosk.open("/")).status).toBe(500);
    await expectOffline(kiosk, "one");
  });

  it("is not replaced by a redirect", async () => {
    const kiosk = await installed();
    kiosk.browser.site["/"] = redirected("<html>login</html>");
    await kiosk.open("/");
    await expectOffline(kiosk, "one");
  });

  it("is not replaced by another route", async () => {
    const kiosk = await installed();
    kiosk.browser.site["/embed"] = "<html>embed</html>";
    expect(await kiosk.open("/embed")).toBeUndefined(); // left to the browser
    await expectOffline(kiosk, "one");
  });

  it("is not replaced by a new page whose files are not all available", async () => {
    const kiosk = await installed();
    kiosk.browser.site = { ...siteV2(), "/_next/static/two.js": failing(503) };
    await kiosk.open("/");
    await expectOffline(kiosk, "one");
  });
});

describe("service worker — files of older builds", () => {
  const filesOf = (name) => [
    `${ORIGIN}/`,
    `${ORIGIN}/_next/static/${name}.css`,
    `${ORIGIN}/_next/static/${name}.js`,
  ];

  it("are removed once the new page is complete", async () => {
    const kiosk = await installed();
    kiosk.browser.site = siteV2();
    await kiosk.open("/");
    expect(kiosk.cachedUrls().sort()).toEqual(filesOf("two"));
    await expectOffline(kiosk, "two");
  });

  it("stay while the new page is incomplete", async () => {
    const kiosk = await installed();
    kiosk.browser.site = { ...siteV2(), "/_next/static/two.js": failing(503) };
    await kiosk.open("/");
    expect(kiosk.cachedUrls()).toEqual(expect.arrayContaining(filesOf("one")));
    await expectOffline(kiosk, "one");
  });

  it("do not pile up through pages that never replace the kiosk page", async () => {
    const kiosk = await installed();
    kiosk.browser.site["/embed"] = page("embed", "/_next/static/embed.js");
    kiosk.browser.site["/_next/static/embed.js"] = "js embed";
    await kiosk.open("/embed");
    expect((await kiosk.load("/_next/static/embed.js")).body).toBe("js embed");
    expect(kiosk.cachedUrls().sort()).toEqual(filesOf("one"));
  });

  it("two tabs receiving different builds leave one complete copy", async () => {
    const kiosk = await installed();
    // Both builds are reachable, and the older page is slow to be stored.
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const v3 = page("three", "/_next/static/three.js");
    const pages = [siteV2()["/"], v3];
    kiosk.browser.site = {
      ...siteV2(),
      "/": () => new Response(pages.shift()),
      "/_next/static/two.js": () => held.then(() => new Response("js two")),
      "/_next/static/three.css": "css three",
      "/_next/static/three.js": "js three",
    };
    const tabs = [kiosk.open("/"), kiosk.open("/")];
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await Promise.all(tabs);
    expect(kiosk.cachedUrls().sort()).toEqual(filesOf("three"));
    await expectOffline(kiosk, "three");
  });
});

describe("service worker — other pages", () => {
  it("offline, /embed never shows the kiosk page", async () => {
    const kiosk = await installed();
    kiosk.browser.online = false;
    expect(await kiosk.open("/embed?ref=demo-shop")).toBeUndefined(); // left to the browser
    await expectOffline(kiosk, "one");
  });
});

describe("service worker — static files", () => {
  it("does not keep a file received as an error", async () => {
    const kiosk = await installed();
    kiosk.browser.site["/_next/static/lazy.js"] = failing(500);
    expect((await kiosk.load("/_next/static/lazy.js")).status).toBe(500);

    kiosk.browser.site["/_next/static/lazy.js"] = "js lazy";
    expect(await kiosk.load("/_next/static/lazy.js")).toEqual({ status: 200, body: "js lazy" });
  });
});

describe("service worker — activation", () => {
  it("deletes this project's old caches only", async () => {
    const kiosk = boot(siteV1());
    kiosk.stores.set("kiosk-v1", new Map());
    kiosk.stores.set("other-app", new Map());
    await kiosk.start();

    expect(kiosk.stores.has("kiosk-v1")).toBe(false);
    expect(kiosk.stores.has("other-app")).toBe(true);
  });
});
