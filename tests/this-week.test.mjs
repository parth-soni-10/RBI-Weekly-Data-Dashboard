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
import weekPages from "../scripts/build/make-week-pages.js";
import dates from "../scripts/lib/sitemap-dates.js";

const { buildWeekPage, buildThisWeekPage, buildWeekEmbed, buildSitemap, publicationOf, iframeSnippet, EMBED_SIZE, THIS_WEEK, EMBED_WEEK } = weekPages;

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
const readPublic = (...parts) => fs.readFileSync(path.join(ROOT, "public", ...parts), "utf8");

/* One rule of public/_headers, as the pairs Cloudflare reads it as. A rule
   starts at an unindented selector; the lines under it are `Name: value`. */
function headerRule(file, selector) {
  const rules = [];
  let current = null;
  for (const raw of file.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (!/^\s/.test(raw) && !line.includes(":")) {
      current = { selector: line, headers: {}, detached: [] };
      rules.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("!")) {
      current.detached.push(line.slice(1).trim().toLowerCase());
      continue;
    }
    const at = line.indexOf(":");
    if (at < 0) continue;
    current.headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return rules.find((rule) => rule.selector === selector) || null;
}

test("the this-week page always shows the newest week, and says which week that is", () => {
  const html = buildThisWeekPage(latest, previous, { records, dataUpdatedAt: data.data_updated_at });

  assert.match(html, /<title>RBI WSS data this week: forex reserves US\$/);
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
  assert.match(meta(html, "description"), /^RBI WSS data for the week ended /, "the description says what the page is");
  assert.ok(meta(html, "description").length <= 160, "the description fits a search result");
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

test("the dated page, this-week and the embed each carry their own description", () => {
  const desc = (html) => (html.match(/<meta name="description" content="([^"]*)">/) || [])[1];
  const dated = buildWeekPage(latest, previous, { records });
  const tw = buildThisWeekPage(latest, previous, { records, dataUpdatedAt: data.data_updated_at });
  const em = buildWeekEmbed(latest, previous);
  const ds = [desc(dated), desc(tw), desc(em)];
  for (const d of ds) assert.ok(d && d.length <= 160, `description length ${d && d.length}`);
  assert.equal(new Set(ds).size, 3, "no two pages share a description");
  assert.ok(ds[1].includes(num(latest.total_usd)), "this-week description carries the figure");
  assert.ok(ds[2].includes(num(latest.total_usd)), "embed description carries the figure");

  // A record with no total still gives three short, distinct descriptions.
  const bare = { date: latest.date, total_usd: null };
  const b = [
    desc(buildWeekPage(bare, null)),
    desc(buildThisWeekPage(bare, null, { records: [bare] })),
    desc(buildWeekEmbed(bare, null)),
  ];
  for (const d of b) assert.ok(d && d.length <= 160, `null-total description length ${d && d.length}`);
  assert.equal(new Set(b).size, 3, "null-total descriptions are distinct too");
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
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, "one document heading names the block for assistive tech");
  assert.match(html, /<h1 class="wed-total">US\$<strong>/, "the heading is the headline figure");

  assert.ok(html.includes(longDate(latest.date)), "says which week it shows");
  assert.ok(html.includes(longDate(publicationOf(latest.date))), "names the release date");
  assert.ok(html.includes(`US$<strong>${num(latest.total_usd / 1000, 1)}</strong>B`), "the headline figure");
  if (latest.gold_usd != null) assert.ok(html.includes(`US$${num(latest.gold_usd / 1000, 1)}B`), "gold figure");
  if (latest.usd_inr != null) assert.ok(html.includes(num(latest.usd_inr, 2)), "rupee figure");
  if (latest.nifty != null) assert.ok(html.includes(num(latest.nifty, 1)), "nifty figure");

  // The one stylesheet is the embed's own small one, not the site's; the only
  // other link is the site icon, so the browser never asks for a missing
  // /favicon.ico and logs a 404.
  const links = [...html.matchAll(/<link[^>]+href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(links, ["/embed/this-week.css", "/icons/icon-192.png"]);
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

/* ─── item 140 ─────────────────────────────────────────────────────────── */

// (a) Cloudflare appends its analytics beacon to HTML on the way out, and
// `no-transform` is the documented way to tell a proxy not to touch the
// payload - so the /embed/* rule must carry it. The embed ships no script of
// its own; its CSP allows only Cloudflare's injected beacon script and the one
// request that beacon makes, and `frame-ancestors *` is what lets another site
// frame the block at all.
test("the embed path tells Cloudflare not to change the bytes", () => {
  const rule = headerRule(readPublic("_headers"), "/embed/*");
  assert.ok(rule, "public/_headers has a /embed/* rule");
  const csp = (rule.headers["content-security-policy"] || "").split(";").map((part) => part.trim());

  assert.match(rule.headers["cache-control"] || "", /no-transform/, "the payload may not be transformed");
  assert.ok(csp.includes("script-src https://static.cloudflareinsights.com"), "only the Cloudflare beacon script may run in the embed");
  assert.ok(csp.includes("connect-src https://cloudflareinsights.com"), "only the beacon's own request may leave the page");
  assert.ok(csp.includes("frame-ancestors *"), "any site may frame it");

  // Pages joins the headers of every matching rule and lets `!` remove an
  // earlier one, so the embed's policy only wins because this rule comes second
  // and detaches the site-wide locks first.
  assert.deepEqual(
    rule.detached.sort(),
    ["content-security-policy"],
    "the site-wide policy is detached before the embed's own policy"
  );
  const selectors = readPublic("_headers").split("\n").map((line) => line.trim());
  assert.ok(
    selectors.indexOf("/embed/*") > selectors.indexOf("/*"),
    "the embed rule comes after the site-wide rule - a detach placed above it does nothing"
  );

  // The rule is only about the embed: the rest of the site keeps its policy.
  const site = headerRule(readPublic("_headers"), "/*");
  assert.ok(site, "the site-wide rule is still there");
  const sitePolicy = site.headers["content-security-policy"].split(";").map((part) => part.trim());
  assert.equal(
    sitePolicy.find((part) => part.startsWith("frame-ancestors")),
    "frame-ancestors 'self' https://dashboards-home-portal.pages.dev",
    "the whole frame-ancestors allow-list is pinned; a change to it fails this test"
  );
  assert.equal(site.headers["x-frame-options"], undefined, "no X-Frame-Options header contradicts frame-ancestors");
  assert.doesNotMatch(readPublic("_headers"), /X-Frame-Options/i, "the legacy framing header is gone from _headers");
  assert.equal(site.headers["cache-control"], undefined, "the site-wide rule does not set a cache policy");
});

// (b) One embed, not two. The first one loaded Chart.js and a data fetch to
// show a single number and had no link back; it is retired to the new one.
test("the first embed is retired, and both of its addresses redirect to the one that stayed", () => {
  for (const gone of ["embed/forex-reserves.html", "embed/forex-reserves.css", "embed/forex-reserves.js"]) {
    assert.ok(!fs.existsSync(path.join(ROOT, "public", gone)), `${gone} is gone`);
  }
  assert.deepEqual(
    fs.readdirSync(path.join(ROOT, "public", "embed")).filter((name) => name.endsWith(".html")),
    ["this-week.html"],
    "one embed page is left"
  );

  const redirects = readPublic("_redirects");
  assert.match(redirects, /^\/embed\/forex-reserves\.html\s+\/embed\/this-week\s+301$/m, "the .html address redirects for good");
  assert.match(redirects, /^\/embed\/forex-reserves\s+\/embed\/this-week\s+301$/m, "and so does the clean one");

  // Nothing in the site still points at the retired page. `_redirects` is the
  // one file that must name it - that is the rule that retires it.
  const textFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(html|css|js|json|xml|txt|webmanifest)$/.test(entry.name)) textFiles.push(full);
    }
  };
  walk(path.join(ROOT, "public"));
  const offenders = textFiles
    .filter((file) => path.basename(file) !== "_redirects")
    .filter((file) => fs.readFileSync(file, "utf8").includes("embed/forex-reserves"));
  assert.deepEqual(offenders.map((file) => path.relative(ROOT, file)), [], "no page points at the retired embed");
});

// (c) The paste-ready iframe, at the size the block actually needs.
test("the this-week page carries the paste-ready iframe for the embed", () => {
  const html = buildThisWeekPage(latest, previous, { records, dataUpdatedAt: data.data_updated_at });
  const snippet = iframeSnippet();

  assert.equal(EMBED_SIZE.width, 360, "the block needs 186px of height at this width");
  assert.equal(EMBED_SIZE.height, 200, "200px leaves room for a long week line");
  assert.ok(snippet.startsWith('<iframe src="https://rbiweeklydashboard.pages.dev/embed/this-week"'), "the code points at the embed");
  assert.ok(snippet.includes('width="360" height="200"'), "the real size is in the code");
  assert.doesNotMatch(snippet, /<script/i, "the code needs no script");

  const escaped = snippet.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  assert.ok(html.includes(`<pre class="doc-snippet" tabindex="0"><code>${escaped}</code></pre>`), "the code is on the page as selectable text");
  assert.doesNotMatch(html, /<iframe/i, "the page shows the code, it does not frame itself");
  assert.doesNotMatch(html, /\sstyle="/, "still no inline style on the page");

  // A fork's snippet names the fork, never our host.
  const fork = buildThisWeekPage(latest, previous, { records, siteUrl: "https://example.test" });
  assert.ok(fork.includes("https://example.test/embed/this-week&quot;"), "the snippet follows the site URL");
});

test("the generated files on disk match what the builder produces", () => {
  const shared = { records, dataUpdatedAt: data.data_updated_at };
  assert.equal(fs.readFileSync(path.join(ROOT, THIS_WEEK), "utf8"), buildThisWeekPage(latest, previous, shared), `${THIS_WEEK} is stale`);
  assert.equal(fs.readFileSync(path.join(ROOT, EMBED_WEEK), "utf8"), buildWeekEmbed(latest, previous), `${EMBED_WEEK} is stale`);
});
