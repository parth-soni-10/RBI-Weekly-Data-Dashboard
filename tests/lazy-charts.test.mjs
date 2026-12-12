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
  const gateAt = html.indexOf('<script src="chart-gate.js"');
  const appAt = html.indexOf('<script src="app.js"');
  assert.ok(gateAt > 0, "index.html loads chart-gate.js");
  assert.ok(appAt > gateAt, "chart-gate.js comes before app.js");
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
