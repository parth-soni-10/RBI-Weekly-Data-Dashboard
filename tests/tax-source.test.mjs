// tests/tax-source.test.mjs - the GST receipts series.
//
// It was stopped: the fetch no longer read a release, and November's figure was
// typed into netlify/functions/fetch-tax.js by hand, so the tile could show an
// old month as "latest" and nobody would see it. The series now reads GSTN's
// own statistics workbook (one sheet per month, one "Total Gross GST Revenue"
// row per sheet). These tests pin:
//
//   - a workbook parses to monthly gross GST, newest sheet winning;
//   - a month GSTN has only as a PDF is marked a manual entry, not a scrape;
//   - a failed fetch answers with no figure, and the weekly snapshot keeps its
//     last good copy instead of publishing an old number as a new one;
//   - the 45-day warning fires on a stale point and stays quiet inside it;
//   - the committed snapshot carries a dated point today.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const XLSX = require("node-xlsx");

// Stub the shared HTTP helper before fetch-tax loads: it destructures `get` at
// require time, so `reply` decides what this file's fetch sees.
const httpPath = require.resolve("../netlify/functions/_utils/http.js");
let reply = null;
const httpStub = {
  ...require("../netlify/functions/_utils/http.js"),
  get: async (url) => {
    if (reply instanceof Error) throw reply;
    if (typeof reply === "function") return reply(url);
    throw new Error("stub: no reply for " + url);
  },
};
require.cache[httpPath] = { id: httpPath, filename: httpPath, loaded: true, exports: httpStub };

const tax = require("../netlify/functions/fetch-tax.js");
const snapshot = require("../scripts/snapshot-macro.js");
const guards = require("../scripts/verify-live.js");
const taxSource = guards.STALE_SOURCES.find((s) => s.id === "tax");

/** A workbook shaped like GSTN's: one sheet per month, gross total in column C. */
function workbook(sheets) {
  return XLSX.build(
    sheets.map(([name, gross]) => ({
      name,
      data: [
        ["GST Gross and Net Collections as on 31/10/2026 (Amount in crores) "],
        [null, "Monthly", null, null, "Yearly"],
        ["GST Collections", "B", "C", "% Growth", "E", "F", "% Growth"],
        ["A.1. Domestic"],
        ["CGST", gross * 0.2, gross * 0.19, null],
        ["SGST", gross * 0.25, gross * 0.22, null],
        ["IGST", gross * 0.3, gross * 0.28, null],
        ["Gross Domestic Revenue", gross * 0.75, gross * 0.69, 0.1],
        ["A.2. Imports"],
        ["IGST", gross * 0.25, gross * 0.31, null],
        ["Gross Import Revenue", gross * 0.25, gross * 0.31, null],
        ["A.3. Gross GST Revenue(A.1+A.2)"],
        ["Total Gross GST Revenue", gross / 1.2, gross, 0.1],
        ["B.1. Domestic Refunds"],
        ["Refund - Domestic", 1, 2, null],
        ["Total Net GST Revenue", gross * 0.8, gross * 0.82, null],
      ],
    })),
  );
}

function serveWorkbook(sheets) {
  const buf = workbook(sheets);
  reply = async () => ({ arrayBuffer: async () => buf });
}

test("the GSTN workbook parses to monthly gross GST, newest sheet first-class", async () => {
  serveWorkbook([["Sep-26", 203520.76], ["Oct-26", 231290.37], ["Nov-26", 217100.5]]);
  const body = JSON.parse((await tax.handler()).body);
  assert.equal(body.status, "ok");
  assert.equal(body.month, "2026-11");
  assert.equal(body.gst_cr, 217100.5, "the newest sheet is the point");
  assert.equal(body.manual, false, "a workbook month is not a manual entry");
  assert.equal(body.automated_through, "2026-11");
  assert.equal(body.series.length, 3);
  assert.equal(body.series[2].month, "2026-11");
  assert.match(body.source, /GSTN/);
  assert.match(body.source_url, /Gross_Net_Tax_collection\.xlsx$/);
  assert.equal(body.customs_cr, null, "customs is not in this workbook - never a guess");
});

test("a month GSTN has only as a PDF is marked a manual entry, out of the series", async () => {
  // The workbook ends at October; November exists only as the PDF release.
  serveWorkbook([["Sep-26", 203520.76], ["Oct-26", 231290.37]]);
  const body = JSON.parse((await tax.handler()).body);
  assert.equal(body.month, "2026-11", "the PDF month is newer than the workbook");
  assert.equal(body.gst_cr, 216548, "typed from the release, not invented");
  assert.equal(body.manual, true);
  assert.equal(body.automated_through, "2026-10");
  assert.match(body.note, /manual entry/);
  assert.match(body.manual_source_url, /\.pdf$/);
});

test("a failed fetch answers with no figure", async () => {
  reply = new Error("HTTP 503 on https://tutorial.gst.gov.in");
  const body = JSON.parse((await tax.handler()).body);
  assert.equal(body.status, "unavailable");
  assert.equal(body.gst_cr, null);
  assert.equal(body.month, null);
  assert.match(body.error, /503/);
});

test("a failed fetch keeps the last good GST value in the snapshot", async () => {
  const prior = {
    sources: {
      tax: {
        label: "CBIC tax receipts (PIB)",
        status: "ok",
        stale: false,
        fetched_at: "2026-12-12T00:00:00.000Z",
        stale_reason: null,
        payload: { status: "ok", month: "2026-11", gst_cr: 216548, manual: true, source_url: tax.SOURCE_URL },
      },
    },
  };
  reply = new Error("HTTP 503 on https://tutorial.gst.gov.in");
  const built = await snapshot.buildMacroSnapshot({
    priorText: JSON.stringify(prior),
    only: ["tax"],
    timeoutMs: 2000,
  });
  const doc = JSON.parse(built.text);
  assert.equal(doc.sources.tax.payload.month, "2026-11", "the old month stands");
  assert.equal(doc.sources.tax.payload.gst_cr, 216548, "the old figure stands");
  assert.equal(doc.sources.tax.stale, true, "and it says the copy is stale");
  assert.match(doc.sources.tax.stale_reason, /could not reach its source/, "the snapshot says why it kept the copy");
  assert.equal(built.failed.length, 1);
});

test("a GST point older than 45 days warns, and one inside the window does not", () => {
  const entry = { status: "ok", payload: { month: "2026-11", gst_cr: 216548, manual: true, published_at: "2026-12-01" } };
  assert.equal(guards.staleSourceWarning(taxSource, entry, new Date("2027-01-10T00:00:00Z")), null, "40 days: quiet");
  const late = guards.staleSourceWarning(taxSource, entry, new Date("2027-01-20T00:00:00Z"));
  assert.match(late, /2026-11/);
  assert.match(late, /manual entry/);
  assert.match(late, /50 days ago/);
  // An automated point with no published_at is aged from the last day of its month.
  const auto = { payload: { month: "2026-09", gst_cr: 203520.76 } };
  assert.match(guards.staleSourceWarning(taxSource, auto, new Date("2026-12-12T00:00:00Z")), /2026-09/);
});

test("the committed snapshot carries a dated GST point inside the window", () => {
  const doc = JSON.parse(readFileSync(path.join(ROOT, "public", "macro-snapshot.json"), "utf8"));
  const payload = doc.sources.tax && doc.sources.tax.payload;
  assert.ok(payload, "tax is in the snapshot");
  assert.match(String(payload.month), /^\d{4}-\d{2}$/, "the point carries its month");
  assert.equal(typeof payload.gst_cr, "number");
  assert.match(payload.source_url, /gst\.gov\.in/);
  assert.equal(guards.staleSourceWarning(taxSource, doc.sources.tax, new Date("2026-12-12T00:00:00Z")), null);
  assert.deepEqual(snapshot.sourceProblems(doc), [], "the manual point is not a fallback and not an unexplained stop");
});
