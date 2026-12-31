// tests/plain-wording.test.mjs - developer filenames do not reach normal users (item 414).
//
// Placeholder text on the page used to name the internal functions or files:
// "awaiting fetch-gsec.json", "series from fetch-gsec", "once fetch-external-debt
// returns data", "awaiting data - fetch RBI + crude first". A reader does not
// know those names. They now read plain words such as "not loaded yet". The
// filenames stay in the collapsed Pipeline log, where a technical reader can
// still find them.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const html = read("public/index.html");
const app = read("public/app.js");

/** The words a reader sees on the page: comments, scripts, styles and tags removed. */
function visibleText(source) {
  return source
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("visible page text contains no fetch-* filename or developer placeholder", () => {
  const text = visibleText(html);
  assert.doesNotMatch(text, /\bfetch-[a-z0-9-]+/i, "no internal function name in visible text");
  assert.doesNotMatch(text, /\b[a-z0-9-]+\.json\b/i, "no .json filename in visible text");
  assert.doesNotMatch(text, /awaiting fetch/i);
  assert.doesNotMatch(text, /awaiting records/i);
  assert.doesNotMatch(text, /Pipeline status/i);
  assert.match(text, /not loaded yet/i, "plain waiting words are shown instead");
  assert.doesNotMatch(text, /this source has not answered yet/i);
  assert.match(html, /<div class="status-pill" id="status-pill" title="Data status">/);
});

test("app.js user placeholders use plain words, not filenames", () => {
  for (const old of [
    "awaiting data - fetch RBI + crude first",
    "awaiting crude pipeline",
    "awaiting fetch-fx-intervention.json",
    "awaiting records + forward book",
    "awaiting records",
    "awaiting forward book",
    "live-checked via fetch-gsec.js",
  ]) {
    assert.ok(!app.includes(old), `old developer placeholder is gone: ${old}`);
  }
  assert.match(app, /'this source has not answered yet'/);
  assert.match(app, /'waiting for the weekly reserves and crude price data'/);
  assert.match(app, /'waiting for the crude price data'/);
  assert.match(app, /'waiting for the weekly reserves and forward book'/);
  assert.match(app, /'waiting for the weekly reserves, gold and forward book'/);
  const repo = app.match(/getElementById\('repo-rate-detail'\)\.textContent\s*=\s*\n?\s*`([^`]+)`/);
  assert.ok(repo, "the repo-rate detail text is still written");
  assert.doesNotMatch(repo[1], /fetch-/, "the repo-rate detail names no internal function");
});

test("the collapsed Pipeline log still carries the filenames for a technical reader", () => {
  assert.match(html, /<summary>Pipeline log<\/summary>/);
  assert.match(app, /appendLog\(`Loading \$\{DATA_URL\}…`\)/, "the log still names rbi-data.json via DATA_URL");
  assert.match(app, /appendLog\('Warning - Could not re-read ' \+ DATA_URL[\s\S]*?'warn'\)/, "a failed re-read logs the filename");
  assert.match(app, /appendLog\(`OK - Loaded \$\{records\.length\} week[\s\S]*?from \$\{DATA_URL\}[\s\S]*?'ok'\)/, "the success log names the file");
});

test("status messages use words, not emoji glyphs as icons", () => {
  assert.doesNotMatch(app, /[✓✗⚠ℹ]/, "app.js has no tick, cross, warning or info glyph");
  assert.doesNotMatch(html, /[✓✗⚠ℹ]/, "index.html has no status glyph");
});
