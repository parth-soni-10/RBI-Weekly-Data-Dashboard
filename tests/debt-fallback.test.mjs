// tests/debt-fallback.test.mjs - the World Bank debt ranking must not wear a
// saved fallback as if it were live.
//
// fetch-external-debt.js serves curated numbers when api.worldbank.org does not
// answer. Those numbers were captured on 2026-09-11 and never change, but the
// fallback sat outside the guard the other five sources use: `snapshot:check`
// passed and the page printed only a quiet "· fallback" tail. These tests pin
// the fix:
//
//   - a live QEDS payload passes as live;
//   - a saved fallback is caught by the same guard as the other five sources;
//   - the payload carries the day it was captured, and the page says so in
//     words ("saved fallback of 11 Sep '26, not a live reading");
//   - a fallback past 45 days warns, and one inside the window does not;
//   - the committed snapshot is live today, so the page keeps its current look.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const require = createRequire(import.meta.url);

const snapshot = require("../scripts/snapshot/snapshot-macro.js");
const guards = require("../scripts/check/verify-live.js");
const debt = require("../netlify/functions/fetch-external-debt.js");
const debtSource = guards.STALE_SOURCES.find((s) => s.id === "debt");

const APP = read("public/app.js");

/** A snapshot document whose guarded sources all answered live. */
function liveDoc(overrides = {}) {
  const ok = (payload) => ({ status: "ok", stale: false, stale_reason: null, payload });
  return {
    sources: {
      fii: ok({ equity_net_cr: 1, debt_net_cr: 1 }),
      fxintv: ok({ net_fwd: -1 }),
      gsec: ok({ gsec_10y_yield_pct: 7.34 }),
      tax: ok({ month: "2026-11", gst_cr: 216548 }),
      reer: ok({ latest: 91.3 }),
      debt: ok({ status: "ok", as_of_period: "2026Q2", top_borrowers: [{ rank: 1 }], india: { rank: 23 } }),
      ...overrides,
    },
  };
}

const savedFallback = debt._fallbackPayload("HTTP 503 on api.worldbank.org");

test("a live QEDS payload passes as live", () => {
  assert.deepEqual(snapshot.sourceProblems(liveDoc()), [], "nothing is flagged when the API answered");
  assert.equal(guards.staleSourceWarning(debtSource, liveDoc().sources.debt, new Date("2026-12-12T00:00:00Z")), null);
});

test("a saved fallback is caught by the same guard as the other five sources", () => {
  const doc = liveDoc({
    debt: { status: "fallback", stale: true, stale_reason: savedFallback.error, payload: savedFallback },
  });
  const problems = snapshot.sourceProblems(doc);
  assert.ok(
    problems.some((p) => /^debt: returned a fallback, not published data/.test(p)),
    problems.join("; "),
  );
});

test("the fallback payload carries the day it was captured", () => {
  assert.equal(savedFallback.status, "static fallback");
  assert.equal(savedFallback.fallback, true);
  assert.match(savedFallback.fallback_saved_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(savedFallback.fallback_saved_at, debt.FALLBACK_SAVED_AT);
  assert.match(savedFallback.error, /saved fallback captured/);
});

test("the page says a fallback is a saved copy, never a live reading", () => {
  assert.match(APP, /d\.status === 'static fallback' \|\| d\.fallback === true/, "both fallback shapes are detected");
  assert.match(APP, /saved fallback of \$\{/, "the tile names the day the copy was captured");
  assert.match(APP, /, not a live reading/, "the tile says it is not a live reading");
  assert.match(APP, /const savedOn = d\.fallback_saved_at/, "the saved date comes from the payload");
  assert.doesNotMatch(APP, /\+ \(fallback \? ' · fallback' : ''\)/, "the old quiet tail is gone");
});

// The 29-day / 92-day arithmetic is pinned once, for all six sources, in
// tests/stale-value-warnings.test.mjs. What only this source can show is that
// its warning names the day the curated copy was captured.
test("a past-window debt warning names the day the saved copy was captured", () => {
  const entry = { status: "fallback", stale: true, payload: savedFallback };
  const late = guards.staleSourceWarning(debtSource, entry, new Date("2026-12-12T00:00:00Z"));
  assert.match(late, /saved fallback of 2026-09-11/);
});

test("the committed snapshot carries a real debt reading, not the saved fallback", () => {
  // A World Bank timeout keeps the last live copy and marks it stale with the
  // reason (see the guard test below). That honest stale state must not fail the
  // test suite before the next refresh runs - only a curated fallback is wrong.
  const doc = JSON.parse(read("public/macro-snapshot.json"));
  const entry = doc.sources.debt;
  assert.ok(entry && entry.payload, "the committed debt entry carries a payload");
  assert.notEqual(entry.status, "fallback", "the kept entry is not a fallback");
  assert.notEqual(entry.payload.status, "static fallback", "the committed debt payload is never the saved fallback");
  assert.notEqual(entry.payload.fallback, true, "the curated fallback flag is absent");
  assert.equal(guards.staleSourceWarning(debtSource, entry, new Date("2026-12-12T00:00:00Z")), null);
  assert.deepEqual(snapshot.sourceProblems(doc), [], "the weekly guard is clean on the committed file");
});

test("a guarded fallback keeps the prior live copy and marks it stale", async () => {
  const priorPayload = {
    status: "ok",
    as_of_period: "2026Q2",
    top_borrowers: [{ rank: 1, iso3: "USA", name: "United States", value_bn: 30467.3, period: "2026Q2" }],
    india: { rank: 23, value_bn: 778.2, period: "2026Q2" },
  };
  const priorText = JSON.stringify({
    sources: {
      debt: {
        label: "World Bank QEDS borrower ranking",
        status: "ok",
        stale: false,
        fetched_at: "2026-12-15T11:17:23.680Z",
        stale_reason: null,
        payload: priorPayload,
      },
    },
  });
  const realHandler = debt.handler;
  debt.handler = async () => ({ statusCode: 200, body: JSON.stringify(savedFallback) });
  const logged = [];
  try {
    const built = await snapshot.buildMacroSnapshot({
      priorText,
      only: ["debt"],
      log: (line) => logged.push(String(line)),
    });
    const entry = JSON.parse(built.text).sources.debt;
    assert.deepEqual(entry.payload, priorPayload, "the live figures are kept");
    assert.equal(entry.status, "error", "the failed read is recorded as an error");
    assert.equal(entry.stale, true, "the kept copy is marked stale");
    assert.equal(entry.fetched_at, "2026-12-15T11:17:23.680Z", "the date is when the live copy was fetched");
    assert.match(entry.stale_reason, /saved fallback|HTTP 503/);
    assert.ok(built.failed.some((line) => /^debt/.test(line)), "the step names the source");
    assert.ok(logged.some((line) => /debt/.test(line) && /saved fallback|HTTP 503/.test(line)), "the log gives the reason");
  } finally {
    debt.handler = realHandler;
  }
});

test("a failed debt refresh keeps the prior live external-debt.json", async () => {
  const prior = {
    fetched_at: "2026-12-15T11:17:23.680Z",
    source: "World Bank Quarterly External Debt Statistics, SDDS+GDDS (gross external debt position, all sectors, USD) + WDI reserves (FI.RES.TOTL.CD)",
    status: "ok",
    as_of_period: "2026Q2",
    ranked_count: 135,
    top_borrowers: [{ rank: 1, iso3: "USA", name: "United States", value_bn: 30467.3, period: "2026Q2" }],
    india: { rank: 23, value_bn: 778.2, period: "2026Q2" },
    generated_by: "scripts/fetch/fetch-debt-rankings.js",
  };
  const priorText = JSON.stringify(prior, null, 2) + "\n";
  const realBuild = debt._buildPayload;
  debt._buildPayload = async () => { throw new Error("timeout after 15000ms on https://api.worldbank.org"); };
  try {
    const { buildExternalDebtFile } = require("../scripts/fetch/fetch-debt-rankings.js");
    const built = await buildExternalDebtFile({ priorText });
    assert.equal(built.text, priorText, "the prior live file is kept byte-for-byte");
    assert.equal(built.payload.status, "ok");
    assert.equal(built.payload.as_of_period, "2026Q2");
    assert.match(built.detail, /kept prior live copy/);
  } finally {
    debt._buildPayload = realBuild;
    delete require.cache[require.resolve("../scripts/fetch/fetch-debt-rankings.js")];
  }
});
