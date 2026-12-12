// scripts/make-week-pages.js - one dated page per published RBI week, plus the
// sitemap that lists them.
//
// WHY
//
// Every view on the dashboard is a fragment of `/` (`#tab=dashboard`,
// `#tab=compare`, ...), and a search engine treats everything after `#` as the
// same URL - so no single week can ever rank on its own, however good the data
// is. This writes `/forex-reserves/YYYY-MM-DD` for every record in
// `public/rbi-data.json`: a server-rendered page with that week's five figures,
// the week-on-week move and the release date, which is what a "India forex
// reserves this week" query asks for.
//
// The same script rebuilds `public/sitemap.xml`, so the home page's `<lastmod>`
// is the Dublin calendar day of the snapshot's own `data_updated_at` (its last
// commit when that stamp is unusable) rather than a hand-typed date, and every
// week page is listed. The weekly refresh runs it right after
// `scripts/refresh-static.js`, so a new week adds one page and one sitemap entry
// with no manual edit.
//
// Pages are plain HTML with no inline style or script: `public/_headers` sends
// `style-src 'self'`, so the table and the layout are classes in `pages.css`.
const fs = require("fs");
const path = require("path");
const {
  PAGES: DOC_PAGES,
  sitemapDates,
  sitemapHomeDate,
  resolveDocPageDates,
  resolveHomeDate,
} = require("./sitemap-dates.js");

const DEFAULT_SITE = "https://rbiweeklydashboard.pages.dev";
const WEEK_DIR = "public/forex-reserves";
const SITEMAP = "public/sitemap.xml";
const DATA = "public/rbi-data.json";
const WSS = "https://www.rbi.org.in/Scripts/BS_ViewWss.aspx";
const ROOT = path.join(__dirname, "..");

// The three written pages (path, source file and sitemap priority) live in
// `./sitemap-dates.js`, which dates each one from its own last commit. They
// used to inherit the data snapshot's timestamp, so a weekly data refresh made
// three unchanged pages claim they had changed; a typed date fixed that but
// went stale or got bumped by hand. The commit date cannot do either.

// The five lines RBI's WSS publishes, in the order it publishes them.
const COMPONENTS = [
  { label: "Total reserves", usd: "total_usd", inr: "total_inr" },
  { label: "Foreign currency assets", usd: "fca_usd", inr: "fca_inr" },
  { label: "Gold", usd: "gold_usd", inr: "gold_inr", percent: true },
  { label: "SDRs", usd: "sdr_usd", inr: "sdr_inr" },
  { label: "Reserve position in the IMF", usd: "imf_reserve_usd", inr: "imf_reserve_inr" },
];

const site = (value) => String(value || DEFAULT_SITE).replace(/\/+$/, "");

const esc = (value) =>
  String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** 705342 → "705,342". US grouping: these pages quote US$ million, as RBI does. */
function num(value, decimals = 0) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function utc(iso) {
  const [year, month, day] = String(iso).split("-").map(Number);
  if (!year || !month || !day) throw new Error(`invalid week date: ${iso}`);
  return new Date(Date.UTC(year, month - 1, day));
}

/** "2026-11-13" → "13 November 2026" (UTC, so no local-time drift). */
const longDate = (iso) =>
  utc(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** "2026-11-13" → "13 Nov 2026", for the <title> a search result shows. */
const shortDate = (iso) =>
  utc(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** RBI publishes the WSS the Friday AFTER the week it describes. */
function publicationOf(iso) {
  const date = utc(iso);
  date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
}

const weekPath = (iso) => `${WEEK_DIR}/${iso}.html`;

/** The record closest to a year before `iso`, if the history reaches back that far. */
function yearAgo(records, iso) {
  const target = utc(iso).getTime() - 365 * 86400000;
  let best = null;
  for (const record of records) {
    const diff = Math.abs(utc(record.date).getTime() - target);
    if (diff <= 10 * 86400000 && (!best || diff < best.diff)) best = { record, diff };
  }
  return best ? best.record : null;
}

/** One component's sentence, with the move against the week before when known. */
function componentSentence(label, value, before, { percent = false } = {}) {
  if (value == null) return null;
  const delta = before == null ? null : Number(value) - Number(before);
  if (delta == null) return `${label} stood at US$${num(value)} million.`;
  if (delta === 0) return `${label} were unchanged at US$${num(value)} million.`;
  const pct = percent && before > 0 ? ` (${Math.abs((delta / before) * 100).toFixed(1)}%)` : "";
  return `${label} ${delta < 0 ? "fell" : "rose"} US$${num(Math.abs(delta))} million${pct} to US$${num(value)} million.`;
}

/**
 * The paragraph a dated page leads with - the same shape the plan asked for:
 * the total's move first, then each component, then the year-earlier comparison
 * when the committed history reaches back that far.
 */
function summaryFor(record, previous = null, yearEarlier = null, earliest = null) {
  const published = longDate(publicationOf(record.date));
  const asOn = longDate(record.date);
  const total = record.total_usd;
  const delta = total != null && previous && previous.total_usd != null ? Number(total) - Number(previous.total_usd) : null;
  const head =
    total == null
      ? `India's foreign-exchange reserves for the week ended ${asOn}, per RBI's Weekly Statistical Supplement released on ${published}.`
      : delta == null
        ? `India's foreign-exchange reserves stood at US$${num(total)} million in the week ended ${asOn}, according to RBI's Weekly Statistical Supplement released on ${published}.`
        : delta === 0
          ? `India's foreign-exchange reserves were unchanged at US$${num(total)} million in the week ended ${asOn}, according to RBI's Weekly Statistical Supplement released on ${published}.`
          : `India's foreign-exchange reserves ${delta < 0 ? "fell" : "rose"} by US$${num(Math.abs(delta))} million to US$${num(total)} million in the week ended ${asOn}, according to RBI's Weekly Statistical Supplement released on ${published}.`;

  const fca = componentSentence("Foreign currency assets", record.fca_usd, previous && previous.fca_usd);
  const gold = componentSentence("Gold", record.gold_usd, previous && previous.gold_usd, { percent: true });
  const sdr = componentSentence("SDRs", record.sdr_usd, previous && previous.sdr_usd);
  const imf = componentSentence("the reserve position in the IMF", record.imf_reserve_usd, previous && previous.imf_reserve_usd);
  // "SDRs fell ... , and the reserve position in the IMF fell ... ."
  const tail = sdr && imf ? `${sdr.replace(/\.$/, "")}, and ${imf}` : sdr || imf;

  let yoy = null;
  if (total != null && yearEarlier && yearEarlier.total_usd != null) {
    const change = Number(total) - Number(yearEarlier.total_usd);
    yoy =
      change === 0
        ? "Total reserves are unchanged from a year earlier."
        : `Compared with a year earlier, total reserves are ${change > 0 ? "up" : "down"} US$${num(Math.abs(change))} million.`;
  } else if (total != null && earliest && earliest.date !== record.date && earliest.total_usd != null) {
    // The committed history is shorter than a year, so the long-horizon
    // comparison is against the start of the series - stated as such rather
    // than passed off as a year-on-year figure.
    const change = Number(total) - Number(earliest.total_usd);
    yoy =
      change === 0
        ? `Total reserves are unchanged since ${longDate(earliest.date)}, the start of this series.`
        : `Since ${longDate(earliest.date)}, the start of this series, total reserves are ${change > 0 ? "up" : "down"} US$${num(Math.abs(change))} million.`;
  }

  return [head, fca, gold, tail, yoy].filter(Boolean).join(" ").trim();
}

/**
 * The <meta name="description"> for a dated page: one sentence of about 150
 * characters with the headline figure and the day RBI published it. The page's
 * own opening paragraph keeps the full detail; this is what a search result
 * shows, and it must not be cut off in the middle of the release date.
 */
function metaDescriptionFor(record, previous) {
  const asOn = shortDate(record.date);
  const released = shortDate(publicationOf(record.date));
  const total = record.total_usd;
  if (total == null) {
    return `India's foreign-exchange reserves for the week ended ${asOn}, as published in RBI's Weekly Statistical Supplement on ${released}.`;
  }
  const delta =
    previous && previous.total_usd != null ? Number(total) - Number(previous.total_usd) : null;
  const move =
    delta == null
      ? "stood at"
      : delta === 0
        ? "were unchanged at"
        : `${delta < 0 ? "fell" : "rose"} by US$${num(Math.abs(delta))} million to`;
  return `India's forex reserves ${move} US$${num(total)} million in the week ended ${asOn}, per RBI's WSS released ${released}.`;
}

/** The body of /forex-reserves/<date>: figures first, sources after. */
function buildWeekPage(record, previous = null, { siteUrl = DEFAULT_SITE, records = [] } = {}) {
  const base = site(siteUrl);
  const url = `${base}/forex-reserves/${record.date}`;
  // Google shows about 60 characters of a title and about 155 of a description,
  // and the old pair ran to 85 and 195 - the tail was cut off in every result.
  // The title keeps the query words (forex reserves, the week) and the headline
  // figure in the shortest form that still reads; the description keeps the
  // figure and the day RBI published it.
  const title = `Forex reserves, week ended ${shortDate(record.date)}: US$${num(
    record.total_usd == null ? null : record.total_usd / 1000,
    1
  )}B | RBI Weekly`;
  const sorted = (records.length ? records : [record])
    .filter((row) => row && row.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const summary = summaryFor(record, previous, yearAgo(sorted, record.date), sorted[0]);
  const description = metaDescriptionFor(record, previous);
  const published = publicationOf(record.date);

  const rows = COMPONENTS.map((component) => {
    const value = record[component.usd];
    const before = previous ? previous[component.usd] : null;
    const delta = value == null || before == null ? null : Number(value) - Number(before);
    const pct = delta == null || !before ? "—" : `${delta === 0 ? "" : delta < 0 ? "−" : "+"}${Math.abs((delta / before) * 100).toFixed(1)}%`;
    const change = delta == null ? "—" : `${delta === 0 ? "" : delta < 0 ? "−" : "+"}${num(Math.abs(delta))}`;
    return `          <tr>
            <th scope="row">${esc(component.label)}</th>
            <td>${num(record[component.inr])}</td>
            <td>${num(value)}</td>
            <td>${change}</td>
            <td>${pct}</td>
          </tr>`;
  }).join("\n");

  const facts = COMPONENTS.slice(0, 5)
    .map(
      (component) =>
        `        <li><span class="fact-label">${esc(component.label)}</span><span class="fact-value">US$ ${num(
          record[component.usd]
        )} mn</span></li>`
    )
    .join("\n");

  const at = sorted.findIndex((row) => row.date === record.date);
  const before = at > 0 ? sorted[at - 1] : null;
  const after = at >= 0 && at < sorted.length - 1 ? sorted[at + 1] : null;
  const pager = [
    before ? `Previous week: <a href="/forex-reserves/${before.date}">week ended ${longDate(before.date)}</a>` : null,
    after ? `Next week: <a href="/forex-reserves/${after.date}">week ended ${longDate(after.date)}</a>` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${base}/#organization`,
        name: "RBI Weekly Dashboard",
        alternateName: "RBI Weekly Data Dashboard",
        url: base,
        description: "An independent dashboard for India's weekly RBI foreign-exchange reserves, gold, rupee and the market context around them. Not an RBI publication.",
        logo: {
          "@type": "ImageObject",
          url: `${base}/icons/icon-512.png`,
          width: 512,
          height: 512,
        },
        email: "soni.soni.parth@gmail.com",
        founder: { "@type": "Person", name: "Parth Soni" },
        contactPoint: {
          "@type": "ContactPoint",
          contactType: "technical support",
          email: "soni.soni.parth@gmail.com",
          url: `${base}/contact`,
          availableLanguage: ["English", "Hindi"],
        },
        address: {
          "@type": "PostalAddress",
          addressLocality: "Dublin",
          addressCountry: "IE",
        },
        sameAs: [
          "https://github.com/parth-soni-10/RBI-Weekly-Data-Dashboard",
          "https://www.linkedin.com/in/parth-soni/",
          "https://x.com/parthsoni10",
        ],
      },
      {
        "@type": ["Article", "DataFeedItem"],
        "@id": `${url}#article`,
        headline: title,
        description: summary,
        datePublished: published,
        dateModified: published,
        inLanguage: "en-IN",
        author: { "@id": `${base}/#organization` },
        publisher: { "@id": `${base}/#organization` },
        mainEntityOfPage: { "@type": "WebPage", "@id": url },
        about: { "@type": "Thing", name: "India's foreign-exchange reserves" },
        isBasedOn: WSS,
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${base}/` },
          { "@type": "ListItem", position: 2, name: "Forex Reserves", item: `${base}/` },
          { "@type": "ListItem", position: 3, name: `Week ended ${longDate(record.date)}`, item: url },
        ],
      },
    ],
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
<meta property="og:type" content="article">
<meta property="og:site_name" content="RBI Weekly Dashboard">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${base}/og-image.png">
<meta property="og:image:alt" content="RBI Weekly Dashboard - India's forex reserves, gold and markets">
<meta property="og:locale" content="en_IN">
<meta property="article:published_time" content="${published}T00:00:00Z">
<meta property="article:modified_time" content="${published}T00:00:00Z">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${base}/og-image.png">
<meta name="color-scheme" content="dark light">
<script type="application/ld+json">
${JSON.stringify(schema, null, 2)}
</script>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/icon-192.png">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/pages.css">
<script src="/theme-init.js"></script>
</head>
<body>
<a class="skip-link" href="#main-content">Skip to content</a>

<header class="doc-header">
  <div class="doc-header-inner">
    <a class="doc-brand" href="/">
      <span class="logo-badge" aria-hidden="true">₹</span>
      <span class="doc-brand-text">
        <span class="doc-brand-name">RBI Weekly Dashboard</span>
        <span class="doc-brand-sub">Forex, Rupee, Gold, Markets</span>
      </span>
    </a>
    <nav class="doc-nav" aria-label="Site">
      <a href="/">Dashboard</a>
      <a href="/about">About</a>
      <a href="/contact">Contact</a>
      <a href="/privacy">Privacy</a>
    </nav>
  </div>
</header>

<nav class="doc-breadcrumb" aria-label="Breadcrumb" itemscope itemtype="https://schema.org/BreadcrumbList">
  <span itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem">
    <a itemprop="item" href="/"><span itemprop="name">Home</span></a>
    <meta itemprop="position" content="1">
  </span>
  <span itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem">
    <a itemprop="item" href="/"><span itemprop="name">Forex Reserves</span></a>
    <meta itemprop="position" content="2">
  </span>
  <span itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem" aria-current="page">
    <span itemprop="name">Week ended ${longDate(record.date)}</span>
    <meta itemprop="position" content="3">
  </span>
</nav>

<main class="doc-wrap" id="main-content">
  <article class="doc-card">
    <p class="doc-eyebrow">Weekly · RBI WSS</p>
    <h1>India's foreign-exchange reserves, week ended ${longDate(record.date)}</h1>
    <p class="doc-lede">${esc(summary)}</p>

    <ul class="doc-facts">
${facts}
    </ul>

    <h2>The five reserve components</h2>
    <div class="doc-table-wrap">
      <table class="doc-table">
        <caption>Week ended ${longDate(record.date)}; ₹ crore at that week's reference rate. Changes are the difference between the two weeks' published levels; RBI computes its own change column on unrounded figures, so a component can differ by US$1 million.</caption>
        <thead>
          <tr>
            <th scope="col">Component</th>
            <th scope="col">₹ crore</th>
            <th scope="col">US$ million</th>
            <th scope="col">Week change (US$ mn)</th>
            <th scope="col">Week change (%)</th>
          </tr>
        </thead>
        <tbody>
${rows}
        </tbody>
      </table>
    </div>

    <h2>Where these figures come from</h2>
    <p>
      RBI's <a href="${WSS}" target="_blank" rel="noopener noreferrer">Weekly Statistical Supplement</a>
      for the week ended ${longDate(record.date)}, released on ${longDate(published)}. The WSS is dated a
      week after the week it describes: "as on ${longDate(record.date)}" is the observation date used here,
      and the release date is when RBI published it. Figures are transcribed, not revised - where RBI
      later revises a number, RBI's own publication is right.
    </p>
    <p>
      The same records are available as JSON at
      <a href="/data/forex-weekly.json">/data/forex-weekly.json</a>, and
      <a href="/">the dashboard</a> puts this week next to the rupee, the indexes and the macro series.
    </p>

    <p class="doc-note">
      <strong>Independent project.</strong> This page is a transcription of public RBI data, not an RBI
      publication or an endorsement by it. No redistribution licence is asserted.
    </p>

    ${pager ? `<p class="doc-pager">${pager}</p>` : ""}
    <a class="doc-back" href="/">Open the dashboard</a>
  </article>
</main>

<footer class="doc-footer">
  <div class="doc-footer-inner">
    <span>Independent project. Not an RBI publication.</span>
    <a href="/about">About</a>
    <a href="/contact">Contact</a>
    <a href="/privacy">Privacy</a>
    <a href="/llms.txt">Agent guide</a>
    <a href="/sitemap.xml">Sitemap</a>
  </div>
</footer>
</body>
</html>
`;
}

/** Every record → { "public/forex-reserves/<date>.html": html }. */
function buildWeekPages(records, { siteUrl = DEFAULT_SITE } = {}) {
  const sorted = (records || []).filter((record) => record && /^\d{4}-\d{2}-\d{2}$/.test(String(record.date))).sort((a, b) => a.date.localeCompare(b.date));
  if (!sorted.length) throw new Error("rbi-data.json has no dated records");
  const pages = new Map();
  sorted.forEach((record, index) => {
    pages.set(weekPath(record.date), buildWeekPage(record, index > 0 ? sorted[index - 1] : null, { siteUrl, records: sorted }));
  });
  return pages;
}

/**
 * The written pages' dates, each one its own last commit (see
 * scripts/sitemap-dates.js). The sitemap on disk is passed as the last resort,
 * so a build with no readable history keeps the dates it already published
 * instead of inventing today.
 */
function currentDocDates() {
  const onDisk = path.join(ROOT, SITEMAP);
  const previous = fs.existsSync(onDisk) ? sitemapDates(fs.readFileSync(onDisk, "utf8")) : {};
  return Object.fromEntries(resolveDocPageDates({ previous }).map((page) => [page.path, page.date]));
}

/**
 * The home page's date: the Dublin calendar day of data_updated_at, else the
 * last commit of index.html, else the date the sitemap already carries. Always
 * a plain YYYY-MM-DD, never empty.
 */
function currentHomeDate(dataUpdatedAt) {
  const onDisk = path.join(ROOT, SITEMAP);
  const previous = fs.existsSync(onDisk) ? sitemapHomeDate(fs.readFileSync(onDisk, "utf8")) : null;
  return resolveHomeDate({ dataUpdatedAt, previous }).date;
}

/**
 * public/sitemap.xml from the same records: the home page's <lastmod> is the
 * Dublin calendar day of the snapshot's data update (never a guessed build
 * date), /about,
 * /contact and /privacy carry their own last commit (clamped to today), and
 * every dated week page is listed newest first. Every <lastmod> is a plain
 * YYYY-MM-DD.
 */
function buildSitemap({ records = [], dataUpdatedAt = null, siteUrl = DEFAULT_SITE, docDates = null, homeDate = null } = {}) {
  const base = site(siteUrl);
  const weeks = (records || [])
    .filter((record) => record && /^\d{4}-\d{2}-\d{2}$/.test(String(record.date)))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!weeks.length) throw new Error("rbi-data.json has no dated records");
  const updatedAt = homeDate || currentHomeDate(dataUpdatedAt);
  const pageDates = docDates || currentDocDates();

  const entries = [
    `  <url>\n    <loc>${base}/</loc>\n    <lastmod>${esc(updatedAt)}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>`,
    ...DOC_PAGES.map((page) => {
      const updated = pageDates[page.path];
      return `  <url>\n    <loc>${base}${page.path}</loc>\n${updated ? `    <lastmod>${esc(updated)}</lastmod>\n` : ""}    <changefreq>monthly</changefreq>\n    <priority>${page.priority}</priority>\n  </url>`;
    }),
    ...weeks.map(
      (record) =>
        `  <url>\n    <loc>${base}/forex-reserves/${record.date}</loc>\n    <lastmod>${publicationOf(record.date)}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
    ),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generated by scripts/make-week-pages.js - do not hand-edit.
     Every lastmod is a plain YYYY-MM-DD. The home page's is the Dublin calendar
     day of rbi-data.json's data_updated_at, so it moves with the data (its last
     commit when that stamp is unusable); /about, /contact and /privacy carry the date
     of their own last commit (tools/build-sitemap-dates.mjs), clamped to today;
     each /forex-reserves/ date is one published RBI week, dated when RBI
     published it. The .md aliases are alternates of these URLs (Link headers
     and <link rel="alternate">), not separate destinations. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</urlset>
`;
}

if (require.main === module) {
  const root = path.join(__dirname, "..");
  const data = JSON.parse(fs.readFileSync(path.join(root, DATA), "utf8"));
  const siteUrl = process.env.RSS_SITE_URL || DEFAULT_SITE;
  const pages = buildWeekPages(data.records, { siteUrl });

  const dir = path.join(root, WEEK_DIR);
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    // A record that disappeared must not leave an orphan page behind.
    if (name.endsWith(".html") && !pages.has(`${WEEK_DIR}/${name}`)) fs.unlinkSync(path.join(dir, name));
  }
  for (const [relative, html] of pages) fs.writeFileSync(path.join(root, relative), html);

  const homeDate = currentHomeDate(data.data_updated_at || data.fetched_at);
  const sitemap = buildSitemap({ records: data.records, dataUpdatedAt: data.data_updated_at || data.fetched_at, siteUrl, homeDate });
  fs.writeFileSync(path.join(root, SITEMAP), sitemap);

  const newest = data.records.filter((record) => record && record.date).sort((a, b) => a.date.localeCompare(b.date)).pop();
  console.log(`✓ wrote ${pages.size} week page(s) to ${WEEK_DIR} · sitemap (home lastmod ${homeDate}, newest ${newest.date})`);
}

module.exports = {
  buildWeekPage,
  buildWeekPages,
  buildSitemap,
  summaryFor,
  publicationOf,
  weekPath,
  WEEK_DIR,
  SITEMAP,
};
