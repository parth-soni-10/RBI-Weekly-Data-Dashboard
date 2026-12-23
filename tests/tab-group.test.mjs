// tests/tab-group.test.mjs - roving keyboard focus for the single-choice tab
// rows (uispace's Toggle group idea, rebuilt plain). One tab stop per group,
// arrow keys move between the options, Home/End jump to the ends, and a press
// keeps the stop on the chosen tab. Multi-select legends and the rows driven by
// Rubber Segment and Jelly Radio are left alone.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const SRC = read("public/tab-group.js");
const BOOT = read("public/boot.js");
const SW = read("public/sw.js");

function makeTab(pressed) {
  const attrs = { "aria-pressed": pressed ? "true" : "false" };
  const el = {
    tagName: "BUTTON",
    focused: 0,
    setAttribute(name, v) { attrs[name] = String(v); },
    getAttribute(name) { return name in attrs ? attrs[name] : null; },
    hasAttribute(name) { return name in attrs; },
    focus() { el.focused += 1; },
  };
  return el;
}

function makeGroup({ id = "", tabs, attrs = {} } = {}) {
  const listeners = new Map();
  const group = {
    id,
    tabs,
    __attrs: { ...attrs },
    hasAttribute(name) { return name in group.__attrs; },
    getAttribute(name) { return name in group.__attrs ? group.__attrs[name] : null; },
    querySelectorAll(sel) { return sel === ".tab[aria-pressed]" ? tabs : []; },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    contains(node) { return node === group || tabs.includes(node); },
    fire(type, event = {}) { for (const fn of (listeners.get(type) || [])) fn(event); },
  };
  return group;
}

function load(rows, { observer = false } = {}) {
  let mo = null;
  class FakeMO {
    constructor(cb) { this.cb = cb; mo = this; }
    observe() {}
  }
  const document = {
    readyState: "loading", // the test calls autoInit itself
    body: {},
    addEventListener() {},
    querySelectorAll: (sel) => (sel === ".tab-row" ? rows : []),
  };
  const window = { document, MutationObserver: observer ? FakeMO : undefined };
  window.window = window;
  const ctx = { window, document, Date, Math, console };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { TG: window.TabGroup, document, press: () => mo && mo.cb([{ type: "attributes" }]) };
}

test("a row gets one tab stop, on the pressed tab", () => {
  const tabs = [makeTab(false), makeTab(true), makeTab(false)];
  const row = makeGroup({ tabs });
  const { TG, document } = load([row]);
  assert.equal(TG.autoInit(document), 1);
  assert.deepEqual(tabs.map((t) => t.getAttribute("tabindex")), ["-1", "0", "-1"]);
});

test("arrow keys, Home and End move focus and the tab stop", () => {
  const tabs = [makeTab(true), makeTab(false), makeTab(false)];
  const row = makeGroup({ tabs });
  const { TG, document } = load([row]);
  TG.autoInit(document);
  let prevented = 0;
  const key = (target, k) => row.fire("keydown", { key: k, target, preventDefault() { prevented += 1; } });

  key(tabs[0], "ArrowRight");
  assert.equal(tabs[1].focused, 1, "ArrowRight focuses the next tab");
  assert.deepEqual(tabs.map((t) => t.getAttribute("tabindex")), ["-1", "0", "-1"]);
  assert.equal(prevented, 1, "the page does not scroll");

  key(tabs[1], "ArrowLeft");
  assert.equal(tabs[0].focused, 1, "ArrowLeft goes back");
  key(tabs[0], "ArrowLeft");
  assert.equal(tabs[2].focused, 1, "ArrowLeft wraps to the last tab");
  key(tabs[2], "Home");
  assert.equal(tabs[0].focused, 2, "Home jumps to the first tab");
  key(tabs[0], "End");
  assert.equal(tabs[2].focused, 2, "End jumps to the last tab");
});

test("a press moves the tab stop and stays in step with aria-pressed", () => {
  const tabs = [makeTab(true), makeTab(false), makeTab(false)];
  const row = makeGroup({ tabs });
  const { TG, document, press } = load([row], { observer: true });
  TG.autoInit(document);
  // sw() sets aria-pressed on the chosen tab; the observer re-syncs the stop.
  tabs[0].setAttribute("aria-pressed", "false");
  tabs[2].setAttribute("aria-pressed", "true");
  press();
  assert.deepEqual(tabs.map((t) => t.getAttribute("tabindex")), ["-1", "-1", "0"]);
});

test("multi-select legends and the Rubber Segment / Jelly Radio rows are left alone", () => {
  const peers = makeGroup({ id: "peer-toggles", tabs: [makeTab(true), makeTab(true), makeTab(true)] });
  const rubber = makeGroup({ tabs: [makeTab(true), makeTab(false)], attrs: { "data-rubber-segment": "" } });
  const jelly = makeGroup({ tabs: [makeTab(true), makeTab(false)], attrs: { "data-jelly-radio": "" } });
  const { TG, document } = load([peers, rubber, jelly]);
  assert.equal(TG.autoInit(document), 0, "none of these rows is single-choice plain tabs");
  for (const row of [peers, rubber, jelly]) {
    for (const t of row.tabs) assert.equal(t.getAttribute("tabindex"), null, "no roving tabindex was added");
  }
});

test("the component ships on the page and in the offline shell", () => {
  assert.match(BOOT, /^\s+"tab-group\.js",$/m, "boot.js starts the component");
  assert.match(SW, /'\.\/tab-group\.js'/, "the offline shell precaches it");
  assert.match(read("public/index.html"), /data-rubber-segment|data-jelly-radio/, "the specialized rows are still in the markup");
});
