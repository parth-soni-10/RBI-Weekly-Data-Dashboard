// tests/sitemap-dates.test.mjs - the sitemap dates of /about, /contact and
// /privacy come from each page's own last commit, never from a typed date.
//
// The failure this pins is quiet: a hand-typed date goes stale while the page
// changes, or gets bumped while it does not, and Google is told something the
// repository can disprove. So the check is: the committed sitemap agrees with
// `git log -1 --format=%cs -- <page>`, a bad format or a future date fails the
// tool, and the two edge rules hold (a commit dated ahead of today is clamped;
// a page with no commit shares the newest page date).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import dates from "../scripts/sitemap-dates.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "build-sitemap-dates.mjs");
const SITEMAP = path.join(ROOT, "public", "sitemap.xml");
const xml = readFileSync(SITEMAP, "utf8");
const WRITTEN = ["/about", "/contact", "/privacy"];

function checkStatus(file) {
  try {
    execFileSync(process.execPath, [TOOL, "--check", "--file", file], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: "pipe",
    });
    return 0;
  } catch (error) {
    return error.status;
  }
}

function withSitemap(edit, fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "sitemap-dates-"));
  const file = path.join(dir, "sitemap.xml");
  writeFileSync(file, edit(xml), "utf8");
  try {
    return fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("every written page's sitemap date is its own commit date", () => {
  const previous = dates.sitemapDates(xml);
  const resolved = dates.resolveDocPageDates({ previous });
  for (const page of resolved) {
    assert.ok(WRITTEN.includes(page.path), `unexpected page ${page.path}`);
    assert.ok(page.date, `${page.path} has a date`);
    assert.match(page.date, /^\d{4}-\d{2}-\d{2}$/, `${page.path} is YYYY-MM-DD`);
    assert.equal(previous[page.path], page.date, `${page.path} sitemap date equals git`);
  }
  assert.deepEqual(dates.describeProblems(previous, resolved), [], "the committed sitemap is honest");
  assert.equal(checkStatus(SITEMAP), 0, "--check passes on the committed sitemap");
});

test("a date in the wrong format fails the check", () => {
  const aboutDate = dates.sitemapDates(xml)["/about"];
  const status = withSitemap(
    (source) => source.replace(`<lastmod>${aboutDate}</lastmod>`, "<lastmod>2026-1-5</lastmod>"),
    checkStatus
  );
  assert.equal(status, 1, "--check fails on a non-ISO date");
});

test("a future date fails the check", () => {
  const aboutDate = dates.sitemapDates(xml)["/about"];
  const status = withSitemap(
    (source) => source.replace(`<lastmod>${aboutDate}</lastmod>`, "<lastmod>2099-01-01</lastmod>"),
    checkStatus
  );
  assert.equal(status, 1, "--check fails on a date after today");
});

test("a commit dated ahead of today is clamped to today", () => {
  const resolved = dates.resolveDocPageDates({
    git: () => "2099-01-01",
    today: "2026-12-11",
    previous: {},
  });
  for (const page of resolved) {
    assert.equal(page.date, "2026-12-11", `${page.path} is clamped`);
    assert.equal(page.source, "git-clamped");
  }
});

test("a page with no commit takes the newest page date, shared by every fallback", () => {
  const git = (file) => (file.endsWith("about.html") ? "2026-12-10" : null);
  const resolved = dates.resolveDocPageDates({ git, today: "2026-12-11", previous: {} });
  const byPath = Object.fromEntries(resolved.map((page) => [page.path, page]));
  assert.equal(byPath["/about"].date, "2026-12-10");
  assert.equal(byPath["/about"].source, "git");
  assert.equal(byPath["/contact"].date, "2026-12-10");
  assert.equal(byPath["/contact"].source, "fallback");
  assert.equal(byPath["/privacy"].date, byPath["/contact"].date, "the fallbacks share one date");
  assert.equal(byPath["/privacy"].source, "fallback");
});

test("with no history to read, the committed dates are kept rather than invented", () => {
  const resolved = dates.resolveDocPageDates({
    git: () => null,
    today: "2026-12-11",
    previous: { "/about": "2026-12-09" },
  });
  assert.equal(resolved.find((page) => page.path === "/about").date, "2026-12-09");
  assert.equal(resolved.find((page) => page.path === "/about").source, "previous");
  assert.equal(resolved.find((page) => page.path === "/contact").date, null);
});

test("a bad format is reported as one, not as a disagreement", () => {
  const resolved = dates.resolveDocPageDates({
    git: () => null,
    today: "2026-12-11",
    previous: { "/about": "2026-1-5" },
  });
  const problems = dates.describeProblems({ "/about": "2026-1-5" }, resolved, "2026-12-11");
  assert.ok(problems.some((problem) => /not a YYYY-MM-DD date/.test(problem)), problems.join("; "));
});

test("only the three written pages are rewritten", () => {
  const moved = [
    { path: "/about", date: "2020-01-01" },
    { path: "/contact", date: "2020-01-02" },
    { path: "/privacy", date: "2020-01-03" },
  ];
  const { xml: next, changes } = dates.applySitemapDates(xml, moved);
  assert.ok(next.includes("<lastmod>2020-01-01</lastmod>"));
  assert.ok(next.includes("<lastmod>2020-01-03</lastmod>"));
  assert.equal(changes.filter((change) => change.written).length, 3);

  const others = (source) =>
    [...source.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)]
      .map((match) => [match[1], match[2]])
      .filter(([loc]) => !WRITTEN.includes(new URL(loc).pathname));
  assert.deepEqual(others(next), others(xml), "the home page and every week keep their date");
});

test("a shallow clone does not date every page with the deploy's own commit", () => {
  // A depth-1 clone's newest commit has no parent, so `git log -1 -- <file>`
  // reports that commit for EVERY file. The deployed sitemap once carried the
  // deploy's date on all three pages because of it. With no history to trust,
  // the committed dates must be kept.
  const dir = mkdtempSync(path.join(tmpdir(), "sitemap-shallow-"));
  const repo = path.join(dir, "repo");
  const clone = path.join(dir, "clone");
  mkdirSync(path.join(repo, "public"), { recursive: true });
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
      cwd: repo,
      encoding: "utf8",
      stdio: "pipe",
    });
  try {
    writeFileSync(path.join(repo, "public", "about.html"), "<p>about</p>");
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    writeFileSync(path.join(repo, "public", "contact.html"), "<p>contact</p>");
    git("add", ".");
    git("commit", "-q", "-m", "second");
    execFileSync("git", ["clone", "-q", "--depth", "1", pathToFileURL(repo).href, clone], {
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.equal(
      dates.gitDate("public/about.html", { root: clone }),
      null,
      "a shallow clone's history is not read"
    );
    const previous = { "/about": "2026-01-02", "/contact": "2026-01-02", "/privacy": "2026-01-02" };
    const resolved = dates.resolveDocPageDates({ root: clone, previous });
    for (const page of resolved) {
      assert.equal(page.date, "2026-01-02", `${page.path} keeps the committed date`);
      assert.equal(page.source, "previous");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--print shows old and new and writes nothing", () => {
  const before = readFileSync(SITEMAP, "utf8");
  const out = execFileSync(process.execPath, [TOOL, "--print"], { cwd: ROOT, encoding: "utf8" });
  for (const page of WRITTEN) assert.ok(out.includes(page), `${page} is printed`);
  assert.ok(out.includes("->"), "old and new are shown");
  assert.equal(readFileSync(SITEMAP, "utf8"), before, "the sitemap is untouched");
});
