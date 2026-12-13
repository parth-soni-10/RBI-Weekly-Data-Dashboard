// tests/lazy-charts.test.mjs - Chart.js is fetched when a chart is about to be
// seen, not before the first screen.
//
// The failure this pins is quiet: one `<script src="vendor/chart.umd.js">` back
// in index.html (or an eager `new Chart` at load) puts 205 KB of library and
// every chart the reader never asked for back on the critical path, and
// nothing on the page looks wrong. So the checks are:
//   • nothing loads the chart library or GSAP with a plain script tag,
//   • public/chart-gate.js loads it once, and only for a canvas in view,
//   • a browser with no IntersectionObserver still gets a chart.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
const app = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const tabs = fs.readFileSync(path.join(ROOT, "public", "app-tabs.js"), "utf8");
const GATE = path.join(ROOT, "public", "chart-gate.js");

/* A fresh copy of the gate for each test: it caches its observer and promise
   on the module, which is the behaviour under test. */
function freshGate(globals) {
  for (const key of Object.keys(globals)) {
    if (globals[key] === undefined) delete globalThis[key];
    else globalThis[key] = globals[key];
  }
  delete require.cache[require.resolve(GATE)];
  return require(GATE);
}

function fakeDocument(tags) {
  return {
    head: {
      appendChild(tag) {
        tags.push(tag);
        // Settle the request on the next tick, like a real script would.
        setTimeout(() => {
          globalThis.Chart = function Chart() {};
          tag.onload();
        }, 0);
      },
    },
    createElement() {
      return { src: "", async: false, onload: null, onerror: null };
    },
  };
}

function fakeObserver(seen) {
  return class {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      seen.push(this);
    }
    observe(el) { this.el = el; }
    unobserve() { this.el = null; }
    disconnect() { this.el = null; }
    /* What a browser does when the canvas scrolls into range. */
    intersect(el) { this.callback([{ target: el, isIntersecting: true }]); }
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("no chart library and no GSAP are on the first paint", () => {
  assert.doesNotMatch(html, /<script[^>]*vendor\/chart\.umd\.js/, "Chart.js is not a script tag");
  assert.doesNotMatch(html, /<script[^>]*gsap/, "GSAP is not a script tag");
  assert.doesNotMatch(html, /window\.gsap|gsap\.to\(/, "app.js does not call GSAP");
  assert.ok(!fs.existsSync(path.join(ROOT, "public", "vendor", "gsap.min.js")), "the GSAP file is gone");
});

test("the page ships the gate before the script that asks it for charts", () => {
  // The dashboard's scripts load from boot.js after the first paint, so the
  // order lives there now; index.html only starts the loader.
  const boot = fs.readFileSync(path.join(ROOT, "public", "boot.js"), "utf8");
  const gateAt = boot.indexOf('"chart-gate.js"');
  const appAt = boot.indexOf('"app.js"');
  assert.ok(gateAt > 0, "boot.js loads chart-gate.js");
  assert.ok(appAt > gateAt, "chart-gate.js comes before app.js");
  assert.match(html, /<script src="boot\.js" defer><\/script>/, "index.html starts the loader");
  assert.match(app, /function chartGate\(key, el, run\)/, "app.js has the gate helper");
});

test("a visible chart waits, loads the library once, then draws", async () => {
  const tags = [];
  const observers = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: fakeObserver(observers),
    console: { warn() {} },
  });
  const canvas = { id: "cRes" };
  const drawn = [];

  assert.equal(gate.whenVisible("res", canvas, () => drawn.push("res")), false, "not drawn before the library");
  assert.equal(gate.pending(), 1);
  assert.equal(observers[0].options.rootMargin, "250px 0px", "waits just before the canvas is on screen");
  assert.equal(tags.length, 0, "nothing is fetched until a chart is in view");

  observers[0].intersect(canvas);
  await tick();
  await tick();
  assert.equal(tags.length, 1, "one request for the library");
  assert.equal(tags[0].src, "vendor/chart.umd.js");
  assert.deepEqual(drawn, ["res"], "the waiting renderer ran once the library was ready");
  assert.equal(gate.pending(), 0);
});

test("two charts in view share one library request", async () => {
  const tags = [];
  const observers = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: fakeObserver(observers),
    console: { warn() {} },
  });
  const a = { id: "cRes" };
  const b = { id: "cDebt" };
  const drawn = [];
  gate.whenVisible("res", a, () => drawn.push("res"));
  gate.whenVisible("debt", b, () => drawn.push("debt"));
  assert.equal(tags.length, 0);

  observers[0].intersect(a);
  observers[0].intersect(b);
  await tick();
  await tick();
  assert.equal(tags.length, 1, "the library is fetched once, not once per chart");
  assert.deepEqual(drawn.sort(), ["debt", "res"]);
});

test("a chart that is not in view keeps the library unloaded", async () => {
  const tags = [];
  const observers = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: fakeObserver(observers),
    console: { warn() {} },
  });
  gate.whenVisible("debt", { id: "cDebt" }, () => {});
  observers[0].intersect({ id: "some-other-canvas" });
  await tick();
  assert.equal(tags.length, 0, "a different canvas coming into view loads nothing");
  assert.equal(gate.pending(), 1, "the queued chart is still queued");
});

test("the library already being there means draw now, and never queue", () => {
  const gate = freshGate({
    Chart: function Chart() {},
    document: fakeDocument([]),
    IntersectionObserver: undefined,
    console: { warn() {} },
  });
  let ran = 0;
  assert.equal(gate.whenVisible("res", { id: "cRes" }, () => { ran += 1; }), true);
  assert.equal(ran, 0, "the caller draws; the gate does not draw it a second time");
  assert.equal(gate.pending(), 0);
});

test("an old browser with no IntersectionObserver still gets its chart", async () => {
  const tags = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: undefined,
    console: { warn() {} },
  });
  let ran = 0;
  assert.equal(gate.whenVisible("res", { id: "cRes" }, () => { ran += 1; }), false);
  await tick();
  await tick();
  assert.equal(tags.length, 1, "it loads at once, as the page did before the gate");
  assert.equal(ran, 1);
});

test("a hand-written chart waits for the screen without loading the library", async () => {
  const tags = [];
  const observers = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: fakeObserver(observers),
    console: { warn() {} },
  });
  const host = { id: "resLevel" };
  const drawn = [];
  const draw = () => drawn.push("level");

  assert.equal(gate.whenOnScreen("res-level", host, draw), false, "not drawn before it is on screen");
  assert.equal(observers[0].options.rootMargin, "250px 0px", "it waits at the same margin as the charts");
  assert.deepEqual(drawn, [], "nothing is drawn at load");

  observers[0].intersect(host);
  await tick();
  assert.deepEqual(drawn, ["level"], "the renderer ran when the host came into view");
  assert.equal(tags.length, 0, "a chart that needs no library fetches none");
  assert.equal(gate.pending(), 0);
  assert.equal(gate.whenOnScreen("res-level", host, draw), true, "a host already drawn draws at once");
});

test("a browser with no IntersectionObserver draws the hand-written chart at once", () => {
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument([]),
    IntersectionObserver: undefined,
    console: { warn() {} },
  });
  let ran = 0;
  assert.equal(gate.whenOnScreen("res-level", { id: "resLevel" }, () => { ran += 1; }), false);
  assert.equal(ran, 1, "it draws at once, as the page did before the gate");
});

/* Item 123(b): a Download PNG click on a chart the reader never scrolled to. */
test("a download click draws a queued chart now, without scrolling to it", async () => {
  const tags = [];
  const observers = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: fakeObserver(observers),
    console: { warn() {} },
  });
  const canvas = { id: "cRes" };
  const drawn = [];
  gate.whenVisible("res", canvas, () => drawn.push("res"));
  assert.deepEqual(drawn, [], "the chart is still waiting for its canvas to be seen");

  assert.equal(await gate.drawNow(canvas), true, "the click drew the chart");
  assert.equal(tags.length, 1, "the library was fetched for the click");
  assert.deepEqual(drawn, ["res"], "the waiting renderer ran");
  assert.equal(gate.pending(), 0, "nothing is left queued");
});

test("a download click on a chart nothing queued reports that it drew nothing", async () => {
  const gate = freshGate({
    Chart: function Chart() {},
    document: fakeDocument([]),
    IntersectionObserver: undefined,
    console: { warn() {} },
  });
  assert.equal(await gate.drawNow({ id: "cNothing" }), false);
  assert.equal(gate.pending(), 0);
});

/* Item 123(b), the rest of it: a click can land before the page queued the
   chart at all (the data has not landed, the feed failed, or the card never came
   into view). drawNow() then has nothing to take, so the click must hand it the
   chart's own renderer. */
test("a download click draws a chart the page never queued", async () => {
  const tags = [];
  const observers = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: fakeObserver(observers),
    console: { warn() {} },
  });
  const drawn = [];
  const render = () => drawn.push("res");
  assert.equal(gate.pending(), 0, "nothing was queued");

  assert.equal(await gate.drawNow({ id: "cRes" }, render), true, "the click drew it anyway");
  assert.equal(tags.length, 1, "the library was fetched for the click");
  assert.deepEqual(drawn, ["res"], "the chart's own renderer ran");
  assert.equal(await gate.drawNow({ id: "cRes" }), false, "with no renderer and no queue there is nothing to draw");
});

test("the page defers #resLevel and draws a missing chart before saving it", () => {
  assert.match(
    app,
    /ChartGate\.whenOnScreen\('res-level', host, renderReserveLevel\)/,
    "renderReserveLevel waits for the screen"
  );
  const start = app.indexOf("function dlChartPNG");
  const body = app.slice(start, start + 2600);
  assert.match(body, /ChartGate\.drawNow\(canvas, PNG_RENDERERS\[id\]\)/, "a click draws the chart that is not there yet, through its own renderer");
  assert.match(body, /showSection\(tab, navLinkFor\(tab\)\)/, "and opens the tab that holds it");
  assert.match(body, /saveChartPNG\(drawn, name\)/, "then saves it");
  assert.match(body, /did not finish drawing/, "a chart that never appears says so instead of failing silently");
});

/* Every Download PNG button in the markup has to be in PNG_RENDERERS: an id
   missing from the map is a button that draws nothing when its chart was never
   queued - the fault this item is about. */
test("every Download PNG button names a renderer", () => {
  const buttons = [...html.matchAll(/dlChartPNG\(([A-Za-z0-9_]+),/g)].map((m) => m[1]);
  assert.ok(buttons.length >= 8, `found ${buttons.length} Download PNG buttons`);
  const from = app.indexOf("const PNG_RENDERERS = {");
  assert.ok(from > 0, "app.js has the renderer map");
  const map = app.slice(from, app.indexOf("}", app.indexOf("cFngHist", from)) + 1);
  for (const id of new Set(buttons)) {
    assert.match(map, new RegExp(`\\b${id}\\s*:`), `${id} has a renderer in PNG_RENDERERS`);
  }
});

test("the events plugin registers when the library arrives", async () => {
  const tags = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: undefined,
    console: { warn() {} },
  });
  const seen = [];
  gate.onLoad((lib) => seen.push(typeof lib));
  assert.deepEqual(seen, [], "nothing to register yet");
  await gate.load();
  await tick();
  assert.deepEqual(seen, ["function"], "the hook ran once the library loaded");
});

/* Item 160: the Crude Oil Imports tab's four charts get the same Download PNG
   button the other charts have. Two things differ from the rest of the page:
   their renderer lives in app-tabs.js, which is not on the first paint, and
   their instances sit in `crudeCharts`, not `charts`. A click must still save
   a file when nothing was ever queued for its canvas - the tab was opened from
   a link, the chart is below the fold, or the click lands while the late file
   is still loading. These cases drive the real dlChartPNG(). */
const CRUDE_PNG = [
  ["crudeDaily", "crude-daily-bpd"],
  ["crudePrices", "crude-prices"],
  ["crudePorts", "crude-ports"],
  ["crudeVessels", "crude-vessels"],
];

/* The real source of one function, const or array, with its brackets balanced. */
function grabBlock(source, head, open = "{", close = "}") {
  const at = source.indexOf(head);
  assert.ok(at > 0, head + " is in the page's own source");
  let depth = 0;
  for (let i = source.indexOf(open, at); i < source.length; i += 1) {
    if (source[i] === open) depth += 1;
    else if (source[i] === close) {
      depth -= 1;
      if (!depth) return source.slice(at, i + 1);
    }
  }
  assert.fail("unbalanced " + open + " after " + head);
}

/* The real source of a one-line const, e.g. the arrow that computes a change. */
function grabLine(source, head) {
  const at = source.indexOf(head);
  assert.ok(at > 0, head + " is in the page's own source");
  const line = source.slice(at, source.indexOf("\n", at));
  assert.match(line, /;\s*$/, head + " is a one-line const");
  return line;
}

async function waitFor(check, ms = 1000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) assert.fail("the click never produced a file");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/* A page with just enough of a DOM to run dlChartPNG(): a canvas per canvas
   id, an anchor that records its download name, and a gate that draws on
   demand. Each tab renderer fills its own registry and nothing else, exactly as
   app-tabs.js does. `hooks` replaces what the late tab file would define, after
   the page exists. */
function clickPage(extra = {}) {
  const saved = [];
  const drawn = [];
  const warnings = [];
  const hooks = {};
  let tabsAsked = 0;
  const context = { fillStyle: "", fillRect() {}, drawImage() {} };
  const document = {
    documentElement: {},
    body: { appendChild() {}, removeChild() {} },
    getElementById: (id) => ({ id, width: 800, height: 300, closest: () => null }),
    createElement(tag) {
      if (tag === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => context,
          toBlob(callback) { callback({ size: 1 }); },
        };
      }
      const anchor = { href: "", download: "" };
      anchor.click = () => saved.push(anchor.download);
      return anchor;
    },
  };
  const charts = {};
  const crudeCharts = {};
  const ChartGate = {
    drawNow(canvas, run) {
      drawn.push(canvas.id);
      if (typeof run !== "function") return Promise.resolve(false);
      return Promise.resolve().then(() => run()).then(() => true);
    },
  };
  const params = {
    document,
    getComputedStyle: () => ({ getPropertyValue: () => "#ffffff" }),
    dublinDay: () => "2026-12-12",
    URL: { createObjectURL: () => "blob:1", revokeObjectURL() {} },
    console: { warn: (message) => warnings.push(String(message)) },
    charts,
    crudeCharts,
    ChartGate,
    showSection: () => {},
    navLinkFor: () => null,
    loadTabs: () => { tabsAsked += 1; return Promise.resolve(); },
    renderCrudeSection: async () => {
      for (const [id] of CRUDE_PNG) crudeCharts[id] = { canvas: { id: id, width: 800, height: 300 } };
    },
    rebuildResGold: () => {},
    renderUsableForexChart: () => {},
    rebuildFx: () => {},
    rebuildIdxClose: () => {},
    renderFngHistory: () => {},
    records: [],
    cmpEnsureDefaults: () => {},
    fillCompareSelects: () => {},
    renderCompare: () => { if (hooks.renderCompare) hooks.renderCompare(); },
    ...extra,
  };
  const make = new Function(
    ...Object.keys(params),
    [
      grabBlock(app, "function saveChartPNG("),
      grabBlock(app, "function chartInstance("),
      grabBlock(app, "async function drawCrudePNG("),
      grabBlock(app, "async function drawComparePNG("),
      grabBlock(app, "const PNG_RENDERERS = {"),
      grabBlock(app, "function dlChartPNG("),
      "return { PNG_RENDERERS, dlChartPNG, chartInstance };",
    ].join("\n")
  );
  const page = make(...Object.values(params));
  return { page, charts, crudeCharts, saved, drawn, warnings, hooks, tabsAsked: () => tabsAsked };
}

test("each crude chart carries the same Download PNG button as the others", () => {
  for (const [id, name] of CRUDE_PNG) {
    const button = new RegExp(
      '<button class="dl" data-click="return dlChartPNG\\(' + id + "," + name +
      '\\)" title="Download this chart as a PNG image" aria-label="Download the [^"]+ chart as a PNG image"><i data-lucide="image-down"></i></button>'
    );
    assert.match(html, button, `${id} has the same button, label and icon as the other eight`);
    assert.match(html, new RegExp(`<canvas id="${id}"`), `${id} is still the canvas in the crude tab`);
  }
});

test("the crude buttons are registered behind the crude tab's own renderer", () => {
  const map = grabBlock(app, "const PNG_RENDERERS = {");
  for (const [id] of CRUDE_PNG) {
    assert.match(map, new RegExp(`\\b${id}: drawCrudePNG,`), `${id} has a renderer in PNG_RENDERERS`);
  }
  const wrapper = grabBlock(app, "async function drawCrudePNG(");
  assert.match(wrapper, /await loadTabs\(\)/, "it waits for the tab file that is not on the first paint");
  assert.match(wrapper, /await renderCrudeSection\(\)/, "then runs that tab's own renderer");
  assert.match(
    grabBlock(app, "function chartInstance("),
    /crudeCharts\[id\]/,
    "a drawn crude chart is found in crudeCharts, not only in charts"
  );
});

test("a crude Download PNG click saves a PNG before any draw was queued", async () => {
  const page = clickPage();
  for (const [id, name] of CRUDE_PNG) {
    for (const key of Object.keys(page.crudeCharts)) delete page.crudeCharts[key];
    page.drawn.length = 0;
    assert.equal(page.charts[id], undefined, `${id} was never queued in the dashboard's own registry`);
    assert.equal(page.page.chartInstance(id), null, `${id} has not been drawn yet`);

    assert.equal(page.page.dlChartPNG(id, name), false, "the click answers at once");
    await waitFor(() => page.saved.length > 0);

    assert.deepEqual(page.saved, [`rbi-${name}-2026-12-12.png`], `${id} saved its PNG`);
    assert.deepEqual(page.drawn, [id], "the gate was asked to draw that canvas");
    assert.deepEqual(page.warnings, [], "nothing was reported as missing");
    assert.ok(page.tabsAsked() > 0, "the click loaded the tab file");
    page.saved.length = 0;
  }
});

/* Item 161: the Compare tab's chart. It draws from app-tabs.js like the crude
   charts, but stores its instance in the dashboard's own `charts` map and shows
   the percent change the table already lists. */
test("the Compare chart carries the same Download PNG button and a renderer", () => {
  assert.match(
    html,
    /<button class="dl" data-click="return dlChartPNG\(cmpChange,compare-change\)" title="Download this chart as a PNG image" aria-label="Download the [^"]+ chart as a PNG image"><i data-lucide="image-down"><\/i><\/button>/,
    "the Compare chart has the button, label and icon the other charts have"
  );
  assert.match(html, /<canvas id="cmpChange" role="img" aria-label="[^"]+"/, "the canvas sits in the compare pane");

  const map = grabBlock(app, "const PNG_RENDERERS = {");
  assert.match(map, /\bcmpChange: drawComparePNG,/, "the compare chart is in PNG_RENDERERS");

  const wrapper = grabBlock(app, "async function drawComparePNG(");
  assert.match(wrapper, /await loadTabs\(\)/, "it waits for the tab file that is not on the first paint");
  assert.match(wrapper, /renderCompare\(\)/, "then renders the comparison, which draws the chart");

  assert.match(
    grabBlock(tabs, "function renderCompare("),
    /renderCompareChart\(\)/,
    "renderCompare draws the chart, so it can never disagree with the table"
  );
});

test("a Compare Download PNG click saves a PNG before any draw was queued", async () => {
  const page = clickPage({ records: [{ date: "2025-12-12" }, { date: "2026-12-12" }] });
  page.hooks.renderCompare = () => { page.charts.cmpChange = { canvas: { id: "cmpChange", width: 800, height: 300 } }; };

  assert.equal(page.page.chartInstance("cmpChange"), null, "the chart was never drawn");
  assert.equal(page.page.dlChartPNG("cmpChange", "compare-change"), false, "the click answers at once");
  await waitFor(() => page.saved.length > 0);

  assert.deepEqual(page.saved, ["rbi-compare-change-2026-12-12.png"], "the click saved its PNG");
  assert.deepEqual(page.drawn, ["cmpChange"], "the gate was asked to draw that canvas");
  assert.deepEqual(page.warnings, [], "nothing was reported as missing");
  assert.ok(page.tabsAsked() > 0, "the click loaded the tab file");
});

test("the Compare chart plots the same percent change as its table", () => {
  const from = { date: "2025-12-12", total_usd: 700000, total_inr: 5800000, gold_usd: 60000, gold_inr: 500000, usd_inr: 90, eur_inr: 100, nifty: 25000, sensex: 82000 };
  const to = { date: "2026-12-12", total_usd: 707000, total_inr: 5800000, gold_usd: 59400, gold_inr: 505000, usd_inr: 91.8, eur_inr: 99, nifty: 25500, sensex: 82000 };
  const make = new Function(
    "records", "cmpFrom", "cmpTo",
    [
      grabBlock(tabs, "const CMP_METRICS = [", "[", "]"),
      grabLine(tabs, "const cmpDelta"),
      grabLine(tabs, "const cmpPct"),
      grabBlock(tabs, "function cmpChartRows("),
      "return cmpChartRows();",
    ].join("\n")
  );
  const rows = make([from, to], from.date, to.date);

  assert.deepEqual(
    rows.map((r) => r.label),
    ["Reserves $", "Reserves ₹", "Gold $", "Gold ₹", "USD/INR", "EUR/INR", "Nifty 50", "Sensex"],
    "one bar per metric, in the table's own order, with short names"
  );
  assert.deepEqual(rows.map((r) => Number(r.pct.toFixed(2))), [1, 0, -1, 1, 2, -1, 2, 0], "the bars are the table's percent change");
  assert.deepEqual(
    rows.map((r) => Number(r.abs.toFixed(4))),
    [7000, 0, -600, 5000, 1.8, -1, 500, 0],
    "and they carry the absolute change for the tooltip"
  );

  const partial = make([from, { date: "2026-12-12", total_usd: 700000 }], from.date, "2026-12-12");
  assert.deepEqual(partial.map((r) => r.label), ["Reserves $"], "a metric with no reading on one side is left out, never drawn as zero");
});
