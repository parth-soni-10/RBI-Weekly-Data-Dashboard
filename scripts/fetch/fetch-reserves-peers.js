#!/usr/bin/env node
/**
 * fetch-reserves-peers.js - total reserves for India, Brazil, China and Russia,
 * and the no-script table that lists them.
 *
 * One series for all four: World Bank WDI indicator FI.RES.TOTL.CD, "Total
 * reserves (includes gold, current US$)", annual. It is the same source the
 * external-debt tile already uses for reserves (annual, latest year per
 * economy), so the dashboard adds no new publisher - and the four countries
 * really are on one interval, which is the condition for comparing them.
 *
 * Writes two things:
 *   public/reserves-peers.json   the data the chart is built from
 *   public/index.html            the <table> under the chart, between the
 *                                peers-table markers, so the values are in the
 *                                HTML with no script (and the per-country source
 *                                line, between the peers-sources markers)
 *
 * Fails open: a country that cannot be fetched keeps the series already in the
 * repo and is marked stale; if there is nothing to keep it is listed in
 * `missing` with the reason, and the table and page say so rather than pad it.
 *
 * Usage: node scripts/fetch/fetch-reserves-peers.js   (npm run peers)
 */
const fs = require("fs");
const path = require("path");
const { formatNumber } = require("../../netlify/functions/_utils/common");
const { withLock, repoLockPath, writeIfChanged, sameIgnoringStamps } = require("../lib/write-guard.js");

const ROOT = path.join(__dirname, "..", "..");
const OUT = path.join(ROOT, "public/reserves-peers.json");
const INDEX = path.join(ROOT, "public/index.html");

const INDICATOR = "FI.RES.TOTL.CD";
const INDICATOR_NAME = "Total reserves (includes gold, current US$)";
const SOURCE = "World Bank World Development Indicators (WDI)";
const FROM_YEAR = 2000;
const COUNTRIES = [
  { iso3: "IND", name: "India" },
  { iso3: "BRA", name: "Brazil" },
  { iso3: "CHN", name: "China" },
  { iso3: "RUS", name: "Russia" },
];

function apiUrl(iso3) {
  return `https://api.worldbank.org/v2/country/${iso3}/indicator/${INDICATOR}` +
    `?format=json&per_page=200&date=${FROM_YEAR}:2100`;
}

const fmt = (value) => formatNumber(value, 1);

/** World Bank rows -> [{ date: "2025", usd_bn: 700.1 }], oldest first. */
function seriesFrom(rows) {
  return (rows || [])
    .filter((row) => row && row.value != null && Number.isFinite(Number(row.value)))
    .filter((row) => Number(row.date) >= FROM_YEAR)
    .map((row) => ({ date: String(row.date), usd_bn: +(Number(row.value) / 1e9).toFixed(1) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Build the payload. `priorText` is the committed file (kept per country when a
 * fetch fails); `fetchImpl` is injectable for tests.
 */
async function buildPeersPayload({ priorText = null, fetchImpl = fetch, log = () => {} } = {}) {
  let prior = null;
  try {
    prior = priorText ? JSON.parse(priorText) : null;
  } catch (_) {
    prior = null;
  }

  const countries = [];
  const missing = [];
  for (const country of COUNTRIES) {
    let series = [];
    let stale = false;
    try {
      const response = await fetchImpl(apiUrl(country.iso3));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = await response.json();
      series = seriesFrom(json && json[1]);
      if (!series.length) throw new Error("the World Bank returned no values");
      log(`  ${country.name}: ${series.length} years, ${series[0].date}-${series[series.length - 1].date}`);
    } catch (error) {
      const kept = prior && Array.isArray(prior.countries)
        ? prior.countries.find((row) => row.iso3 === country.iso3)
        : null;
      const reason = String((error && error.message) || error);
      if (kept && Array.isArray(kept.series) && kept.series.length) {
        series = kept.series;
        stale = true;
        log(`  ${country.name}: fetch failed (${reason}) - kept the committed series`);
      } else {
        missing.push({ iso3: country.iso3, name: country.name, reason });
        log(`  ${country.name}: fetch failed (${reason}) - no series to show`);
        continue;
      }
    }
    countries.push({
      iso3: country.iso3,
      name: country.name,
      stale: stale || undefined,
      series,
      latest: series[series.length - 1],
    });
  }

  if (!countries.length) throw new Error("no country series could be fetched and nothing was committed to keep");

  const years = [...new Set(countries.flatMap((c) => c.series.map((p) => p.date)))].sort();
  return {
    generated_by: "scripts/fetch/fetch-reserves-peers.js",
    fetched_at: new Date().toISOString(),
    source: SOURCE,
    source_url: "https://api.worldbank.org/v2/country/IND;BRA;CHN;RUS/indicator/" + INDICATOR,
    indicator: INDICATOR,
    indicator_name: INDICATOR_NAME,
    unit: "USD",
    unit_scale: "billion",
    interval: "annual",
    from_year: years[0],
    to_year: years[years.length - 1],
    note: "Total reserves including gold, end of year, USD billion. One indicator and one interval for all four countries: it compares size and trend, not strength - the reserves are held in different currencies and assets.",
    countries,
    missing,
  };
}

function replaceBlock(html, name, inner) {
  const pattern = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!pattern.test(html)) throw new Error(`the ${name} block is missing from index.html`);
  return html.replace(pattern, (_, open, close) => `${open}\n${inner}\n${close}`);
}

/** The per-country source line, printed under the chart's explanation. */
function renderSources(payload) {
  const parts = payload.countries.map((country) => {
    const latest = country.latest || country.series[country.series.length - 1];
    return `<li><strong>${country.name}</strong> - ${payload.source}, annual series ${payload.indicator}, ` +
      `latest ${latest.date}: $${fmt(latest.usd_bn)} billion${country.stale ? " (kept from the last successful read)" : ""}.</li>`;
  });
  for (const gone of payload.missing || []) {
    parts.push(`<li><strong>${gone.name}</strong> - not shown: ${gone.reason}. Its series is not padded or estimated here.</li>`);
  }
  return parts.join("\n      ");
}

/** The no-script table: every value, newest year first, with its year. */
function renderTable(payload) {
  const years = [...new Set(payload.countries.flatMap((c) => c.series.map((p) => p.date)))].sort().reverse();
  const byCountry = payload.countries.map((country) => ({
    country,
    values: new Map(country.series.map((point) => [point.date, point.usd_bn])),
  }));
  const head = ["Year", ...payload.countries.map((c) => c.name)]
    .map((label) => `<th scope="col">${label}</th>`).join("");
  const rows = years.map((year) => {
    const cells = byCountry.map(({ values }) => {
      const value = values.get(year);
      return `<td>${value == null ? "-" : fmt(value)}</td>`;
    }).join("");
    return `<tr><th scope="row">${year}</th>${cells}</tr>`;
  }).join("\n        ");

  const latestYears = payload.countries
    .map((c) => ({ name: c.name, year: c.latest ? c.latest.date : (c.series.at(-1) || {}).date }))
    .filter((row) => row.year);
  const newest = latestYears.reduce((max, row) => (row.year > max ? row.year : max), "");
  const behind = latestYears.filter((row) => row.year !== newest);

  return [
    `<table class="peers-table">`,
    `  <caption>Total reserves including gold, USD billion, end of year - ${payload.source}, indicator ${payload.indicator}. Latest World Bank year: ${newest}.${behind.length ? " " + behind.map((row) => `${row.name} reports ${row.year}, so its ${newest} cell stays empty until the World Bank publishes it.`).join(" ") : ""}</caption>`,
    `  <thead><tr>${head}</tr></thead>`,
    `  <tbody>\n        ${rows}\n  </tbody>`,
    `</table>`,
  ].join("\n");
}

function bakePeersSection(html, payload) {
  let output = replaceBlock(html, "peers-sources", renderSources(payload));
  output = replaceBlock(output, "peers-table", renderTable(payload));
  return output;
}

async function main() {
  await withLock(repoLockPath(ROOT), async () => {
    let priorText = null;
    try {
      priorText = fs.readFileSync(OUT, "utf8");
    } catch (_) {
      priorText = null;
    }
    console.log("Fetching World Bank WDI total reserves for India, Brazil, China and Russia...");
    const payload = await buildPeersPayload({ priorText, log: console.log });
    // Idempotency: same data as stored? Keep the prior bytes (so fetched_at does
    // not move and a rerun writes nothing) and rebuild the table from the same
    // payload - writeIfChanged makes that a no-op too.
    const candidate = JSON.stringify(payload, null, 2) + "\n";
    const same = priorText != null && sameIgnoringStamps(candidate, priorText);
    const jsonWrote = same ? false : writeIfChanged(OUT, candidate);
    const html = fs.readFileSync(INDEX, "utf8");
    const htmlWrote = writeIfChanged(INDEX, bakePeersSection(html, payload));
    console.log(`${jsonWrote || htmlWrote ? "✓ wrote" : "= unchanged:"} public/reserves-peers.json (${payload.countries.length} countries, ${payload.from_year}-${payload.to_year}) and the table in public/index.html`);
    if (payload.missing.length) console.warn(`⚠ not shown: ${payload.missing.map((m) => `${m.name} (${m.reason})`).join(", ")}`);
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error("✗ peers fetch failed:", (error && error.message) || error);
    process.exit(1);
  });
}

module.exports = { buildPeersPayload, bakePeersSection, renderTable, renderSources, seriesFrom, COUNTRIES, INDICATOR };
