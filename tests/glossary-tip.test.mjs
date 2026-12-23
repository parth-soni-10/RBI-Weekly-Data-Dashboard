// tests/glossary-tip.test.mjs - the dotted glossary terms (uispace's Tooltip
// primitive idea, rebuilt plain). The old CSS-only bubble opened on hover only
// and was clipped inside cards that hide overflow; the shared tooltip layer now
// opens on hover, focus and tap, links with aria-describedby, flips above when
// there is no room below, and closes on Escape or a press outside.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const SRC = read("public/glossary-tip.js");
const HTML = read("public/index.html");
const CSS = read("public/styles.css");
const BOOT = read("public/boot.js");
const SW = read("public/sw.js");

function makeEl(tag = "div", attrs = {}) {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    id: "",
    className: "",
    hidden: false,
    children: [],
    dataset: {},
    style: {},
    offsetWidth: 0,
    offsetHeight: 0,
    _attrs: { ...attrs },
    _text: "",
    get textContent() { return this._text || this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this._text = String(v); this.children = []; },
    setAttribute(name, v) { this._attrs[name] = String(v); },
    getAttribute(name) { return name in this._attrs ? this._attrs[name] : null; },
    removeAttribute(name) { delete this._attrs[name]; },
    hasAttribute(name) { return name in this._attrs; },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((f) => f !== fn));
    },
    fire(type, event = {}) { for (const fn of (listeners.get(type) || [])) fn(event); },
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    contains(node) { return node === this || this.children.includes(node); },
    getBoundingClientRect() { return el._rect || { top: 100, bottom: 120, left: 200, width: 80, height: 20 }; },
  };
  return el;
}

function load({ reduced = false } = {}) {
  const triggers = [
    makeEl("span", { "data-glossary": "Months of import cover." }),
    makeEl("div", { "data-glossary": "RBI's policy repo rate." }),
  ];
  const body = makeEl("body");
  const docListeners = new Map();
  const document = {
    readyState: "complete",
    body,
    createElement: (tag) => makeEl(tag),
    querySelectorAll: (sel) => (sel === "[data-glossary]" ? triggers : []),
    addEventListener(type, fn) { if (!docListeners.has(type)) docListeners.set(type, []); docListeners.get(type).push(fn); },
    removeEventListener(type, fn) {
      if (!docListeners.has(type)) return;
      docListeners.set(type, docListeners.get(type).filter((f) => f !== fn));
    },
    fire(type, event = {}) { for (const fn of (docListeners.get(type) || [])) fn(event); },
  };
  const winListeners = new Map();
  const window = {
    document,
    innerWidth: 800,
    innerHeight: 600,
    matchMedia: () => ({ matches: reduced }),
    addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push(fn); },
    removeEventListener(type, fn) {
      if (!winListeners.has(type)) return;
      winListeners.set(type, winListeners.get(type).filter((f) => f !== fn));
    },
  };
  window.window = window;
  const ctx = { window, document, Date, Math, console };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const tip = () => body.children.find((c) => c.className === "glossary-tip") || null;
  return { GT: window.GlossaryTip, triggers, document, tip };
}

test("place puts the tip below, flips it above at the bottom edge, and clamps it on screen", () => {
  const { GT } = load();
  const below = GT.place({ top: 100, bottom: 120, left: 200, width: 80 }, { width: 200, height: 60 }, { width: 800, height: 600 });
  assert.equal(below.side, "bottom");
  assert.equal(below.top, 128);
  assert.equal(below.left, 140);

  const above = GT.place({ top: 520, bottom: 540, left: 700, width: 80 }, { width: 200, height: 60 }, { width: 800, height: 600 });
  assert.equal(above.side, "top", "no room below, so it opens above");
  assert.equal(above.top, 452);
  assert.equal(above.left, 592, "clamped inside the right edge");

  const left = GT.place({ top: 100, bottom: 120, left: 0, width: 20 }, { width: 200, height: 60 }, { width: 800, height: 600 });
  assert.equal(left.left, 8, "clamped inside the left edge");
});

test("every glossary term is focusable and focus opens one shared tooltip", () => {
  const { triggers, tip } = load();
  for (const t of triggers) assert.equal(t.getAttribute("tabindex"), "0", "the term takes keyboard focus");
  assert.equal(tip(), null, "no tooltip is built until one opens");

  triggers[0].fire("focus");
  const layer = tip();
  assert.ok(layer, "one shared layer was built");
  assert.equal(layer.hidden, false);
  assert.equal(layer.getAttribute("role"), "tooltip");
  assert.equal(layer.textContent, "Months of import cover.");
  assert.equal(triggers[0].getAttribute("aria-describedby"), "glossary-tip", "the trigger is described by it");
  assert.equal(layer.dataset.side, "bottom");
});

test("Escape hides the tooltip and clears the description link", () => {
  const { triggers, tip } = load();
  triggers[0].fire("focus");
  triggers[0].fire("keydown", { key: "Escape" });
  assert.equal(tip().hidden, true);
  assert.equal(triggers[0].getAttribute("aria-describedby"), null);
});

test("a touch tap opens the tooltip and a second tap closes it", () => {
  const { triggers, tip } = load();
  triggers[0].fire("pointerdown", { pointerType: "touch" });
  triggers[0].fire("focus");
  assert.equal(tip(), null, "the focus a tap causes does not flash the tooltip");
  triggers[0].fire("click");
  assert.equal(tip().hidden, false, "the tap opens it");
  triggers[0].fire("pointerdown", { pointerType: "touch" });
  triggers[0].fire("click");
  assert.equal(tip().hidden, true, "a second tap closes it");
});

test("hover opens it and a press outside closes it", () => {
  const { triggers, document, tip } = load();
  triggers[1].fire("pointerenter", { pointerType: "mouse" });
  assert.equal(tip().hidden, false);
  assert.equal(tip().textContent, "RBI's policy repo rate.");
  document.fire("pointerdown", { target: makeEl("div") });
  assert.equal(tip().hidden, true);
  assert.equal(triggers[1].getAttribute("aria-describedby"), null);
});

test("the CSS-only hover bubble is gone and the component ships on the page", () => {
  assert.doesNotMatch(CSS, /\[data-glossary\]:hover::after/, "the hover-only bubble was removed");
  assert.match(CSS, /\.glossary-tip\{[^}]*--gl-bg:var\(--tt-bg\)/, "the layer wears the tooltip tokens");
  const terms = HTML.match(/data-glossary="/g) || [];
  assert.ok(terms.length >= 10, "the page still carries its glossary terms");
  assert.match(BOOT, /^\s+"glossary-tip\.js",$/m, "boot.js starts the component");
  assert.match(SW, /'\.\/glossary-tip\.js'/, "the offline shell precaches it");
});
