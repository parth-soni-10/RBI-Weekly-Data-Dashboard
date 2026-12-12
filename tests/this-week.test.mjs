// tests/this-week.test.mjs - the stable "this week" address and the embed.
//
// Two pages carry the same job: /this-week always shows the newest week at one
// address a person can remember, and /embed/this-week is the small block
// another site can put in an iframe. The failure this pins is quiet - a page
// that keeps showing last month's week, an embed that needs a script to show a
// number, or a share card with no figures in it, all look fine until someone
// pastes the link.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import weekPages from "../scripts/make-week-pages.js";
import dates from "../scripts/sitemap-dates.js";

const { buildThisWeekPage, buildWeekEmbed, buildSitemap, publicationOf, THIS_WEEK, EMBED_WEEK } = weekPages;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "rbi-data.json"), "utf8"));
const records = (data.records || [])
  .filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date)))
  .sort((a, b) => a.date.localeCompare(b.date));
const latest = records[records.length - 1];
const previous = records[records.length - 2];

const num = (v, d = 0) => (v == null ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const utc = (iso) => { const [y, m, d] = String(iso).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const longDate = (iso) => utc(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = (iso) => utc(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const meta = (html, prop) => (html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`)) || [])[1];

test("the this-week page always shows the newest week, and says which week that is", () => {
  const html = buildThisWeekPage(latest, previous, { records, dataUpdatedAt: data.data_updated_at });

  assert.match(html, /<title>Forex reserves this week: US\$/);
  assert.ok(html.includes(`the week ended\n      <strong>${longDate(latest.date)}</strong>`), "the week is named in words");
  assert.ok(html.includes(`<strong>${longDate(publicationOf(latest.date))}</strong>`), "the RBI release date is named");
  assert.ok(html.includes(`US$ ${num(latest.total_usd)} mn`), "the headline figure is on the page");

  // Every component the WSS publishes, and no invented one.
  for (const value of [latest.fca_usd, latest.gold_usd, latest.sdr_usd, latest.imf_reserve_usd]) {
    if (value != null) assert.ok(html.includes(`US$ ${num(value)} mn`), `missing component US$ ${num(value)} mn`);
  }

  // A dated page is the permanent link; this page points at it.
  assert.ok(html.includes(`href="/forex-reserves/${latest.date}"`), "links to this week's permanent page");
  assert.ok(html.includes('href="/embed/this-week"'), "points at the embed");
  assert.equal((html.match(/<h1>/g) || []).length, 1, "one heading");
});

test("it carries canonical, Open Graph and Twitter tags with the week and the figures", () => {
  const html = buildThisWeekPage(latest, previous, { records, dataUpdatedAt: data.data_updated_at });
  const base = "https://rbiweeklydashboard.pages.dev";

  assert.equal(meta(html, "og:url"), `${base}/this-week`);
  assert.ok(html.includes(`<link rel="canonical" href="${base}/this-week">`));
  assert.equal(meta(html, "og:title"), meta(html, "twitter:title"));
  assert.match(meta(html, "og:title"), new RegExp(shortDate(latest.date)));
  assert.match(meta(html, "og:title"), new RegExp(`US\\$${num(latest.total_usd / 1000, 1)}B`));
  assert.match(meta(html, "og:description"), new RegExp(num(latest.total_usd)));
  assert.equal(meta(html, "og:type"), "article");
  assert.equal(meta(html, "twitter:card"), "summary_large_image");
  assert.ok(meta(html, "og:image").endsWith("/og-image.png"));

  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const article = schema["@graph"][0];
  assert.equal(article.datePublished, publicationOf(latest.date), "RBI's release date, not the as-on date");
  assert.equal(article.mainEntityOfPage["@id"], `${base}/this-week`);
  assert.equal(article.sameAs, `${base}/forex-reserves/${latest.date}`);

  // `_headers` sends style-src 'self'; inline style would be dropped.
  assert.doesNotMatch(html, /\sstyle="/);
});

test("the page follows the data instead of a typed week", () => {
  const pair = [
    { date: "2026-11-27", total_usd: 699000 },
    { date: "2026-12-04", total_usd: 701000 },
  ];
  const html = buildThisWeekPage(pair[1], pair[0], { records: pair, dataUpdatedAt: "2026-12-11T10:00:00Z" });
  assert.ok(html.includes("<strong>4 December 2026</strong>"));

  // One week alone: no move is claimed against a week that is not there.
  const solo = buildThisWeekPage(pair[1], null, { records: [pair[1]] });
  assert.match(solo, /first week in the series/);
  assert.doesNotMatch(solo, /fell US\$|rose US\$/, "no week-on-week move without a previous week");
});

test("the page's own date is the Dublin day of the snapshot, the same rule as the home page", () => {
  // 23:30 UTC in summer is already the next day in Dublin (UTC+1).
  const summer = buildThisWeekPage(latest, previous, {
    records,
    dataUpdatedAt: "2026-07-10T23:30:00Z",
  });
  assert.equal(JSON.parse(summer.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"][0].dateModified, "2026-07-11");

  // 23:30 UTC in winter is the same day in Dublin (UTC+0).
  const winter = buildThisWeekPage(latest, previous, {
    records,
    dataUpdatedAt: "2026-01-10T23:30:00Z",
  });
  assert.equal(JSON.parse(winter.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"][0].dateModified, "2026-01-10");

  // And the committed page uses the committed snapshot's Dublin day.
  const html = buildThisWeekPage(latest, previous, { records, dataUpdatedAt: data.data_updated_at });
  const expected = dates.datePart(data.data_updated_at) || publicationOf(latest.date);
  assert.equal(JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"][0].dateModified, expected);
});

test("the embed shows the key figures with no script, no controls and a link back", () => {
  const html = buildWeekEmbed(latest, previous);

  assert.doesNotMatch(html, /<script/i, "no script at all");
  assert.doesNotMatch(html, /<(nav|form|button|input|select)\b/i, "no controls or navigation");
  assert.doesNotMatch(html, /<iframe/i, "an embed never nests an embed");
  // A script-off render is a static read; nothing may depend on load.
  assert.doesNotMatch(html, /\son[a-z]+="/i, "no inline event handlers");

  assert.ok(html.includes(`href="https://rbiweeklydashboard.pages.dev/this-week"`), "links back to this week");
  assert.equal(meta(html, "robots"), "noindex,nofollow", "the fragment is not a search destination");
  assert.equal((html.match(/<h1>/g) || []).length, 0, "no page heading in a block");

  assert.ok(html.includes(longDate(latest.date)), "says which week it shows");
  assert.ok(html.includes(longDate(publicationOf(latest.date))), "names the release date");
  assert.ok(html.includes(`US$<strong>${num(latest.total_usd / 1000, 1)}</strong>B`), "the headline figure");
  if (latest.gold_usd != null) assert.ok(html.includes(`US$${num(latest.gold_usd / 1000, 1)}B`), "gold figure");
  if (latest.usd_inr != null) assert.ok(html.includes(num(latest.usd_inr, 2)), "rupee figure");
  if (latest.nifty != null) assert.ok(html.includes(num(latest.nifty, 1)), "nifty figure");

  // The one asset is the embed's own small stylesheet, not the site's.
  const links = [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(links, ["/embed/this-week.css"]);
  const css = fs.readFileSync(path.join(ROOT, "public", "embed", "this-week.css"), "utf8");
  assert.ok(css.length < 4000, `the embed stylesheet is ${css.length} bytes`);
});

test("the embed still reads when there is no previous week", () => {
  const html = buildWeekEmbed(records[0], null);
  assert.doesNotMatch(html, /US\$NaN|undefined|null/, "no empty figure leaks into the block");
  assert.doesNotMatch(html, /wed-change/, "no change badge without a change");
});

test("the sitemap lists /this-week with the Dublin day of the snapshot", () => {
  const sitemap = buildSitemap({ records: data.records, dataUpdatedAt: data.data_updated_at });
  const homeDay = dates.datePart(data.data_updated_at);
  assert.match(
    sitemap,
    new RegExp(`<loc>https://rbiweeklydashboard\\.pages\\.dev/this-week</loc>\\s*<lastmod>${homeDay}</lastmod>`),
    "this-week moves with the data"
  );
  assert.doesNotMatch(sitemap, /\/embed\/this-week/, "the embed is not a search destination");
});

test("the generated files on disk match what the builder produces", () => {
  const shared = { records, dataUpdatedAt: data.data_updated_at };
  assert.equal(fs.readFileSync(path.join(ROOT, THIS_WEEK), "utf8"), buildThisWeekPage(latest, previous, shared), `${THIS_WEEK} is stale`);
  assert.equal(fs.readFileSync(path.join(ROOT, EMBED_WEEK), "utf8"), buildWeekEmbed(latest, previous), `${EMBED_WEEK} is stale`);
});
