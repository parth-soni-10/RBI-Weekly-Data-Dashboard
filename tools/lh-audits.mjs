#!/usr/bin/env node
/**
 * lh-audits.mjs - print what Lighthouse actually failed, per page.
 *
 * `lhci assert` says "performance 0.79, expected >= 0.9" and stops there, which
 * leaves the reader to guess which audit cost the points. This reads the
 * reports the collect step already wrote to `.lighthouseci/` and prints, for
 * each page: the category scores, the bytes by resource type, the LCP element,
 * and every audit below 1 in the asserted categories with its weight and its
 * measured value.
 *
 *   node tools/lh-audits.mjs            # performance + seo
 *   node tools/lh-audits.mjs --all      # every asserted category
 *
 * It never fails the job: it is a report, not a gate.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = ".lighthouseci";
if (!existsSync(DIR)) {
  console.log(`lh-audits: no ${DIR}/ - run the collect step first`);
  process.exit(0);
}

/* lhci writes lhr-*.json; manifest.json is not always there. */
const files = readdirSync(DIR)
  .filter((name) => /^lhr-.*\.json$/.test(name))
  .map((name) => join(DIR, name));

const all = process.argv.includes("--all");
const CATEGORIES = all
  ? ["performance", "accessibility", "best-practices", "seo", "pwa"]
  : ["performance", "seo"];

/* One report per URL: the last run of each, which is what assert reads. */
const byUrl = new Map();
for (const file of files) {
  const report = JSON.parse(readFileSync(file, "utf8"));
  const url = report.finalDisplayedUrl || report.finalUrl || report.requestedUrl;
  byUrl.set(url, report);
}

for (const [url, report] of byUrl) {
  const scores = Object.entries(report.categories || {})
    .filter(([id]) => CATEGORIES.includes(id))
    .map(([id, cat]) => `${id} ${cat.score === null ? "n/a" : cat.score.toFixed(2)}`);
  console.log(`\n${url}`);
  console.log(`  ${scores.join("  ")}`);

  const summary = report.audits?.["resource-summary"]?.details?.items || [];
  const bytes = summary
    .filter((item) => item.resourceType !== "total" && item.transferSize > 0)
    .map((item) => `${item.resourceType} ${item.requestCount}x ${Math.round(item.transferSize / 1024)} KB`);
  if (bytes.length) console.log(`  ${bytes.join(", ")}`);

  const lcp = report.audits?.["largest-contentful-paint-element"]?.details?.items?.[0]?.items?.[0];
  if (lcp?.node?.snippet) console.log(`  LCP element: ${lcp.node.snippet.slice(0, 120)}`);

  // What is in the way of the first paint, by name. `lhci assert` only says
  // "930 ms of blocking resources"; the names are what a fix starts from.
  const blocking = report.audits?.["render-blocking-resources"]?.details?.items || [];
  for (const item of blocking.slice(0, 6)) {
    console.log(`  blocking: ${item.url?.split("/").pop()} ${Math.round(item.wastedMs || 0)} ms, ${Math.round((item.totalBytes || 0) / 1024)} KB`);
  }
  const unused = report.audits?.["unused-javascript"]?.details?.items || [];
  const byFile = new Map();
  for (const item of unused) {
    const name = item.url?.split("/").pop() || "?";
    byFile.set(name, (byFile.get(name) || 0) + Math.round((item.wastedBytes || 0) / 1024));
  }
  const worst = [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 6);
  if (worst.length) console.log(`  unused JS: ${worst.map(([name, kb]) => `${name} ${kb} KB`).join(", ")}`);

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
