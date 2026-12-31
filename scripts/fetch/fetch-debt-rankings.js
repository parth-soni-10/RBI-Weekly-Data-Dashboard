#!/usr/bin/env node
/**
 * fetch-debt-rankings.js - regenerate public/external-debt.json.
 *
 * Pulls the world's biggest-borrower ranking (gross external-debt stock,
 * World Bank Quarterly External Debt Statistics, SDDS+GDDS) plus each
 * economy's official FX reserves (WDI FI.RES.TOTL.CD, for debt-cover
 * ratios) from the live World Bank API and writes it as a static file the
 * dashboard ships with.
 *
 * Runs in the weekly refresh (npm run refresh, and the Friday workflow - this
 * was the Netlify build command before that), so every run re-pulls the
 * authenticated source.
 *
 * Fails open: on network/parse errors the prior live file is kept unchanged.
 * Only when there is no live prior copy does it write the function's curated
 * fallback (clearly flagged). A slow/blocked api.worldbank.org can't break a
 * refresh or overwrite live data.
 *
 * buildExternalDebtFile() is the whole job as a pure function, so the CLI and
 * the weekly refresh produce the same bytes.
 *
 * Usage:
 *   node scripts/fetch/fetch-debt-rankings.js
 *   npm run fetch:debt
 */
const fs = require("fs");
const path = require("path");

// CLI path only - the weekly refresh commits the text the builder returns.
// `__dirname` does not exist in a Worker, hence the guard (see
// scripts/fetch/update-fwd-monthly.js for the same trap).
const OUT = typeof __dirname === "string" ? path.join(__dirname, "..", "..", "public", "external-debt.json") : "";
const { _buildPayload, _fallbackPayload } = require("../../netlify/functions/fetch-external-debt");
const { withLock, repoLockPath, writeIfChanged } = require("../lib/write-guard.js");

/** The prior file only counts as a live copy when it is a complete live payload. */
function priorLive(priorText) {
  if (!priorText) return null;
  try {
    const prior = JSON.parse(priorText);
    if (!prior || prior.status !== "ok" || prior.fallback === true) return null;
    if (!Array.isArray(prior.top_borrowers) || !prior.top_borrowers.length || !prior.india) return null;
    return prior;
  } catch (_) {
    return null;
  }
}

function debtDetail(note, payload) {
  const top = payload.top_borrowers[0];
  return `${note} · #1 ${top.name} $${top.value_bn}bn (${top.period}) · ` +
    `India #${payload.india.rank} $${payload.india.value_bn}bn (${payload.india.period}) · ` +
    `${payload.top_borrowers.length} of ${payload.ranked_count} ranked economies`;
}

/** → { text, payload, note, detail }. Throws only on a bug - both failures below are data. */
async function buildExternalDebtFile({ priorText = null } = {}) {
  let payload;
  let note = "live World Bank API";
  try {
    payload = await _buildPayload();
  } catch (e) {
    const prior = priorLive(priorText);
    if (prior) {
      const keptNote = "kept prior live copy (API unreachable)";
      return {
        text: priorText,
        payload: prior,
        note: keptNote,
        detail: debtDetail(keptNote, prior),
      };
    }
    payload = _fallbackPayload(e.message || "World Bank API unreachable");
    note = "curated fallback (API unreachable)";
  }

  // The file this builder lives in. The weekly refresh drives it too, but no
  // per-run stamp goes in here: a value that names the caller would make the
  // file differ every week and commit on every run.
  payload.generated_by = "scripts/fetch/fetch-debt-rankings.js";

  return {
    text: JSON.stringify(payload, null, 2),
    payload,
    note,
    detail: debtDetail(note, payload),
  };
}

async function main() {
  await withLock(repoLockPath(path.join(__dirname, "..", "..")), async () => {
    let priorText = null;
    try { priorText = fs.readFileSync(OUT, "utf8"); } catch (_) { /* first run */ }
    const { text, detail } = await buildExternalDebtFile({ priorText });
    // The payload has no run stamp, so identical data is identical bytes and a
    // second run changes nothing.
    const wrote = writeIfChanged(OUT, text);
    console.log(`${wrote ? "✅ Wrote" : "=\uFE0F unchanged:"} external-debt.json (${detail})`);
  });
}

if (require.main === module) {
  main().catch(e => {
    console.error("❌ fetch-debt-rankings failed:", e.message);
    process.exit(1);
  });
}

module.exports = { buildExternalDebtFile };
