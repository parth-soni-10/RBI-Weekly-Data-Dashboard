// tests/citation-links.test.mjs - the PM CARES citations must not go dead.
//
// The six audited accounts once pointed at
// `https://pmcares.gov.in/assets/donation/pdf/...`, a folder the Fund later
// removed: all six answered 404 while the page still claimed they were the
// audited statements. They now point at the Fund's current `/assets/pdf/`
// folder. This test guards that:
//
//   - the page still carries the six audited-account links, and each one has a
//     saved status in tests/fixtures/pmcares-links.json;
//   - no saved status is a 404, and no page link is missing from the saved list
//     (a new link must be checked and added, so a dead one cannot slip in);
//   - every HTML file under public/ is read, so a citation on a page other than
//     the home page or /about is not invisible;
//   - the old `/assets/donation/pdf/` path is gone from every page.
//
// The suite reads the saved snapshot, not the network: a live HTTP check in a
// test is slow and can fail for reasons that are not the page's fault. The file
// records the day every link answered 200 (`checked_at`). Re-run the check and
// update the file when the Fund changes its folder.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const saved = JSON.parse(readFileSync(path.join(ROOT, "tests", "fixtures", "pmcares-links.json"), "utf8"));
const indexHtml = readFileSync(path.join(PUBLIC, "index.html"), "utf8");

/** Every .html file under `dir`, subfolders too - the set scripts/check/check-citations.js reads. */
function htmlPages(dir = PUBLIC) {
  const found = {};
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".html")) found[path.relative(PUBLIC, full)] = readFileSync(full, "utf8");
    }
  };
  walk(dir);
  return found;
}
const pages = htmlPages();

/** Every unique pmcares.gov.in href in a page. */
function pmcaresLinks(html) {
  return [...new Set(
    [...String(html).matchAll(/href=["'](https:\/\/pmcares\.gov\.in\/[^"']+)["']/g)].map((m) => m[1])
  )].sort();
}

/** Every problem with a page's links against the saved snapshot. */
function linkProblems(links, snapshot) {
  const problems = [];
  for (const url of links) {
    const entry = snapshot.links[url];
    if (!entry) problems.push(`${url}: not in the saved list - check it and add it`);
    else if (entry.status === 404) problems.push(`${url}: saved status is 404`);
    else if (!(entry.status >= 200 && entry.status < 400)) problems.push(`${url}: saved status is ${entry.status}`);
  }
  return problems;
}

test("the six audited-account links are present and were live when checked", () => {
  const accounts = Object.entries(saved.links)
    .filter(([, entry]) => entry.kind === "audited-account")
    .map(([url]) => url);
  assert.equal(accounts.length, 6, "the saved list has the six financial years");
  const onPage = pmcaresLinks(indexHtml);
  for (const url of accounts) {
    assert.ok(onPage.includes(url), `${url} is linked from the PM CARES section`);
    assert.equal(saved.links[url].status, 200, `${url} answered 200 on ${saved.checked_at}`);
    assert.equal(saved.links[url].type, "application/pdf", `${url} is a PDF`);
  }
});

test("every PM CARES link on every page has a saved, live status", () => {
  for (const [name, html] of Object.entries(pages)) {
    const links = pmcaresLinks(html);
    if (!links.length) continue;
    assert.deepEqual(linkProblems(links, saved), [], `${name} citations are live`);
  }
  assert.ok(pmcaresLinks(indexHtml).length > 0, "index.html has a PM CARES citation");
  for (const [url, entry] of Object.entries(saved.links)) {
    assert.notEqual(entry.status, 404, `${url} is not a dead link`);
  }
});

test("a new or dead link fails the check", () => {
  const links = [...pmcaresLinks(indexHtml), "https://pmcares.gov.in/assets/pdf/New_Account.pdf"];
  const problems = linkProblems(links, saved);
  assert.ok(problems.some((p) => /New_Account\.pdf: not in the saved list/.test(p)), problems.join("; "));

  const withDead = { ...saved, links: { ...saved.links } };
  const first = links[0];
  withDead.links[first] = { ...withDead.links[first], status: 404 };
  assert.ok(linkProblems([first], withDead).some((p) => /saved status is 404/.test(p)));
});

// The saved status must be the document the address promises: a 200 HTML page
// saved against a PDF address would pass the status check and still leave the
// page's "open the PDF for the year you need" claim resting on nothing.
test("each saved entry records the document its address promises", () => {
  for (const [url, entry] of Object.entries(saved.links)) {
    const isPage = entry.kind === "official-page";
    assert.equal(entry.type, isPage ? "text/html" : "application/pdf", `${url} is saved as ${isPage ? "a page" : "a PDF"}`);
  }
});

// The live checker and this test must read the same files. When the checker
// walked only public/*.html, a citation added to a dated page or an embed was
// checked by nobody, and the two halves could disagree without a failure.
test("the live checker reads every page this test reads", async () => {
  const { collectLinks } = await import("../scripts/check/check-citations.js");
  const fromPages = [...new Set(Object.values(pages).flatMap(pmcaresLinks))].sort();
  assert.deepEqual(collectLinks(), fromPages, "both halves see every PM CARES link on every page");
});

// The snapshot above cannot notice a link that dies after it was taken, which
// is how the six accounts broke the first time. scripts/check/check-citations.js is
// the live half: a scheduled run that fetches every address and fails the run
// on a dead one. These checks pin that it exists, that it judges a result
// correctly, and that a schedule runs it.
test("the live citation check answers a dead link with a failure", async () => {
  const { problemsFor } = await import("../scripts/check/check-citations.js");
  const live = { status: 200, type: "application/pdf" };
  assert.deepEqual(problemsFor(["https://pmcares.gov.in/assets/pdf/A.pdf"], { "https://pmcares.gov.in/assets/pdf/A.pdf": live }), []);
  const dead = problemsFor(["https://pmcares.gov.in/assets/pdf/A.pdf"], {
    "https://pmcares.gov.in/assets/pdf/A.pdf": { status: 404, type: "text/html" },
  });
  assert.ok(dead.some((p) => /answered 404/.test(p)), dead.join("; "));
  const html = problemsFor(["https://pmcares.gov.in/assets/pdf/A.pdf"], {
    "https://pmcares.gov.in/assets/pdf/A.pdf": { status: 200, type: "text/html" },
  });
  assert.ok(html.some((p) => /not a PDF/.test(p)), "a 200 HTML login page is not the document");
  const silent = problemsFor(["https://pmcares.gov.in/assets/pdf/A.pdf"], {
    "https://pmcares.gov.in/assets/pdf/A.pdf": { error: "timed out" },
  });
  assert.ok(silent.some((p) => /timed out/.test(p)), silent.join("; "));
});

// One cited source blocks every script with a bot challenge: `data.worldbank.org`
// answers 403 "Just a moment..." to curl and to headless Chrome, while a real
// browser opens the indicator page. That is a page a person can read, so the
// checker must not fail the weekly run on it - and it must still fail on a 404.
test("a 403 from a browser-only host means \"needs a browser\", not a dead link", async () => {
  const { collectBrowserOnlyLinks, browserOnlyProblems } = await import("../scripts/check/check-citations.js");
  const url = "https://data.worldbank.org/indicator/DT.DOD.DECT.CD";
  assert.ok(collectBrowserOnlyLinks().includes(url), "/about still cites the World Bank indicator and the checker reads it");
  assert.deepEqual(browserOnlyProblems([url], { [url]: { status: 403, type: "text/html" } }), [], "the challenge is accepted");
  assert.deepEqual(browserOnlyProblems([url], { [url]: { status: 200, type: "text/html" } }), [], "a page that answers is fine");
  const gone = browserOnlyProblems([url], { [url]: { status: 404, type: "text/html" } });
  assert.ok(gone.some((p) => /answered 404/.test(p)), "a moved page still fails the run");
});

test("a schedule runs the live citation check", () => {
  const workflow = readFileSync(path.join(ROOT, ".github", "workflows", "citation-links.yml"), "utf8");
  assert.match(workflow, /cron:\s*"0 6 \* \* 1"/, "it runs every Monday morning");
  assert.match(workflow, /run: node scripts\/check\/check-citations\.js/, "it runs the checker");
  assert.doesNotMatch(workflow, /pull_request/, "a slow host must not turn a pull request red");
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts.citations, "node scripts/check/check-citations.js", "npm run citations checks it by hand");
});

test("the removed /assets/donation/pdf/ path is gone from every page", () => {
  for (const [name, html] of Object.entries(pages)) {
    assert.doesNotMatch(html, /pmcares\.gov\.in\/assets\/donation\/pdf\//, `${name} has no dead donation path`);
  }
});
