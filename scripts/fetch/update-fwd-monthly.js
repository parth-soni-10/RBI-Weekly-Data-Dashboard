#!/usr/bin/env node
/**
 * update-fwd-monthly.js - auto-append the MONTHLY RBI Bulletin forward figures.
 *
 * The half-yearly updater (update-fwd-series.js) keeps the Mar/Sep anchors
 * current; the months between them were hand-added from press coverage of the
 * RBI Bulletin. This script closes that gap: the Bulletin's Current Statistics
 * section has a dedicated, SERVER-RENDERED table -
 *
 *   "4A. Maturity Breakdown (by Residual Maturity) of Outstanding Forwards of
 *    RBI (US $ Million)"   (BS_ViewBulletin.aspx?Id=<issue-specific>)
 *
 * - whose rows give long/short positions by maturity and a Total row with
 *   Long (+) / Short (-) / Net (1-2). Net (1-2) = long − short in US$ million
 * and equals the series the press quotes (and the half-yearly reports): e.g.
 * the May-2025 issue's table reads "As on March 31, 2025" with net −84,345mn,
 * matching the official half-yearly −84.345bn exactly.
 *
 * Each Bulletin issue (month M, released ~M+1 month) carries data "As on" the
 * second previous month-end, stated on the page - so the DATA month is read
 * from the page, never assumed.
 *
 * Usage:
 *   node scripts/fetch/update-fwd-monthly.js              # newest-issue sync (every weekly refresh)
 *   node scripts/fetch/update-fwd-monthly.js --backfill   # walk ALL issues (one-off)
 *
 * Newest-issue sync:
 *   1. discovers the current Bulletin issue's 4A table on the Bulletin front page
 *   2. parses its as-on date + net total
 *   3. appends FWD_SERIES when the as-on month is newer than the series tail,
 *      upgrades the matching month to the official figure otherwise
 *
 * --backfill additionally walks every Bulletin issue from 2021-05 (first issue
 * carrying the Mar-2021 data the series starts at) through the newest one using
 * the site's own month selector, then inserts any months missing from the
 * series and upgrades approx/half-yearly-anchor months to the exact Bulletin
 * values. Idempotent; never removes data.
 *
 * Fails open: a slow/blocked/unparseable RBI site logs a warning and exits 0,
 * so a refresh is never broken by this step. The newest-issue sync is also what
 * the weekly refresh runs (netlify/functions/refresh-data.js), through
 * buildFwdMonthlyFile() below - the same code, so the two paths cannot drift.
 */
const fs = require("fs");
const path = require("path");
const { withLock, repoLockPath, writeIfChanged } = require("../lib/write-guard.js");

// The CLI writes into the function's source file, so it needs a path on disk.
// The `typeof __dirname` guard keeps this module importable where there is no
// filesystem; nothing reads FN there, because the deployed function imports
// only the read half (`_utils/fwd-bulletin.js`), not this script.
const FN = process.env.FWD_FN
  || (typeof __dirname === "string" ? path.join(__dirname, "..", "..", "netlify", "functions", "fetch-fx-intervention.js") : "");

// The READ half of Table 4A lives in one shared module. The deployed function
// (fetch-fwd-latest.js) imports it, and so does this script - the function
// never depends on build code.
const {
  TABLE_URL, fmt, getText, parseFwdTable, newestTableId, issueTableId,
  fetchLatestOfficial, SRC_PREFIX,
} = require("../../netlify/functions/_utils/fwd-bulletin.js");

const BACKFILL_FROM = { y: 2021, m: 5 }; // issue 2021-05 carries the Mar-2021 data
const THROTTLE_MS = 350; // be polite to rbi.org.in during the backfill walk

function pad(v) { return v.toFixed(2); }

// ── FWD_SERIES surgery (same conventions as update-fwd-series.js) ───────
function loadSeries(src) {
  const entries = [];
  const re = /\{\s*date:\s*"(\d{4}-\d{2})"\s*,\s*net_fwd:\s*(-?[\d.]+)\s*((?:,\s*approx:\s*true)?)\s*,\s*source:\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(src))) {
    // capture the entry's full source line (indent, closing brace, trailing comma)
    const ls = src.lastIndexOf("\n", m.index) + 1;
    const le = src.indexOf("\n", m.index);
    const line = src.slice(ls, le < 0 ? src.length : le).trimEnd();
    entries.push({ date: m[1], net_fwd: parseFloat(m[2]), approx: /approx:\s*true/.test(m[3]), source: m[4], line });
  }
  return entries;
}
function entryLine(date, netFwd, source) {
  return `  { date: "${date}", net_fwd: ${pad(netFwd)}, source: "${source}" }`;
}

// Replace the FWD_SERIES array with the given ordered rows. Rows that keep an
// untouched original entry reuse its exact text (minimal diffs); changed rows
// are regenerated.
function rewriteSeries(src, rows, changed) {
  const marker = "const FWD_SERIES = [";
  const start = src.indexOf(marker);
  const arrEnd = src.indexOf("];", start + marker.length);
  if (start < 0 || arrEnd < 0) throw new Error("FWD_SERIES block not found in " + (FN || "the fetch-fx-intervention module"));
  const changedMap = new Map(changed.map(c => [c.date, c]));
  const lines = rows.map((r, i) => {
    const last = i === rows.length - 1;
    let base;
    if (changedMap.has(r.date)) {
      const c = changedMap.get(r.date);
      base = entryLine(r.date, c.netFwd, c.source);
    } else {
      // untouched entry: keep its original line text exactly
      base = r.line.endsWith(",") ? r.line.slice(0, -1) : r.line;
    }
    return base + (last ? "" : ",");
  });
  const block = "\n" + lines.join("\n") + (lines.length ? "\n" : "");
  return src.slice(0, start + marker.length) + block + src.slice(arrEnd);
}

// ── Sync one official row into the series ───────────────────────────────
// Returns { action, rows, changed } where `rows` is the (new) ordered series
// with the row applied and `changed` lists modified/inserted entries.
function applyOfficial(entries, official) {
  const rows = entries.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const idx = rows.findIndex(e => e.date === official.date);
  const changed = [];
  if (idx < 0) {
    const insertAt = rows.findIndex(e => e.date > official.date);
    const entry = { date: official.date, net_fwd: official.netFwd, source: official.source, approx: false };
    if (insertAt < 0) rows.push(entry);
    else rows.splice(insertAt, 0, entry);
    changed.push({ date: official.date, netFwd: official.netFwd, source: official.source });
    return { rows, changed, summary: `inserted ${official.date}` };
  }
  const e = rows[idx];
  const sameValue = !e.approx && Math.abs(e.net_fwd - official.netFwd) < 0.011;
  if (sameValue) return { rows, changed: [], summary: `period ${official.date} already matches the official figure` };
  // The half-yearly report figures at Mar/Sep are authoritative at those dates:
  // RBI later revises the Bulletin table (e.g. Sep-2021 reads +49.61bn in the
  // Nov-2021 Bulletin but the report - and Dec-2021's table - use the revised
  // +49.11bn), so a verified report anchor must never be overwritten by the
  // Bulletin table when the two disagree.
  if (!e.approx && /Half-Yearly FX Reserves Report|long-era anchor/.test(e.source)) {
    return { rows, changed: [], summary: `period ${official.date} kept (half-yearly report anchor ${e.net_fwd} vs table ${official.netFwd})` };
  }
  changed.push({ date: official.date, netFwd: official.netFwd, source: official.source });
  return { rows, changed, summary: `upgraded ${official.date} ${e.net_fwd} → ${official.netFwd}` };
}

// ── Newest-issue sync, as a function of the file's current source ───────
// Returns { text, detail, warn? }: `text` is null when the series already
// carries the newest Bulletin figure, so there is nothing to write. This is what
// the weekly refresh runs (netlify/functions/refresh-data.js) - the --backfill
// walk below stays a manual one-off: it reads ~65 issues with throttling, which
// is the wrong shape for a cron invocation.
async function buildFwdMonthlyFile(src, { log = () => {} } = {}) {
  const entries = loadSeries(src);
  if (!entries.length) throw new Error("could not parse FWD_SERIES from " + (FN || "the fetch-fx-intervention module"));

  const latest = await fetchLatestOfficial();
  if (latest.error === "no-table") return { text: null, detail: "No 4A (Outstanding Forwards of RBI) table found on the Bulletin front page", warn: true };
  if (latest.error === "unparseable") return { text: null, detail: `Could not parse Table 4A from page ${latest.id}`, warn: true };
  log(`Bulletin front page: newest 4A forward table id ${latest.id}`);
  log(`Table 4A: ${latest.asOn} - net ${latest.netMn >= 0 ? "+" : "−"}$${Math.abs(latest.netMn).toLocaleString("en-US")}mn (long ${latest.longMn.toLocaleString("en-US")}, short ${latest.shortMn.toLocaleString("en-US")}) → period ${latest.date}`);

  const official = { date: latest.date, netFwd: latest.netFwd, source: latest.source };
  const res = applyOfficial(entries, official);
  if (!res.changed.length) return { text: null, detail: `Up to date - ${res.summary}.` };
  const marker = res.summary.startsWith("inserted") ? " (auto-appended)" : " (official)";
  res.changed[0].source += marker;
  return {
    text: rewriteSeries(src, res.rows, res.changed),
    detail: `${res.summary} → ${official.netFwd >= 0 ? "+$" : "−$"}${Math.abs(official.netFwd).toFixed(2)}B`,
  };
}

async function main() {
  await withLock(repoLockPath(path.join(__dirname, "..", "..")), async () => {
  const backfill = process.argv.includes("--backfill");
  const src = fs.readFileSync(FN, "utf8");

  if (!backfill) {
    const res = await buildFwdMonthlyFile(src, { log: console.log });
    if (!res.text) {
      console.log(`${res.warn ? "⚠" : "✓"} ${res.detail} - leaving FWD_SERIES unchanged.`);
      return;
    }
    writeIfChanged(FN, res.text);
    console.log(`✎ ${res.detail}`);
    return;
  }

  const entries = loadSeries(src);
  if (!entries.length) throw new Error("could not parse FWD_SERIES from " + (FN || "the fetch-fx-intervention module"));

  // ── Backfill: walk every issue 2021-05 → newest ──
  const formId = (await newestTableId()) || "24382";
  const now = new Date();
  const rows = new Map(); // data-period → official row (from the newest available issue for that period)
  let checked = 0, got = 0, skipped = [];
  for (let y = BACKFILL_FROM.y, m = BACKFILL_FROM.m; y < now.getUTCFullYear() || (y === now.getUTCFullYear() && m <= now.getUTCMonth()); ) {
    const issueId = await issueTableId(y, m, formId);
    if (issueId) {
      const fig = parseFwdTable(await getText(TABLE_URL(issueId)));
      if (fig) {
        rows.set(fig.period, { date: fig.period, netFwd: +(fig.netMn / 1000).toFixed(3), source: `${SRC_PREFIX(fig.period, fig.asOn)} (official)` });
        got++;
      } else skipped.push(`${y}-${fmt(m)} (table unparseable)`);
    } else {
      skipped.push(`${y}-${fmt(m)} (no 4A table)`);
    }
    checked++;
    m++;
    if (m > 12) { m = 1; y++; }
    await new Promise(r => setTimeout(r, THROTTLE_MS));
  }
  console.log(`Backfill walk: ${checked} issues checked, ${got} official monthly figures collected${skipped.length ? ", skipped: " + skipped.slice(0, 6).join("; ") + (skipped.length > 6 ? "…" : "") : ""}`);

  // Apply in ascending data-period order: insert missing months, upgrade others.
  let rowsArr = entries.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const changed = [];
  let inserted = 0, upgraded = 0;
  for (const period of [...rows.keys()].sort()) {
    const official = rows.get(period);
    const res = applyOfficial(rowsArr, official);
    rowsArr = res.rows;
    if (res.changed.length) {
      changed.push(...res.changed);
      if (res.summary.startsWith("inserted")) inserted++;
      else upgraded++;
    }
  }
  if (!changed.length) { console.log("✓ Backfill complete - every official monthly figure already matches the series."); return; }
  const out = rewriteSeries(src, rowsArr, changed);
  writeIfChanged(FN, out);
  console.log(`✎ Backfill wrote ${inserted} inserted + ${upgraded} upgraded monthly points (series now ${rowsArr.length} entries).`);
  });
}

if (require.main === module) {
  main().catch(e => {
    console.warn(`⚠ update-fwd-monthly skipped (${e.message}) - FWD_SERIES unchanged.`);
  });
}

module.exports = { fetchLatestOfficial, buildFwdMonthlyFile };
