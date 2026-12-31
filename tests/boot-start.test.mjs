// tests/boot-start.test.mjs - when boot.js starts the dashboard's scripts.
//
//   npm test          (node --test, no dependencies)
//
// The speed pass found the loader waiting for `window.load`, which waits for
// every font and image. On a live mobile run the last font (DM Mono 500) ended
// at 892 ms and `load` fired at 898 ms, while the first screen had painted at
// 494 ms; the hero chart then stayed blank until the 18 scripts, the data
// fetch and the 620 ms draw-in finished at 1942 ms (Speed Index 4.2 s against
// FCP 1.56 s). boot.js now starts at first contentful paint, with `load` and
// the 2.5 s timer as fallbacks.
//
// This runs boot.js in a Node `vm` against a fake document and fake paint
// observer: enough to prove the trigger order, not enough to paint.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const BOOT = fs.readFileSync(path.join(ROOT, "public", "boot.js"), "utf8");

function runBoot({ withPaintObserver = true } = {}) {
  const appended = [];
  const windowListeners = {};
  const timers = [];
  let observer = null;

  const document = {
    readyState: "interactive",
    createElement(tag) {
      return { tagName: tag.toUpperCase(), src: "", async: true };
    },
    body: {
      appendChild(el) {
        appended.push({ src: el.src, async: el.async });
        return el;
      },
    },
  };
  const window = {
    addEventListener(type, fn) {
      (windowListeners[type] ||= []).push(fn);
    },
  };
  const sandbox = {
    window,
    document,
    setTimeout(fn, ms) {
      timers.push({ fn, ms });
      return timers.length;
    },
    requestAnimationFrame(fn) {
      timers.push({ fn, ms: "raf" });
      return timers.length;
    },
  };

  if (withPaintObserver) {
    sandbox.PerformanceObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.active = false;
        observer = this;
      }
      observe(options) {
        this.active = true;
        this.options = options;
      }
      disconnect() {
        this.active = false;
      }
    };
  }

  vm.runInNewContext(BOOT, sandbox);

  return {
    appended,
    windowListeners,
    timers,
    observer: () => observer,
    emitPaint(name) {
      if (observer && observer.active) {
        observer.callback({ getEntries: () => [{ name }] });
      }
    },
    fireLoad() {
      for (const fn of windowListeners.load || []) fn();
    },
  };
}

test("boot.js starts the dashboard scripts at first contentful paint, not at window load", () => {
  const run = runBoot();
  assert.equal(run.appended.length, 0, "nothing starts before a paint entry");

  run.emitPaint("first-paint");
  assert.equal(run.appended.length, 0, "first-paint is not the contentful paint");

  run.emitPaint("first-contentful-paint");
  assert.equal(run.appended.length, 18, "all 18 scripts start at FCP, before load");
  assert.equal(run.appended[0].src, "glide-select.js", "order is kept");
  assert.equal(run.appended.at(-1).src, "app-machines.js", "order is kept");
  assert.ok(run.appended.every((el) => el.async === false), "ordered execution is kept");

  // The paint entry was already buffered when the observer attached: an
  // already-painted page must start too.
  const options = run.observer().options;
  assert.equal(options.type, "paint");
  assert.equal(options.buffered, true, "a buffered FCP still triggers start");
});

test("load does not start the scripts twice, and still works without paint timing", () => {
  const run = runBoot();
  run.emitPaint("first-contentful-paint");
  run.fireLoad();
  for (const timer of run.timers) timer.fn();
  assert.equal(run.appended.length, 18, "start runs once");

  const noPaint = runBoot();
  assert.equal(noPaint.appended.length, 0);
  noPaint.fireLoad();
  assert.equal(noPaint.appended.length, 18, "load is still a fallback trigger");
});

test("the 2.5 s floor starts the scripts when no paint or load event arrives", () => {
  const run = runBoot();
  assert.equal(run.appended.length, 0);
  const floor = run.timers.find((timer) => timer.ms === 2500);
  assert.ok(floor, "the 2.5 s timer is armed");
  assert.equal(run.timers.length, 1, "the paint observer is the trigger; the timer is the only fallback armed");
  floor.fn();
  assert.equal(run.appended.length, 18, "the floor starts every script");
  assert.doesNotMatch(BOOT, /window\.addEventListener\("load", start\);\s*\}\s*\}\)\(\);/, "load alone is not the trigger");
});
