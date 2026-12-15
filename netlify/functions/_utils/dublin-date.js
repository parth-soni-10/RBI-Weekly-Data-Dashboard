// netlify/functions/_utils/dublin-date.js - the site's one calendar-day rule.
//
// The site is run from Dublin, so a date the site writes for "today" is the
// Dublin calendar day, not the UTC day. Ireland is UTC+0 in winter and UTC+1
// from the last Sunday in March to the last Sunday in October; `Intl` applies
// that rule, including both clock changes, so no date library is needed.
//
// This module has no Node imports: it is required by the sitemap builder, the
// weekly refresh (which Pages compiles as a Function) and the scrapers, and it
// must stay usable in all of them. scripts/lib/sitemap-dates.js re-exports these
// names, so existing callers keep one import path. It lives in _utils/ so a
// deployed function never reaches into scripts/ for it (item 408).
const DUBLIN_TZ = "Europe/Dublin";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const dublinDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: DUBLIN_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Dublin calendar day of an instant, as YYYY-MM-DD. */
function dublinDate(date) {
  const part = (type) => dublinDay.formatToParts(date).find((piece) => piece.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** True for a real calendar date in the one format the site writes here. */
function isIsoDate(value) {
  const text = String(value == null ? "" : value);
  if (!ISO_DATE.test(text)) return false;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * The Dublin calendar day of a timestamp ("2026-12-11T15:35:48Z" ->
 * "2026-12-11"), or null. A timestamp without a zone is read as UTC, so the
 * answer never depends on the machine's own time zone. A plain YYYY-MM-DD is
 * already a calendar day and is returned unchanged. A Date is an instant.
 */
function datePart(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : dublinDate(value);
  }
  const text = String(value == null ? "" : value).trim();
  if (ISO_DATE.test(text)) return isIsoDate(text) ? text : null;
  const match = text.match(
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}${match[3] || "Z"}`);
  return Number.isNaN(date.getTime()) ? null : dublinDate(date);
}

module.exports = { DUBLIN_TZ, ISO_DATE, dublinDate, isIsoDate, datePart };
