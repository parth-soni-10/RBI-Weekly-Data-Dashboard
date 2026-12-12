// scripts/verify-live.js - the two guards that make a broken data path loud.
//
// Run by the weekly workflow AFTER it commits, so a partial run still ships
// whatever did change while the job reports red. Both questions a silent
// breakage leaves open are asked here:
//
//   1. Freshness, measured on the PUBLICATION Friday. RBI prints each week's
//      supplement seven days after the week it describes, so the newest as-on
//      date is always 7-13 days old between publications. Measuring the as-on
//      date against a 9-day limit therefore went red every week for a healthy
//      pipeline - a false alarm is as bad as no alarm. What matters is when the
//      newest week was published: a Friday run should be 1 day after one, and
//      8 days means a publication has been missed.
//
//   2. The live site. The dashboard reads only committed files now, so the
//      question is whether the deploy carries the commit this run just made:
//      the deployed /rbi-data.json must hold the newest committed week. The
//      same check confirms the deployed page and script carry no
//      /.netlify/functions call, because a page that depends on a function
//      path is exactly the rot this pipeline was rebuilt to remove.
//
// Both checks run and the exit status is non-zero if either fails, so one red
// run tells the whole story. No dependencies - global fetch (Node 18+).

const fs = require("fs");
const path = require("path");
const { taxAgeWarning, debtFallbackWarning } = require("./snapshot-macro.js");

// Days after the newest week's PUBLICATION Friday. A healthy pipeline is 0-7
// days past the newest publication whatever day the guard runs (the weekly job
// also runs on every push); past 8 a publication has definitely been missed.
// The one-day allowance stops a Friday-morning push - hours before that day's
// WSS - from reporting a healthy pipeline as broken. See the header for why
// this is measured on the publication date, not the as-on date.
const MAX_AGE_DAYS = 8;
const SITE = process.env.LIVE_SITE_URL || "https://rbiweeklydashboard.pages.dev";
const DATA_FILE = path.join(__dirname, "..", "public", "rbi-data.json");
const MACRO_FILE = path.join(__dirname, "..", "public", "macro-snapshot.json");
// A fresh push is deployed a minute or two after it lands, so a first answer
// that looks broken is retried once before it fails the run - otherwise the
// guard would report the previous deployment's code whenever it ships a fix.
const RETRY_DELAY_MS = 60 * 1000;

const isoDay = d => d.toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The newest dated record in the committed file. */
function newestWeek(doc) {
  const records = (doc && Array.isArray(doc.records) ? doc.records : [])
    .filter(r => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")))
    .sort((a, b) => a.date.localeCompare(b.date));
  return records.length ? records[records.length - 1].date : null;
}

/** Whole days between an ISO day and now (UTC-anchored, DST-free). */
function ageDays(isoDate, now = new Date()) {
  const then = new Date(`${isoDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(then)) return NaN;
  return Math.floor((now.getTime() - then) / 86400000);
}

/** The Friday RBI publishes a week's supplement: seven days after the as-on date. */
function publicationOf(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return isoDay(d);
}

/** What the live check is allowed to answer. */
function judgeLive(status, body) {
  if (body && body.record) {
    return {
      ok: true,
      message: `edge returned the week as on ${body.record.date}` + (body.via ? ` (via ${body.via})` : ""),
    };
  }
  if (body && body.done === true) return { ok: true, message: "nothing newer published yet" };
  // RBI simply being late with this week's supplement is a quiet Friday, not a
  // broken path - the committed snapshot is still the current data.
  if (body && body.errorCode === "not_published") return { ok: true, message: "RBI has not published this week yet" };
  const code = body && body.errorCode;
  if (code) {
    const detail = [body.error, body.hint].filter(Boolean).join(" - ");
    return { ok: false, message: `live check answered ${code}${detail ? `: ${detail}` : ""}` };
  }
  return { ok: false, message: `live check answered HTTP ${status} with no usable body` };
}

function checkFreshness() {
  const doc = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  const newest = newestWeek(doc);
  if (!newest) return { ok: false, newest: null, message: "rbi-data.json has no dated records at all" };
  const published = publicationOf(newest);
  const age = ageDays(published);
  return {
    ok: age <= MAX_AGE_DAYS,
    newest,
    published,
    message: `newest committed week ${newest} was published ${published}, ${age} day${age === 1 ? "" : "s"} ago (limit ${MAX_AGE_DAYS}; a missed publication is ${MAX_AGE_DAYS + 1})`,
  };
}

async function getText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

/** The deployed site must serve the newest committed week from a static file. */
async function checkDeployedData(newest) {
  const url = `${SITE}/rbi-data.json?cb=${Date.now()}`;
  try {
    const res = await getText(url);
    if (!res.ok) return { ok: false, url, message: `deployed rbi-data.json answered HTTP ${res.status}` };
    let body = null;
    try { body = JSON.parse(res.text); } catch (_) { return { ok: false, url, message: "deployed rbi-data.json is not JSON" }; }
    const live = newestWeek(body);
    if (!live) return { ok: false, url, message: "deployed rbi-data.json holds no dated week" };
    if (live !== newest) return { ok: false, url, message: `deployed snapshot is ${live}, committed is ${newest} - the deploy has not shipped this commit` };
    return { ok: true, url, message: `deployed snapshot holds the newest week, ${live}` };
  } catch (e) {
    return { ok: false, url, message: `could not reach ${url} (${e.message})` };
  }
}

/** No page or script on the live site may call a /.netlify/functions path. */
async function checkNoFunctionCalls() {
  const bad = [];
  for (const p of ["/", "/app.js"]) {
    const url = `${SITE}${p}?cb=${Date.now()}`;
    try {
      const res = await getText(url);
      if (!res.ok) continue; // a missing optional file is not this check's business
      if (res.text.includes(".netlify/functions")) bad.push(p);
    } catch (_) { /* unreachable is reported by the deployed-data check */ }
  }
  return bad.length
    ? { ok: false, message: `${bad.join(" and ")} still call .netlify/functions` }
    : { ok: true, message: "no /.netlify/functions call in the live page or app script" };
}

/**
 * GST receipts are monthly and one point may be a manual entry, so a stale
 * month never trips the weekly freshness guard. It gets its own warning: a
 * `::warning::` annotation on the run, never a red job - the figure shown is
 * still the newest published one, and only the publisher's calendar moved.
 */
function checkGstAge(now = new Date()) {
  let sources = null;
  try {
    sources = JSON.parse(fs.readFileSync(MACRO_FILE, "utf8")).sources;
  } catch (_) {
    return { ok: true, warning: null, message: "macro-snapshot.json is not readable, GST age not checked" };
  }
  const warning = taxAgeWarning(sources, now);
  const payload = (sources && sources.tax && sources.tax.payload) || {};
  return {
    ok: true,
    warning,
    message: warning
      ? warning
      : `newest GST point ${payload.month || "-"}${payload.manual ? " (manual entry)" : ""} is inside the ${45}-day window`,
  };
}

/**
 * The World Bank debt tile can stand on its saved fallback while the API is
 * unreachable, and `sourceProblems()` already fails the run when such a
 * payload is about to be committed. This adds the audible part: when the
 * fallback has been standing past the 45-day window, the run carries a
 * `::warning::` annotation instead of passing quietly.
 */
function checkDebtFallback(now = new Date()) {
  let sources = null;
  try {
    sources = JSON.parse(fs.readFileSync(MACRO_FILE, "utf8")).sources;
  } catch (_) {
    return { warning: null, message: "macro-snapshot.json is not readable, debt fallback not checked" };
  }
  const warning = debtFallbackWarning(sources, now);
  const entry = (sources && sources.debt) || {};
  const payload = entry.payload || {};
  return {
    warning,
    message: entry.status === "fallback"
      ? `saved fallback of ${payload.fallback_saved_at || "an unknown date"} is inside the 45-day window`
      : "live QEDS payload, no fallback in use",
  };
}

async function main() {
  const fresh = checkFreshness();
  console.log(`${fresh.ok ? "✓" : "✗"} freshness: ${fresh.message}`);

  const gst = checkGstAge();
  if (gst.warning) console.log(`::warning::${gst.warning}`);
  else console.log(`✓ GST receipts: ${gst.message}`);

  const debt = checkDebtFallback();
  if (debt.warning) console.log(`::warning::${debt.warning}`);
  else console.log(`✓ World Bank debt: ${debt.message}`);

  let live = { ok: false, url: "-", message: "skipped - no committed week to anchor on" };
  if (fresh.newest) {
    live = await checkDeployedData(fresh.newest);
    if (!live.ok) {
      console.log(`… deployed data check failed once (${live.message}); retrying after ${RETRY_DELAY_MS / 1000}s in case this run's deploy is still landing`);
      await sleep(RETRY_DELAY_MS);
      live = await checkDeployedData(fresh.newest);
    }
  }
  console.log(`${live.ok ? "✓" : "✗"} deployed data (${live.url}): ${live.message}`);

  const statics = await checkNoFunctionCalls();
  console.log(`${statics.ok ? "✓" : "✗"} committed-only: ${statics.message}`);

  if (!fresh.ok || !live.ok || !statics.ok) {
    console.error("::error::the data path is broken - see the two checks above");
    // exitCode, not process.exit(): tearing the process down with fetch's
    // sockets still open aborts libuv on Windows (exit 127, no clean step
    // annotation), and this has to be a legible red run on any runner.
    process.exitCode = 1;
    return;
  }
  console.log("✓ data path healthy");
}

module.exports = { MAX_AGE_DAYS, newestWeek, ageDays, publicationOf, judgeLive, checkDeployedData, checkNoFunctionCalls, checkGstAge, checkDebtFallback };

if (require.main === module) {
  main().catch(e => {
    console.error(`::error::${e.message}`);
    process.exitCode = 1;
  });
}
