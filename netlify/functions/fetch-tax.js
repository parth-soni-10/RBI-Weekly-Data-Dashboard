// Netlify callable: gross GST receipts (all-India, monthly), from GSTN.
//
// The series reads GSTN's own statistics workbook, the file the GST portal's
// "GST Statistics" page links:
//
//   https://tutorial.gst.gov.in/offlineutilities/gst_statistics/Gross_Net_Tax_collection.xlsx
//
// One address, one sheet per month (`Apr-24`, `May-24`, ... `Mar_26`), and one
// row per sheet - "Total Gross GST Revenue", column C. Plain fetch, no key, no
// PDF, no script-rendered listing. This replaces the stopped scraper that
// re-showed a hand-typed value: the series now moves on its own every month.
//
// GSTN also publishes the newest month as a PDF release a few weeks BEFORE it
// adds that month's sheet to the workbook. That single newest month cannot be
// read by a machine, so it is a MANUAL entry - typed from the PDF, marked
// `manual: true`, and labelled on the page as "manual entry, not in the
// automated series". As soon as the workbook carries the month, the automated
// row wins and the manual flag goes away by itself (see MANUAL below).
//
// Customs and excise are not in this workbook: they stay null, and the page
// shows "-", never a guess.
//
// A failed fetch answers `status: "unavailable"` with no figure, so the weekly
// snapshot keeps its last good copy (`scripts/snapshot/snapshot-macro.js`) instead of
// publishing a stale number as a new one.
//
// Override: set REPO_TAX_OVERRIDE env var as JSON
//   {"month":"2026-11","gst_cr":216548,"customs_cr":null,"excise_cr":null}
//
// CORS: open.

const { get, UA: HTTP_UA } = require("./_utils/http");
const { cacheHeaders } = require("./_utils/common");
const XLSX = require("node-xlsx");

const CORS = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400" };

const SOURCE_URL = "https://tutorial.gst.gov.in/offlineutilities/gst_statistics/Gross_Net_Tax_collection.xlsx";
const SOURCE_NAME = "GSTN monthly GST statistics (Gross_Net_Tax_collection.xlsx)";

// Same rule as the G-Sec source: a blocked GSTN read retries once as a normal
// browser with the usual accept headers, then gives up and keeps the last good
// copy. The wait and HTTP status go into the run log.
const BLOCKED_RETRY_MS = 200;
const BROWSER_UA = HTTP_UA || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const BROWSER_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const BROWSER_HEADERS = {
  "User-Agent": BROWSER_UA,
  "Accept": BROWSER_ACCEPT,
  "Accept-Language": "en-US,en;q=0.9",
};

function httpStatusOf(error) {
  if (error && Number.isFinite(error.status)) return error.status;
  const match = String((error && error.message) || error).match(/\bHTTP\s+(\d{3})\b/i);
  return match ? Number(match[1]) : null;
}

function formatWaited(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.max(0, Math.round(ms))}ms`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The newest month GSTN has published only as a PDF: gross GST, typed from the
// release, with the month it belongs to. It always carries `manual: true` while
// it is the newest point, so nobody reads it as a live scrape. It is retired
// automatically when the workbook carries the same month - then drop the entry.
const MANUAL = {
  month:       "2026-11",
  gst_cr:      216548,
  published_at:"2026-12-01",
  source:      "GSTN monthly GST release, November 2026 (gross GST, PDF)",
  source_url:  "https://tutorial.gst.gov.in/downloads/news/final_monthly_gst_data_for_nov_2026_for_publishing.pdf",
};

const MONTH_NUM = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** The month a sheet covers: `Oct-26`, `Mar_26`, `Oct 2026` -> `2026-10`. */
function monthOfSheet(name) {
  const hit = /^([A-Za-z]{3})[^A-Za-z0-9]*(\d{2}|\d{4})$/.exec(String(name || "").trim());
  if (!hit) return null;
  const n = MONTH_NUM[hit[1].toLowerCase()];
  if (!n) return null;
  const year = hit[2].length === 2 ? 2000 + Number(hit[2]) : Number(hit[2]);
  return `${year}-${String(n).padStart(2, "0")}`;
}

/** The "Total Gross GST Revenue" row of one sheet: column C is the month. */
function grossOf(sheet) {
  const rows = Array.isArray(sheet && sheet.data) ? sheet.data : [];
  for (const row of rows) {
    if (/^total gross gst revenue/i.test(String((row && row[0]) || "").trim())) {
      const v = Number(row[2]);
      return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
    }
  }
  return null;
}

/** Every month the workbook carries, oldest first: [{ month, gst_cr }]. */
function parseWorkbook(buf) {
  const sheets = XLSX.parse(buf);
  const out = [];
  for (const sheet of sheets) {
    const month = monthOfSheet(sheet && sheet.name);
    if (!month) continue;
    const gst = grossOf(sheet);
    if (!gst) continue;
    out.push({ month, gst_cr: gst });
  }
  out.sort((a, b) => a.month.localeCompare(b.month));
  return out.filter((row, i) => i === 0 || row.month !== out[i - 1].month);
}

/** The day a month's figure is published: the first of the next month. */
function publishedAt(month) {
  const [y, m] = String(month).split("-").map(Number);
  if (!y || !m) return null;
  const d = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1));
  return d.toISOString().slice(0, 10);
}

function json(body) {
  return { statusCode: 200, headers: cacheHeaders(CORS, body && body.status), body: JSON.stringify(body) };
}

exports.handler = async () => {
  const override = process.env.REPO_TAX_OVERRIDE ? (() => {
    try { return JSON.parse(process.env.REPO_TAX_OVERRIDE); }
    catch (_) { return null; }
  })() : null;

  if (override) {
    return json({
      fetched_at: new Date().toISOString(),
      source:     "manual override (REPO_TAX_OVERRIDE env var)",
      status:     "ok",
      manual:     true,
      ...override,
    });
  }

  const fetched_at = new Date().toISOString();
  const started = Date.now();
  let series = null;
  let lastError = null;
  let httpStatus = null;
  let attemptsUsed = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    attemptsUsed = attempt;
    try {
      const res = await get(SOURCE_URL, attempt === 1
        ? { accept: false, timeoutMs: 25000 }
        : { timeoutMs: 25000, headers: BROWSER_HEADERS });
      const buf = Buffer.from(await res.arrayBuffer());
      const parsed = parseWorkbook(buf);
      if (!parsed.length) throw new Error("no monthly sheets with a gross total in the GSTN workbook");
      series = parsed;
      break;
    } catch (error) {
      lastError = error;
      httpStatus = httpStatusOf(error);
      if (attempt === 1) {
        await sleep(BLOCKED_RETRY_MS);
        continue;
      }
    }
  }
  if (!series) {
    // No figure at all: the snapshot keeps its last good copy rather than
    // letting an old number pass as this month's reading.
    const errorText = String((lastError && lastError.message) || lastError);
    const blocked = Number.isFinite(httpStatus) || /fetch failed|timed? ?out|network|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(errorText);
    const waitedMs = Date.now() - started;
    const waited = formatWaited(waitedMs);
    const tries = `${attemptsUsed} attempt${attemptsUsed === 1 ? "" : "s"}`;
    return json({
      fetched_at,
      status:     "unavailable",
      month:      null,
      gst_cr:     null,
      customs_cr: null,
      excise_cr:  null,
      source:     SOURCE_NAME,
      source_url: SOURCE_URL,
      blocked,
      http_status: httpStatus,
      waited_ms:  waitedMs,
      error:      `the GSTN workbook could not be read: ${errorText} (${blocked ? "source blocked, " : ""}${tries}, waited ${waited})`,
      note:       "GST receipts are monthly. No figure this run; the last good copy stands and says when it was taken.",
    });
  }

  const newest = series[series.length - 1];
  // The PDF-only month wins while it is newer than the workbook.
  const useManual = !!MANUAL.month && MANUAL.month > newest.month;
  const point = useManual
    ? { month: MANUAL.month, gst_cr: MANUAL.gst_cr, published_at: MANUAL.published_at }
    : { month: newest.month, gst_cr: newest.gst_cr, published_at: publishedAt(newest.month) };

  return json({
    fetched_at,
    status:        "ok",
    month:         point.month,
    gst_cr:        point.gst_cr,
    customs_cr:    null,
    excise_cr:     null,
    published_at:  point.published_at,
    manual:        useManual,
    ...(useManual
      ? { manual_source: MANUAL.source, manual_source_url: MANUAL.source_url }
      : {}),
    automated_through: newest.month,
    source:        SOURCE_NAME,
    source_url:    SOURCE_URL,
    series:        series.slice(-13),
    note:          useManual
      ? `Gross GST for ${point.month} is a manual entry from GSTN's PDF release: the workbook still ends at ${newest.month}. It is not part of the automated series.`
      : `Gross GST in INR crores, monthly, from GSTN's workbook (${series.length} month${series.length === 1 ? "" : "s"} available).`,
  });
};

exports.MANUAL = MANUAL;
exports.SOURCE_URL = SOURCE_URL;
