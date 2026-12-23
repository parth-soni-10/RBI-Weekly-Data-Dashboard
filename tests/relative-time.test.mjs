// tests/relative-time.test.mjs - the status pill's ticking age (uispace's
// Relative time idea, rebuilt plain). It writes only when the words change,
// slides the new words in, and schedules the next tick for the exact minute
// boundary the label changes on.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const SRC = read("public/relative-time.js");
const APP = read("public/app.js");
const BOOT = read("public/boot.js");
const SW = read("public/sw.js");
const CSS = read("public/dashboard.css");

function makeEl(text = "") {
  return {
    tagName: "",
    className: "",
    children: [],
    writes: 0,
    _text: text,
    get textContent() {
      return this._text !== null ? this._text : this.children.map((c) => c.textContent).join("");
    },
    set textContent(v) {
      this._text = String(v);
      this.children = [];
      this.writes += 1;
    },
    replaceChildren(...nodes) {
      this._text = null;
      this.children = nodes;
      this.writes += 1;
    },
  };
}

function load({ reduced = false } = {}) {
  const created = [];
  const document = {
    createElement(tag) {
      const el = makeEl();
      el.tagName = tag.toUpperCase();
      created.push(el);
      return el;
    },
  };
  const window = { document, matchMedia: () => ({ matches: reduced }) };
  window.window = window;
  const ctx = { window, document, Date, Math, console };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { RT: window.RelativeTime, created };
}

test("say writes nothing while the words are the same", () => {
  const { RT } = load();
  const el = makeEl("5m ago");
  assert.equal(RT.say(el, "5m ago"), false, "no change, no write");
  assert.equal(el.writes, 0, "the DOM was not touched");
});

test("a changed age becomes one sliding word", () => {
  const { RT, created } = load();
  const el = makeEl("just now");
  assert.equal(RT.say(el, "1m ago"), true);
  assert.equal(el.textContent, "1m ago");
  assert.equal(el.children.length, 1, "one incoming word");
  assert.equal(el.children[0].className, "rt-word");
  assert.equal(el.children[0].textContent, "1m ago");
  assert.equal(created.length, 1);
  assert.equal(RT.say(el, "1m ago"), false, "the same words are not written again");
  assert.equal(el.children.length, 1, "still one word");
});

test("reduced motion swaps the words instantly", () => {
  const { RT } = load({ reduced: true });
  const el = makeEl("just now");
  RT.say(el, "1m ago");
  assert.equal(el.textContent, "1m ago");
  assert.equal(el.children.length, 0, "no animated word span");
});

test("nextDelay lands on the next whole minute", () => {
  const { RT } = load();
  assert.equal(RT.nextDelay(0), 60000, "fresh load: first label change at 60s");
  assert.equal(RT.nextDelay(15000), 45000);
  assert.equal(RT.nextDelay(59999), 1);
  assert.equal(RT.nextDelay(60000), 60000);
});

test("the dashboard loads Relative Time and keeps the plain fallback", () => {
  assert.match(BOOT, /^\s+"relative-time\.js",$/m, "boot.js starts the component");
  assert.match(SW, /'\.\/relative-time\.js'/, "the offline shell precaches it");
  assert.match(APP, /RelativeTime\.say\(main, text\)/, "the age readout uses it");
  assert.match(APP, /main\.textContent = text;/, "and keeps the plain write as a fallback");
  assert.match(CSS, /\.rt-word\s*\{[^}]*animation: rt-in/, "the slide is styled");
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.rt-word\s*\{\s*animation: none/, "reduced motion skips it");
});
