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
 *     `sourceProblems()` names it and `--check` exits 1. For a guarded source
 *     with a prior live copy, the fallback keeps that copy, marks it stale and
 *     logs the reason instead of overwriting live data. A source that honestly
 *     says its series stopped is recorded as `stopped` with the reason, so the
 *     page can show the last real value and its date.
 *
 * Usage:
 *   node scripts/snapshot/snapshot-macro.js                 # write public/macro-snapshot.json
 *   node scripts/snapshot/snapshot-macro.js --check         # report, write nothing
 *   node scripts/snapshot/snapshot-macro.js --only=gsec,crude
 *
 * `--check` exits 1 on a problem, including a builder that throws. A plain run
 * always exits 0: it feeds the deploy and must keep the site up.
 */

const fs = require("fs");
const path = require("path");
const { STATUS, statusOfPayload, sourceEntry, keptEntry } = require("../../netlify/functions/_utils/status.js");
const { withLock, repoLockPath, writeIfChanged, sameIgnoringStamps } = require("../lib/write-guard.js");

const ROOT = path.join(__dirname, "..", "..");
const OUT = "public/macro-snapshot.json";

/**
 * The ONE macro source list: the module under netlify/functions/, the query it
 * needs, whether a fallback or an empty read must fail the check (`guarded`),
 * and how to read the points the dashboard draws (`series`, when the source has
 * a series rather than one day's figures). Every other list in this file is
 * derived from this one, so an id cannot exist in one place and not another.
 */
const SOURCES = [
  { id: "fii",    mod: "fetch-fii",            label: "FPI equity and debt flows (NSDL)", guarded: true },
  { id: "fiih",   mod: "fetch-fii-history",    label: "FII/DII daily flow history (NSDL + NSE)", series: (p) => p.series },
  { id: "fxintv", mod: "fetch-fx-intervention", label: "RBI forward book (RBI Bulletin)", guarded: true, series: (p) => p.history },
  { id: "gsec",   mod: "fetch-gsec",           label: "10-year G-Sec yield (RBI/FBIL) and repo path", guarded: true, series: (p) => p.yield_series },
  { id: "tax",    mod: "fetch-tax",            label: "GST receipts (GSTN monthly statistics)", guarded: true, series: (p) => p.series },
  { id: "reer",   mod: "fetch-reer",           label: "Rupee REER (BIS broad basket)", guarded: true, series: (p) => p.reer_36 },
  { id: "fng",    mod: "fetch-sentiment",      label: "Fear & Greed composite (Yahoo + NSDL)" },
  { id: "debt",   mod: "fetch-external-debt",  label: "World Bank QEDS borrower ranking", guarded: true, series: (p) => p.top_borrowers },
  { id: "crude",  mod: "fetch-crude",          label: "Crude imports and prices (PPAC + Yahoo)", query: { action: "all" } },
];

/** The look-back windows the rupee chart's EM-peers tab offers. */
const EM_RANGES = ["1mo", "3mo", "6mo", "1y"];

// One source may legitimately take a while (crude walks ~150 upstream
// requests). A cap keeps one dead host from stalling the whole weekly run.
const SOURCE_TIMEOUT_MS = 120000;
const EM_TIMEOUT_MS = 30000;

const iso = () => new Date().toISOString();

/**
 * True when two snapshot documents carry the same data. Scrape stamps and the
 * duration a failed source waited ("waited 4.3s") are not data, so a repeat run
 * with the same source result is a byte-for-byte no-op.
 */
function sameSnapshotData(nextText, priorText) {
  if (nextText == null || priorText == null) return false;
  const stripWaits = (t) => String(t).replace(/waited \d+(?:\.\d+)?s/g, "waited Ns");
  return sameIgnoringStamps(nextText, priorText) ||
    sameIgnoringStamps(stripWaits(nextText), stripWaits(priorText));
}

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
    const blocked = payload.blocked !== false;
    const error = new Error(
      `${source.label || source.mod} ${blocked ? "could not reach its source" : "could not be used"}${payload.error ? `: ${payload.error}` : ""}`,
    );
    error.blocked = blocked;
    error.httpStatus = payload.http_status != null ? payload.http_status : null;
    error.waitedMs = Number.isFinite(payload.waited_ms) ? payload.waited_ms : null;
    throw error;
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
  const blocked = [];

  for (const source of wanted) {
    const now = iso();
    try {
      const payload = await callHandler(source, source.query, timeoutMs);
      const status = statusOfPayload(payload);
      const stopped = status === STATUS.STOPPED;
      const fallback = status === STATUS.FALLBACK;
      // A publisher's fallback is not data: it is the same number re-shown. A
      // source that says "stopped" is different - it carries a real last value
      // and its own date, and the page says so.
      // A GUARDED source that comes back stopped, on its curated fallback, or
      // with no series at all is not a fresh reading: it is a failed read. On
      // 13 December 2026 one such read wrote an empty G-Sec series over six
      // good week-end points and the run stayed green; on 16 December 2026 a
      // World Bank timeout wrote its saved fallback over the live debt copy.
      // The guard is explicit: keep the copy the file already had, mark it
      // stale, and name the source and reason in the log.
      if (GUARDED.includes(source.id) && (stopped || fallback || !hasSeries(source.id, payload))) {
        const kept = priorSources[source.id] || null;
        const reason = stopped
          ? String(payload.stopped_reason || payload.note || "the source reported its series stopped")
          : fallback
            ? String(payload.error || "the source answered with its curated fallback")
            : "the source answered with no series";
        const blockedSource = (stopped && (payload.blocked === true || isBlockedReason(reason))) ||
          (fallback && isBlockedReason(reason));
        sources[source.id] = kept
          ? keptEntry(kept, { status: stopped ? STATUS.STOPPED : STATUS.ERROR, reason, fetchedAt: now })
          : sourceEntry({
              label: source.label,
              status: stopped ? STATUS.STOPPED : fallback ? STATUS.FALLBACK : STATUS.ERROR,
              fetchedAt: now,
              reason,
              payload: stopped || fallback ? payload : null,
            });
        if (blockedSource) blocked.push(`${source.id}: ${reason}`);
        failed.push(
          `${source.id} (${source.label}): ${reason}` +
            (kept ? ` - kept the copy fetched ${kept.fetched_at || "earlier"}` : " - no earlier copy to keep"),
        );
        log(
          blockedSource
            ? `\u2717 ${source.id} (${source.label}) - blocked: ${reason}${kept ? ` \u00b7 keeping the last good copy fetched ${kept.fetched_at || "earlier"}` : " \u00b7 no earlier copy"}`
            : `\u2717 ${source.id} (${source.label}) - ${reason}${kept ? ` \u00b7 keeping the copy fetched ${kept.fetched_at || "earlier"}` : " \u00b7 no earlier copy"}`,
        );
        continue;
      }
      sources[source.id] = sourceEntry({
        label: source.label,
        status,
        fetchedAt: now,
        reason: stopped
          ? String(payload.stopped_reason || payload.note || "this series is stopped")
          : fallback
            ? String(payload.error || "the source answered with its curated fallback")
            : null,
        payload,
      });
      if (status === STATUS.OK || status === STATUS.PARTIAL) fresh++;
      log(`${stopped ? "⏹" : fallback ? "⚠" : "✓"} ${source.id} (${source.label})${stopped ? " - stopped" : fallback ? " - curated fallback" : ""}`);
    } catch (error) {
      const kept = priorSources[source.id] || null;
      const reason = String((error && error.message) || error);
      const blockedSource = (error && error.blocked === true) || isBlockedReason(reason);
      sources[source.id] = kept
        ? keptEntry(kept, { status: STATUS.ERROR, reason, fetchedAt: now })
        : sourceEntry({ label: source.label, status: STATUS.ERROR, reason });
      if (blockedSource) blocked.push(`${source.id}: ${reason}`);
      failed.push(`${source.id}: ${reason}`);
      log(
        blockedSource
          ? `✗ ${source.id} (${source.label}) - blocked: ${reason}${kept ? ` · keeping the last good copy fetched ${kept.fetched_at || "earlier"}` : " · no earlier copy"}`
          : `⚠ ${source.id} - ${reason}${kept ? ` (keeping the copy fetched ${kept.fetched_at || "earlier"})` : " (no earlier copy)"}`,
      );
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
    generated_by: "scripts/snapshot/snapshot-macro.js",
    note: "Committed by the weekly GitHub Action (refresh-data.yml). A source marked stale kept its last good copy; fetched_at says when that copy was taken.",
    sources,
    em,
  };

  const stale = Object.keys(sources).filter(k => sources[k] && sources[k].stale);
  const stopped = Object.keys(sources).filter(k => sources[k] && sources[k].status === STATUS.STOPPED);
  // Idempotency: if this run learned nothing new (only scrape timestamps moved,
  // including live_checked_at inside a payload), hand back the prior text
  // verbatim. The second run changes nothing on disk and commits nothing.
  const nextText = JSON.stringify(doc, null, 2) + "\n";
  const unchanged = sameSnapshotData(nextText, priorText);
  return {
    text: unchanged ? priorText : nextText,
    changed: !unchanged,
    fresh,
    failed,
    blocked,
    problems: sourceProblems(doc, wanted.map((source) => source.id)),
    stale,
    stopped,
    detail: `${fresh}/${wanted.length} source${wanted.length === 1 ? "" : "s"} refreshed` +
      (stale.length ? ` · stale: ${stale.join(", ")}` : "") +
      (stopped.length ? ` · stopped: ${stopped.join(", ")}` : ""),
  };
}

/**
 * The sources that used to re-show a publisher fallback: NSDL, RBI DBIE,
 * Yahoo, GSTN, the forward series - and the World Bank debt ranking, whose
 * curated fallback sat outside this guard until item 116, so a failed API call
 * could ship hand-picked numbers with nothing failing. These are guarded: a
 * fallback or an empty body fails `npm run snapshot:check`. The other sources
 * keep their documented fail-open behaviour and are labelled on the page.
 */
const GUARDED = SOURCES.filter((source) => source.guarded).map((source) => source.id);

/**
 * One window for every guarded source. A value whose own date is older than
 * this is stale: the tile is showing an old number as the newest one. The
 * warning never fails a run - the figure is still the newest published one,
 * the publisher is just late (item 157).
 */
const FALLBACK_MAX_DAYS = 45;

/** The last day of a YYYY-MM month, so a monthly figure ages from its month end. */
function lastDayOfMonth(month) {
  const [y, m] = String(month).split("-").map(Number);
  if (!y || !m) return null;
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * Whole days from a saved date to now, or NaN without a usable date. A plain
 * YYYY-MM counts from the last day of that month: a monthly figure describes
 * the month, so it ages from the month's end, not from its first day.
 */
function savedAgeDays(saved, now = new Date()) {
  const raw = String(saved || "").slice(0, 10);
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(raw)) return NaN;
  const iso = raw.length === 7 ? lastDayOfMonth(raw) : raw;
  if (!iso) return NaN;
  const then = new Date(`${iso}T00:00:00Z`).getTime();
  if (!Number.isFinite(then)) return NaN;
  return Math.floor((now.getTime() - then) / 86400000);
}

/** The one stale rule: past FALLBACK_MAX_DAYS, or undated, is stale. */
function isStaleAge(days) {
  return !Number.isFinite(days) || days > FALLBACK_MAX_DAYS;
}

/**
 * The one warning line for a saved value past the window. `what` says which
 * value the tile shows and how old it is, in that source's own words; the
 * window and the advice are added here, so every source reads the same.
 */
function staleValueWarning(name, what, advice, days) {
  if (!isStaleAge(days)) return null;
  return `${name}: ${what}, past the ${FALLBACK_MAX_DAYS}-day window. ${advice}`;
}

/**
 * Guarded sources that answered with a fallback or an empty body. Empty means
 * the scraper went quiet, and the page would show the same old number as if it
 * were new. `npm run snapshot:check` fails on it.
 */
/** A read that was blocked or unreachable, not a series the publisher stopped. */
function isBlockedReason(reason) {
  const text = String(reason || "");
  return /\bHTTP\s+\d{3}\b/i.test(text) ||
    /\bread failed\b/i.test(text) ||
    /\btimed? ?out\b/i.test(text) ||
    /\bunreachable\b/i.test(text) ||
    /\bcould not reach\b/i.test(text) ||
    /\bsource blocked\b/i.test(text);
}

function isBlockedEntry(entry) {
  if (!entry) return false;
  if (entry.status !== STATUS.ERROR && entry.status !== STATUS.STOPPED) return false;
  return isBlockedReason(entry.stale_reason);
}

/**
 * Guarded sources that answered with a fallback or an empty body. Empty means
 * the scraper went quiet, and the page would show the same old number as if it
 * were new. `npm run snapshot:check` fails on it. A single source blocked on
 * the network (HTTP 418, unreachable) keeps its last good copy and says so in
 * the run log, but does not fail the other sources or turn the run red.
 */
function sourceProblems(doc, ids = null) {
  const problems = [];
  const sources = (doc && doc.sources) || {};
  const scope = Array.isArray(ids) && ids.length ? new Set(ids) : null;
  for (const source of SOURCES.filter((s) => s.guarded && (!scope || scope.has(s.id)))) {
    const entry = sources[source.id];
    if (!entry) { problems.push(`${source.id}: missing from the snapshot`); continue; }
    if (!entry.payload) { problems.push(`${source.id}: empty payload`); continue; }
    if (entry.status === STATUS.FALLBACK) {
      problems.push(`${source.id}: returned a fallback, not published data`);
    }
    if (entry.status === STATUS.STOPPED) {
      if (!isBlockedEntry(entry)) {
        problems.push(`${source.id}: came back stopped (${entry.stale_reason || "no reason given"}) - the last good copy was kept`);
      }
    } else if (entry.stale && !isBlockedEntry(entry)) {
      problems.push(`${source.id}: kept an older copy (${entry.stale_reason || "no reason given"})`);
    }
  }
  return problems;
}

/**
 * Does a payload carry the points the dashboard draws? A payload of nulls is
 * not a reading: it is a failed read that says so. `fii` has one day's net
 * figures rather than a series, so it is checked by its payload alone.
 *
 * An id that is not in SOURCES throws. The last version answered `true` for
 * any id it did not know, so a typo passed the guard that exists to catch a
 * missing series.
 */
function hasSeries(id, payload) {
  const source = SOURCES.find((s) => s.id === id);
  if (!source) throw new Error(`unknown macro source id: ${id}`);
  if (!payload) return false;
  if (typeof source.series !== "function") return true;
  return Array.isArray(source.series(payload)) && source.series(payload).length > 0;
}



/** The command line, read once so a failure can report the same mode. */
function parseArgs(argv = process.argv) {
  const arg = name => {
    const hit = argv.find(a => a === `--${name}` || a.startsWith(`--${name}=`));
    if (!hit) return null;
    return hit.includes("=") ? hit.split("=").slice(1).join("=") : true;
  };
  return {
    check: !!arg("check"),
    only: String(arg("only") || "").split(",").map(s => s.trim()).filter(Boolean),
  };
}

/**
 * What a failed run does, by mode. `--check` is a test, so it exits 1: a green
 * check over a builder that threw is the shape of the 13 December 2026 run that
 * printed "Pushed refreshed data." while nothing landed. A plain run feeds a
 * deploy and keeps its old behaviour - it logs and exits 0, because the page
 * must keep serving the snapshot already on disk.
 */
function reportFailure(error, { check = false } = {}) {
  const message = String((error && error.message) || error);
  if (check) {
    console.error(`\u2717 macro snapshot check failed: ${message}`);
    return 1;
  }
  console.error(`\u26a0 macro snapshot failed: ${message} - the deploy keeps the snapshot already on disk`);
  return 0;
}

async function main({ check = false, only = [] } = parseArgs()) {
  await withLock(repoLockPath(ROOT), async () => {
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
  const wrote = writeIfChanged(path.join(ROOT, OUT), built.text);
  console.log(wrote ? `Wrote ${OUT}` : `= unchanged: ${OUT}`);
  });
}

module.exports = { buildMacroSnapshot, sameSnapshotData, sourceProblems, isBlockedReason, isBlockedEntry, hasSeries, parseArgs, reportFailure, FALLBACK_MAX_DAYS, savedAgeDays, isStaleAge, staleValueWarning, SOURCES, GUARDED, EM_RANGES };

if (require.main === module) {
  const options = parseArgs();
  main(options).catch(e => {
    // --check is a test and exits 1; a plain run must never break a deploy.
    process.exitCode = reportFailure(e, options);
  });
}
