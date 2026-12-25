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
// For months the stats.bis.org API worked, then on 21 December 2026 it started
// answering HTTP 503 ("Application is not available") for every path, and the
// weekly run kept the last good copy (2026-11) as stale. The BIS data portal
// still publishes the same WS_EER series as one bulk zip:
//   https://data.bis.org/static/bulk/WS_EER_csv_col.zip
// That file holds one row per series with a column per month. The handler asks
// the small API first, and when it fails it reads the India row (M, R, B, IN)
// from the bulk file. Both are the same published numbers, so the fallback is
// a second door to the same source, not a different estimate.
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

const BULK_URL = "https://data.bis.org/static/bulk/WS_EER_csv_col.zip";
const SERIES_URL = (since) =>
  `https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN?format=csv&startPeriod=${since}`;
const SOURCE = "BIS broad REER, India (64 economies, CPI-based)";
const BASIS = "BIS broad basket - not RBI's 36-country index";

/** Split one CSV line, honouring double-quoted fields. */
function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Parse the BIS API CSV into [{date:"YYYY-MM", value:number}] in date order. */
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

/**
 * Parse the BIS bulk wide CSV (one row per series, one column per month) and
 * return the monthly real broad India row (FREQ=M, EER_TYPE=R, EER_BASKET=B,
 * REF_AREA=IN) as [{date, value}].
 */
function parseBisBulkCsv(text) {
  const lines = String(text || "").split(/\r?\n/);
  if (lines.length < 2) return [];
  const header = splitCsvLine(lines[0]);
  const periods = [];
  for (let i = 0; i < header.length; i++) {
    const h = (header[i] || "").trim();
    if (/^\d{4}-\d{2}$/.test(h)) periods.push([i, h]);
  }
  if (!periods.length) return [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] !== "M") continue;
    const cells = splitCsvLine(line);
    if (cells[0] !== "M" || cells[2] !== "R" || cells[4] !== "B" || cells[6] !== "IN") continue;
    const out = [];
    for (const [idx, date] of periods) {
      const raw = cells[idx];
      if (raw == null || raw === "") continue;
      const value = parseFloat(raw);
      if (!Number.isFinite(value)) continue;
      out.push({ date, value: +value.toFixed(2) });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }
  return [];
}

/**
 * Pull the first .csv entry out of a zip buffer. The BIS bulk file is a zip
 * with one CSV in it; this reads the central directory and inflates that one
 * entry (stored or deflated) with the built-in DecompressionStream, so the
 * deployed function needs no zlib module.
 */
async function unzipEntryText(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return Buffer.from(await new Response(stream).arrayBuffer()).toString("utf8");
}

async function firstCsvFromZip(buf) {
  const minEocd = 22;
  let eocd = -1;
  for (let i = buf.length - minEocd; i >= Math.max(0, buf.length - minEocd - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("BIS bulk file is not a zip (no end record)");
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error("BIS bulk zip has a bad central entry");
    const method = buf.readUInt16LE(at + 10);
    const compSize = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const localAt = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;
    if (!/\.csv$/i.test(name)) continue;
    if (buf.readUInt32LE(localAt) !== 0x04034b50) throw new Error("BIS bulk zip has a bad local header");
    const lNameLen = buf.readUInt16LE(localAt + 26);
    const lExtraLen = buf.readUInt16LE(localAt + 28);
    const start = localAt + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(start, start + compSize);
    if (method === 0) return data.toString("utf8");
    if (method === 8) return await unzipEntryText(data);
    throw new Error(`BIS bulk zip uses unsupported compression ${method}`);
  }
  throw new Error("BIS bulk zip holds no CSV file");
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

  // The stats API is down (HTTP 503 since 21 Dec 2026): read the same series
  // from the BIS data portal's bulk zip instead.
  if (!series.length) {
    try {
      const res = await get(BULK_URL, { timeoutMs: 30000 });
      const buf = Buffer.from(await res.arrayBuffer());
      series = parseBisBulkCsv(await firstCsvFromZip(buf));
      if (series.length) {
        status = "ok";
        error = null;
      } else if (status === "ok") {
        status = "unavailable";
        error = "BIS returned no REER rows for India";
      }
    } catch (e) {
      status = "unavailable";
      error = error ? `${error}; bulk fallback: ${e.message}` : e.message;
    }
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

exports.parseBisCsv = parseBisCsv;
exports.parseBisBulkCsv = parseBisBulkCsv;
exports.firstCsvFromZip = firstCsvFromZip;
