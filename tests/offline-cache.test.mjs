// tests/offline-cache.test.mjs - the service worker precache and offline rules (item 417).
//
// The SHELL used to list a different set of files from the scripts the page
// really starts (boot.js) and missed theme-init.js, so an installed copy could
// open offline with missing scripts. It now covers every script boot.js loads
// and theme-init.js. Every successful same-origin GET is cached, data files
// answer a real offline error (Response.error()) instead of a stale or empty
// body, sentiment-history.json is in the data list, and CACHE_VERSION moved so
// installed copies take the fix.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const SW = read("public/sw.js");
const BOOT = read("public/boot.js");
const ORIGIN = "https://rbiweeklydashboard.pages.dev";
const CACHE = SW.match(/const CACHE_VERSION = '([^']+)'/)?.[1];
const SHELL = [...(SW.match(/const SHELL = \[([\s\S]*?)\];/)?.[1] || "").matchAll(/'([^']+)'/g)].map((m) => m[1].replace(/^\.\//, ""));

function makeWorker() {
  const handlers = {};
  const stores = new Map();
  let currentFetch = async () => { throw new Error("no network stub"); };

  class FakeResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.type = "basic";
      this.headers = init.headers || {};
    }
    clone() { return new FakeResponse(this.body, { status: this.status, headers: this.headers }); }
    static error() {
      const res = new FakeResponse(null, { status: 0 });
      res.type = "error";
      res.isError = true;
      return res;
    }
  }
  class FakeRequest {
    constructor(input, init = {}) {
      this.url = new URL(input, `${ORIGIN}/`).href;
      this.method = init.method || "GET";
      this.mode = init.mode || "cors";
      this.headers = { get: () => null };
    }
  }
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async put(req, res) { store.set(req.url, res); },
        async match(req) { return store.get(req.url); },
        async add() {},
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener(type, fn) { handlers[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  vm.runInNewContext(SW, {
    self, caches, URL,
    fetch: (req) => currentFetch(req),
    Response: FakeResponse,
    Request: FakeRequest,
    console,
  });

  async function request(pathname, { accept = "", mode = "cors" } = {}, network) {
    currentFetch = async (req) => network(req);
    const req = {
      method: "GET",
      url: pathname.startsWith("http") ? pathname : `${ORIGIN}${pathname}`,
      mode,
      headers: { get: (name) => (name.toLowerCase() === "accept" ? accept : null) },
    };
    let pending;
    handlers.fetch({ request: req, respondWith: (promise) => { pending = promise; } });
    assert.ok(pending, "the fetch handler called respondWith");
    return pending;
  }
  return { request, store: () => stores.get(CACHE) || new Map() };
}

test("SHELL covers every script boot.js loads and theme-init.js", () => {
  const bootFiles = [...BOOT.matchAll(/^\s+"([a-z0-9-]+\.js)",$/gm)].map((m) => m[1]);
  assert.ok(bootFiles.length >= 15, "boot.js lists the dashboard scripts");
  assert.ok(SHELL.length > 0, "sw.js has a SHELL list");
  for (const file of bootFiles) {
    assert.ok(SHELL.includes(file), `SHELL precaches ${file}, a script boot.js loads`);
  }
  for (const base of ["theme-init.js", "boot.js", "icons.js", "index.html"]) {
    assert.ok(SHELL.includes(base), `SHELL precaches ${base}`);
  }
});

test("SHELL precaches every stylesheet the app pages load", () => {
  const stylesheets = new Set();
  for (const page of ["index.html", "this-week.html", "about.html", "contact.html", "privacy.html"]) {
    const html = read(`public/${page}`);
    for (const match of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)) {
      stylesheets.add(match[1].replace(/^\//, ""));
    }
  }
  for (const expected of ["dashboard.css", "styles.css", "pages.css"]) {
    assert.ok(stylesheets.has(expected), `${expected} is linked by the app pages`);
  }
  for (const css of stylesheets) {
    assert.ok(existsSync(path.join(ROOT, "public", css)), `public/${css} exists`);
    assert.ok(SHELL.includes(css), `SHELL precaches ${css}, a stylesheet the pages load`);
  }
  assert.ok(SHELL.includes("site.css"), "SHELL also precaches the packed home stylesheet the deploy generates");
});

test("sentiment-history.json is a data file and CACHE_VERSION is bumped", () => {
  const dataBlock = SW.match(/const DATA_URLS = \[([^\]]+)\]/)?.[1] || "";
  assert.match(dataBlock, /'sentiment-history\.json'/, "sentiment-history.json is in DATA_URLS");
  assert.match(SW, /const CACHE_VERSION = 'rbi-dash-v12'/);
  assert.doesNotMatch(SW, /rbi-dash-v11/);
});

test("the service worker has no dead Google Fonts branch", () => {
  assert.doesNotMatch(SW, /fonts\.(googleapis|gstatic)\.com/);
});

function okResponse(body) {
  const res = {
    ok: true, status: 200, body,
    clone() { return okResponse(body); },
  };
  return res;
}

test("every successful same-origin GET is cached, including a plain script", async () => {
  const worker = makeWorker();
  const fresh = okResponse("script");
  const res = await worker.request("/glide-select.js", {}, () => fresh);
  assert.equal(res, fresh, "the network answer is returned");
  assert.ok(worker.store().has(`${ORIGIN}/glide-select.js`), "the non-HTML script was cached");
});

test("an offline cached asset comes from the cache", async () => {
  const worker = makeWorker();
  await worker.request("/app.js", {}, () => okResponse("app"));
  const cached = await worker.request("/app.js", {}, () => { throw new Error("offline"); });
  assert.equal(cached.body, "app", "the cached script is served offline");
  assert.equal(cached.isError, undefined);
});

test("offline data files answer a real error and are never cached", async () => {
  const worker = makeWorker();
  await worker.request("/sentiment-history.json", {}, () => okResponse('{"score":50}'));
  assert.ok(!worker.store().has(`${ORIGIN}/sentiment-history.json`), "a successful data read is not cached");

  await worker.request("/rbi-data.json?v=123456", {}, () => okResponse('{"records":[]}'));
  assert.ok(!worker.store().has(`${ORIGIN}/rbi-data.json?v=123456`), "a versioned data read is not cached");

  const cachedOffline = await worker.request("/sentiment-history.json", {}, () => { throw new Error("offline"); });
  assert.equal(cachedOffline.isError, true, "a data file answers the offline error");
  assert.equal(cachedOffline.status, 0);
  assert.equal(cachedOffline.ok, false);
  assert.equal(cachedOffline.body, null, "no stale body");

  const emptyOffline = await worker.request("/rbi-data.json", {}, () => { throw new Error("offline"); });
  assert.equal(emptyOffline.isError, true, "an uncached data file answers the offline error");
  assert.equal(emptyOffline.ok, false);
  assert.equal(emptyOffline.body, null, "no empty records body");
});
