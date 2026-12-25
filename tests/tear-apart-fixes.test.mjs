import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const PUBLIC = new URL("../public/", import.meta.url);
const ROOT = new URL("../", import.meta.url);
const read = (rel, base = PUBLIC) => readFile(new URL(rel, base), "utf8");

test("the initial deep-link load runs after the bindings hashLoad reads", async () => {
  const app = await read("app.js");
  const boot = app.lastIndexOf("try { hashLoad(true); } catch(_) {}");
  assert.ok(boot > 0, "the initial hashLoad call exists");
  assert.ok(boot > app.indexOf("let cmpFrom = null, cmpTo = null;"), "runs after cmpFrom/cmpTo");
  assert.ok(boot > app.indexOf("let peersData = null, peersAsked = false, peersChart = null, peersIO = null;"), "runs after peersIO");
});

test("an empty hash restores the dashboard, and &cmp= is read before the tab opens", async () => {
  const app = await read("app.js");
  const fn = app.slice(app.indexOf("function hashLoad("), app.indexOf("// Initial wiring on page load"));
  assert.ok(fn.length > 200);
  assert.match(fn, /if\(!h\)\{[\s\S]*?sec-dashboard[\s\S]*?showSection\('dashboard'/);
  assert.match(fn, /replaceState\(null, '', location\.pathname \+ location\.search\)/);
  const cmpAt = fn.indexOf("params.cmp");
  const tabAt = fn.indexOf("if(params.tab)");
  assert.ok(cmpAt > 0 && tabAt > 0 && cmpAt < tabAt, "params.cmp is parsed before showSection");
});

test("the embed page names an icon so it never asks for a missing favicon", async () => {
  const lib = await read("scripts/lib/week-pages.js", ROOT);
  const embed = await read("embed/this-week.html");
  const icon = /<link rel="icon"[^>]*href="\/icons\/icon-192\.png">/;
  assert.match(lib, icon, "embed template carries the icon link");
  assert.match(embed, icon, "generated embed carries the icon link");
});

test("forced colors keeps a visible marker on the active nav link and tab", async () => {
  const css = await read("styles.css");
  const block = css.slice(css.indexOf("@media (forced-colors: active)"));
  assert.ok(block.length > 0, "forced-colors block exists");
  assert.match(block, /\.nav-link\.active/);
  assert.match(block, /\.tab\.on/);
  assert.match(block, /outline:\s*2px solid Highlight/);
});

test("the sentiment empty state says one point per weekly refresh, matching the chart note", async () => {
  const html = await read("index.html");
  assert.match(html, /id="fng-hist-empty"[^>]*>Sentiment history builds one point per weekly refresh/);
  assert.doesNotMatch(html, /Sentiment history builds one point per day/);
});
