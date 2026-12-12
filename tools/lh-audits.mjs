#!/usr/bin/env node
/**
 * lh-audits.mjs - print what Lighthouse actually failed, per page.
 *
 * `lhci assert` says "performance 0.71, expected >= 0.9" and stops there, which
 * leaves the reader to guess which audit cost the points. This reads the
 * reports the collect step already wrote to `.lighthouseci/` and prints every
 * audit below 1 in the categories that are asserted, with its weight and its
 * measured value, so a score warning names its own cause.
 *
 *   node tools/lh-audits.mjs            # every page, performance + seo
 *   node tools/lh-audits.mjs --all      # every asserted category
 *
 * It never fails the job: it is a report, not a gate.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = ".lighthouseci";
const manifestPath = join(DIR, "manifest.json");
if (!existsSync(manifestPath)) {
  console.log(`lh-audits: no ${manifestPath} - run the collect step first`);
  process.exit(0);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const all = process.argv.includes("--all");
const CATEGORIES = all
  ? ["performance", "accessibility", "best-practices", "seo", "pwa"]
  : ["performance", "seo"];

for (const entry of manifest) {
  if (!entry.isRepresentativeRun) continue;
  const report = JSON.parse(readFileSync(entry.jsonPath, "utf8"));
  const scores = Object.entries(report.categories || {})
    .filter(([id]) => CATEGORIES.includes(id))
    .map(([id, cat]) => `${id} ${cat.score === null ? "n/a" : cat.score.toFixed(2)}`);
  console.log(`\n${entry.url}`);
  console.log(`  ${scores.join("  ")}`);

  for (const id of CATEGORIES) {
    const category = report.categories?.[id];
    if (!category) continue;
    const failing = category.auditRefs
      .map((ref) => ({ ref, audit: report.audits[ref.id] }))
      .filter(({ audit }) => audit && audit.score !== null && audit.score < 1)
      .sort((a, b) => (b.ref.weight || 0) - (a.ref.weight || 0));
    for (const { ref, audit } of failing) {
      const value = audit.displayValue ? ` (${audit.displayValue})` : "";
      console.log(`    ${id}: ${ref.id} score ${audit.score}${value}${ref.weight ? ` [weight ${ref.weight}]` : ""}`);
    }
  }
}
