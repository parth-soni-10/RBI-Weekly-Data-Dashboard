// tests/fwd-series.test.mjs - the forward-book half-yearly step.
//
// The 21 December 2026 scheduled refresh failed because RBI's Half-Yearly
// Publications page answered HTTP 418 and update-fwd-series threw, which both
// failed the refresh step and skipped fwd-monthly (its declared dependency).
// The report page also changed its wording from "USD" to "US$". These tests
// pin that an upstream read failure fails open with a clear detail, and that
// both currency spellings parse.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { buildFwdSeriesFile } = require("../scripts/fetch/update-fwd-series.js");

const INDEX = (id, title) => `<a href="PublicationsView.aspx?id=${id}">${title}</a>`;
const REPORT = (text) => `<html><body><p>Forwards Outstanding 10. ${text}</p></body></html>`;

const SRC = `const FWD_SERIES = [
  { date: "2026-03", net_fwd: -10.50, source: "old" },
  { date: "2026-09", net_fwd: -239.175, source: "RBI Bulletin Table 4A (Maturity Breakdown of Outstanding Forwards), as on September 30, 2026 (official)" }
];`;

function withFetch(routes, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const hit = Object.keys(routes).find((key) => String(url).includes(key));
    if (!hit) throw new Error("unexpected fetch " + url);
    const value = routes[hit];
    if (value instanceof Error) throw value;
    if (typeof value === "object") {
      return { ok: value.ok !== false, status: value.status || 200, text: async () => value.body || "" };
    }
    return { ok: true, status: 200, text: async () => value };
  };
  return Promise.resolve().then(fn).finally(() => { globalThis.fetch = real; });
}

test("the half-yearly figure parses with RBI's US$ wording and matches the committed month", async () => {
  await withFetch({
    "HalfYearlyPublications.aspx": INDEX(24125, "Half Yearly Report on Management of Foreign Exchange Reserves: April - September 2026"),
    "PublicationsView.aspx?id=24125": REPORT("The net forward asset (payable) of the Reserve Bank stood at US$ 239.18 billion as at the end of September 2026."),
  }, async () => {
    const res = await buildFwdSeriesFile(SRC);
    assert.equal(res.text, null, "2026-09 already matches within the 0.011 rounding tolerance");
    assert.match(res.detail, /already matches the official figure/);
    assert.ok(!res.warn);
  });
});

test("a newer half-yearly figure in US$ is applied to the series", async () => {
  await withFetch({
    "HalfYearlyPublications.aspx": INDEX(24126, "Half Yearly Report on Management of Foreign Exchange Reserves: October 2026 - March 2027"),
    "PublicationsView.aspx?id=24126": REPORT("The net forward asset (receivable) of the Reserve Bank stood at US$ 12.34 billion as at the end of March 2027."),
  }, async () => {
    const res = await buildFwdSeriesFile(SRC);
    assert.ok(res.text, "a newer month is appended");
    assert.match(res.text, /date: "2027-03", net_fwd: 12\.34, source: "RBI Half-Yearly FX Reserves Report, half-year ending March 2027 \(auto-appended\)"/);
    assert.match(res.detail, /Appended 2027-03/);
  });
});

test("an upstream HTTP 418 fails open with the reason, not a thrown error", async () => {
  await withFetch({
    "HalfYearlyPublications.aspx": { ok: false, status: 418, body: "blocked" },
  }, async () => {
    const res = await buildFwdSeriesFile(SRC);
    assert.equal(res.text, null, "the series is left unchanged");
    assert.equal(res.warn, true, "reported as a warning, not a failed refresh step");
    assert.match(res.detail, /half-yearly FX report index/);
    assert.match(res.detail, /HTTP 418/);
    assert.match(res.detail, /keeping FWD_SERIES unchanged/);
  });
});

test("a blocked report page also fails open", async () => {
  await withFetch({
    "HalfYearlyPublications.aspx": INDEX(24125, "Half Yearly Report on Management of Foreign Exchange Reserves: April - September 2026"),
    "PublicationsView.aspx?id=24125": { ok: false, status: 418, body: "blocked" },
  }, async () => {
    const res = await buildFwdSeriesFile(SRC);
    assert.equal(res.text, null);
    assert.equal(res.warn, true);
    assert.match(res.detail, /half-yearly FX report 24125/);
    assert.match(res.detail, /HTTP 418/);
  });
});
