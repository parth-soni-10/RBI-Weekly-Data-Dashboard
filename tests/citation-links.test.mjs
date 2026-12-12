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
//   - the old `/assets/donation/pdf/` path is gone from every page.
//
// The suite reads the saved snapshot, not the network: a live HTTP check in a
// test is slow and can fail for reasons that are not the page's fault. The file
// records that every link answered 200 on 2026-12-12. Re-run the check and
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
const aboutHtml = readFileSync(path.join(PUBLIC, "about.html"), "utf8");
const pages = { "index.html": indexHtml, "about.html": aboutHtml };

/** Every unique pmcares.gov.in href in a page. */
function pmcaresLinks(html) {
  return [...new Set(
    [...String(html).matchAll(/href="(https:\/\/pmcares\.gov\.in\/[^"]+)"/g)].map((m) => m[1])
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

test("every PM CARES link on the page has a saved, live status", () => {
  for (const [name, html] of Object.entries(pages)) {
    const links = pmcaresLinks(html);
    assert.ok(links.length > 0, `${name} has a PM CARES citation`);
    assert.deepEqual(linkProblems(links, saved), [], `${name} citations are live`);
  }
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

test("the removed /assets/donation/pdf/ path is gone from every page", () => {
  for (const name of readdirSync(PUBLIC).filter((file) => file.endsWith(".html"))) {
    const html = readFileSync(path.join(PUBLIC, name), "utf8");
    assert.doesNotMatch(html, /pmcares\.gov\.in\/assets\/donation\/pdf\//, `${name} has no dead donation path`);
  }
});
