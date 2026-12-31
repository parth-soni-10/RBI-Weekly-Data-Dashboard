// tests/late-tabs.test.mjs - the two tabs that are not on the first screen.
//
//   npm test          (node --test, no dependencies)
//
// Item 151. About 25 KB of app.js never ran on `/`: the Compare tab and the
// Crude Oil Imports tab are hidden panes, and their renderers, tables and four
// chart builders were downloaded by every visitor and used by almost nobody.
// They live in `public/app-tabs.js` now, which app.js fetches the first time
// one of those tabs is opened - by the nav, a keyboard shortcut or a `#tab=`
// link - and never before.
//
// What has to stay true, and is pinned here:
//   • neither the markup nor boot.js asks for app-tabs.js, and app.js does not
//     define the moved renderers: the first paint does not carry them;
//   • opening either tab fetches the file once, and only then;
//   • the crude renderer still draws its charts through chartGate, so a chart
//     waits for its canvas exactly as it did from inside app.js;
//   • the moved action names (the Compare tab's buttons) resolve once the file
//     is there - the markup names them, app.js no longer holds them;
//   • the staging step the Pages build runs packs the new file too.
//
// The browser is a small fake document in a Node `vm`, the same approach the
// theme test takes: enough to watch a script go out and a renderer run, not
// enough to paint. The live check covers the painting.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const APP = read("public/app.js");
const TABS = read("public/app-tabs.js");
const GATE = read("public/chart-gate.js");
const HTML = read("public/index.html");
const BOOT = read("public/boot.js");

/** The renderers and the state that moved out of app.js. */
const MOVED = [
  "renderCrudeSection",
  "renderCompare",
  "fillCompareSelects",
  "cmpEnsureDefaults",
  "dlCompareCSV",
  "quickCompare",
  "swapCompare",
  "onCompareChange",
];

/* ── The fake page ─────────────────────────────────────────────────────── */

let listeners = new Map();
function addListener(target, type, fn) {
  if (!listeners.has(target)) listeners.set(target, new Map());
  const byType = listeners.get(target);
  if (!byType.has(type)) byType.set(type, []);
  byType.get(type).push(fn);
}

function makeElement(tag = "div", id = "") {
  const set = new Set();
  return {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    id,
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    textContent: "",
    innerHTML: "",
    className: "",
    value: "",
    hidden: false,
    disabled: false,
    isConnected: true,
    parentElement: null,
    classList: {
      add: (...n) => n.forEach((x) => set.add(x)),
      remove: (...n) => n.forEach((x) => set.delete(x)),
      toggle(name, force) {
        const on = force === undefined ? !set.has(name) : !!force;
        if (on) set.add(name); else set.delete(name);
        return on;
      },
      contains: (name) => set.has(name),
    },
    setAttribute(name, v) { this.attributes[name] = String(v); },
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; },
    removeAttribute(name) { delete this.attributes[name]; },
    hasAttribute(name) { return name in this.attributes; },
    addEventListener(type, fn) { addListener(this, type, fn); },
    removeEventListener() {},
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
    insertBefore(child) { this.children.push(child); child.parentElement = this; return child; },
    insertAdjacentElement() {},
    removeChild(child) { this.children = this.children.filter((c) => c !== child); return child; },
    remove() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    getBoundingClientRect() { return { x: 0, y: 0, width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10 }; },
    getContext() { return {}; },
    focus() {},
    click() {},
    setPointerCapture() {},
    scrollIntoView() {},
  };
}

/** The crude payload renderCrudeSection draws from. */
const SNAPSHOT = {
  sources: {
    crude: {
      fetched_at: "2026-12-12T00:00:00Z",
      payload: {
        daily_estimates: [
          { date: "2026-12-10", barrels_per_day: 4_500_000, tanker_arrivals: 12, brent_price: 72.4, wti_price: 68.1, methodology: "AIS" },
          { date: "2026-12-11", barrels_per_day: 4_600_000, tanker_arrivals: 13, brent_price: 72.9, wti_price: 68.5, methodology: "AIS" },
        ],
        port_summaries: {},
        india_bound_tankers: [],
        ppac_monthly_barrels: {},
        quality_metrics: {},
        live_prices: { brent: 72.9 },
      },
    },
  },
};

function makePage() {
  listeners = new Map();
  const byId = new Map();
  const get = (id) => {
    if (!byId.has(id)) byId.set(id, makeElement("div", id));
    return byId.get(id);
  };
  const requested = [];      // every script src the page asked for
  const charts = [];         // every `new Chart(...)` the page built
  const gates = [];          // every chartGate() key, in order
  const store = new Map();

  const htmlEl = makeElement("html", "html");
  const head = makeElement("head", "head");
  const document = {
    nodeType: 9,
    documentElement: htmlEl,
    body: makeElement("body", "body"),
    head,
    title: "",
    readyState: "complete",
    getElementById: (id) => get(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeElement(tag),
    addEventListener(type, fn) { addListener(document, type, fn); },
    removeEventListener() {},
  };
  document.body.ownerDocument = document;
  htmlEl.ownerDocument = document;

  /** A script tag added by the page runs the real file, like the browser does. */
  head.appendChild = (tag) => {
    requested.push(tag.src);
    head.children.push(tag);
    if (tag.src === "app-tabs.js") {
      try { vm.runInContext(TABS, sandbox); } catch (error) { tag.onerror && tag.onerror(error); return tag; }
    }
    if (tag.onload) tag.onload();
    return tag;
  };

  function Chart(el, config) { charts.push({ el, config }); }
  Chart.getChart = () => null;
  Chart.register = () => {};

  const sandbox = {
    console: { warn() {}, error() {}, log() {} },
    document,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    location: { href: "https://rbiweeklydashboard.pages.dev/", hash: "", reload() {} },
    navigator: { onLine: true, userAgent: "node", serviceWorker: undefined },
    fetch: async (url) => {
      if (String(url).startsWith("macro-snapshot.json")) {
        return { ok: true, status: 200, json: async () => SNAPSHOT };
      }
      return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
    },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    CustomEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    Blob: class {},
    Chart,
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
  };
  sandbox.addEventListener = (type, fn) => addListener(sandbox, type, fn);
  sandbox.removeEventListener = () => {};
  vm.createContext(sandbox);
  // The real global object: a browser resolves `window[name]` and a function
  // declaration to the same thing, and this harness has to as well.
  vm.runInContext("globalThis.window = globalThis;", sandbox);

  const page = {
    sandbox,
    get,
    requested,
    charts,
    gates,
    run: (src) => vm.runInContext(src, sandbox),
    /** Let the queued promise chain run. */
    settle: async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); },
  };

  // The gate is a real file the page loads first; app.js asks it for charts.
  page.run(GATE);
  page.run(APP);
  // Watch the gate without changing what it does.
  page.run(`
    globalThis.__gates = [];
    (function(){
      var inner = chartGate;
      chartGate = function(key, el, run){
        __gates.push(key);
        return inner(key, el, run);
      };
    })();
  `);
  return page;
}

/* ── The split ─────────────────────────────────────────────────────────── */

test("the first paint does not carry the tab code", () => {
  assert.doesNotMatch(HTML, /app-tabs\.js/, "index.html does not ask for it");
  assert.doesNotMatch(BOOT, /app-tabs\.js/, "boot.js does not start it");
  for (const name of MOVED) {
    assert.doesNotMatch(
      APP,
      new RegExp(`function ${name}\\s*\\(`),
      `${name} is no longer defined in app.js`
    );
    assert.match(TABS, new RegExp(`function ${name}\\s*\\(`), `${name} is in app-tabs.js`);
  }
  // The gate the split must not lose: the crude charts still ask for their canvas.
  for (const key of ["crude-daily", "crude-prices", "crude-ports", "crude-vessels"]) {
    assert.match(TABS, new RegExp(`chartGate\\('${key}'`), `${key} still waits for its canvas`);
  }
});

test("the moved state the shared hash needs stays in app.js", () => {
  // hashLoad() reads a &cmp= pair before any tab is opened, so these two
  // bindings must not move with the renderer that uses them.
  assert.match(APP, /let cmpFrom = null, cmpTo = null;/);
  assert.doesNotMatch(TABS, /let cmpFrom/);
});

test("opening the crude tab fetches app-tabs.js once and draws its charts", async () => {
  const page = makePage();
  assert.equal(page.run("typeof renderCrudeSection"), "undefined", "the first load has no crude renderer");
  assert.deepEqual(page.requested, [], "nothing late is requested before a tab needs it");

  page.run("showSection('crude', null)");
  await page.settle();

  assert.deepEqual(page.requested, ["app-tabs.js"], "opening the tab fetched the late file, once");
  assert.equal(page.run("typeof renderCrudeSection"), "function", "the renderer is there now");
  assert.ok([...page.run("__gates")].includes("crude-daily"), "the daily chart asked the gate for its canvas");
  assert.ok(page.charts.length >= 1, "a crude chart was drawn");
  assert.ok(
    page.sandbox.document.getElementById("sec-crude").classList.contains("active"),
    "the tab itself switched at once"
  );

  page.run("showSection('dashboard', null)");
  page.run("showSection('crude', null)");
  await page.settle();
  assert.deepEqual(page.requested, ["app-tabs.js"], "a second visit fetches nothing");
});

test("opening the compare tab loads the same file and renders the diff", async () => {
  const page = makePage();
  assert.equal(page.run("typeof renderCompare"), "undefined");
  page.run(`
    records = [
      { date: '2025-12-12', total_usd: 640000, total_inr: 5400000, gold_usd: 90000, gold_inr: 760000, usd_inr: 90.2, eur_inr: 98.1, nifty: 25000, sensex: 82000 },
      { date: '2026-12-12', total_usd: 700000, total_inr: 6200000, gold_usd: 120000, gold_inr: 1060000, usd_inr: 88.1, eur_inr: 96.4, nifty: 27800, sensex: 91000 }
    ];
  `);
  page.run("showSection('compare', null)");
  await page.settle();

  assert.deepEqual(page.requested, ["app-tabs.js"]);
  assert.equal(page.run("typeof renderCompare"), "function");
  assert.match(page.get("cmp-summary").innerHTML, /forex reserves/, "the summary line is filled");
  assert.match(page.get("cmp-tbody").innerHTML, /USD\/INR/, "the side-by-side table is filled");
  assert.equal(page.run("cmpFrom"), "2025-12-12", "the default pair is the newest week against a year back");
});

test("a compare deep link opened before the data still fetches the file", async () => {
  // #tab=compare can arrive before rbi-data.json: the pane opens, the file
  // loads, and updateUI() draws the diff when the records land.
  const page = makePage();
  page.run("showSection('compare', null)");
  await page.settle();
  assert.deepEqual(page.requested, ["app-tabs.js"], "the file is fetched without waiting for records");
  assert.equal(page.run("typeof fillCompareSelects"), "function");
});

test("the moved markup actions join the one action list once the file is there", async () => {
  const page = makePage();
  for (const name of ["quickCompare", "swapCompare", "dlCompareCSV", "onCompareChange"]) {
    assert.equal(page.run(`typeof ACTIONS.${name}`), "undefined", `${name} is not in the action list yet`);
  }
  page.run(`records = [{ date: '2026-12-12', total_usd: 700000, usd_inr: 88.1 }];`);
  page.run("showSection('compare', null)");
  await page.settle();
  for (const name of ["quickCompare", "swapCompare", "dlCompareCSV", "onCompareChange"]) {
    assert.equal(page.run(`ACTIONS.${name} === ${name}`), true, `${name} joins the list as the function itself`);
  }
});

/* ── The build ─────────────────────────────────────────────────────────── */

test("the staging step packs app-tabs.js as well", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "late-tabs-"));
  try {
    execFileSync(process.execPath, ["tools/deploy-pages.mjs", "--assets", "public", "--out", out], {
      cwd: ROOT,
      stdio: "pipe",
    });
    const files = fs.readdirSync(out);
    const tabsName = files.find((name) => /^app-tabs\.[0-9a-f]{10}\.js$/.test(name));
    assert.ok(tabsName, "app-tabs.js reaches the upload with a content hash");
    const staged = fs.readFileSync(path.join(out, tabsName), "utf8");
    assert.ok(staged.length > 0, "app-tabs.js reaches the upload");
    assert.ok(staged.length < TABS.length * 0.8, "it is minified on the way out");
    assert.ok(!staged.includes("// "), "the staged file carries no line comments");
    assert.ok(staged.includes("renderCrudeSection"), "and it still carries the renderer");
    const appName = files.find((name) => /^app\.[0-9a-f]{10}\.js$/.test(name));
    assert.match(fs.readFileSync(path.join(out, appName), "utf8"), new RegExp(`TABS_SRC\\s*=\\s*"${tabsName.replace(/\./g, "\\.")}"`), "app.js loads the hashed tab chunk");
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
