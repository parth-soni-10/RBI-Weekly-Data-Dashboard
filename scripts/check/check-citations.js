#!/usr/bin/env node
/**
 * check-citations.js - prove the PM CARES citation links still answer.
 *
 * The page cites the Fund's own audited Receipt and Payment Accounts, and
 * `tests/citation-links.test.mjs` guards them against a saved snapshot in
 * `tests/fixtures/pmcares-links.json`. A snapshot cannot notice a link that
 * dies *after* it was taken, which is exactly how the six accounts broke once
 * before: the Fund removed `/assets/donation/pdf/` and every citation answered
 * 404 while the page still called them the audited statements. This is the
 * live half of that guard.
 *
 *   node scripts/check/check-citations.js            # check, exit 1 on a dead link
 *   node scripts/check/check-citations.js --update   # check, then rewrite the snapshot
 *
 * A Range request keeps it cheap: the Trust Deed alone is 26 MB, and only the
 * status, the content type and the first bytes matter here. Run it weekly
 * (`.github/workflows/citation-links.yml`); the test suite stays offline so a
 * slow or blocked host cannot turn a pull request red for a reason that is not
 * the page's fault.
 *
 * One citation is behind a bot challenge: `/about` links the World Bank's
 * external-debt indicator, and `data.worldbank.org` answers 403 with a
 * Cloudflare "Just a moment..." page to every script while a real browser
 * opens it normally. A 403 from a host in `BROWSER_ONLY` means "needs a
 * browser", not "the page is gone" - only a 404 or a 5xx still fails.
 */
const fs = require("fs");
const path = require("path");
const { dublinDate } = require("../../netlify/functions/_utils/dublin-date");

const ROOT = path.join(__dirname, "..", "..");
const PUBLIC = path.join(ROOT, "public");
const FIXTURE = path.join(ROOT, "tests", "fixtures", "pmcares-links.json");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * Hosts that put a bot challenge in front of every client that is not a
 * browser: curl, Node's fetch and headless Chrome all get a 403 "Just a
 * moment..." page, while a person's browser loads the page. A 403 on one of
 * these is the challenge, not a dead citation.
 */
const BROWSER_ONLY = new Map([
  ["data.worldbank.org", "Cloudflare challenge: 403 to any script, opens in a browser"],
]);

/** Every .html file under `dir`, subfolders too (`forex-reserves/`, `embed/`). */
function htmlFiles(dir = PUBLIC) {
  const files = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".html")) files.push(full);
    }
  };
  walk(dir);
  return files;
}

/**
 * Every unique pmcares.gov.in address linked from `dir` - every HTML file
 * under `public/`, subfolders too (`forex-reserves/`, `embed/`). A citation on
 * a page the checker does not read is a link nobody checks, so the walk is the
 * whole site and `tests/citation-links.test.mjs` reads the same set.
 */
function collectLinks(dir = PUBLIC) {
  const links = new Set();
  for (const file of htmlFiles(dir)) {
    const html = fs.readFileSync(file, "utf8");
    for (const match of html.matchAll(/href=["'](https:\/\/pmcares\.gov\.in\/[^"']+)["']/g)) links.add(match[1]);
  }
  return [...links].sort();
}

/**
 * Every link on a browser-only host. These are real citations, so they are
 * checked, but their status alone cannot judge them - see BROWSER_ONLY.
 */
function collectBrowserOnlyLinks(dir = PUBLIC) {
  const links = new Set();
  for (const file of htmlFiles(dir)) {
    const html = fs.readFileSync(file, "utf8");
    for (const match of html.matchAll(/href=["'](https:\/\/[^"']+)["']/g)) {
      let host;
      try {
        host = new URL(match[1]).host;
      } catch {
        continue;
      }
      if (BROWSER_ONLY.has(host)) links.add(match[1]);
    }
  }
  return [...links].sort();
}

/**
 * What is wrong with a set of results. Pure, so the test can call it.
 * `result` is `{ status, type }`; `null` means the address did not answer.
 */
function problemsFor(urls, results) {
  const problems = [];
  for (const url of urls) {
    const result = results[url];
    if (!result) {
      problems.push(`${url}: no result`);
      continue;
    }
    if (result.error) {
      problems.push(`${url}: ${result.error}`);
      continue;
    }
    if (!(result.status >= 200 && result.status < 300)) {
      problems.push(`${url}: answered ${result.status}`);
    } else if (/\.pdf$/i.test(url) && !/pdf/i.test(result.type || "")) {
      problems.push(`${url}: answered ${result.status} as ${result.type || "no type"}, not a PDF`);
    }
  }
  return problems;
}

/**
 * What is wrong with a browser-only citation. A 403 is the host's challenge
 * talking to a script, not a dead page; a 404, a 5xx or no answer still fails.
 */
function browserOnlyProblems(urls, results) {
  const problems = [];
  for (const url of urls) {
    const result = results[url];
    if (!result) problems.push(`${url}: no result`);
    else if (result.error) problems.push(`${url}: ${result.error}`);
    else if (result.status === 403) continue;
    else if (!(result.status >= 200 && result.status < 400)) problems.push(`${url}: answered ${result.status}`);
  }
  return problems;
}

/** One address, one request. A Range keeps a 26 MB PDF to a few bytes. */
async function checkOne(url) {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": UA, range: "bytes=0-1023" },
      signal: AbortSignal.timeout(45000),
    });
    // Some hosts refuse Range; the status and type are already in hand.
    return { status: response.status, type: response.headers.get("content-type") || "" };
  } catch (error) {
    return { error: error.name === "TimeoutError" ? "timed out" : error.message };
  }
}

/**
 * The Dublin calendar day, the repo's own rule for a published date
 * (netlify/functions/_utils/dublin-date.js - not a second copy of the zone rule).
 */
function today() {
  return dublinDate(new Date());
}

async function main() {
  const update = process.argv.includes("--update");
  const urls = collectLinks();
  if (!urls.length) {
    console.error("check-citations: no pmcares.gov.in links found in public/**/*.html");
    process.exit(1);
  }

  const saved = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  const results = {};
  for (const url of urls) {
    results[url] = await checkOne(url);
    const result = results[url];
    const shown = result.error ? result.error : `${result.status} ${result.type}`;
    console.log(`${shown.padEnd(34)} ${url}`);
  }

  // The browser-only citations are checked too: a 403 from their host is the
  // challenge, a 404 is still a dead source.
  const browserOnly = collectBrowserOnlyLinks();
  for (const url of browserOnly) {
    results[url] = await checkOne(url);
    const result = results[url];
    const shown = result.error ? result.error : `${result.status} ${result.type}`;
    const note = result.status === 403 ? ` (needs a browser: ${BROWSER_ONLY.get(new URL(url).host)})` : "";
    console.log(`${shown.padEnd(34)} ${url}${note}`);
  }

  const problems = problemsFor(urls, results);
  problems.push(...browserOnlyProblems(browserOnly, results));
  // A page link the snapshot never saw is a link nobody checked.
  for (const url of urls) {
    if (!saved.links[url] && !update) problems.push(`${url}: not in ${path.relative(ROOT, FIXTURE)} - check it and add it`);
  }

  if (update && !problems.some((problem) => /answered|timed out|not a PDF|no result/.test(problem))) {
    const links = {};
    for (const url of urls) {
      // Keep what the snapshot already knows about the document (kind, fy,
      // title); replace only what this run measured.
      links[url] = {
        ...(saved.links[url] || {}),
        // 206 is this check's own Range request being honoured; the address
        // answered, so the snapshot records the plain 200 it stands for.
        status: results[url].status === 206 ? 200 : results[url].status,
        type: results[url].type.split(";")[0].trim(),
      };
    }
    const checkedAt = today();
    fs.writeFileSync(
      FIXTURE,
      `${JSON.stringify(
        {
          checked_at: checkedAt,
          note: `Saved status of every PM CARES link on the site, checked with a GET on ${checkedAt} by scripts/check/check-citations.js. The test suite reads this snapshot instead of the network, so the check is deterministic. Re-run \`npm run citations -- --update\` when the Fund changes its download folder.`,
          links,
        },
        null,
        2
      )}\n`
    );
    console.log(`\nsnapshot updated: ${path.relative(ROOT, FIXTURE)} (${checkedAt}, ${urls.length} links)`);
  }

  if (problems.length) {
    console.error(`\n${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log(`\n\u2713 ${urls.length} citation link(s) answer and hold their document`);
  if (browserOnly.length) {
    console.log(`  ${browserOnly.length} browser-only link(s) checked; a 403 from the host's challenge is accepted`);
  }
}

module.exports = { collectLinks, collectBrowserOnlyLinks, problemsFor, browserOnlyProblems, checkOne };

if (require.main === module) {
  main().catch((error) => {
    console.error(`check-citations: ${error.message}`);
    process.exit(1);
  });
}
