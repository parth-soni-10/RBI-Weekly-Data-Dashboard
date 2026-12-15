// tests/split-files.test.mjs - the two god-file splits that could be proved.
//
// `scripts/build/make-week-pages.js` (787 lines) and `netlify/functions/fetch-data.js`
// (755) each carried a second job. Both were split without touching the bytes
// they produce: every week page, the sitemap, /this-week and its embed were
// regenerated and diffed, and the scraper was run over the same stubbed pages in
// both versions and its results diffed.
//
// `public/app.js` was NOT split. Its code is reached through script tags that
// `index.html` and `boot.js` list in order, so moving it changes the page's own
// bytes by construction - there is no way to prove the page identical. It stays
// one file, as item 337 allows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

test("the week page builders live in scripts/lib/week-pages.js", () => {
  const lib = require("../scripts/lib/week-pages.js");
  const cli = read("scripts/build/make-week-pages.js");
  assert.match(cli, /require\("\.\.\/lib\/week-pages\.js"\)/);
  assert.doesNotMatch(cli, /function buildWeekPage\(/, "the CLI no longer carries the template");
  assert.equal(typeof lib.buildWeekPage, "function");
  assert.equal(typeof lib.buildThisWeekPage, "function");
  assert.equal(typeof lib.buildWeekEmbed, "function");
  assert.ok(cli.split("\n").length < 300, "the CLI is the dates and the writes, not the templates");
});

test("the WSS HTML view lives in _utils/wss-html.js", () => {
  const html = require("../netlify/functions/_utils/wss-html.js");
  const scraper = read("netlify/functions/fetch-data.js");
  assert.match(scraper, /require\("\.\/_utils\/wss-html"\)/);
  assert.doesNotMatch(scraper, /function parseWssHtml\(/, "one copy of the parser");
  assert.equal(typeof html.parseWssHtml, "function");
  assert.equal(typeof html.reservesFromHtmlView, "function");
  assert.equal(typeof html.rbiGet, "function");
});

test("public/app.js stays one file, because a split changes the page's bytes", () => {
  // The reason is in CLAUDE.md and in the commit message; this pin stops a later
  // tidy-up from splitting it as if the proof had covered it.
  assert.ok(existsSync(path.join(ROOT, "public", "app.js")));
  const boot = read("public/boot.js");
  assert.match(boot, /app\.js/, "app.js is still loaded as one script");
});
