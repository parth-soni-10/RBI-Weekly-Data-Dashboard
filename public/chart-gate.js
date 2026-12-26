/* chart-gate.js - fetch Chart.js only when a chart is about to be seen.
 *
 * WHY
 *
 * Chart.js is 205 KB raw / 69 KB gzipped, and the page downloaded and ran all
 * of it before a reader could look at a single chart. Every canvas on this
 * dashboard sits below the first screen, so for anyone who never scrolls that
 * cost bought nothing. This module holds the library back until one of those
 * canvases is within 250px of the viewport, loads it once, and then calls the
 * renderer that was waiting for it.
 *
 * RULES
 *
 *   • One <script> request, however many charts ask for it.
 *   • A queued renderer runs only when its OWN canvas comes into view - a
 *     chart in a tab nobody opened never pays for the library.
 *   • whenVisible() answers true when the library is already there, so the
 *     caller runs its own code. It never calls `run` in that case (that would
 *     draw the same chart twice).
 *   • No IntersectionObserver (an old browser): fetch at once and run, which
 *     is exactly what the page did before this file existed.
 *   • A blocked or broken library is reported once and never breaks the page:
 *     the tables carry the same figures.
 *   • whenOnScreen() is the same wait for a chart that needs no library (the
 *     hand-written SVG chart #resLevel): it runs the renderer when the
 *     element comes into view.
 *   • drawNow() draws a chart at once - a Download PNG click on a chart the
 *     reader has not scrolled to yet must still get an image. It takes the
 *     chart's own renderer as a second argument, so a click that lands before
 *     anything was queued still draws instead of doing nothing.
 *   • flushAll() draws every waiting chart now, for print and Save as PDF: a
 *     canvas that was never scrolled into view would otherwise print empty.
 *     beforeprint calls it, the Print button awaits it, and a chart queued
 *     while print media is active draws at once. Elements in a hidden tab are
 *     skipped (they are not printed) and stay queued for when their tab opens.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartGate = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const SRC = "vendor/chart.umd.js";
  const MARGIN = "250px 0px";

  let request = null;            // the one in-flight library request
  let printMode = false;         // true between beforeprint and afterprint
  let observer = null;           // one observer for every waiting canvas
  const waiting = new Map();     // canvas element -> key
  const queued = new Map();      // key -> { el, run }
  const onLoadHooks = [];

  let viewObserver = null;       // one observer for the library-free charts
  const onScreen = new Map();    // element -> { key, run }
  const seen = typeof WeakSet === "function" ? new WeakSet() : null;  // elements that already ran

  function libReady() {
    return typeof root.Chart !== "undefined";
  }

  /* Fetch the library once. Every caller shares the same promise. */
  function load() {
    if (libReady()) return Promise.resolve(root.Chart);
    if (request) return request;
    request = new Promise(function (resolve, reject) {
      if (!root.document) { reject(new Error("no document to load it into")); return; }
      const tag = root.document.createElement("script");
      tag.src = SRC;
      tag.async = true;
      tag.onload = function () {
        if (libReady()) resolve(root.Chart);
        else { request = null; reject(new Error("it loaded but defined no Chart")); }
      };
      tag.onerror = function () { request = null; reject(new Error("it could not be fetched")); };
      root.document.head.appendChild(tag);
    }).then(function (lib) {
      onLoadHooks.splice(0).forEach(function (hook) {
        try { hook(lib); } catch (error) { warn("onLoad hook: " + error.message); }
      });
      return lib;
    }, function (error) {
      warn(error.message);
      throw error;
    });
    return request;
  }

  function warn(message) {
    try { if (root.console && root.console.warn) root.console.warn("Charts: " + message); } catch (_) { /* no console */ }
  }

  /* Take one canvas out of the queue and stop watching it; null when nothing
     (or something newer) is waiting for it. */
  function take(el) {
    const key = waiting.get(el);
    if (key == null) return null;
    const entry = queued.get(key);
    waiting.delete(el);
    if (!entry || entry.el !== el) return null;   // a newer renderer took this key
    queued.delete(key);
    if (observer && observer.unobserve) observer.unobserve(el);
    if (observer && !waiting.size) { observer.disconnect(); observer = null; }
    return entry;
  }

  /* One canvas came into view: load the library, then run what waited for it. */
  function flush(el) {
    const entry = take(el);
    if (!entry) return;
    load().then(function () {
      try { entry.run(); } catch (error) { warn("render: " + error.message); }
    }).catch(function () { /* already reported */ });
  }

  /* Draw a chart now, without waiting for the screen - a Download PNG click on
     a chart the reader never scrolled to. The queued renderer runs when there
     is one; `run` is the chart's own renderer and covers the click that arrives
     before the page queued anything at all (the chart had not rendered yet, so
     there was nothing to take). Resolves true when a renderer ran, false when
     neither the queue nor the caller had one. */
  function drawNow(el, run) {
    const entry = take(el);
    const job = entry ? entry.run : (typeof run === "function" ? run : null);
    if (!job) return Promise.resolve(false);
    return load().then(function () {
      try { job(); } catch (error) { warn("render: " + error.message); return false; }
      return true;
    }).catch(function () { return false; /* already reported */ });
  }

  function watch(el) {
    if (!observer) {
      observer = new root.IntersectionObserver(function (entries) {
        entries.forEach(function (entry) { if (entry.isIntersecting) flush(entry.target); });
        if (!waiting.size && observer) { observer.disconnect(); observer = null; }
      }, { rootMargin: MARGIN, threshold: 0 });
    }
    observer.observe(el);
  }

  /* True when the library is ready and the caller may draw now. False means
     `run` is queued: it will be called when `el` comes into view (or at once,
     on a browser with no IntersectionObserver). */
  function printWanted() {
    if (printMode) return true;
    try {
      return typeof root.matchMedia === "function" && root.matchMedia("print").matches;
    } catch (_) { return false; }
  }

  function whenVisible(key, el, run) {
    if (!el || typeof run !== "function") return false;
    if (libReady()) return true;
    if (printWanted()) {
      // Print media is active: queue, then draw at once so a chart whose data
      // arrives while the print preview is open still paints.
      const previous = queued.get(key);
      if (previous && previous.el !== el) waiting.delete(previous.el);
      queued.set(key, { el: el, run: run });
      waiting.set(el, key);
      flushAll().catch(function () {});
      return false;
    }
    if (typeof root.IntersectionObserver !== "function") {
      load().then(function () {
        try { run(); } catch (error) { warn("render: " + error.message); }
      }).catch(function () { /* already reported */ });
      return false;
    }
    const previous = queued.get(key);
    if (previous && previous.el !== el) waiting.delete(previous.el);
    queued.set(key, { el: el, run: run });
    waiting.set(el, key);
    watch(el);
    return false;
  }

  /* The same wait for a chart that draws itself and needs no library (#resLevel
     is hand-written SVG). True means the element has been drawn once already, so
     the caller draws now; false means this call is queued for the first
     intersection with the screen. */
  function whenOnScreen(key, el, run) {
    if (!el || typeof run !== "function") return false;
    if (seen && seen.has(el)) return true;
    if (printWanted()) {
      if (seen) seen.add(el);
      try { run(); } catch (error) { warn("render: " + error.message); }
      return false;
    }
    if (typeof root.IntersectionObserver !== "function") {
      try { run(); } catch (error) { warn("render: " + error.message); }
      return false;
    }
    onScreen.set(el, { key: key, run: run });
    if (!viewObserver) {
      viewObserver = new root.IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          const job = onScreen.get(entry.target);
          if (!job) return;
          onScreen.delete(entry.target);
          if (seen) seen.add(entry.target);
          if (viewObserver && viewObserver.unobserve) viewObserver.unobserve(entry.target);
          try { job.run(); } catch (error) { warn("render: " + error.message); }
        });
        if (!onScreen.size && viewObserver) { viewObserver.disconnect(); viewObserver = null; }
      }, { rootMargin: MARGIN, threshold: 0 });
    }
    viewObserver.observe(el);
    return false;
  }

  /* Draw every waiting chart now - a print or Save as PDF must show the charts
     below the fold that were never scrolled into view. A canvas with no layout
     box (its tab is not open) is left queued: it is not printed and still
     draws when its tab is opened. Renderers may return a promise (a chart fed
     by a fetch), so the result settles only after they finish. */
  function flushAll() {
    const hidden = function (el) {
      return !!(el && typeof el.getClientRects === "function" && el.getClientRects().length === 0);
    };
    const results = [];
    const run = function (fn) {
      try { results.push(Promise.resolve(fn()).catch(function (error) { warn("render: " + error.message); })); }
      catch (error) { warn("render: " + error.message); }
    };
    onScreen.forEach(function (job, el) {
      if (hidden(el)) return;
      onScreen.delete(el);
      if (seen) seen.add(el);
      if (viewObserver && viewObserver.unobserve) viewObserver.unobserve(el);
      run(job.run);
    });
    if (viewObserver && !onScreen.size) { viewObserver.disconnect(); viewObserver = null; }
    const entries = [];
    Array.from(queued.keys()).forEach(function (key) {
      const entry = queued.get(key);
      if (!entry || hidden(entry.el)) return;
      const taken = take(entry.el);
      if (taken) entries.push(taken);
    });
    if (!entries.length) {
      return Promise.all(results).then(function () { return results.length; });
    }
    return load().then(function () {
      entries.forEach(function (entry) { run(entry.run); });
      return Promise.all(results).then(function () { return results.length; });
    }).catch(function () { return results.length; });
  }

  /* Run a hook once the library is there (the events plugin registers here). */
  function onLoad(hook) {
    if (typeof hook !== "function") return;
    if (libReady()) { try { hook(root.Chart); } catch (_) { /* nothing to do */ } return; }
    onLoadHooks.push(hook);
  }

  /* How many canvases are still waiting - the state a test or a host reads. */
  function pending() { return queued.size; }

  /* Print hooks: beforeprint flushes every waiting chart; afterprint clears the
     flag. A browser that reports the print media query as it changes is
     covered too, in case beforeprint is not fired. */
  function beforePrint() {
    printMode = true;
    flushAll().catch(function () {});
  }
  function afterPrint() { printMode = false; }
  if (typeof root.addEventListener === "function") {
    root.addEventListener("beforeprint", beforePrint);
    root.addEventListener("afterprint", afterPrint);
    try {
      if (typeof root.matchMedia === "function") {
        const mql = root.matchMedia("print");
        if (mql && typeof mql.addEventListener === "function") {
          mql.addEventListener("change", function (event) {
            if (event.matches) beforePrint(); else afterPrint();
          });
        }
      }
    } catch (_) { /* no print media query here */ }
  }

  return {
    load: load,
    whenVisible: whenVisible,
    whenOnScreen: whenOnScreen,
    drawNow: drawNow,
    flushAll: flushAll,
    onLoad: onLoad,
    pending: pending,
  };
});
