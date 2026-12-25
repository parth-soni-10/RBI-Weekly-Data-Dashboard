// tests/week-pages.test.js - the dated weekly pages and the sitemap.
//
// The dashboard's views are all #fragments of `/`, which a search engine treats
// as one URL, so these pages are the only thing that can rank for a specific
// week. These pins cover what the plan asked for and what a silent regression
// would cost: the title and summary reflect the live committed week, the
// week-on-week arithmetic is correct, a canonical URL and parseable JSON-LD
// exist, there is no inline style (the CSP drops it), and the sitemap's home
// <lastmod> is the date part of the snapshot's real timestamp.
//
// Expected values are derived from public/rbi-data.json itself rather than
// hardcoded, so a weekly refresh that adds a new record does not break them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("path");

const {
  buildSitemap,
  buildWeekPage,
  buildWeekPages,
  publicationOf,
  weekPath,
} = require("../scripts/build/make-week-pages.js");
const sitemapDates = require("../scripts/lib/sitemap-dates.js");

const ROOT = path.join(__dirname, "..");
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "rbi-data.json"), "utf8"));
const records = (data.records || []).filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date))).sort((a, b) => a.date.localeCompare(b.date));
const latest = records[records.length - 1];
const previous = records[records.length - 2];
const earliest = records[0];

const num = (v, d = 0) => v == null ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const shortDate = (iso) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const longDate = (iso) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

test("the newest week's page leads with the words a weekly search asks for", () => {
  const html = buildWeekPage(latest, previous, { records });

  assert.equal(latest.date, records[records.length - 1].date);
  // A result shows about 60 characters of the title and about 155 of the
  // description, so both are checked for length as well as for the words.
  const pageTitle = html.match(/<title>([^<]+)<\/title>/)[1];
  assert.equal(
    pageTitle,
    `Forex reserves, week ended ${shortDate(latest.date)}: US$${num(latest.total_usd / 1000, 1)}B | RBI Weekly`
  );
  assert.ok(pageTitle.length <= 65, `title is ${pageTitle.length} characters`);
  const pageDesc = html.match(/<meta name="description" content="([^"]+)">/)[1];
  assert.ok(pageDesc.length >= 110 && pageDesc.length <= 160, `description is ${pageDesc.length} characters`);
  assert.ok(pageDesc.includes(shortDate(publicationOf(latest.date))), "description names the RBI release date");
  assert.ok(pageDesc.includes(num(latest.total_usd)), "description carries the headline figure");
  // The lede states the total's move against the previous week.
  const move = Number(latest.total_usd) - Number(previous.total_usd);
  assert.match(
    html,
    new RegExp(`India's foreign-exchange reserves ${move < 0 ? "fell" : "rose"} by US\\$${num(Math.abs(move))} million to US\\$${num(latest.total_usd)} million in the week ended ${longDate(latest.date)}, according to RBI's Weekly Statistical Supplement released on ${longDate(publicationOf(latest.date))}\\.`)
  );
  // Every current-week figure is on the page as RBI publishes it, ₹ crore beside US$ million.
  for (const usd of [latest.total_usd, latest.fca_usd, latest.gold_usd, latest.sdr_usd, latest.imf_reserve_usd]) {
    if (usd != null) assert.ok(html.includes(num(usd)), `missing US$ ${num(usd)} million`);
  }
  for (const rupees of [latest.total_inr, latest.fca_inr, latest.gold_inr, latest.sdr_inr, latest.imf_reserve_inr]) {
    if (rupees != null) assert.ok(html.includes(num(rupees)), `missing ₹ ${num(rupees)} crore`);
  }

  assert.ok(html.includes(`<link rel="canonical" href="https://rbiweeklydashboard.pages.dev/forex-reserves/${latest.date}">`));
  assert.ok(html.includes('name="description"'));
  assert.ok(html.includes('property="og:image"'));
  assert.ok(html.includes('name="robots" content="index,follow'));

  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const article = schema["@graph"].find(n => Array.isArray(n["@type"]) ? n["@type"].includes("Article") : n["@type"] === "Article");
  assert.ok(article, "Article node present in @graph");
  assert.ok(Array.isArray(article["@type"]) && article["@type"].includes("DataFeedItem"), "Article node also has DataFeedItem type");
  assert.equal(article.datePublished, publicationOf(latest.date), "RBI's release date, not the as-on date");
  assert.equal(article.mainEntityOfPage["@id"], `https://rbiweeklydashboard.pages.dev/forex-reserves/${latest.date}`);

  // `_headers` sends style-src 'self': an inline style attribute would be dropped.
  assert.doesNotMatch(html, /\sstyle="/);
});

test("the oldest week invents no move", () => {
  const oldest = buildWeekPage(records[0], null, { records });
  assert.match(oldest, new RegExp(`stood at US\\$${num(records[0].total_usd)} million`));
  assert.doesNotMatch(oldest, /fell by US\\$|rose by US\\$/);
  assert.doesNotMatch(oldest, /fell US\\$|rose US\\$/, "no component is compared against a week that is not there");
  assert.doesNotMatch(oldest, /start of this series/, "the first week is not compared with itself");
});

test("the long-horizon sentence is a year-on-year figure only when the history has a year", () => {
  // With 52 weekly readings the newest week has a matching week a year earlier.
  const newest = buildWeekPage(latest, previous, { records });
  assert.match(newest, /Compared with a year earlier, total reserves are up US\$4,259 million\./);

  // With only six weeks in the file, the same page says it is comparing
  // against the start of the series, not a year earlier.
  const short = records.slice(-6);
  const shortHtml = buildWeekPage(latest, previous, { records: short });
  const change = Number(latest.total_usd) - Number(short[0].total_usd);
  const dir = change > 0 ? "up" : "down";
  assert.match(
    shortHtml,
    new RegExp(`Since ${longDate(short[0].date)}, the start of this series, total reserves are ${dir} US\\$${num(Math.abs(change))} million\\.`),
    "with under a year of history the comparison says so instead of pretending"
  );

  const synthetic = [
    { date: "2025-11-14", total_usd: 692577 },
    { date: "2026-11-13", total_usd: 705342 },
  ];
  const html = buildWeekPage(synthetic[1], null, { records: synthetic });
  assert.match(html, /Compared with a year earlier, total reserves are up US\$12,765 million\./);
});

test("every record gets a page, and the pages link to their neighbours", () => {
  const pages = buildWeekPages(data.records);
  assert.equal(pages.size, data.records.filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date))).length);
  assert.ok(pages.has(weekPath(latest.date)));
  assert.equal(weekPath(latest.date), `public/forex-reserves/${latest.date}.html`);

  // The newest page has no "next week" link; every other page points forward
  // to its chronologically-next record.
  const latestHtml = pages.get(weekPath(latest.date));
  assert.ok(!latestHtml.includes("Next week:"), "the newest week links to nothing newer");

  const mid = records[Math.floor(records.length / 2)];
  const midIdx = records.indexOf(mid);
  const next = records[midIdx + 1];
  const midHtml = pages.get(weekPath(mid.date));
  assert.ok(midHtml.includes(`href="/forex-reserves/${next.date}"`), `mid page links to next week ${next.date}`);
});

test("the Forex Reserves breadcrumb points at the dashboard section, not the home page again", () => {
  const html = buildWeekPage(latest, previous, { records });
  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const breadcrumb = schema["@graph"].find((node) => node["@type"] === "BreadcrumbList");
  assert.equal(breadcrumb.itemListElement[0].item, "https://rbiweeklydashboard.pages.dev/");
  assert.equal(breadcrumb.itemListElement[1].item, "https://rbiweeklydashboard.pages.dev/#sec-dashboard");
  assert.ok(
    html.includes('<a itemprop="item" href="/#sec-dashboard"><span itemprop="name">Forex Reserves</span></a>'),
    "the visible breadcrumb points at the dashboard section too"
  );
});

test("the sitemap dates the home page from the snapshot and lists every week", () => {
  const sitemap = buildSitemap({ records: data.records, dataUpdatedAt: data.data_updated_at });
  const homeDay = sitemapDates.datePart(data.data_updated_at);
  assert.match(
    sitemap,
    new RegExp(`<loc>https://rbiweeklydashboard\\.pages\\.dev/</loc>\\s*<lastmod>${homeDay}</lastmod>`),
    "the home lastmod is the Dublin day of data_updated_at, not the timestamp"
  );
  const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  // home + /this-week + the three written pages + one page per week
  assert.equal(locations.length, 5 + records.length);
  assert.ok(locations.includes("https://rbiweeklydashboard.pages.dev/this-week"));
  assert.ok(locations.includes(`https://rbiweeklydashboard.pages.dev/forex-reserves/${latest.date}`));
  assert.match(sitemap, new RegExp(`<lastmod>${publicationOf(latest.date)}</lastmod>`), "the week page is dated when RBI published it");
  // The three written pages carry the date their own text changed, not the data
  // snapshot's timestamp: a weekly refresh must not claim they changed.
  for (const page of ["about", "contact", "privacy"]) {
    const entry = sitemap.match(new RegExp(`<loc>https://rbiweeklydashboard\\.pages\\.dev/${page}</loc>\\s*<lastmod>([^<]+)</lastmod>`));
    assert.ok(entry, `${page} has a lastmod`);
    assert.match(entry[1], /^\d{4}-\d{2}-\d{2}$/, `${page} lastmod is a date`);
  }
});

test("the generated files on disk match what the builder produces", () => {
  const pages = buildWeekPages(data.records);
  for (const [relative, html] of pages) {
    assert.equal(fs.readFileSync(path.join(ROOT, relative), "utf8"), html, `${relative} is stale`);
  }
  const sitemap = buildSitemap({ records: data.records, dataUpdatedAt: data.data_updated_at });
  assert.equal(fs.readFileSync(path.join(ROOT, "public", "sitemap.xml"), "utf8"), sitemap, "sitemap.xml is stale");
});
