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
  let observer = null;           // one observer for every waiting canvas
  const waiting = new Map();     // canvas element -> key
  const queued = new Map();      // key -> { el, run }
  const onLoadHooks = [];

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

  /* One canvas came into view: load the library, then run what waited for it. */
  function flush(el) {
    const key = waiting.get(el);
    if (key == null) return;
    const entry = queued.get(key);
    waiting.delete(el);
    if (!entry || entry.el !== el) return;   // a newer renderer took this key
    queued.delete(key);
    if (observer && observer.unobserve) observer.unobserve(el);
    load().then(function () {
      try { entry.run(); } catch (error) { warn("render: " + error.message); }
    }).catch(function () { /* already reported */ });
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
  function whenVisible(key, el, run) {
    if (!el || typeof run !== "function") return false;
    if (libReady()) return true;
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

  /* Run a hook once the library is there (the events plugin registers here). */
  function onLoad(hook) {
    if (typeof hook !== "function") return;
    if (libReady()) { try { hook(root.Chart); } catch (_) { /* nothing to do */ } return; }
    onLoadHooks.push(hook);
  }

  /* How many canvases are still waiting - the state a test or a host reads. */
  function pending() { return queued.size; }

  return {
    SRC: SRC,
    MARGIN: MARGIN,
    load: load,
    libReady: libReady,
    whenVisible: whenVisible,
    onLoad: onLoad,
    pending: pending,
  };
});
