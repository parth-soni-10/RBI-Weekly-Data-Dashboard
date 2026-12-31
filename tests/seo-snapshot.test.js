const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { injectSnapshot, seoCopy, formatDate } = require("../scripts/build/inject-snapshot.js");

const root = path.join(__dirname, "..");
const template = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const data = JSON.parse(fs.readFileSync(path.join(root, "public/rbi-data.json"), "utf8"));

test("formatDate labels an ISO WSS observation date without local-time drift", () => {
  assert.equal(formatDate("2026-09-25"), "25 September 2026");
  assert.throws(() => formatDate("September 25, 2026"), /invalid snapshot date/);
});

test("static snapshot injection synchronizes latest RBI figures, temporal coverage and JSON-LD", () => {
  const html = injectSnapshot(template, JSON.stringify(data));
  const latest = data.records.at(-1);
  assert.match(html, new RegExp(`<time id="snapshot-observation">${formatDate(latest.date)}</time>`));
  assert.match(html, new RegExp(`<time id="snapshot-generated">.*? UTC</time>`));
  assert.match(html, new RegExp(`<div class="mc-val" id="m-res-usd">${latest.total_usd.toLocaleString("en-IN")}</div>`));
  assert.match(html, new RegExp(`<div class="mc-val" id="m-gold-usd">${latest.gold_usd.toLocaleString("en-IN")}</div>`));
  assert.match(html, new RegExp(`<div class="mc-val" id="m-usd-inr">${latest.usd_inr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>`));
  assert.match(html, new RegExp(`<span id="snapshot-reserves">${latest.total_usd.toLocaleString("en-IN")}</span>`));
  assert.match(html, new RegExp(`<span id="snapshot-gold">${latest.gold_usd.toLocaleString("en-IN")}</span>`));
  assert.match(html, new RegExp(`<span id="snapshot-usdinr">${latest.usd_inr.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>`));
  // The Dataset block was removed (see CLAUDE.md, "Structured data"), so the
  // dates a crawler can read are the #seo-data-snapshot JSON the same run writes.
  const match = html.match(/<script type="application\/json" id="seo-data-snapshot">([\s\S]*?)<\/script>/);
  assert.ok(match, "the data snapshot script remains in the head");
  const snapshot = JSON.parse(match[1]);
  assert.equal(snapshot.date_modified, data.date_modified || data.fetched_at.slice(0, 10));
  assert.equal(snapshot.temporal_coverage, data.temporal_coverage || `${data.records[0].date}/${latest.date}`);
});

test("the home title and description say what the page is, quote the stored crore total and give a reason to click", () => {
  const latest = data.records.at(-1);
  const crore = latest.total_inr.toLocaleString("en-IN");
  const { title, description } = seoCopy(data.records);
  assert.match(title, /^RBI WSS Data: Forex reserves ₹[\d,]+ crore, \d/);
  assert.ok(title.includes(`₹${crore} crore`), `the title must quote the stored total: ${title}`);
  assert.ok(title.includes(shortWeek(latest.date)), `the title must name the week: ${title}`);
  assert.ok(description.startsWith("RBI WSS data dashboard, week ended "), `the description must say what the page is: ${description}`);
  assert.ok(description.includes(`₹${crore} crore`), `the description must quote the stored total: ${description}`);
  assert.ok(description.includes(shortWeek(latest.date)), `the description must name the week: ${description}`);
  for (const term of ["Repo rate", "G-Sec", "REER", "sentiment"]) {
    assert.ok(description.includes(term), `the description must name the real feature ${term}: ${description}`);
  }
  assert.ok(title.length <= 65, `the title is ${title.length} characters, too long for a search result`);
  assert.ok(description.length >= 120 && description.length <= 165, `the description is ${description.length} characters`);
});

// "2026-12-04" → "4 Dec 2026", the short week label both strings use.
function shortWeek(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

test("a new week rewrites the title and description, so neither can keep an old figure", () => {
  const latest = data.records.at(-1);
  const moved = {
    ...data,
    records: [
      ...data.records.slice(0, -1),
      { ...latest, date: "2026-12-11", total_usd: latest.total_usd + 1000, total_inr: latest.total_inr + 9000 },
    ],
  };
  const before = injectSnapshot(template, JSON.stringify(data));
  const after = injectSnapshot(template, JSON.stringify(moved));
  const titleOf = (html) => html.match(/<title>([\s\S]*?)<\/title>/)[1];
  assert.ok(titleOf(after).includes(`₹${(latest.total_inr + 9000).toLocaleString("en-IN")} crore`), titleOf(after));
  assert.ok(titleOf(after).includes("11 Dec 2026"), titleOf(after));
  assert.notEqual(titleOf(after), titleOf(before));
});

test("the committed home page already carries the newest stored week in title and description", () => {
  const copy = seoCopy(data.records);
  const title = template.match(/<title>([\s\S]*?)<\/title>/)[1];
  assert.equal(title, copy.title, "index.html is stale: run npm run refresh -- --only=seo");
  for (const pattern of [
    /<meta name="description" content="([^"]*)">/,
    /<meta property="og:description" content="([^"]*)">/,
    /<meta name="twitter:description" content="([^"]*)">/,
  ]) assert.equal(template.match(pattern)[1], copy.description);
  for (const pattern of [
    /<meta property="og:title" content="([^"]*)">/,
    /<meta name="twitter:title" content="([^"]*)">/,
  ]) assert.equal(template.match(pattern)[1], copy.title);
});

test("the footer's latest-Friday link and label are baked from the newest record", () => {
  const latest = data.records.at(-1);
  const published = new Date(Date.UTC(...latest.date.split("-").map(Number).map((v, i) => (i === 1 ? v - 1 : v))) + 7 * 86400000)
    .toISOString()
    .slice(0, 10);
  const [year, month, day] = published.split("-").map(Number);
  const hrefFor = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    return `https://www.rbi.org.in/Scripts/WSSViewDetail.aspx?TYPE=Basic&amp;PARAM1=${m}/${d}/${y}`;
  };
  const footerHref = (html) => html.match(/id="footer-last-week"[^>]*href="([^"]+)"/)[1];
  const footerLabel = (html) => html.match(/id="footer-last-week-label">([^<]+)</)[1];

  assert.equal(footerHref(template), hrefFor(published), "the served footer points at the newest week's RBI release");
  assert.equal(
    footerLabel(template),
    `RBI WSS - Latest available Friday (published ${formatDate(published)})`,
    "the served footer names the newest week's release date"
  );

  const moved = {
    ...data,
    records: [...data.records.slice(0, -1), { ...latest, date: "2026-12-11" }],
  };
  const after = injectSnapshot(template, JSON.stringify(moved));
  assert.equal(footerHref(after), hrefFor("2026-12-18"));
  assert.equal(footerLabel(after), "RBI WSS - Latest available Friday (published 18 December 2026)");
});

test("the home page links /this-week in the footer and declares mobile-web-app-capable", () => {
  assert.match(template, /<nav class="footer-links"[\s\S]*?<a href="\/this-week">This week<\/a>[\s\S]*?<\/nav>/);
  assert.match(template, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(template, /<meta name="mobile-web-app-capable" content="yes">/);
});

test("no-data or malformed data cannot silently clear the crawlable snapshot", () => {
  assert.throws(() => injectSnapshot(template, JSON.stringify({ records: [] })), /no records/);
  assert.throws(() => injectSnapshot(template, "not json"), /JSON/);
});

test("the page publishes crawlable canonical, social, dataset and source context", () => {
  assert.match(template, /<link rel="canonical" href="https:\/\/rbiweeklydashboard\.pages\.dev\/">/);
  assert.match(template, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(template, /<meta property="og:image" content="https:\/\/rbiweeklydashboard\.pages\.dev\/og-image\.png">/);
  assert.match(template, /<meta property="og:image:alt" content="[^"]+">/);
  assert.match(template, /<meta name="twitter:image" content="https:\/\/rbiweeklydashboard\.pages\.dev\/og-image\.png">/);
  assert.match(template, /Weekly Statistical Supplement \(WSS\)/);
  assert.match(template, /<script type="application\/json" id="seo-data-snapshot">/);
  assert.match(template, /<div class="mc-val" id="m-res-usd">\d/);
  assert.match(template, /<time id="snapshot-observation">\d/);
  assert.match(template, /not an RBI publication or endorsement/);
  assert.match(template, /https:\/\/ppac\.gov\.in\/import-export/);
  assert.match(template, /not presented as Union Budget expenditure or as accounts audited by the CAG/);
  assert.match(template, /no redistribution licence is asserted/i);
  // The site identity block stays. It is the structured data that survives
  // item 111, and /about still carries its FAQ markup.
  assert.match(template, /<script type="application\/ld\+json" id="seo-site-schema">/);
  assert.match(template, /"@type": "WebApplication"/);
});
