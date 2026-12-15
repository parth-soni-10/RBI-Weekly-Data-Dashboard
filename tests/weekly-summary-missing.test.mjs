// tests/weekly-summary-missing.test.mjs - missing numbers in the weekly summary (item 415).
//
// `|| 0` turned a missing previous week into a real-looking move and one
// record into "recorded 0 USD mn"; a null usd_inr printed "closed at -."; the
// KPI delta block could do arithmetic on null/undefined and print NaN. The
// summary now says "no figure" or "no comparison", and the KPI deltas go
// through weekDelta() / fmtD(), which return "no figure" when either side is
// missing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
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

/** Build the real summary helpers with a fake DOM and render one rows array. */
function runSummary(rows) {
  const elements = {
    "weekly-summary-text": { innerHTML: "" },
    "weekly-summary": {
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        contains(c) { return this._set.has(c); },
      },
    },
  };
  const document = { getElementById: (id) => elements[id] || null };
  const fmtLine = app.match(/^const fmt = .*;$/m);
  const hasLine = app.match(/^const hasFigure = .*;$/m);
  assert.ok(fmtLine && hasLine, "fmt and hasFigure are in app.js");
  const code = [
    fmtLine[0],
    hasLine[0],
    grabBlock(app, "function weekDelta(") + ";",
    grabBlock(app, "function fmtD(") + ";",
    grabBlock(app, "const fmtDate = s => {") + ";",
    "let records = rows;",
    grabBlock(app, "function renderWeeklySummary(") + ";",
    "renderWeeklySummary();",
    "return { fmtD, weekDelta, hasFigure };",
  ].join("\n");
  const api = new Function("document", "rows", code)(document, rows);
  return {
    api,
    text: elements["weekly-summary-text"].innerHTML,
    shown: elements["weekly-summary"].classList.contains("show"),
  };
}

test("a null previous value is no comparison, not a move from zero", () => {
  const { text, shown } = runSummary([
    { date: "2026-11-20", total_usd: null, total_inr: null, gold_usd: null, usd_inr: null, nifty: null },
    { date: "2026-11-27", total_usd: 699390, total_inr: 5850000, gold_usd: 91191, usd_inr: 92.45, nifty: 25607.2 },
  ]);
  assert.ok(shown);
  assert.doesNotMatch(text, /NaN/, "no NaN in the summary");
  assert.doesNotMatch(text, /(rose by|fell by)\s+[\d,]+ USD mn/, "a missing previous value is not a move");
  assert.doesNotMatch(text, /\((up|down) /, "gold does not invent a move");
  assert.doesNotMatch(text, /\b0 USD mn\b/, "no zero placeholder");
  assert.match(text, /forex reserves <strong>6,99,390 USD mn<\/strong>/);
  assert.match(text, /No comparison - last week's figure is missing\./);
  assert.match(text, /Gold holdings: <strong>91,191 USD mn<\/strong>\./);
  assert.match(text, /USD\/INR closed at <strong>92\.45<\/strong>\./);
  assert.match(text, /Nifty 50: <strong>25,607\.2<\/strong>\./);
});

test("a null usd_inr says no figure, not closed at -", () => {
  const { text } = runSummary([
    { date: "2026-11-20", total_usd: 700898, total_inr: 5850000, gold_usd: 94519, usd_inr: 93.295, nifty: 25800.6 },
    { date: "2026-11-27", total_usd: 699390, total_inr: 5850000, gold_usd: 91191, usd_inr: null, nifty: 25607.2 },
  ]);
  assert.match(text, /USD\/INR closed at <strong>no figure<\/strong>\./);
  assert.doesNotMatch(text, /closed at <strong>-<\/strong>|NaN/);
  assert.doesNotMatch(text, /weakening|strengthening/, "no fake rupee move");
  // The other lines still show their real comparison.
  assert.match(text, /forex reserves <strong>fell by 1,508 USD mn<\/strong> to <strong>6,99,390 USD mn<\/strong>/);
});

test("a single-record file has no change to report", () => {
  const { text } = runSummary([
    { date: "2026-11-27", total_usd: 699390, total_inr: 5850000, gold_usd: 91191, usd_inr: 92.45, nifty: 25607.2 },
  ]);
  assert.doesNotMatch(text, /recorded 0 USD mn/i, "no 'recorded 0 USD mn'");
  assert.doesNotMatch(text, /\b0 USD mn\b/);
  assert.doesNotMatch(text, /NaN/);
  assert.doesNotMatch(text, /rose by|fell by|\(up |\(down /, "one record shows no move");
  assert.match(text, /forex reserves <strong>6,99,390 USD mn<\/strong>/);
  assert.match(text, /No previous week to compare\./);
  assert.match(text, /Gold holdings: <strong>91,191 USD mn<\/strong>\./);
  assert.match(text, /Nifty 50: <strong>25,607\.2<\/strong>\./);
});

test("fmtD and weekDelta print no figure or null for missing values", () => {
  const { api } = runSummary([]);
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

test("the KPI delta block guards each value and no longer subtracts with || 0", () => {
  const start = app.indexOf("const set=(id,val,did,dval,dec=0)=>{");
  assert.ok(start >= 0, "the KPI setter is in app.js");
  const block = app.slice(start, start + 1100);
  assert.match(block, /hasFigure\(val\)/);
  assert.match(block, /'no figure'/);
  assert.match(block, /weekDelta\(/);
  assert.doesNotMatch(block, /\|\|\s*0/, "no || 0 in the KPI setter");
  assert.doesNotMatch(block, /P\?L\.[a-z_]+\s*-\s*P\.[a-z_]+/, "no raw arithmetic on missing values");
  assert.doesNotMatch(app, /const dRes\s*=\s*P \? \(L\.total_usd\|\|0\)/, "the summary has no || 0 delta");
});
