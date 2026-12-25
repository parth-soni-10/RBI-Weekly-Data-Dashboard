// tests/week-delta-guards.test.mjs - missing numbers in the week deltas (item 415)
// and the removed repeated snapshot block (UI check pass).
//
// `|| 0` once turned a missing previous week into a real-looking move and one
// record into "recorded 0 USD mn". weekDelta() / fmtD() return null / "no
// figure" when either side is missing, and the KPI setter guards every value.
// The home page's "Latest RBI WSS snapshot" block repeated the KPI figures and
// "What changed this week" a second time; it is gone, and its CSV button sits
// beside Reload data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const app = read("public/app.js");
const html = read("public/index.html");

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

/** Build the real weekDelta / fmtD helpers with a fake document. */
function buildHelpers() {
  const document = { getElementById: () => null };
  const fmtLine = app.match(/^const fmt = .*;$/m);
  const hasLine = app.match(/^const hasFigure = .*;$/m);
  const dayLine = app.match(/^const fmtDay = .*;$/m);
  assert.ok(fmtLine && hasLine && dayLine, "fmt, hasFigure and fmtDay are in app.js");
  const code = [
    fmtLine[0],
    hasLine[0],
    dayLine[0],
    grabBlock(app, "function weekDelta(") + ";",
    grabBlock(app, "function fmtD(") + ";",
    grabBlock(app, "const fmtDate = s => {") + ";",
    "return { fmtD, weekDelta, hasFigure, fmt, fmtDate };",
  ].join("\n");
  return new Function("document", code)(document);
}

test("fmtD and weekDelta print no figure or null for missing values", () => {
  const api = buildHelpers();
  assert.equal(api.fmtD(null), "no figure");
  assert.equal(api.fmtD(undefined), "no figure");
  assert.equal(api.fmtD(NaN), "no figure");
  assert.equal(api.fmtD(5), '<span class="up">+5</span>');
  assert.equal(api.fmtD(-5), '<span class="dn">-5</span>');
  assert.equal(api.weekDelta(null, 100), null);
  assert.equal(api.weekDelta(100, null), null);
  assert.equal(api.weekDelta(undefined, 100), null);
  assert.equal(api.weekDelta(NaN, 100), null);
  assert.equal(api.weekDelta(100, 90), 10);
  assert.equal(api.weekDelta(92.4499, 93.295, 2), -0.85);
});

test("number and date formatters are cached, and print the same strings", () => {
  const api = buildHelpers();
  assert.equal(api.fmt(702042), "7,02,042", "Indian grouping") ;
  assert.equal(api.fmt(92.746, 2), "92.75");
  assert.equal(api.fmt(null), "-");
  assert.equal(api.fmtDate("2026-12-11"), "11 Dec 2026");
  assert.equal(api.fmtDate("not a date"), "-");
  assert.equal(api.fmt(1234), api.fmt(1234), "the same formatter is reused");
  assert.ok(api.fmt._date, "the date formatter is cached on first use");
  assert.doesNotMatch(app, /new Intl\.NumberFormat\([^)]*\)\)\.format/, "no per-call number formatter on a hot path");
});

test("the KPI delta block guards each value and no longer subtracts with || 0", () => {
  const start = app.indexOf("const set=(id,val,did,dval,dec=0)=>{");
  assert.ok(start >= 0, "the KPI setter is in app.js");
  const block = app.slice(start, start + 1100);
  assert.match(block, /hasFigure\(val\)/);
  assert.match(block, /'no figure'/);
  assert.match(block, /weekDelta\(/);
  assert.doesNotMatch(block, /\|\|\s*0/, "no || 0 in the KPI setter");
  assert.doesNotMatch(block, /P\?L\.[a-z_]+\s*-\s*P\.[a-z_]+/, "no raw arithmetic on missing values");
  assert.doesNotMatch(app, /const dRes\s*=\s*P \? \(L\.total_usd\|\|0\)/, "no || 0 delta");
});

test("the repeated snapshot block is gone and its CSV button stays on the page", () => {
  assert.doesNotMatch(html, /id="weekly-summary"/, "the repeated snapshot block is removed");
  assert.doesNotMatch(html, /Latest WSS observation, week ended/, "its repeated sentence is removed");
  assert.doesNotMatch(app, /renderWeeklySummary/, "the renderer is gone");
  const inject = read("scripts/build/inject-snapshot.js");
  assert.doesNotMatch(inject, /weekly-summary-text/, "the bake step no longer targets the removed block");
  assert.match(html, /<div class="fetch-panel">[\s\S]*?data-click="dlCSV\(tab\)"[\s\S]*?<\/div>/, "the CSV button sits in the fetch panel");
});
