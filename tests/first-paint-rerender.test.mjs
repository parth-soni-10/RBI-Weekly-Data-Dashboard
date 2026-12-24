// tests/first-paint-rerender.test.mjs - the first paint is not re-painted.
//
// app.js used to rewrite the baked trend card and week-changes list on every
// load even when the committed data had not changed. Lighthouse then measured
// a new largest-contentful element about 3s after first paint, on the same
// words that were already in the HTML. The guard skips the DOM write when the
// markup is identical; a newer week merged by Reload data still re-renders.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const app = read("public/app.js");
const html = read("public/index.html");
const data = JSON.parse(read("public/rbi-data.json"));
const { build, render, whenText, buildTrend, renderTrend } = require("../public/week-changes.js");

const norm = (s) => s.replace(/>\s+</g, "><").replace(/\s+/g, " ").trim();

test("the baked week-changes list and date pair match what app.js would render", () => {
  const model = build(data.records);
  const block = html.match(/<!-- chg:start -->([\s\S]*?)<!-- chg:end -->/);
  assert.ok(block, "the card has its generated block");
  assert.equal(norm(block[1]), norm(render(model)), "the list matches its bake, so load writes nothing");
  const when = html.match(/<div class="chg-when" id="chg-when">([^<]*)<\/div>/);
  assert.ok(when, "the date pair is baked");
  assert.equal(when[1], whenText(model));
});

test("the baked trend card matches what app.js would render", () => {
  const block = html.match(/<!-- trend:start -->([\s\S]*?)<!-- trend:end -->/);
  assert.ok(block, "the trend card has its generated block");
  assert.equal(norm(block[1]), norm(renderTrend(buildTrend(data.records))), "the card matches its bake, so load writes nothing");
});

test("app.js keeps the guard for both renders and only writes on a change", () => {
  assert.ok(app.includes("const normHtml = s => s.replace(/<!--[\\s\\S]*?-->/g, '').replace(/>\\s+</g, '><').replace(/\\s+/g, ' ').trim();"));
  assert.ok(html.includes("<!-- chg:start -->"), "baked markers sit inside the list, so the comparison strips comments");
  assert.match(app, /if\(html && normHtml\(list\.innerHTML\) !== normHtml\(html\)\) list\.innerHTML = html;/);
  assert.match(app, /if\(when && when\.textContent !== whenNext\) when\.textContent = whenNext;/);
  assert.match(app, /const cur = box\.querySelector\('\.trend-inner'\);\s*if\(cur && normHtml\(cur\.outerHTML\) === normHtml\(next\)\) return;/);
  assert.match(app, /box\.innerHTML = next;/);
});
