// scripts/check/verify-live.js - the two guards that make a broken data path loud.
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
//   3. The deployed live check itself. The workflow comment says an edge that
//      answers `not_published` is a quiet Friday and an edge that answers
//      `source_unreachable` is a broken path. That rule is judgeLive(), and
//      this run now calls it on the deployed function: before, the comment
//      described a rule no code ran.
//
// Every check runs and the exit status is non-zero if any fails, so one red
// run tells the whole story. No dependencies - global fetch (Node 18+).

const fs = require("fs");
const path = require("path");
const { FALLBACK_MAX_DAYS, savedAgeDays, staleValueWarning } = require("../snapshot/snapshot-macro.js");
const { publicationOf } = require("../../netlify/functions/_utils/common.js");

// Days after the newest week's PUBLICATION Friday. A healthy pipeline is 0-7
// days past the newest publication whatever day the guard runs (the weekly job
// also runs on every push); past 8 a publication has definitely been missed.
// The one-day allowance stops a Friday-morning push - hours before that day's
// WSS - from reporting a healthy pipeline as broken. See the header for why
// this is measured on the publication date, not the as-on date.
const MAX_AGE_DAYS = 8;
const SITE = process.env.LIVE_SITE_URL || "https://rbiweeklydashboard.pages.dev";
const DATA_FILE = path.join(__dirname, "..", "..", "public", "rbi-data.json");
const MACRO_FILE = path.join(__dirname, "..", "..", "public", "macro-snapshot.json");
// A fresh push is deployed a minute or two after it lands, so a first answer
// that looks broken is retried once before it fails the run - otherwise the
// guard would report the previous deployment's code whenever it ships a fix.
const RETRY_DELAY_MS = 60 * 1000;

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

/**
 * The deployed live check, asked about the week after the newest committed one.
 * RBI being late is a quiet Friday (`not_published` is a pass); an edge that
 * can reach neither the file nor the HTML view is a broken path, and that is
 * what `judgeLive()` decides.
 */
async function checkLiveWeek(newest) {
  const url = `${SITE}/.netlify/functions/fetch-data?after=${encodeURIComponent(newest)}&weekOffset=0&cb=${Date.now()}`;
  try {
    const res = await getText(url);
    let body = null;
    try { body = JSON.parse(res.text); } catch (_) { body = null; }
    const judged = judgeLive(res.status, body);
    return { ok: judged.ok, url, message: judged.message };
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
 * The six guarded sources, each with the date its own value carries. One rule
 * turns that date into a warning for every one of them (`savedAgeDays` and
 * `FALLBACK_MAX_DAYS` through `staleValueWarning`); the table only says where
 * a source keeps its date and how its value is described, so the window is
 * never copied per source. A source with `applies` only warns in one state:
 * the debt tile warns only while it stands on a saved fallback, and the GST
 * tile only with a dated figure.
 */
const newestPhrase = (noun) => (payload, saved, age) => `the newest ${noun} is ${saved} (${age})`;

const STALE_SOURCES = [
  {
    id: "fii",
    name: "FPI flows",
    saved: (p) => p.as_of_date,
    what: newestPhrase("NSDL reading"),
    advice: "Read the latest NSDL flows table.",
  },
  {
    id: "fxintv",
    name: "RBI forward book",
    saved: (p) => p.as_of,
    what: newestPhrase("Bulletin month"),
    advice: "Read the latest RBI Bulletin Table 4A.",
  },
  {
    id: "gsec",
    name: "10-year G-Sec",
    saved: (p) => p.gsec_10y_date || ((p.yield_series || []).slice(-1)[0] || {}).date,
    what: newestPhrase("FBIL yield point"),
    advice: "Read the latest RBI Current Statistics page.",
  },
  {
    id: "tax",
    name: "GST receipts",
    applies: (p) => p.gst_cr != null && !!p.month,
    saved: (p) => p.published_at || p.month,
    what: (p, saved, age, days) => `the newest point is ${p.month} (${p.manual ? "manual entry" : "GSTN workbook"}), ` +
      (Number.isFinite(days) ? `published ${days} days ago` : "of unknown age"),
    advice: "Read the latest GSTN release or add the month by hand (see CLAUDE.md).",
  },
  {
    id: "reer",
    name: "Rupee REER",
    saved: (p) => p.latest_date,
    what: newestPhrase("BIS reading"),
    advice: "Read the latest BIS WS_EER release.",
  },
  {
    id: "debt",
    name: "World Bank debt",
    applies: (payload, entry) => entry.status === "fallback" || payload.status === "static fallback" || payload.fallback === true,
    saved: (p) => p.fallback_saved_at || p.worldbank_lastupdated,
    what: (p, saved, age) => `the tile is showing the saved fallback of ${saved} (${age})`,
    advice: "The live QEDS call has not answered since.",
  },
];

/** The warning for one source, or null when its value is inside the window. */
function staleSourceWarning(source, entry, now = new Date()) {
  const payload = entry && entry.payload;
  if (!payload) return null;
  if (source.applies && !source.applies(payload, entry)) return null;
  const saved = source.saved(payload);
  const days = savedAgeDays(saved, now);
  const age = Number.isFinite(days) ? `${days} days old` : "of unknown age";
  return staleValueWarning(source.name, source.what(payload, saved || "an unknown date", age, days), source.advice, days);
}

/**
 * One warning per guarded source whose value is past the window, so a number
 * two months old cannot sit on the page looking current. These are warnings,
 * never failures: the figure shown is still the newest published one, and only
 * the publisher's calendar moved.
 */
function staleValueWarnings(sources, now = new Date()) {
  const warnings = [];
  for (const source of STALE_SOURCES) {
    const warning = staleSourceWarning(source, sources && sources[source.id], now);
    if (warning) warnings.push(warning);
  }
  return {
    warnings,
    message: warnings.length
      ? `${warnings.length} of ${STALE_SOURCES.length} guarded sources are past the ${FALLBACK_MAX_DAYS}-day window`
      : `all ${STALE_SOURCES.length} guarded sources are inside the ${FALLBACK_MAX_DAYS}-day window`,
  };
}

/**
 * Read the committed snapshot and age every guarded source in it. A check that
 * cannot read its input has not passed: it says so and fails the run, because
 * a tick printed over a check that did not run is worse than a red run.
 */
function checkStaleValues(now = new Date(), file = MACRO_FILE) {
  let doc = null;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return {
      ok: false,
      warnings: [],
      message: `macro-snapshot.json could not be read (${(error && error.message) || error}) - value ages were not checked`,
    };
  }
  if (!doc || !doc.sources) {
    return { ok: false, warnings: [], message: "macro-snapshot.json holds no sources - value ages were not checked" };
  }
  return { ok: true, ...staleValueWarnings(doc.sources, now) };
}

async function main() {
  const fresh = checkFreshness();
  console.log(`${fresh.ok ? "✓" : "✗"} freshness: ${fresh.message}`);

  const stale = checkStaleValues();
  if (!stale.ok) {
    console.log(`✗ value ages: ${stale.message}`);
  } else if (stale.warnings.length) {
    for (const warning of stale.warnings) console.log(`::warning::${warning}`);
  } else console.log(`✓ value ages: ${stale.message}`);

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

  let week = { ok: false, url: "-", message: "skipped - no committed week to anchor on" };
  if (fresh.newest) {
    week = await checkLiveWeek(fresh.newest);
    console.log(`${week.ok ? "✓" : "✗"} live week check (${week.url}): ${week.message}`);
  }

  const statics = await checkNoFunctionCalls();
  console.log(`${statics.ok ? "✓" : "✗"} committed-only: ${statics.message}`);

  if (!fresh.ok || !stale.ok || !live.ok || !week.ok || !statics.ok) {
    console.error("::error::the data path is broken - see the checks above");
    // exitCode, not process.exit(): tearing the process down with fetch's
    // sockets still open aborts libuv on Windows (exit 127, no clean step
    // annotation), and this has to be a legible red run on any runner.
    process.exitCode = 1;
    return;
  }
  console.log("✓ data path healthy");
}

module.exports = { MAX_AGE_DAYS, newestWeek, ageDays, publicationOf, judgeLive, checkLiveWeek, checkDeployedData, checkNoFunctionCalls, checkStaleValues, staleValueWarnings, staleSourceWarning, STALE_SOURCES };

if (require.main === module) {
  main().catch(e => {
    console.error(`::error::${e.message}`);
    process.exitCode = 1;
  });
}
