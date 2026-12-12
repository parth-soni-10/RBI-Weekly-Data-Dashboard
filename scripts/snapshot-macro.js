#!/usr/bin/env node
/**
 * snapshot-macro.js - write the macro figures the dashboard shows into ONE
 * committed file (public/macro-snapshot.json).
 *
 * Why this exists: the tiles and charts below the headline (FPI flows, the
 * 10-year G-Sec yield, tax receipts, REER, the Fear & Greed meter, the World
 * Bank debt ranking, crude imports and prices, and the EM-peers overlay) used
 * to be fetched by the browser from /.netlify/functions/*. The page now reads
 * committed JSON only, so the same figures have to be produced by the build -
 * here - and committed by the weekly GitHub Action. One host serves the site,
 * one job keeps it current.
 *
 * The rules, same as every other step of the weekly plan:
 *
 *   - Fail open, per source. A source that cannot be reached on this run keeps
 *     the copy the previous run wrote, marked `stale: true` with the date that
 *     copy was fetched. The build never deletes a good figure because an
 *     upstream was down for an hour.
 *   - No source that fails can fail the deploy. The caller (refresh-data.js)
 *     commits whatever text comes back.
 *   - Every entry carries `fetched_at`, so the page can say, in plain words,
 *     when each figure was fetched.
 *   - A source that returns its curated fallback is a failure, not a number:
 *     `sourceProblems()` names it and `--check` exits 1. A source that honestly
 *     says its series stopped is recorded as `stopped` with the reason, so the
 *     page can show the last real value and its date.
 *
 * Usage:
 *   node scripts/snapshot-macro.js                 # write public/macro-snapshot.json
 *   node scripts/snapshot-macro.js --check         # report, write nothing
 *   node scripts/snapshot-macro.js --only=gsec,crude
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const OUT = "public/macro-snapshot.json";

/** Each entry: the module under netlify/functions/, and the query it needs. */
const SOURCES = [
  { id: "fii",    mod: "fetch-fii",            label: "FPI equity and debt flows (NSDL)" },
  { id: "fiih",   mod: "fetch-fii-history",    label: "FII/DII daily flow history (NSDL + NSE)" },
  { id: "fxintv", mod: "fetch-fx-intervention", label: "RBI forward book (RBI Bulletin)" },
  { id: "gsec",   mod: "fetch-gsec",           label: "10-year G-Sec yield (RBI/FBIL) and repo path" },
  { id: "tax",    mod: "fetch-tax",            label: "CBIC tax receipts (PIB)" },
  { id: "reer",   mod: "fetch-reer",           label: "Rupee REER (BIS broad basket)" },
  { id: "fng",    mod: "fetch-sentiment",      label: "Fear & Greed composite (Yahoo + NSDL)" },
  { id: "debt",   mod: "fetch-external-debt",  label: "World Bank QEDS borrower ranking" },
  { id: "crude",  mod: "fetch-crude",          label: "Crude imports and prices (PPAC + Yahoo)", query: { action: "all" } },
];

/** The look-back windows the rupee chart's EM-peers tab offers. */
const EM_RANGES = ["1mo", "3mo", "6mo", "1y"];

// One source may legitimately take a while (crude walks ~150 upstream
// requests). A cap keeps one dead host from stalling the whole weekly run.
const SOURCE_TIMEOUT_MS = 120000;
const EM_TIMEOUT_MS = 30000;

const iso = () => new Date().toISOString();

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Call a function's handler in-process, exactly as the site used to. */
async function callHandler(source, query, timeoutMs) {
  const mod = require(path.join(ROOT, "netlify", "functions", `${source.mod}.js`));
  if (!mod || typeof mod.handler !== "function") throw new Error(`${source.mod} exports no handler`);
  const res = await withTimeout(
    mod.handler({
      httpMethod: "GET",
      headers: {},
      queryStringParameters: query || {},
    }),
    timeoutMs || SOURCE_TIMEOUT_MS,
    source.mod,
  );
  const body = res && res.body;
  if (!body) throw new Error(`${source.mod} returned no body`);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch (_) {
    throw new Error(`${source.mod} returned a body that is not JSON`);
  }
  if (res.statusCode && res.statusCode >= 400) throw new Error(`${source.mod} answered HTTP ${res.statusCode}`);
  // A handler that could not reach its upstream answers with its curated
  // fallback and says so. That is still a usable figure - keep it, marked as a
  // fallback, rather than throwing away numbers the site can honestly label.
  if (payload && payload.status === "unavailable" && !payload.series && !payload.history) {
    throw new Error(`${source.mod} could not reach its source`);
  }
  return payload;
}

/**
 * Build the snapshot document from the text the repository already holds.
 *
 * `priorText` is the committed file (null on the first run). A source that
 * fails keeps the prior copy and is marked stale; a source with no prior copy
 * is recorded as an error with a null payload, which the page renders as "-"
 * rather than inventing a number.
 */
async function buildMacroSnapshot({ priorText = null, timeoutMs = SOURCE_TIMEOUT_MS, only = null, log = () => {} } = {}) {
  let prior = {};
  try {
    const parsed = JSON.parse(priorText);
    if (parsed && typeof parsed === "object") prior = parsed;
  } catch (_) { /* no prior file - first run */ }

  const priorSources = (prior && prior.sources) || {};
  const priorEm = (prior && prior.em) || {};
  const wanted = Array.isArray(only) && only.length ? SOURCES.filter(s => only.includes(s.id)) : SOURCES;

  const sources = Object.assign({}, priorSources);
  let fresh = 0;
  const failed = [];

  for (const source of wanted) {
    const now = iso();
    try {
      const payload = await callHandler(source, source.query, timeoutMs);
      // A publisher's fallback is not data: it is the same number re-shown. A
      // source that says "stopped" is different - it carries a real last value
      // and its own date, and the page says so.
      const stopped = payload && payload.status === "stopped";
      const fallback = !stopped && !!(payload && (payload.error || payload.status === "static fallback"));
      sources[source.id] = {
        label: source.label,
        status: stopped ? "stopped" : fallback ? "fallback" : "ok",
        stale: fallback,
        fetched_at: now,
        stale_reason: stopped
          ? String(payload.stopped_reason || payload.note || "this series is stopped")
          : fallback
            ? String(payload.error || "the source answered with its curated fallback")
            : null,
        payload,
      };
      if (!fallback && !stopped) fresh++;
      log(`${stopped ? "⏹" : fallback ? "⚠" : "✓"} ${source.id} (${source.label})${stopped ? " - stopped" : fallback ? " - curated fallback" : ""}`);
    } catch (error) {
      const kept = priorSources[source.id] || null;
      const reason = String((error && error.message) || error);
      sources[source.id] = kept
        ? Object.assign({}, kept, { stale: true, stale_reason: reason })
        : { label: source.label, status: "error", stale: true, fetched_at: null, stale_reason: reason, payload: null };
      failed.push(`${source.id}: ${reason}`);
      log(`⚠ ${source.id} - ${reason}${kept ? ` (keeping the copy fetched ${kept.fetched_at || "earlier"})` : " (no earlier copy)"}`);
    }
  }

  // The EM-peers overlay is one payload per look-back window. Each is small and
  // independent - same keep-the-last-good rule.
  const em = Object.assign({}, priorEm);
  for (const range of EM_RANGES) {
    if (Array.isArray(only) && only.length && !only.includes("em")) continue;
    const now = iso();
    try {
      const payload = await callHandler({ id: `em-${range}`, mod: "fetch-em-peers", label: "EM peers" }, { range, interval: "1d" }, EM_TIMEOUT_MS);
      const peers = Array.isArray(payload && payload.peers) ? payload.peers : [];
      if (!peers.length) throw new Error("no peer series returned");
      em[range] = { peers, fetched_at: now, stale: false, stale_reason: null };
    } catch (error) {
      const kept = priorEm[range] || null;
      const reason = String((error && error.message) || error);
      if (kept) {
        em[range] = Object.assign({}, kept, { stale: true, stale_reason: reason });
        failed.push(`em ${range}: ${reason} (kept)`);
      } else {
        em[range] = { peers: [], fetched_at: null, stale: true, stale_reason: reason };
        failed.push(`em ${range}: ${reason}`);
      }
      log(`⚠ em ${range} - ${reason}`);
    }
  }

  const doc = {
    fetched_at: iso(),
    generated_by: "scripts/snapshot-macro.js",
    note: "Committed by the weekly GitHub Action (refresh-data.yml). A source marked stale kept its last good copy; fetched_at says when that copy was taken.",
    sources,
    em,
  };

  const stale = Object.keys(sources).filter(k => sources[k] && sources[k].stale);
  const stopped = Object.keys(sources).filter(k => sources[k] && sources[k].status === "stopped");
  return {
    text: JSON.stringify(doc, null, 2) + "\n",
    fresh,
    failed,
    stale,
    stopped,
    detail: `${fresh}/${wanted.length} source${wanted.length === 1 ? "" : "s"} refreshed` +
      (stale.length ? ` · stale: ${stale.join(", ")}` : "") +
      (stopped.length ? ` · stopped: ${stopped.join(", ")}` : ""),
  };
}

/**
 * The sources that used to re-show a publisher fallback: NSDL, RBI DBIE,
 * Yahoo, PIB, the forward series - and the World Bank debt ranking, whose
 * curated fallback sat outside this guard until item 116, so a failed API call
 * could ship hand-picked numbers with nothing failing. These are guarded: a
 * fallback or an empty body fails `npm run snapshot:check`. The other sources
 * keep their documented fail-open behaviour and are labelled on the page.
 */
const GUARDED = ["fii", "fxintv", "gsec", "tax", "reer", "debt"];

/**
 * A saved fallback is allowed to stand while the publisher is unreachable, but
 * not forever: past 45 days the run says so out loud. Same window as the GST
 * manual point (`TAX_MAX_AGE_DAYS`), for the same reason - a figure that stopped
 * moving must not look current.
 */
const DEBT_FALLBACK_MAX_DAYS = 45;

/** Whole days since the debt fallback was captured, or NaN without a date. */
function debtFallbackAgeDays(payload, now = new Date()) {
  const anchor = payload && (payload.fallback_saved_at || payload.worldbank_lastupdated);
  if (!anchor) return NaN;
  const then = new Date(`${String(anchor).slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(then)) return NaN;
  return Math.floor((now.getTime() - then) / 86400000);
}

/** A one-line warning when the debt tile is a saved fallback past the window. */
function debtFallbackWarning(sources, now = new Date()) {
  const entry = (sources && sources.debt) || null;
  const payload = entry && entry.payload;
  if (!payload) return null;
  const isFallback = entry.status === "fallback" || payload.status === "static fallback" || payload.fallback === true;
  if (!isFallback) return null;
  const days = debtFallbackAgeDays(payload, now);
  const age = Number.isFinite(days) ? `${days} days old` : "of unknown age";
  const over = !Number.isFinite(days) || days > DEBT_FALLBACK_MAX_DAYS;
  if (!over) return null;
  return `World Bank debt: the tile is showing the saved fallback of ${payload.fallback_saved_at || payload.worldbank_lastupdated || "an unknown date"} ` +
    `(${age}), past the ${DEBT_FALLBACK_MAX_DAYS}-day window. The live QEDS call has not answered since.`;
}

/**
 * Guarded sources that answered with a fallback or an empty body. Empty means
 * the scraper went quiet, and the page would show the same old number as if it
 * were new. `npm run snapshot:check` fails on it.
 */
function sourceProblems(doc) {
  const problems = [];
  const sources = (doc && doc.sources) || {};
  for (const source of SOURCES.filter((s) => GUARDED.includes(s.id))) {
    const entry = sources[source.id];
    if (!entry) { problems.push(`${source.id}: missing from the snapshot`); continue; }
    if (!entry.payload) { problems.push(`${source.id}: empty payload`); continue; }
    if (entry.status === "fallback") {
      problems.push(`${source.id}: returned a fallback, not published data`);
    }
    if (entry.status === "stopped" && !entry.stale_reason) {
      problems.push(`${source.id}: stopped without a reason`);
    }
  }
  return problems;
}

/**
 * GST receipts are monthly, and GSTN posts the newest month about a month after
 * it ends - the workbook a little later than the PDF release. Past 45 days the
 * tile is showing an old month as "latest", which is the quiet rot item 114 was
 * about: nobody sees a stopped series. This is a warning, never a failure - the
 * figure is still the newest published one, the publisher is just late.
 */
const TAX_MAX_AGE_DAYS = 45;

/** The day a month's figure is published: the first of the next month. */
function taxPublishedAt(month) {
  const [y, m] = String(month || "").split("-").map(Number);
  if (!y || !m) return null;
  const d = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1));
  return d.toISOString().slice(0, 10);
}

/** Whole days since the newest GST point was published, or NaN without a date. */
function taxAgeDays(payload, now = new Date()) {
  const anchor = payload && (payload.published_at || taxPublishedAt(payload.month));
  if (!anchor) return NaN;
  const then = new Date(`${anchor}T00:00:00Z`).getTime();
  if (!Number.isFinite(then)) return NaN;
  return Math.floor((now.getTime() - then) / 86400000);
}

/** A one-line warning when the newest GST point is past TAX_MAX_AGE_DAYS. */
function taxAgeWarning(sources, now = new Date()) {
  const payload = (sources && sources.tax && sources.tax.payload) || null;
  if (!payload || payload.gst_cr == null || !payload.month) return null;
  const days = taxAgeDays(payload, now);
  if (!Number.isFinite(days) || days <= TAX_MAX_AGE_DAYS) return null;
  const how = payload.manual ? "manual entry" : "GSTN workbook";
  return `GST receipts: the newest point is ${payload.month} (${how}), published ${days} days ago - ` +
    `past the ${TAX_MAX_AGE_DAYS}-day window. Read the latest GSTN release or add the month by hand (see CLAUDE.md).`;
}

async function main() {
  const arg = name => {
    const hit = process.argv.find(a => a === `--${name}` || a.startsWith(`--${name}=`));
    if (!hit) return null;
    return hit.includes("=") ? hit.split("=").slice(1).join("=") : true;
  };
  const check = !!arg("check");
  const only = String(arg("only") || "").split(",").map(s => s.trim()).filter(Boolean);

  let priorText = null;
  try { priorText = fs.readFileSync(path.join(ROOT, OUT), "utf8"); } catch (_) { /* first run */ }

  const built = await buildMacroSnapshot({ priorText, only, log: console.log });
  console.log(`\n${built.detail}`);
  if (built.failed.length) console.log(`Failed this run:\n  ${built.failed.join("\n  ")}`);
  if (check) {
    const doc = JSON.parse(built.text);
    const problems = sourceProblems(doc);
    if (problems.length) {
      for (const problem of problems) console.error(`\u2717 ${problem}`);
      console.error(`macro snapshot check failed (${problems.length} problem(s))`);
      process.exitCode = 1;
    }
    console.log("--check: nothing was written.");
    return;
  }
  fs.mkdirSync(path.dirname(path.join(ROOT, OUT)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, OUT), built.text);
  console.log(`Wrote ${OUT}`);
}

module.exports = { buildMacroSnapshot, sourceProblems, taxAgeWarning, taxAgeDays, TAX_MAX_AGE_DAYS, debtFallbackWarning, debtFallbackAgeDays, DEBT_FALLBACK_MAX_DAYS, SOURCES, GUARDED, EM_RANGES };

if (require.main === module) {
  main().catch(e => {
    // A snapshot run must never break a deploy: log and exit 0.
    console.error(`⚠ macro snapshot failed: ${(e && e.message) || e}`);
  });
}
