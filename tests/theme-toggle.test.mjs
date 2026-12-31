// tests/theme-toggle.test.mjs - the header theme button.
//
//   npm test          (node --test, no dependencies)
//
// Item 150. The button did nothing when clicked. The cause was not the button:
// the page-load block in app.js called renderPmCares() while the `const
// PMCARES` it reads was still in its temporal dead zone. That threw
// "Cannot access 'PMCARES' before initialization" straight out of the block,
// and every statement after it in app.js never ran - the `const ACTIONS`
// table, the data-click handlers, the theme button's own listener and
// startFetch(). The dashboard loaded no weekly data and the button had no
// listener at all, which is exactly what "nothing happens" looks like.
//
// The repo has no browser and no DOM library, so this runs app.js in a Node
// `vm` against a small fake document. That is enough for the faults that are
// about wiring - a listener that was never attached, a script that threw
// before its last line - and it is how the missing listener is caught here.
// What it cannot show is the paint: real CSS variables, real Chart.js
// canvases and a real click. The live site check covers those.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const APP = read("public/app.js");
const THEME_INIT = read("public/theme-init.js");

/* One fake element. Everything the dashboard touches at load: text, classes,
   attributes, children, listeners - nothing that paints. */
function makeElement(tag = "div", id = "") {
  const el = {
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
    ownerDocument: null,
    classList: {
      _set: new Set(),
      add(...names) { names.forEach((n) => this._set.add(n)); },
      remove(...names) { names.forEach((n) => this._set.delete(n)); },
      toggle(name, force) {
        const on = force === undefined ? !this._set.has(name) : !!force;
        if (on) this._set.add(name); else this._set.delete(name);
        return on;
      },
      contains(name) { return this._set.has(name); },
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
    getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }; },
    getContext() { return {}; },
    focus() {},
    click() {},
    setPointerCapture() {},
    scrollIntoView() {},
  };
  el.classList._set = new Set();
  return el;
}

let listeners = new Map();
function addListener(target, type, fn) {
  if (!listeners.has(target)) listeners.set(target, new Map());
  const byType = listeners.get(target);
  if (!byType.has(type)) byType.set(type, []);
  byType.get(type).push(fn);
}
function fire(target, type, event = {}) {
  for (const fn of (listeners.get(target)?.get(type) || [])) fn(event);
}
function listenerCount(target, type) {
  return (listeners.get(target)?.get(type) || []).length;
}

/** A page: the fake document, the sandbox, and the handles a test needs. */
function makePage({ stored = null, systemDark = false } = {}) {
  listeners = new Map();
  const mqState = { matches: systemDark, listeners: [] };
  const mq = {
    get matches() { return mqState.matches; },
    addEventListener(type, fn) { if (type === 'change') mqState.listeners.push(fn); },
    removeEventListener() {},
    addListener(fn) { mqState.listeners.push(fn); },
  };
  const byId = new Map();
  const get = (id) => {
    if (!byId.has(id)) byId.set(id, makeElement("div", id));
    return byId.get(id);
  };
  const store = new Map(stored === null ? [] : [["rbi-theme", stored]]);
  const reloads = [];

  const html = makeElement("html", "html");
  const document = {
    nodeType: 9,
    documentElement: html,
    body: makeElement("body", "body"),
    head: makeElement("head", "head"),
    title: "",
    readyState: "complete", // boot.js starts app.js after the load event
    getElementById: (id) => get(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeElement(tag),
    addEventListener(type, fn) { addListener(document, type, fn); },
    removeEventListener() {},
    createEvent: () => ({}),
  };
  document.body.ownerDocument = document;
  html.ownerDocument = document;

  const sandbox = {
    console,
    document,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    location: { href: "https://rbiweeklydashboard.pages.dev/", hash: "", reload: () => reloads.push(Date.now()) },
    navigator: { onLine: true, userAgent: "node", serviceWorker: undefined },
    // Every source is unreachable in a test: the loaders must fail open.
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    matchMedia: () => mq,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    Blob: class Blob {},
    IntersectionObserver: undefined,
    Chart: undefined,
  };
  sandbox.addEventListener = (type, fn) => addListener(sandbox, type, fn);
  sandbox.removeEventListener = () => {};
  sandbox.dispatchEvent = (ev) => { fire(sandbox, ev.type, ev); return true; };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  function setSystemDark(value) {
    mqState.matches = value;
    for (const fn of mqState.listeners) fn({ matches: value });
  }

  return { sandbox, document, html, get, store, reloads, setSystemDark, run: (src) => vm.runInContext(src, sandbox) };
}

test("the page scripts run to their last line and the theme button gets its listener", () => {
  const page = makePage();
  // The real page runs theme-init.js in the head, before the dashboard scripts.
  page.run(THEME_INIT);
  // Before item 150 this threw: "Cannot access 'PMCARES' before initialization".
  page.run(APP);
  assert.equal(page.run("typeof ACTIONS"), "object", "the tail of app.js ran (the data-click table exists)");
  const btn = page.get("theme-toggle");
  assert.equal(listenerCount(btn, "click"), 1, "the theme button has its click listener");
});

test("a click switches the theme, saves the choice, and does not reload the page", () => {
  const page = makePage();
  page.run(THEME_INIT);
  page.run(APP);
  const btn = page.get("theme-toggle");
  assert.equal(page.html.dataset.theme, "light", "the page opens light");

  fire(btn, "click");
  assert.equal(page.html.dataset.theme, "dark", "the first click switches to dark");
  assert.equal(page.store.get("rbi-theme"), "dark", "and the choice is saved");
  assert.equal(page.reloads.length, 0, "the page is not reloaded - the theme switches in place");

  fire(btn, "click");
  assert.equal(page.html.dataset.theme, "light", "a second click switches back");
  assert.equal(page.store.get("rbi-theme"), "light", "and saves that too");
});

test("theme-init.js puts the saved choice on the page before it paints", () => {
  for (const saved of ["dark", "light"]) {
    const page = makePage({ stored: saved });
    page.run(THEME_INIT);
    assert.equal(page.html.dataset.theme, saved, `a saved "${saved}" theme is used at load`);
    assert.equal(page.html.dataset.themeMode, saved, `the saved "${saved}" mode is kept`);
  }
  const freshLight = makePage();
  freshLight.run(THEME_INIT);
  assert.equal(freshLight.html.dataset.theme, "light", "no saved choice follows a light system");
  assert.equal(freshLight.html.dataset.themeMode, "auto", "no saved choice means automatic");
  assert.equal(freshLight.store.has("rbi-theme"), false, "automatic stores no key");
  const freshDark = makePage({ systemDark: true });
  freshDark.run(THEME_INIT);
  assert.equal(freshDark.html.dataset.theme, "dark", "no saved choice follows a dark system");
  assert.equal(freshDark.html.dataset.themeMode, "auto", "still automatic");
});

test("the control cycles automatic -> opposite theme -> other explicit theme -> automatic, and each choice survives a reload", () => {
  const page = makePage();
  page.run(THEME_INIT);
  page.run(APP);
  const btn = page.get("theme-toggle");
  assert.equal(page.html.dataset.theme, "light", "fresh light system opens light under automatic");
  assert.equal(page.html.dataset.themeMode, "auto");

  // automatic (light) -> explicit dark
  fire(btn, "click");
  assert.equal(page.html.dataset.theme, "dark");
  assert.equal(page.store.get("rbi-theme"), "dark");
  const storedDark = page.store.get("rbi-theme");

  // dark -> explicit light
  fire(btn, "click");
  assert.equal(page.html.dataset.theme, "light");
  assert.equal(page.store.get("rbi-theme"), "light");
  const storedLight = page.store.get("rbi-theme");

  // light -> automatic (key removed)
  fire(btn, "click");
  assert.equal(page.html.dataset.theme, "light");
  assert.equal(page.store.has("rbi-theme"), false, "automatic removes the stored key");
  assert.equal(page.html.dataset.themeMode, "auto");

  // reloads: explicit choices survive the OS setting; automatic follows the OS
  const reloadDark = makePage({ stored: storedDark, systemDark: false });
  reloadDark.run(THEME_INIT);
  assert.equal(reloadDark.html.dataset.theme, "dark", "dark survives a reload");
  assert.equal(reloadDark.html.dataset.themeMode, "dark");

  const reloadLight = makePage({ stored: storedLight, systemDark: true });
  reloadLight.run(THEME_INIT);
  assert.equal(reloadLight.html.dataset.theme, "light", "light survives a reload even on a dark system");
  assert.equal(reloadLight.html.dataset.themeMode, "light");

  const reloadAuto = makePage({ stored: null, systemDark: true });
  reloadAuto.run(THEME_INIT);
  assert.equal(reloadAuto.html.dataset.theme, "dark", "automatic follows the system after a reload");
  assert.equal(reloadAuto.html.dataset.themeMode, "auto");

  // automatic (dark system) -> explicit light -> explicit dark -> automatic:
  // all three modes are reachable on a dark system too.
  const darkSystem = makePage({ systemDark: true });
  darkSystem.run(THEME_INIT);
  darkSystem.run(APP);
  const darkBtn = darkSystem.get("theme-toggle");
  assert.equal(darkSystem.html.dataset.theme, "dark", "a dark system opens dark under automatic");
  assert.equal(darkSystem.html.dataset.themeMode, "auto");
  fire(darkBtn, "click");
  assert.equal(darkSystem.html.dataset.theme, "light", "on a dark system the first click switches to light");
  assert.equal(darkSystem.store.get("rbi-theme"), "light");
  fire(darkBtn, "click");
  assert.equal(darkSystem.html.dataset.theme, "dark", "the second click selects explicit dark");
  assert.equal(darkSystem.html.dataset.themeMode, "dark");
  assert.equal(darkSystem.store.get("rbi-theme"), "dark");
  fire(darkBtn, "click");
  assert.equal(darkSystem.html.dataset.theme, "dark", "the third click returns to automatic dark");
  assert.equal(darkSystem.html.dataset.themeMode, "auto");
  assert.equal(darkSystem.store.has("rbi-theme"), false, "automatic removes the stored key");
});

test("a system colour-scheme change only moves an automatic theme", () => {
  const page = makePage();
  page.run(THEME_INIT);
  page.run(APP);
  page.setSystemDark(true);
  assert.equal(page.html.dataset.theme, "dark", "automatic follows the OS change");
  page.setSystemDark(false);
  assert.equal(page.html.dataset.theme, "light", "and follows it back");
  fire(page.get("theme-toggle"), "click");
  assert.equal(page.store.get("rbi-theme"), "dark", "first click pins dark");
  page.setSystemDark(false);
  assert.equal(page.html.dataset.theme, "dark", "an explicit choice ignores the OS");
});

test("chart colours are re-read from the theme and repainted in place", () => {
  const page = makePage();
  // A CSS variable set that differs per theme, like the real stylesheet.
  const vars = {
    dark: { "--pos-c": "#3ecf8e", "--neg-c": "#fb7d7d", "--chart-tick": "#8b9bb4", "--chart-grid": "rgba(148,163,184,0.09)", "--tt-bg": "rgba(10,17,34,0.97)", "--tt-t": "#eef3fb", "--tt-b": "#c9d6ea", "--tt-border": "rgba(148,163,184,0.35)" },
    light: { "--pos-c": "#10a06e", "--neg-c": "#e04545", "--chart-tick": "#64748b", "--chart-grid": "rgba(15,30,55,0.07)", "--tt-bg": "rgba(255,255,255,0.98)", "--tt-t": "#101d33", "--tt-b": "#41516a", "--tt-border": "rgba(15,30,55,0.18)" },
  };
  let theme = "light";
  page.sandbox.getComputedStyle = () => ({ getPropertyValue: (name) => vars[theme][name] || "" });
  page.run(THEME_INIT);
  page.run(APP);

  // Stand in for a chart that is already on screen: one dataset in the light
  // theme's green, and the light tooltip colours.
  const chart = {
    options: {
      scales: { y: { ticks: { color: vars.light["--chart-tick"] }, grid: { color: vars.light["--chart-grid"] } } },
      plugins: { legend: { labels: { color: vars.light["--chart-tick"] } }, tooltip: { backgroundColor: vars.light["--tt-bg"], titleColor: vars.light["--tt-t"], bodyColor: vars.light["--tt-b"], borderColor: vars.light["--tt-border"] } },
    },
    data: { datasets: [{ borderColor: vars.light["--pos-c"], backgroundColor: ["#eab308"] }] },
    updates: 0,
    update() { this.updates += 1; },
  };
  page.sandbox.__probeChart = chart;
  page.run("charts.cProbe = window.__probeChart");

  theme = "dark";
  fire(page.get("theme-toggle"), "click");

  assert.equal(chart.updates, 1, "the chart on screen was repainted");
  assert.equal(chart.options.scales.y.ticks.color, vars.dark["--chart-tick"], "axis ticks take the dark colour");
  assert.equal(chart.options.scales.y.grid.color, vars.dark["--chart-grid"], "grid lines too");
  assert.equal(chart.options.plugins.tooltip.backgroundColor, vars.dark["--tt-bg"], "the tooltip takes the dark surface");
  assert.equal(chart.data.datasets[0].borderColor, vars.dark["--pos-c"], "a theme-bound series colour follows the theme");
  assert.equal(chart.data.datasets[0].backgroundColor[0], "#eab308", "a fixed hue is left alone");
});
