// tests/print-layout.test.mjs - the printed report at 1280 px and 816 px.
//
// The old print CSS had no @page margin, left .print-vintage position:fixed
// (so it repeated on every sheet), and never forced the below-the-fold reveal
// blocks visible: a print taken without scrolling printed only the first page
// and four blank pages. Tables could split through a row and a lone button
// could land on its own page. These assertions pin the fixes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

function block(source, start) {
  const at = source.indexOf(start);
  assert.ok(at >= 0, `${start} is present`);
  let depth = 0;
  for (let i = source.indexOf("{", at); i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (!depth) return source.slice(at, i + 1);
    }
  }
  assert.fail(`unbalanced braces after ${start}`);
}

const styles = read("public/styles.css");
const pages = read("public/pages.css");
const print = block(styles, "@media print{");

test("print has one explicit page margin for every sheet", () => {
  assert.match(styles, /@page\{size:auto;margin:12mm\}/);
});

test("print forces every reveal block visible instead of leaving blank pages", () => {
  assert.match(print, /\.reveal-ready \[data-reveal\]\{opacity:1!important;transform:none!important;transition:none!important\}/);
});

test("the print vintage prints once at the end, not fixed on every page", () => {
  const vintage = print.match(/\.print-vintage\{[^}]*\}/);
  assert.ok(vintage, "the print-vintage rule is in the print block");
  assert.match(vintage[0], /position:static/);
  assert.doesNotMatch(vintage[0], /position:fixed/);
});

test("print tables keep rows whole, repeat the header and do not clip inside a scroll box", () => {
  assert.match(print, /\.tbl-wrap\{[^}]*overflow:visible[^}]*break-inside:auto/);
  assert.match(print, /\.tbl-scroll\{overflow:visible\}/);
  assert.match(print, /thead\{display:table-header-group\}/);
  assert.match(print, /tr\{break-inside:avoid\}/);
  assert.match(print, /h1,h2,h3,h4,[^{]*\{break-after:avoid\}/);
  assert.match(print, /orphans:3;widows:3/);
  assert.match(print, /footer \.footer-links|\.footer-links,\.src-links\{display:none!important\}/);
});

test("report pages hide the back button in print so it cannot sit alone on a page", () => {
  const printPages = block(pages, "@media print");
  assert.match(printPages, /\.doc-back/);
  assert.match(printPages, /\.doc-card h1[\s\S]*break-after: avoid/);
  assert.match(printPages, /orphans: 3/);
});

test("the 404 page prints on white paper too", () => {
  assert.match(read("public/404.css"), /@media print \{[\s\S]*background: var\(--print-bg\)/);
  assert.match(read("public/404.css"), /--print-bg: #fff/);
});

test("the macro trend and sentiment chart rows print instead of being hidden", () => {
  const hidden = print.match(/header,[^{]*\{display:none!important\}/)[0];
  assert.doesNotMatch(hidden, /#macro-trends/, "the G-Sec, REER, repo and spread row is printed");
  assert.doesNotMatch(hidden, /#sentiment-row/, "the Fear & Greed row is printed");
});
