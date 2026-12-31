// tests/generated-files-guard.test.mjs - generated files are generator outputs.
//
// A cleanup/minify tool must never edit a generated file: a trial cleanup
// rewrote `createIcons: createIcons` to shorthand inside public/icons.js and
// broke the icon subset freshness test. This guard keeps every generated file
// pinned to its builder, so any edit by a cleanup tool (or by hand) fails here.
// Fix a failure by changing the generator, then re-running it:
//   npm run icons  (public/icons.js)
//   npm run pages  (week pages, /this-week, embed, sitemap.xml)
//   npm run rss    (public/feed.xml)
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const data = JSON.parse(read("public/rbi-data.json"));

const {
  buildWeekPages,
  buildThisWeekPage,
  buildWeekEmbed,
  buildSitemap,
  THIS_WEEK,
  EMBED_WEEK,
  SITEMAP,
} = require("../scripts/build/make-week-pages.js");
const { buildFeed } = require("../scripts/build/make-rss.js");

test("generated icons.js matches make-icons output (cleanup tools must skip it)", () => {
  const run = spawnSync(process.execPath, [path.join(ROOT, "scripts", "build", "make-icons.js"), "--check"], {
    encoding: "utf8",
  });
  assert.equal(
    run.status,
    0,
    `public/icons.js is a generated file and does not match scripts/build/make-icons.js.\n` +
      `Do not edit it with a cleanup tool; run \`npm run icons\`.\n${run.stdout || ""}${run.stderr || ""}`
  );
});

test("generated week pages, this-week, embed and sitemap match make-week-pages output", () => {
  const pages = buildWeekPages(data.records);
  for (const [relative, html] of pages) {
    assert.equal(read(relative), html, `${relative} is generated; run \`npm run pages\` instead of editing it`);
  }
  const dated = data.records
    .filter((record) => record && /^\d{4}-\d{2}-\d{2}$/.test(String(record.date)))
    .sort((a, b) => a.date.localeCompare(b.date));
  const newest = dated[dated.length - 1];
  const newestBefore = dated.length > 1 ? dated[dated.length - 2] : null;
  const shared = { records: dated, dataUpdatedAt: data.data_updated_at || data.fetched_at };
  assert.equal(read(THIS_WEEK), buildThisWeekPage(newest, newestBefore, shared), `${THIS_WEEK} is generated; run \`npm run pages\``);
  assert.equal(read(EMBED_WEEK), buildWeekEmbed(newest, newestBefore), `${EMBED_WEEK} is generated; run \`npm run pages\``);
  const sitemap = buildSitemap({ records: data.records, dataUpdatedAt: data.data_updated_at });
  assert.equal(read(SITEMAP), sitemap, `${SITEMAP} is generated; run \`npm run pages\``);
});

test("generated feed.xml matches make-rss output", () => {
  const feed = buildFeed(data.records).text;
  assert.equal(read("public/feed.xml"), feed, "public/feed.xml is generated; run `npm run rss` instead of editing it");
});
