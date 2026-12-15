// Public JSON API - returns an array of the last N RBI weekly records,
// just enough to chart forex reserves / gold / rupee trendlines.
// Defaults to 8 weeks, overridable via ?weeks=N (capped at MAX_WEEKS).
//
// GET /data/forex-weekly.json[?weeks=8]  →  { records: [...], weeks: 8, fetched_at }
//
// Served from the committed weekly snapshot (public/rbi-data.json) rather than
// scraped on request: the old version ran N sequential RBI scrapes here, which
// on Cloudflare (no implicit CDN cache in front of a Worker) meant a cold
// request spent a minute or more fetching weeks it could read from the file.
// The snapshot is refreshed every Friday by the pipeline and shipped by the
// deploy, so this is both faster and no staler.

const { setAssets, readRbiData, datedRecords } = require("./_data/committed");

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
  "Cache-Control":                 "public, max-age=1800", // 30 min
  "Content-Type":                  "application/json",
};

// Never cache failure responses - an empty or unavailable snapshot should not
// keep serving an error for 30 minutes once it is back.
const ERR_HEADERS = { ...CORS, "Cache-Control": "no-store" };

exports.setAssets = setAssets;

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS, body: "" };
  }

  // Read per request, after functions/_router.js copies this request's env
  // bindings onto process.env: a module-load constant would freeze the first
  // value and a changed MAX_WEEKS would never take effect.
  const maxWeeks = parseInt(process.env.MAX_WEEKS || "8", 10) || 8;
  const qs = event.queryStringParameters || {};
  const n  = Math.min(maxWeeks, Math.max(1, parseInt(qs.weeks ?? "8") || 8));

  try {
    const data = await readRbiData(event.rawUrl);
    const records = datedRecords(data).slice(-n).map(r => ({ iso: r.date, ...r }));
    if (!records.length) {
      return {
        statusCode: 503,
        headers: ERR_HEADERS,
        body: JSON.stringify({
          fetched_at:          new Date().toISOString(),
          snapshot_updated_at: data.data_updated_at || data.fetched_at || null,
          source:              "RBI Weekly Statistical Supplement",
          weeks:               n,
          status:              "no_recent_data",
          records:             [],
          error:               "the committed RBI snapshot has no dated records - the weekly refresh has not produced one yet",
        }),
      };
    }
    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({
        fetched_at:          new Date().toISOString(),
        snapshot_updated_at: data.data_updated_at || data.fetched_at || null,
        source:              "RBI Weekly Statistical Supplement",
        weeks:               n,
        status:              "ok",
        records,
      }),
    };
  } catch (err) {
    return {
      statusCode: 503,
      headers: ERR_HEADERS,
      body: JSON.stringify({
        fetched_at: new Date().toISOString(),
        source:     "RBI Weekly Statistical Supplement",
        weeks:      n,
        status:     "unavailable",
        records:    [],
        error:      `the committed RBI snapshot is unavailable - ${(err && err.message) || err}`,
      }),
    };
  }
};
