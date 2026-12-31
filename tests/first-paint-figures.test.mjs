// tests/first-paint-figures.test.mjs - the baked KPI cards are on screen
// before any script runs, and they are the same numbers (item 412).
//
// The page bakes the latest week's cards into index.html so they are readable
// before app.js loads. Three CSS rules used to hide those cards until app.js
// added a `.show` class after boot.js started fifteen scripts, so a slow or
// failed load showed a blank block. The cards are now visible from the first
// paint; on a failed load app.js labels them as the last saved snapshot and the
// HTML no longer carries a "Loading..." placeholder.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

const html = read("public/index.html");
const css = read("public/styles.css");
const app = read("public/app.js");
const data = JSON.parse(read("public/rbi-data.json"));
const { formatNumber, formatDay } = require("../netlify/functions/_utils/common.js");

const latest = data.records.filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date))).sort((a, b) => a.date.localeCompare(b.date)).at(-1);

const textOf = (id) => {
  const m = html.match(new RegExp(`id="${id}"[^>]*>([^<]*)<`));
  assert.ok(m, `index.html has #${id} baked`);
  return m[1];
};

test("the baked KPI cards are not hidden with opacity:0", () => {
  for (const [selector, pattern] of [
    ["#metrics", /#metrics\{[^}]*\}/],
    [".metric-extra-row", /\.metric-extra-row\{[^}]*\}/],
    ["#charts", /#charts\{[^}]*\}/],
  ]) {
    const rule = css.match(pattern);
    assert.ok(rule, `${selector} rule exists in styles.css`);
    assert.doesNotMatch(rule[0], /opacity\s*:\s*0(?:\D|$)/, `${selector} must be visible on the first paint`);
  }
  assert.doesNotMatch(css, /#metrics\.show\{[^}]*opacity|\.metric-extra-row\.show\{[^}]*opacity|#charts\.show\{[^}]*opacity/, "no .show rule gates the cards");
});

test("the first paint carries the same KPI numbers as the committed week", () => {
  assert.equal(textOf("m-res-usd"), formatNumber(latest.total_usd), "forex reserves");
  assert.equal(textOf("m-gold-usd"), formatNumber(latest.gold_usd), "gold");
  assert.equal(textOf("m-usd-inr"), formatNumber(latest.usd_inr, 2), "USD/INR");
  assert.equal(textOf("m-nifty"), formatNumber(latest.nifty, 1), "Nifty 50");
  assert.equal(textOf("m-sensex"), formatNumber(latest.sensex, 1), "Sensex");
  for (const id of ["snapshot-date-res", "snapshot-date-gold", "snapshot-date-fx", "snapshot-date-nifty", "snapshot-date-sensex"]) {
    assert.equal(textOf(id), formatDay(latest.date), `${id} is the baked week`);
  }
  // The crawlable snapshot block carries the same figures.
  assert.equal(textOf("snapshot-reserves"), formatNumber(latest.total_usd));
  assert.equal(textOf("snapshot-gold"), formatNumber(latest.gold_usd));
  assert.equal(textOf("snapshot-usdinr"), formatNumber(latest.usd_inr, 2));
  assert.equal(textOf("snapshot-nifty"), formatNumber(latest.nifty, 1));
  assert.equal(textOf("snapshot-sensex"), formatNumber(latest.sensex, 1));
});

test("no loading placeholder sits in the first paint, and an error labels the saved snapshot", () => {
  assert.doesNotMatch(html, /Loading the committed data files/, "index.html has no loading placeholder");
  const vintage = textOf("data-vintage");
  assert.match(vintage, /last saved snapshot/i, "the first paint says what the figures are");
  assert.doesNotMatch(vintage, /loading/i);

  // The error path in startFetch labels the visible cards and clears loading text.
  const start = app.indexOf("async function startFetch()");
  const catchAt = app.indexOf("} catch (err) {", start);
  const end = app.indexOf("btn.disabled = false;", catchAt);
  const block = app.slice(catchAt, end);
  assert.match(block, /getElementById\('data-vintage'\)/, "the catch updates the vintage line");
  assert.match(block, /last saved snapshot/i, "and labels the baked cards in plain words");
  assert.match(block, /classList\.add\('stale'\)/, "the label is marked stale");
  assert.doesNotMatch(block, /getElementById\('empty'\)\.hidden\s*=\s*false/, "no 'No data snapshot' block contradicts the visible cards");
  assert.doesNotMatch(app, /Loading the committed data files/);
});

test("loading exposes aria-busy, and a failed weekly load keeps its stale label after a macro refresh", () => {
  const startAt = app.indexOf("async function startFetch(");
  const start = app.slice(startAt, app.indexOf("async function mergeLiveUpdates", startAt));
  assert.match(start, /btn\.setAttribute\('aria-busy', 'true'\)/, "the reload button marks itself busy while fetching");
  assert.match(start, /btn\.removeAttribute\('aria-busy'\)/, "the busy mark clears when the fetch ends");
  assert.match(app, /let weeklyLoadFailed = false/);
  const vintage = app.slice(app.indexOf("function renderDataVintage()"));
  assert.match(vintage, /weeklyLoadFailed/, "the vintage line keeps the failed weekly-load notice");
  assert.match(vintage, /last saved snapshot/i);
  const css = read("public/styles.css");
  assert.match(css, /\.btn\[aria-busy="true"\]\{cursor:progress\}/);
});
