// tests/audit-regressions.test.mjs - guards for the December 2026 tear-apart audit.
//
// Each case pins a real defect that was fixed: a missing-data day shown as zero,
// a mislabelled source, stale claims in the prose the site and its Markdown
// aliases serve, an unreadable stepper, and broken markup.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { ABOUT_MARKDOWN, HOME_MARKDOWN, PRIVACY_MARKDOWN } from "../functions/_agent-docs.js";

const read = (name) => readFile(new URL(`../${name}`, import.meta.url), "utf8");

test("crude tiles use the newest real estimate and a real 10-week window", async () => {
  const app = await read("public/app.js");
  const tabs = await read("public/app-tabs.js");

  assert.match(app, /function latestCrudeEstimate\(daily\)/);
  assert.match(app, /function crudeMonthlyBill\(c, daily\)/);
  assert.match(app, /const published = latestCrudeEstimate\(daily\)/);
  assert.match(app, /const bill\s+= crudeMonthlyBill\(crudeData, daily\)/);
  assert.match(app, /const bill = crudeMonthlyBill\(crudeData, daily\)/);
  assert.match(tabs, /const latest\s+= latestCrudeEstimate\(daily\)/);
  // A 10-week window is 70 days, not the full 89-day timeline.
  assert.match(app, /setUTCDate\(startD\.getUTCDate\(\) - 69\)/);
  // NO_DATA days become gaps on the daily chart instead of a drop to zero.
  assert.match(tabs, /d\.barrels_per_day === 0 && d\.tanker_arrivals > 0\)\) \? d\.barrels_per_day : null/);
});

test("crude monthly bill uses PPAC volume and import price, in crore", async () => {
  const app = await read("public/app.js");
  assert.match(app, /m\.barrels_per_day \* days \* price/);
  assert.match(app, /bill\.billUsd \* usdInr \/ 1e7/);
  assert.ok(app.includes("· ${bill.month ? crudeMonthLabel(bill.month) + ' PPAC' : 'crude'} · crude only"));
});

test("USD/INR is labelled as a Yahoo Finance close, not an FBIL rate", async () => {
  const index = await read("public/index.html");
  const about = await read("public/about.html");
  assert.doesNotMatch(index, /FBIL reference rate, source date/);
  assert.match(index, /USD\/INR[\s\S]{0,200}Friday close · Yahoo Finance/);
  assert.doesNotMatch(about, /FBIL<\/a> reference rate for USD\/INR/);
  assert.match(about, /Yahoo Finance/);
  assert.doesNotMatch(ABOUT_MARKDOWN, /FBIL reference rate/);
  assert.match(ABOUT_MARKDOWN, /Yahoo Finance for USD\/INR/);
});

test("no page or agent document still claims a searchable table or old chart ranges", async () => {
  const about = await read("public/about.html");
  const llms = await read("public/llms.txt");
  for (const [where, text] of [
    ["about.html", about],
    ["llms.txt", llms],
    ["HOME_MARKDOWN", HOME_MARKDOWN],
    ["ABOUT_MARKDOWN", ABOUT_MARKDOWN],
  ]) {
    assert.doesNotMatch(text, /searchable/i, `${where} claims a searchable table`);
    assert.doesNotMatch(text, /26\/52-week chart|10-, 26- and 52-week|26- and 52-week/i, `${where} claims old chart ranges`);
  }
  assert.match(about, /4 to 52 Fridays/);
  assert.match(HOME_MARKDOWN, /4 to 52 Fridays/);
  assert.match(llms, /4 to 52 Fridays/);
});

test("share-link docs and page-state docs include the peers tab", async () => {
  const llms = await read("public/llms.txt");
  for (const [where, text] of [["llms.txt", llms], ["HOME_MARKDOWN", HOME_MARKDOWN]]) {
    assert.match(text, /#tab=<dashboard\|table\|compare\|peers\|crude\|pmcares>/, where);
  }
  assert.match(llms, /`section`: `dashboard`, `table`, `compare`, `peers`, `crude`, `pmcares`/);
  assert.match(HOME_MARKDOWN, /Reserves vs Peers/);
});

test("privacy wording matches what the browser and server actually store", async () => {
  const html = await read("public/privacy.html");
  for (const [where, text] of [["privacy.html", html], ["PRIVACY_MARKDOWN", PRIVACY_MARKDOWN]]) {
    assert.match(text, /rbi-sync-cache-v1/, `${where} names the PM CARES cache key`);
    assert.doesNotMatch(text, /merged-data cache written by the reload button/, `${where} claims a reload cache`);
    assert.doesNotMatch(text, /offline cache stores the page files and the last data files/, `${where} claims data files are cached offline`);
    assert.match(text, /does not cache the data files|data files are not cached/, `${where} says data files are not cached`);
    assert.match(text, /data-sync/, `${where} describes the sync endpoint truthfully`);
  }
});

test("hero chart note describes the as-on Friday, not the publication week", async () => {
  const index = await read("public/index.html");
  assert.match(index, /Total reserves in USD million, weekly · last 52 weeks · one point per as-on Friday/);
  assert.doesNotMatch(index, /point for the week it was published/);
});

test("PM CARES evidence paragraph is closed before its container", async () => {
  const index = await read("public/index.html");
  assert.match(index, /<p><strong>What these documents are:<\/strong>[\s\S]*?download folder\.<\/p>\s*<\/div>/);
  assert.doesNotMatch(index, /download folder\.\n\s*<\/div>/);
});

test("stepper buttons keep readable contrast and two-digit values stay on one line", async () => {
  const styles = await read("public/styles.css");
  const dash = await read("public/dashboard.css");
  assert.match(styles, /\.stp-field-row \.stp\{[^}]*--stp-btn-bg:var\(--surface2\)/);
  assert.match(styles, /\.stp-field-row \.stp\{[^}]*--stp-btn-ink:var\(--ink\)/);
  assert.match(styles, /\.stp-field-row \.stp\{[^}]*--stp-btn-hover:/);
  assert.match(dash, /\.tbl-header \.stp-value \.stp-digits \.stp-col\s*\{[^}]*width:\s*\.62em;[^}]*flex:\s*0 0 \.62em/);
  assert.match(dash, /\.tbl-header \.stp-value \.stp-digits\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*nowrap/);
});

test("footer and table date links have a 24px-plus hit area at fine pointer widths", async () => {
  const styles = await read("public/styles.css");
  const pages = await read("public/pages.css");
  assert.match(styles, /\.footer-links a\{[^}]*min-height:24px/);
  assert.match(styles, /\.src-link\{[^}]*min-height:24px/);
  assert.match(styles, /\.date-cell a\{[^}]*padding-block:5px/);
  assert.match(styles, /\[data-glossary\]::after\{/);
  assert.match(pages, /\.doc-footer a\s*\{[^}]*min-height:\s*24px/);
});
