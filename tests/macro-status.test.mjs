// tests/macro-status.test.mjs - one status, one meaning.
//
// A stored macro source used to carry two independent facts, `status` and
// `stale`, written at four places in scripts/snapshot/snapshot-macro.js. They could
// disagree: a `stopped` source was stored with `stale: false`, and a `partial`
// answer - a real reading missing part of its set - was stored as `ok`. A page
// reading the record could say "stopped" and "fresh" at the same time.
//
// Now `_utils/status.js` owns the vocabulary and derives `stale` from `status`.
// These tests read a stored record and expect one meaning.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const status = require("../netlify/functions/_utils/status.js");

test("a stored status has exactly one meaning", () => {
  assert.deepEqual(status.STATUS_VALUES, ["ok", "partial", "fallback", "stopped", "error"]);
  const ok = status.sourceEntry({ label: "x", status: status.STATUS.OK });
  const partial = status.sourceEntry({ label: "x", status: status.STATUS.PARTIAL });
  const fallback = status.sourceEntry({ label: "x", status: status.STATUS.FALLBACK, reason: "saved copy" });
  const stopped = status.sourceEntry({ label: "x", status: status.STATUS.STOPPED, reason: "series stopped" });
  const error = status.sourceEntry({ label: "x", status: status.STATUS.ERROR, reason: "read failed" });

  assert.equal(ok.stale, false);
  assert.equal(partial.stale, false, "a partial answer is a real reading, not a gone source");
  assert.equal(fallback.stale, true);
  assert.equal(stopped.stale, true, "a stopped series is never fresh");
  assert.equal(error.stale, true);
  for (const entry of [ok, partial, fallback, stopped, error]) {
    assert.equal(entry.stale, status.isStaleStatus(entry.status), `${entry.status}: stale follows status`);
    if (entry.stale) assert.ok(entry.stale_reason, `${entry.status} says why it is not fresh`);
    else assert.equal(entry.stale_reason, null);
  }
});

test("a payload's own status decides the stored status", () => {
  assert.equal(status.statusOfPayload({ status: "ok" }), "ok");
  assert.equal(status.statusOfPayload({ status: "partial" }), "partial", "a partial answer is not stored as ok");
  assert.equal(status.statusOfPayload({ status: "stopped" }), "stopped");
  assert.equal(status.statusOfPayload({ status: "static fallback" }), "fallback");
  assert.equal(status.statusOfPayload({ error: "upstream down" }), "fallback");
  assert.equal(status.statusOfPayload(null), "error");
});

test("an unknown status reads as error, not ok", () => {
  // Item 410: anything the vocabulary does not name is a failed read. An
  // `unavailable` payload with an empty series must not be stored as fresh.
  for (const weird of ["unavailable", "error", "fine", "OK", "fresh", ""]) {
    assert.equal(status.statusOfPayload({ status: weird, series: [] }), "error", `status "${weird}" must not read as ok`);
  }
  assert.equal(status.statusOfPayload({ status: "unavailable", series: [] }), "error");
  // A payload with no status field at all is still a reading (the committed crude snapshot has none).
  assert.equal(status.statusOfPayload({ fetched_at: "2026-12-15T00:00:00.000Z", live_prices: {} }), "ok");
});

test("an unknown status fails instead of being stored", () => {
  assert.throws(
    () => status.sourceEntry({ label: "x", status: "fine" }),
    /unknown source status: fine/,
  );
});

test("a kept older copy is stored with the status that says so, not ok", () => {
  const prior = status.sourceEntry({ label: "10-year G-Sec", status: "ok", fetchedAt: "2026-12-06T00:00:00.000Z", payload: { yield_series: [{ date: "2026-12-04", v: 7.34 }] } });
  const kept = status.keptEntry(prior, { status: "stopped", reason: "the page carried no yield row" });
  assert.equal(kept.status, "stopped");
  assert.equal(kept.stale, true);
  assert.equal(kept.stale_reason, "the page carried no yield row");
  assert.deepEqual(kept.payload, prior.payload, "the stored figures are kept");
  assert.equal(kept.fetched_at, prior.fetched_at, "the date is when that copy was fetched");
});

// ── A stored record, read back ─────────────────────────────────────────────
// The builder is driven with a source that answers "stopped", so the record it
// writes is a real stored record, not a hand-built one.
const httpPath = require.resolve("../netlify/functions/_utils/http.js");
let served = {};
const httpStub = {
  ...require("../netlify/functions/_utils/http.js"),
  get: async (url) => {
    for (const key of Object.keys(served)) {
      if (String(url).includes(key)) return { text: async () => served[key] };
    }
    throw new Error("stub: no page for " + url);
  },
};
require.cache[httpPath] = { id: httpPath, filename: httpPath, loaded: true, exports: httpStub };

const snapshot = require("../scripts/snapshot/snapshot-macro.js");
const GOOD = JSON.stringify({
  sources: {
    gsec: {
      label: "10-year G-Sec yield (RBI/FBIL) and repo path",
      status: "ok",
      stale: false,
      fetched_at: "2026-12-06T00:00:00.000Z",
      stale_reason: null,
      payload: { status: "ok", gsec_10y_yield_pct: 7.34, gsec_10y_date: "2026-12-04", yield_series: [{ date: "2026-12-04", v: 7.34 }] },
    },
  },
});

test("the stored record of a stopped source says stopped and stale, once", async () => {
  served = { "https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4": "<html><body>maintenance</body></html>" };
  const built = await snapshot.buildMacroSnapshot({ priorText: GOOD, only: ["gsec"] });
  const entry = JSON.parse(built.text).sources.gsec;
  assert.equal(entry.status, "stopped", "the status says the series stopped");
  assert.equal(entry.stale, true, "and stale agrees with it");
  assert.match(entry.stale_reason, /stopped|could not be read/);
  assert.ok(entry.payload.yield_series.length, "the last good series is kept");
});

test("every source in the committed snapshot carries one meaning", () => {
  const doc = JSON.parse(readFileSync(path.join(ROOT, "public", "macro-snapshot.json"), "utf8"));
  for (const [id, entry] of Object.entries(doc.sources)) {
    assert.ok(status.STATUS_VALUES.includes(entry.status), `${id}: status "${entry.status}" is in the vocabulary`);
    assert.equal(entry.stale, status.isStaleStatus(entry.status), `${id}: stale follows status`);
  }
});
