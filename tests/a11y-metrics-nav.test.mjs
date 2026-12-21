// tests/a11y-metrics-nav.test.mjs - the home page's ARIA list and keyboard focus paths.
//
//   npm test          (node --test, no dependencies)
//
// The repo has no browser dependency, so the focus-path test runs app.js in a
// Node `vm` against a small fake document, the same way tests/theme-toggle does.
// It exercises the real initNav() listeners: open moves focus to the first
// menu link, Escape closes and returns focus to #nav-toggle. The markup and CSS
// checks read the shipped files directly.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const HTML = read("public/index.html");
const APP = read("public/app.js");
const STYLES = read("public/styles.css");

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

function makeElement(tag = "div", id = "", doc = null) {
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
    ownerDocument: doc,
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
    contains() { return false; },
    getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }; },
    getContext() { return {}; },
    focus() { this.focused = (this.focused || 0) + 1; if (this.ownerDocument) this.ownerDocument.activeElement = this; },
    click() {},
    setPointerCapture() {},
    scrollIntoView() {},
  };
  el.classList._set = new Set();
  return el;
}

function makePage() {
  listeners = new Map();
  const byId = new Map();
  const get = (id) => {
    if (!byId.has(id)) byId.set(id, makeElement("div", id, document));
    return byId.get(id);
  };
  const document = {
    nodeType: 9,
    documentElement: makeElement("html", "html"),
    body: makeElement("body", "body"),
    head: makeElement("head", "head"),
    title: "",
    readyState: "complete",
    activeElement: null,
    getElementById: (id) => get(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag) => makeElement(tag, "", document),
    addEventListener(type, fn) { addListener(document, type, fn); },
    removeEventListener() {},
    createEvent: () => ({}),
  };
  document.body.ownerDocument = document;
  document.documentElement.ownerDocument = document;

  const header = makeElement("header", "header", document);
  const toggle = makeElement("button", "nav-toggle", document);
  toggle.setAttribute("aria-expanded", "false");
  toggle.closest = (sel) => (sel === "header" ? header : null);
  header.contains = (target) => target === toggle || navLinks.includes(target);
  const navLinks = Array.from({ length: 6 }, (_, i) => makeElement("a", `nav-link-${i}`, document));
  document.getElementById = (id) => (id === "nav-toggle" ? toggle : get(id));
  document.querySelector = (sel) => (sel === "header" ? header : null);
  document.querySelectorAll = (sel) => (sel === ".nav-link" ? navLinks : []);
  document.activeElement = toggle;

  const store = new Map();
  const sandbox = {
    console,
    document,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    location: { href: "https://rbiweeklydashboard.pages.dev/", hash: "", reload() {} },
    navigator: { onLine: true, userAgent: "node", serviceWorker: undefined },
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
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
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return { sandbox, document, header, toggle, navLinks, run: (src) => vm.runInContext(src, sandbox) };
}

test("#metrics is a list whose four visible figures are list items", () => {
  const start = HTML.indexOf('<div id="metrics"');
  assert.ok(start >= 0, "the metrics block exists in public/index.html");
  const end = HTML.indexOf("<!-- \"What changed this week\"", start);
  assert.ok(end > start, "the metrics block ends before the week-changes card");
  const block = HTML.slice(start, end);
  assert.match(block, /<div id="metrics"[^>]*\brole="list"/, "#metrics carries role=list");
  const children = block.match(/<div class="mc"/g) || [];
  assert.equal(children.length, 4, "four primary metric cards are in the list");
  assert.equal((block.match(/<div class="mc" role="listitem">/g) || []).length, 4,
    "every direct .mc child carries role=listitem");
  assert.doesNotMatch(block, /<div class="mc">/, "no .mc child is missing its listitem role");
});

test("#macro-toggle keeps role=switch and its own visible focus ring", () => {
  const tag = HTML.match(/<button[^>]*id="macro-toggle"[^>]*>/);
  assert.ok(tag, "the macro toggle exists");
  assert.match(tag[0], /role="switch"/, "the control stays a switch");
  assert.match(STYLES, /\.macro-switch:focus-visible\{[^}]*outline:2px solid var\(--brand\)/, 
    "the button itself draws a focus outline");
  assert.match(STYLES, /\.macro-switch:focus-visible \.squish-switch__track\{outline:none\}/,
    "the inner track ring is removed so there is one visible ring");
});

test("opening the phone menu moves focus into it; Escape closes and returns focus to the toggle", () => {
  const page = makePage();
  page.run(APP);
  assert.equal(page.document.activeElement, page.toggle, "the toggle starts with focus");

  fire(page.toggle, "click", { stopPropagation() {} });
  assert.equal(page.header.classList.contains("nav-open"), true, "the menu opens");
  assert.equal(page.toggle.getAttribute("aria-expanded"), "true", "aria-expanded follows the open state");
  assert.equal(page.document.activeElement, page.navLinks[0], "focus moves to the first menu link");

  // Tab through the remaining links: each one can take focus.
  for (const link of page.navLinks.slice(1)) link.focus();
  assert.equal(page.document.activeElement, page.navLinks[page.navLinks.length - 1],
    "focus can move through every menu link");

  fire(page.document, "keydown", { key: "Escape" });
  assert.equal(page.header.classList.contains("nav-open"), false, "Escape closes the menu");
  assert.equal(page.toggle.getAttribute("aria-expanded"), "false", "aria-expanded returns to false");
  assert.equal(page.document.activeElement, page.toggle, "focus returns to the toggle");
});

test("Escape on the toggle while the menu is open also closes and keeps focus there", () => {
  const page = makePage();
  page.run(APP);
  fire(page.toggle, "click", { stopPropagation() {} });
  assert.equal(page.header.classList.contains("nav-open"), true, "the menu opens");
  page.toggle.focus();
  fire(page.toggle, "keydown", { key: "Escape" });
  assert.equal(page.header.classList.contains("nav-open"), false, "Escape closes the menu");
  assert.equal(page.toggle.getAttribute("aria-expanded"), "false", "aria-expanded returns to false");
  assert.equal(page.document.activeElement, page.toggle, "focus stays on the toggle");
});
