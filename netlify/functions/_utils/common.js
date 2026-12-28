// netlify/functions/_utils/common.js - the rules that must not drift.
//
// Three things used to be written out in several files: RBI's "+7 days"
// publication rule, the Yahoo Finance chart address, and the number and date
// formats. A copy that drifts becomes a wrong date or a wrong figure, and
// nothing fails. Each rule now lives here once and every script calls it.
//
// `public/app.js` keeps its own copy of the formats on purpose: it runs in the
// browser and cannot require a server module. That copy is the one exception.

const { CACHEABLE_STATUSES } = require("./status.js");

// One base for every JSON handler's open-CORS headers. The endpoint's own
// Cache-Control (and the data-* endpoints' OPTIONS method list) extend it,
// instead of every scraper writing the same JSON shape out again.
const JSON_CORS_BASE = Object.freeze({
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
});
function corsHeaders(cacheControl = null, { methods = false } = {}) {
  const headers = { ...JSON_CORS_BASE };
  if (methods) headers["Access-Control-Allow-Methods"] = "GET,OPTIONS";
  if (cacheControl) headers["Cache-Control"] = cacheControl;
  return headers;
}

const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart/";
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-11-13" → that day at 00:00 UTC. Throws on anything but an ISO day. */
function utcDay(isoDate) {
  const text = String(isoDate == null ? "" : isoDate);
  if (!ISO_DAY.test(text)) throw new Error(`invalid date: ${text} - expected YYYY-MM-DD`);
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) throw new Error(`invalid date: ${text}`);
  return date;
}

/** RBI publishes each WSS the Friday AFTER the week it describes. */
function publicationOf(isoDate) {
  const date = utcDay(isoDate);
  date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
}

/**
 * One Yahoo Finance daily chart address. A window in days (`range`) reads the
 * closes a scraper needs today; `from`/`to` in milliseconds reads a window
 * around one past date. `from`/`to` win when both are given.
 */
function yahooChartUrl(symbol, { range = null, interval = "1d", from = null, to = null } = {}) {
  const head = `${YAHOO_CHART}${encodeURIComponent(symbol)}`;
  if (from != null && to != null) {
    return `${head}?period1=${Math.floor(Number(from) / 1000)}&period2=${Math.floor(Number(to) / 1000)}&interval=${interval}`;
  }
  return `${head}?interval=${interval}${range ? `&range=${range}` : ""}`;
}

/**
 * One number format: grouped, fixed decimals, and a dash for a missing value.
 * The default is the dashboard's own `en-IN` rupees; the dated pages pass
 * `en-US` because they quote US$ million, as RBI does.
 */
function formatNumber(value, decimals = 0, { locale = "en-IN", empty = "-" } = {}) {
  if (value == null || !Number.isFinite(Number(value))) return empty;
  return Number(value).toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** "2026-11-13" → "13 November 2026" (UTC, so no local-time drift). */
function formatDay(isoDate, { month = "long", locale = "en-GB" } = {}) {
  return utcDay(isoDate).toLocaleDateString(locale, {
    day: "numeric",
    month,
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * The HTTP headers for one payload: only a payload whose own `status` is a real
 * reading ("ok" or "partial") may be cached at the edge. Every other status -
 * unavailable, stopped, "static fallback", error - is a failure answer and is
 * sent with `Cache-Control: no-store`, so one failed read cannot sit in the
 * colo cache for the handler's max-age (item 406).
 */
function cacheHeaders(base, status) {
  return CACHEABLE_STATUSES.includes(status) ? base : { ...base, "Cache-Control": "no-store" };
}

module.exports = { publicationOf, yahooChartUrl, formatNumber, formatDay, cacheHeaders, corsHeaders, CACHEABLE_STATUSES };
