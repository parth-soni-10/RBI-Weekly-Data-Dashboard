// tests/status-pill.test.mjs - the phone status word and the live region (item 413).
//
// At 430px and narrower styles.css hides #status-text and shows #fresh-text.
// #fresh-text used to start as "-" and only ever hold the ticking age, so an
// error showed a bare red dot on a phone. setStatus() now writes the state word
// into #fresh-text too, and keeps it while fetching or after an error.
//
// The pill used to be role="status", so the age text rewritten every 30 seconds
// by renderFreshness() was announced every tick. The pill is not a live region
// now: a visually hidden #status-live node (role="status", aria-live="polite")
// receives only a change of state word, and renderFreshness() never touches it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const html = read("public/index.html");
const app = read("public/app.js");

function grabBlock(source, head, open = "{", close = "}") {
  const at = source.indexOf(head);
  assert.ok(at >= 0, `${head} is in app.js`);
  let depth = 0;
  for (let i = source.indexOf(open, at); i < source.length; i += 1) {
    if (source[i] === open) depth += 1;
    else if (source[i] === close) {
      depth -= 1;
      if (!depth) return source.slice(at, i + 1);
    }
  }
  assert.fail(`unbalanced ${open} after ${head}`);
}

/** Build the real status functions with a fake DOM and a write counter on the live node. */
function harness() {
  const elements = {};
  const make = (id) => {
    let text = "";
    let writes = 0;
    const el = {
      id,
      className: "",
      title: "",
      hidden: false,
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
      get textContent() { return text; },
      set textContent(v) { text = String(v); writes += 1; },
      get writes() { return writes; },
    };
    elements[id] = el;
    return el;
  };
  for (const id of ["status-dot", "status-text", "fresh-text", "status-live", "status-pill"]) make(id);
  for (const id of ["data-vintage"]) make(id);
  const document = { getElementById: (id) => elements[id] || null };

  const stale = app.match(/const STALE_AFTER_MS\s*=\s*[^;]+;/);
  assert.ok(stale, "STALE_AFTER_MS is in app.js");
  const code = [
    stale[0],
    "let lastDataLoadedAt = 0;",
    "let freshTimer = 0;",
    "let currentStatus = 'idle';",
    grabBlock(app, "function setStatus("),
    grabBlock(app, "function markDataFresh("),
    grabBlock(app, "function freshAgeText("),
    grabBlock(app, "function freshNextDelay("),
    grabBlock(app, "function renderFreshness("),
    "return { setStatus, markDataFresh, renderFreshness, freshAgeText, freshNextDelay };",
  ].join("\n");
  // The age readout now schedules its next tick; the fake timer records it.
  const timers = [];
  const setTimeout = (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; };
  const clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; };
  const api = new Function("document", "setTimeout", "clearTimeout", code)(document, setTimeout, clearTimeout);
  return { api, elements, timers };
}

test("the stale window is one missed 30-minute refresh cycle plus slack", () => {
  const stale = app.match(/const STALE_AFTER_MS\s*=\s*(\d+)\s*\*\s*60\s*\*\s*1000/);
  assert.ok(stale, "STALE_AFTER_MS is minutes * 60 * 1000");
  const minutes = Number(stale[1]);
  assert.ok(minutes >= 45 && minutes <= 60, `stale after ${minutes} min, not a day`);
});

test("the status pill only puts the live region on a change of state", () => {
  const pill = html.match(/<div class="status-pill"[^>]*>/);
  assert.ok(pill, "the status pill exists");
  assert.doesNotMatch(pill[0], /role="status"|aria-live/, "the pill around the ticking age is not a live region");
  assert.doesNotMatch(html, /id="fresh-text"[^>]*aria-hidden="true"/, "#fresh-text is readable on a phone");

  const live = html.match(/<span[^>]*id="status-live"[^>]*>/);
  assert.ok(live, "there is a dedicated state live region");
  assert.match(live[0], /role="status"/);
  assert.match(live[0], /aria-live="polite"/);
  assert.match(live[0], /class="sr-snapshot"/, "visually hidden");
  assert.match(html, /<span id="fresh-text">Idle<\/span>/, "the phone mirror starts with the state word");
});

test("setStatus writes the state word into the phone mirror and the live region", () => {
  const { api, elements } = harness();
  api.setStatus("error");
  assert.equal(elements["status-dot"].className, "dot error");
  assert.equal(elements["status-text"].textContent, "Error");
  assert.equal(elements["fresh-text"].textContent, "Error", "a phone shows Error, not a bare red dot");
  assert.equal(elements["status-live"].textContent, "Error");

  api.setStatus("running");
  assert.equal(elements["fresh-text"].textContent, "Fetching…");
  assert.equal(elements["status-live"].textContent, "Fetching…");

  api.setStatus("done");
  assert.equal(elements["fresh-text"].textContent, "Complete");
  assert.equal(elements["status-live"].textContent, "Complete");

  api.setStatus("idle");
  assert.equal(elements["fresh-text"].textContent, "Idle");
});

test("the live region is written only when the state word changes", () => {
  const { api, elements } = harness();
  const live = elements["status-live"];
  const before = live.writes;

  api.setStatus("done");
  const once = live.writes;
  assert.equal(once, before + 1, "the state change is announced once");
  api.setStatus("done");
  api.setStatus("done");
  assert.equal(live.writes, once, "repeating the same state does not rewrite the live region");
  api.setStatus("error");
  assert.equal(live.writes, once + 1, "a new state is announced");
});

test("the age tick never touches the live region and keeps the error word", () => {
  const { api, elements } = harness();
  api.setStatus("done");
  api.markDataFresh(true);
  const live = elements["status-live"];
  const liveWrites = live.writes;
  assert.equal(elements["status-text"].textContent, "just now", "a completed load shows the age as before");
  assert.equal(elements["fresh-text"].textContent, "just now", "the phone mirror shows the compact age");
  for (let i = 0; i < 5; i += 1) api.renderFreshness();
  assert.equal(live.writes, liveWrites, "age ticks never rewrite the live region");

  api.setStatus("error");
  assert.equal(elements["fresh-text"].textContent, "Error");
  api.renderFreshness();
  assert.equal(elements["fresh-text"].textContent, "Error", "a later 30-second tick does not erase Error");
  assert.equal(elements["status-text"].textContent, "Error", "nor the desktop word");

  api.setStatus("running");
  api.renderFreshness();
  assert.equal(elements["fresh-text"].textContent, "Fetching…", "a fetch keeps its state word too");
  assert.equal(live.writes, liveWrites + 2, "only the two state changes were announced");
});

test("the age tick is scheduled for the next wording change, not polled every 30 seconds", () => {
  assert.doesNotMatch(app, /setInterval\(renderFreshness/, "the 30-second poll is gone");
  const { api, timers } = harness();
  api.setStatus("done");
  api.markDataFresh(true);
  assert.ok(timers.length >= 1, "a completed load schedules the next tick");
  const last = timers[timers.length - 1];
  assert.ok(last.ms > 0 && last.ms <= 60000, `scheduled ${last.ms}ms - at most the next minute`);
  assert.equal(api.freshNextDelay(0), 60000, "a fresh load ticks at the first whole minute");
  assert.equal(api.freshNextDelay(15000), 45000, "15s in, the next wording change is 45s away");
  assert.equal(api.freshNextDelay(45 * 60 * 1000), 50, "the stale boundary is checked right after 45 min");
  assert.match(app, /RelativeTime\.say\(main, text\)/, "the age readout uses Relative Time when it is loaded");
});
