// tests/print-charts.test.mjs - every chart is drawn before the page is printed.
//
// Chart.js is loaded lazily, so a canvas below the fold had never painted when
// Print or Save as PDF ran: the printed page showed an empty box. The fix is
// the gate's flushAll(), called from beforeprint and awaited by the header's
// Print button, plus waiting for the page's data loads before printing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const GATE = path.join(ROOT, "public", "chart-gate.js");
const app = read("public/app.js");
const tabs = read("public/app-tabs.js");
const gateSource = read("public/chart-gate.js");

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

class FakeObserver {
  constructor(callback, options) {
    this.callback = callback;
    this.options = options;
    FakeObserver.instances.push(this);
  }
  observe(el) { this.el = el; }
  unobserve() { this.el = null; }
  disconnect() { this.el = null; }
}
FakeObserver.instances = [];

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const visible = (el) => ({ id: el.id, getClientRects: () => [{ width: 600, height: 190 }] });
const hidden = (el) => ({ id: el.id, getClientRects: () => [] });

test("beforeprint and afterprint are registered and flushAll is exposed", () => {
  const listeners = {};
  const gate = freshGate({
    Chart: undefined,
    IntersectionObserver: FakeObserver,
    console: { warn() {} },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    matchMedia: () => ({ matches: false }),
  });
  assert.equal(typeof gate.flushAll, "function", "the gate exposes flushAll");
  assert.equal(typeof listeners.beforeprint, "function", "beforeprint is listened for");
  assert.equal(typeof listeners.afterprint, "function", "afterprint clears the print state");
});

test("flushAll draws every off-screen chart and the hand-written SVG chart", async () => {
  const tags = [];
  const observerCalls = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: class extends FakeObserver {
      constructor(callback, options) {
        super(callback, options);
        observerCalls.push(this);
      }
    },
    console: { warn() {} },
    matchMedia: () => ({ matches: false }),
  });
  const drawn = [];
  const res = visible({ id: "cRes" });
  const debt = visible({ id: "cDebt" });
  const level = visible({ id: "resLevel" });
  gate.whenVisible("res", res, () => drawn.push("res"));
  gate.whenVisible("debt", debt, () => drawn.push("debt"));
  gate.whenOnScreen("res-level", level, () => drawn.push("level"));
  assert.deepEqual(drawn, [], "nothing drawn before the print flush");
  assert.equal(gate.pending(), 2, "both Chart.js charts are waiting");

  const ran = await gate.flushAll();
  assert.equal(ran, 3, "all three renderers ran");
  assert.deepEqual(drawn.sort(), ["debt", "level", "res"], "each chart was drawn");
  assert.equal(tags.length, 1, "the library was fetched once");
  assert.equal(gate.pending(), 0, "nothing is left queued");
});

test("flushAll leaves a chart in a hidden tab queued and does not load the library for it", async () => {
  const tags = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: FakeObserver,
    console: { warn() {} },
    matchMedia: () => ({ matches: false }),
  });
  const drawn = [];
  const canvas = hidden({ id: "cPeers" });
  gate.whenVisible("peers", canvas, () => drawn.push("peers"));
  assert.equal(gate.pending(), 1);
  assert.equal(await gate.flushAll(), 0, "nothing runnable");
  assert.deepEqual(drawn, [], "a hidden-tab chart is not drawn");
  assert.equal(tags.length, 0, "no library fetch for a hidden chart");
  assert.equal(gate.pending(), 1, "it stays queued for when its tab opens");
});

test("flushAll waits for an async renderer, and a renderer queued in print media draws at once", async () => {
  let printMedia = false;
  const tags = [];
  const gate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: FakeObserver,
    console: { warn() {} },
    matchMedia: () => ({ matches: printMedia, addEventListener() {} }),
  });
  const order = [];
  gate.whenVisible("fx", visible({ id: "cFx" }), async () => {
    order.push("start");
    await new Promise((r) => setTimeout(r, 5));
    order.push("done");
  });
  const done = await gate.flushAll();
  assert.deepEqual(order, ["start", "done"], "flushAll waits for the fetch-fed renderer to finish");
  assert.equal(done, 1);

  // New chart queued while print media is active: it must not wait for a scroll.
  printMedia = true;
  const late = [];
  const lateGate = freshGate({
    Chart: undefined,
    document: fakeDocument(tags),
    IntersectionObserver: FakeObserver,
    console: { warn() {} },
    matchMedia: () => ({ matches: printMedia, addEventListener() {} }),
  });
  lateGate.whenVisible("new", visible({ id: "cNew" }), () => late.push("new"));
  await tick();
  await tick();
  assert.deepEqual(late, ["new"], "a chart whose data arrives during print media draws");
});

test("the Print button waits for data loads and for the chart flush before calling window.print", () => {
  const start = app.indexOf("function trackLoad(");
  const end = app.indexOf("/* PWA wiring:", start);
  assert.ok(start > 0 && end > start, "trackLoad and printDashboard are in app.js");
  const body = app.slice(start, end);
  assert.match(body, /async function printDashboard\(\)/, "printDashboard is async");
  assert.match(body, /PRINT_LOADS\.size\)\s*await printWait\(/, "it waits for in-flight data loads");
  assert.match(body, /loadPeers\(\)/, "the peers tab's fetch runs before printing");
  assert.match(body, /loadTabs\(\)/, "the late tab file is loaded when its tab is printed");
  assert.match(body, /renderCrudeSection\(\)/, "the crude tab's figures render before printing");
  assert.match(body, /await ChartGate\.flushAll\(\)/, "every waiting chart is drawn");
  const flushAt = body.indexOf("await ChartGate.flushAll()");
  assert.ok(body.indexOf("window.print()") > flushAt, "window.print() comes after the flush");
});

test("the boot ties its data loads to the print wait and never reloads charts eagerly", () => {
  assert.match(app, /trackLoad\(loadMacroData\(\)\)/, "the macro load is tracked");
  assert.match(app, /trackLoad\(loadFngHistory\(\)\)/, "the sentiment history load is tracked");
  assert.match(app, /trackLoad\(startFetch\(true\)\)/, "the weekly records load is tracked");
  assert.match(app, /function loadPeers\(\)\{[\s\S]*?return peersPromise;/, "loadPeers returns its promise");
  assert.doesNotMatch(gateSource, /whenVisible\([\s\S]{0,80}\{?\s*printWanted\(\)[\s\S]{0,120}return true/, "print media draws through flushAll, not the caller");
});

test("a painted canvas is fitted to its printed card", () => {
  const css = read("public/styles.css");
  assert.match(css, /@media print\{[\s\S]*?\.chart-wrap canvas\{width:100%!important;height:100%!important\}/, "the print stylesheet fits canvases to the chart box");
});

test("the crude tab's queued renderers return their promise so the print flush waits", () => {
  const gates = tabs.match(/chartGate\('crude-(?:daily|prices|ports|vessels)'/g) || [];
  assert.equal(gates.length, 4, "four crude chart gates found");
  const returning = tabs.match(/\(\) => renderCrudeSection\(\)\.catch\(\(\)=>\{\}\)\)/g) || [];
  assert.equal(returning.length, 4, "every crude gate hands its render promise back to the gate");
  assert.doesNotMatch(tabs, /\(\) => \{ renderCrudeSection\(\)/, "no crude gate hides its promise behind a block");
});
