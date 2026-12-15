#!/usr/bin/env node
/**
 * Put each written page's own last-commit date into the sitemap.
 *
 *   node tools/build-sitemap-dates.mjs            write the dates
 *   node tools/build-sitemap-dates.mjs --print    show old and new, write nothing
 *   node tools/build-sitemap-dates.mjs --check    fail when the file disagrees with git
 *
 * The rules live in scripts/lib/sitemap-dates.js and are shared with
 * scripts/build/make-week-pages.js (which writes the sitemap) and
 * tools/deploy-pages.mjs (the build command, which applies them before staging).
 *
 * --check exits 0 when every written page's <lastmod> equals its commit date,
 * 1 on a disagreement, a malformed date or a future date, and 0 with a warning
 * when the repository has no history to read (a shallow clone) - there is
 * nothing to disagree with then, and a deploy must not fail over it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import datesModule from "../scripts/lib/sitemap-dates.js";

const {
  SITEMAP,
  todayIso,
  sitemapDates,
  resolveDocPageDates,
  applySitemapDates,
  describeProblems,
} = datesModule;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const flags = { check: false, print: false, file: null };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === "--check") flags.check = true;
  else if (arg === "--print") flags.print = true;
  else if (arg === "--file") {
    flags.file = argv[i + 1];
    i += 1;
  } else if (arg === "--help" || arg === "-h") {
    console.log("usage: node tools/build-sitemap-dates.mjs [--check | --print] [--file <sitemap.xml>]");
    process.exit(0);
  } else {
    console.error(`build-sitemap-dates: unknown option ${arg}`);
    process.exit(2);
  }
}

const file = flags.file ? path.resolve(root, flags.file) : path.join(root, SITEMAP);
const xml = readFileSync(file, "utf8");
const today = todayIso();
const previous = sitemapDates(xml);
const resolved = resolveDocPageDates({ previous });
const { xml: next } = applySitemapDates(xml, resolved);
const problems = describeProblems(previous, resolved, today);

const width = Math.max(...resolved.map((page) => page.path.length));
const row = (page) =>
  `${page.path.padEnd(width)}  ${previous[page.path] || "(none)"} -> ${page.date || "(none)"}  (${page.source})`;

if (flags.print) {
  for (const page of resolved) console.log(row(page));
  if (problems.length) {
    console.log("");
    for (const problem of problems) console.log(`  ✗ ${problem}`);
  }
  if (next !== xml) console.log(`\n${path.relative(root, file)} would change (${resolved.filter((p) => previous[p.path] !== p.date).length} page date(s)).`);
  else console.log(`\n${path.relative(root, file)} already agrees.`);
  process.exit(0);
}

if (flags.check) {
  if (!resolved.some((page) => page.source !== "previous" && page.source !== "unknown")) {
    console.warn("build-sitemap-dates: no git history to read - kept the committed dates, nothing checked");
    process.exit(0);
  }
  if (problems.length) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    console.error(`build-sitemap-dates: ${path.relative(root, file)} disagrees with git (${problems.length} problem(s))`);
    process.exit(1);
  }
  console.log(`✓ sitemap dates agree with git (${resolved.map((page) => `${page.path} ${page.date}`).join(", ")})`);
  process.exit(0);
}

if (next === xml) {
  console.log(`✓ sitemap dates unchanged (${resolved.map((page) => `${page.path} ${page.date}`).join(", ")})`);
  process.exit(0);
}
writeFileSync(file, next);
for (const page of resolved) {
  if (previous[page.path] !== page.date) {
    console.log(`  ${page.path}  ${previous[page.path] || "(none)"} -> ${page.date}`);
  }
}
console.log(`✓ wrote ${path.relative(root, file)}`);
