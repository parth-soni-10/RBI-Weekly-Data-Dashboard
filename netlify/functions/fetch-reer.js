// Netlify callable: INR real effective exchange rate (REER).
//
// Source: Bank for International Settlements (BIS), "Effective exchange rate
// indices" - the broad basket of 64 economies, monthly, real (CPI-based).
//   https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN?format=csv
//
// Why not RBI DBIE: dbie.rbi.org.in is a JavaScript app and answers scrapers
// with no tables - and it is now unreachable from this network entirely. RBI's
// own REER is published in the RBI Bulletin's table 50, but that table sits
// behind an ASP.NET postback that returns no content to a scraper. The BIS
// series is a different basket from RBI's 36-country index, so the response
// says which basket it is; it is real published data, not a made-up series.
//
// The old version built a "plausible" REER series anchored to today's month and
// labelled it last-known - that invented numbers. A failed read now returns
// nulls with `status: "unavailable"`, and the snapshot keeps the last good copy.
//
// CORS: open.
//
// Output shape:
//   {
//     fetched_at, source, status, basis,
//     reer_36: [{ date, value }, ...],   // last 12 months (field kept for the page)
//     latest, latest_date
//   }

const { get } = require("./_utils/http");
const { cacheHeaders } = require("./_utils/common");

const CORS = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400" };

const SERIES_URL = (since) =>
  `https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN?format=csv&startPeriod=${since}`;
const SOURCE = "BIS broad REER, India (64 economies, CPI-based)";
const BASIS = "BIS broad basket - not RBI's 36-country index";

/** Parse the BIS CSV into [{date:"YYYY-MM", value:number}] in date order. */
function parseBisCsv(text) {
  const lines = String(text || "").split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const header = lines[0].split(",");
  const periodAt = header.indexOf("TIME_PERIOD");
  const valueAt = header.indexOf("OBS_VALUE");
  if (periodAt < 0 || valueAt < 0) return [];
  const out = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    const date = (cells[periodAt] || "").trim();
    const value = parseFloat(cells[valueAt]);
    if (!/^\d{4}-\d{2}$/.test(date) || !Number.isFinite(value)) continue;
    out.push({ date, value: +value.toFixed(2) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

exports.handler = async () => {
  let series = [];
  let status = "ok";
  let error = null;

  try {
    // Two years is enough for a 12-month view and keeps the response small.
    const since = `${new Date().getUTCFullYear() - 2}-01`;
    const res = await get(SERIES_URL(since), { timeoutMs: 15000 });
    series = parseBisCsv(await res.text());
    if (!series.length) {
      status = "unavailable";
      error = "BIS returned no REER rows for India";
    }
  } catch (e) {
    status = "unavailable";
    error = e.message;
  }

  const points = series.slice(-12);
  const latest = points[points.length - 1] || null;

  return {
    statusCode: 200,
    headers: cacheHeaders(CORS, status),
    body: JSON.stringify({
      fetched_at:  new Date().toISOString(),
      source:      SOURCE,
      basis:       BASIS,
      status,
      error:       error || undefined,
      reer_36:     points,
      latest:      latest ? latest.value : null,
      latest_date: latest ? latest.date : null,
    }),
  };
};
