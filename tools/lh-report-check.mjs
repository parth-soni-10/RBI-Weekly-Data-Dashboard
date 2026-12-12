#!/usr/bin/env node
/**
 * lh-report-check.mjs - refuse to report success when Lighthouse wrote nothing.
 *
 * `lhci assert` reads whatever reports sit in `.lighthouseci/` and says
 * "All results processed!" when there are none: with zero reports it checks
 * zero URLs, finds zero failures and exits 0. A collect step that dies quietly,
 * a cache key that misses the folder, or a run started in the wrong directory
 * therefore ends green - the same "reports success but checks nothing" fault
 * item 122 is about, one layer below the budgets.
 *
 * This runs between collect and the two assert steps. It reads the collect
 * config itself, so the expected page count and runs-per-page are never typed
 * twice, and it fails with the numbers when the report set is short:
 *
 *   node tools/lh-report-check.mjs            # .lighthouseci/ + lighthouserc.json
 *   LH_REPORT_DIR=/tmp/lh node tools/lh-report-check.mjs
 *
 * Exit 0 with a "✓" line, or exit 1 and say what is missing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = process.env.LH_REPORT_DIR || ".lighthouseci";
const CONFIG = process.env.LH_COLLECT_CONFIG || "lighthouserc.json";

function fail(message) {
  console.error(`✗ ${message}`);
  process.exitCode = 1;
}

/** What the collect step is meant to produce, straight from its config. */
function expectedShape() {
  let config;
  try {
    config = JSON.parse(readFileSync(CONFIG, "utf8"));
  } catch (error) {
    fail(`${CONFIG} is not readable JSON (${error.message}) - cannot say how many reports to expect`);
    return null;
  }
  const collect = config && config.ci && config.ci.collect;
  const urls = Array.isArray(collect && collect.url) ? collect.url : [];
  if (!urls.length) {
    fail(`${CONFIG} names no collect.url - the collect step would measure nothing`);
    return null;
  }
  return { urls, runs: Number(collect.numberOfRuns) || 1 };
}

function main() {
  const shape = expectedShape();
  if (!shape) return;

  if (!existsSync(DIR)) {
    fail(`${DIR}/ does not exist - the collect step wrote no report, so no assertion could run`);
    return;
  }
  const files = readdirSync(DIR).filter((name) => /^lhr-.*\.json$/.test(name));
  if (!files.length) {
    fail(`${DIR}/ holds no lhr-*.json report - the collect step wrote nothing, so no assertion could run`);
    return;
  }

  // One report per run; count them per page, the way assert groups them.
  const perUrl = new Map();
  for (const file of files) {
    let report;
    try {
      report = JSON.parse(readFileSync(join(DIR, file), "utf8"));
    } catch (_) {
      continue; // an unreadable report cannot assert anything either
    }
    const url = report.finalDisplayedUrl || report.finalUrl || report.requestedUrl || "(unknown)";
    perUrl.set(url, (perUrl.get(url) || 0) + 1);
  }

  const problems = [];
  if (perUrl.size < shape.urls.length) {
    const missing = shape.urls.filter((url) => !perUrl.has(url));
    problems.push(
      `only ${perUrl.size} of ${shape.urls.length} pages have a report` +
        (missing.length ? ` (no report for ${missing.join(", ")})` : ""),
    );
  }
  for (const [url, count] of perUrl) {
    if (count < shape.runs) problems.push(`${url} has ${count} run(s), the config asks for ${shape.runs}`);
  }
  if (problems.length) {
    fail(`the Lighthouse report set is short, so the assert steps would pass without checking everything:\n  - ${problems.join("\n  - ")}`);
    return;
  }

  console.log(`✓ ${files.length} reports: ${perUrl.size} pages x ${shape.runs} run(s) from ${CONFIG} - the assert steps have something to check`);
}

main();
