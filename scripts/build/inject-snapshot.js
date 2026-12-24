const { build: buildChanges, render: renderChanges, whenText, buildTrend, renderTrend } = require("../../public/week-changes.js");
const { formatNumber, formatDay, publicationOf } = require("../../netlify/functions/_utils/common");

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function escAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDate(value) {
  if (!DATE_ONLY.test(String(value || ""))) throw new Error(`invalid snapshot date: ${value}`);
  return formatDay(value);
}

/** "2026-12-04" → "4 Dec 2026": the short date a search result shows. */
function shortDate(value) {
  if (!DATE_ONLY.test(String(value || ""))) throw new Error(`invalid snapshot date: ${value}`);
  return formatDay(value, { month: "short" });
}

/* The home page's <title> and description, built from the newest committed
   record. Search Console (14 Nov - 11 Dec 2026) shows 153 home-page
   impressions at position 7.6 and 2 clicks, and the real queries are "rbi
   wss", "rbi wss data", "wss rbi", "rbi weekly report" and "rbi dashboard" -
   none of which the old title said. So the search term leads, then the newest
   total in ₹ crore and the week it belongs to. Both strings are rebuilt by
   this same step on every run: a new week rewrites them, and no figure is
   typed into the file where it could go stale. */
function seoCopy(records) {
  const latest = records.at(-1);
  const previous = records.slice(0, -1).reverse().find((row) => row && row.total_usd != null);
  const week = shortDate(latest.date);
  const crore = latest.total_inr != null && Number.isFinite(Number(latest.total_inr))
    ? `₹${formatNumber(latest.total_inr)} crore`
    : `US$${formatNumber(latest.total_usd)} million`;

  const now = Number(latest.total_usd);
  const before = previous ? Number(previous.total_usd) : NaN;
  const move = Number.isFinite(now) && Number.isFinite(before) && now !== before
    ? `, ${now < before ? "down" : "up"} US$${formatNumber(Math.abs(now - before))} million on the week`
    : "";

  return {
    title: `RBI WSS Data: Reserves ${crore}, week ended ${week}`,
    description: `RBI WSS data: India's forex reserves at ${crore} in the week ended ${week}${move}. Week-on-week change on the dashboard.`,
  };
}

/** Rewrite a <meta> tag's content, so the tag keeps its place in the head. */
function replaceMeta(html, attr, key, text) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(<meta\\s+${attr}="${escaped}"\\s+content=")[^"]*(")`);
  if (!pattern.test(html)) throw new Error(`the ${key} meta tag is missing from index.html`);
  return html.replace(pattern, (_, open, close) => `${open}${escAttr(text)}${close}`);
}

// Blocks that are generated wholesale (the change lines) live between a
// start/end comment pair; the comments are the contract with the markup.
function replaceBlock(html, name, inner) {
  const pattern = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!pattern.test(html)) throw new Error(`the ${name} block is missing from index.html`);
  return html.replace(pattern, (_, open, close) => `${open}\n      ${inner}\n    ${close}`);
}

function replaceElementText(html, id, text) {
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(<[^>]*\\bid="${escapedId}"[^>]*>)[^<]*(</[^>]+>)`);
  if (!pattern.test(html)) throw new Error(`snapshot target #${id} is missing or not a text-only element`);
  return html.replace(pattern, (_, open, close) => `${open}${text}${close}`);
}

function replaceTagAttr(html, id, attr, value) {
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tagPattern = new RegExp(`<[^>]*\\bid="${escapedId}"[^>]*>`);
  if (!tagPattern.test(html)) throw new Error(`snapshot target #${id} is missing`);
  return html.replace(tagPattern, (tag) => {
    const attrPattern = new RegExp(`(\\s${attr}=")[^"]*(")`);
    if (!attrPattern.test(tag)) throw new Error(`snapshot target #${id} has no ${attr} attribute`);
    return tag.replace(attrPattern, (_, open, close) => `${open}${escAttr(value)}${close}`);
  });
}

/** The footer's source link for the newest WSS record. */
function footerLastWeek(record) {
  const published = publicationOf(record.date);
  const [year, month, day] = published.split("-").map(Number);
  return {
    href: `https://www.rbi.org.in/Scripts/WSSViewDetail.aspx?TYPE=Basic&PARAM1=${month}/${day}/${year}`,
    label: `RBI WSS - Latest available Friday (published ${formatDay(published, { locale: "en-IN" })})`,
  };
}

function injectSnapshot(html, rbiDataText) {
  const data = JSON.parse(rbiDataText);
  if (!Array.isArray(data.records) || data.records.length === 0) throw new Error("RBI snapshot has no records");
  const records = data.records.filter(row => row && DATE_ONLY.test(String(row.date || ""))).sort((a, b) => a.date.localeCompare(b.date));
  const latest = records.at(-1);
  if (!latest) throw new Error("RBI snapshot contains no dated records");

  const generatedAt = data.data_updated_at || data.fetched_at || null;
  const generated = generatedAt && new Date(generatedAt);
  const generatedText = generated && !Number.isNaN(generated.getTime())
    ? `${generated.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`
    : "generation time unavailable";
  const dateText = formatDate(latest.date);
  const snapshot = {
    fetched_at: generatedAt,
    date_modified: data.date_modified || generatedAt?.slice(0, 10) || null,
    temporal_coverage: data.temporal_coverage || `${records[0].date}/${latest.date}`,
    latest: {
      date: latest.date,
      total_usd: latest.total_usd ?? null,
      gold_usd: latest.gold_usd ?? null,
      usd_inr: latest.usd_inr ?? null,
      nifty: latest.nifty ?? null,
      sensex: latest.sensex ?? null,
    },
  };

  let output = html;
  const jsonPattern = /(<script\b[^>]*\bid="seo-data-snapshot"[^>]*>)[\s\S]*?(<\/script>)/;
  if (!jsonPattern.test(output)) throw new Error("#seo-data-snapshot script is missing");
  output = output.replace(jsonPattern, (_, open, close) => `${open}${JSON.stringify(snapshot)}${close}`);

  // The one figure a search result should show, in the words people search
  // for: the title and the description are a function of the newest record.
  const copy = seoCopy(records);
  const titlePattern = /(<title>)[\s\S]*?(<\/title>)/;
  if (!titlePattern.test(output)) throw new Error("the <title> element is missing from index.html");
  output = output.replace(titlePattern, (_, open, close) => `${open}${escAttr(copy.title)}${close}`);
  for (const [attr, key, text] of [
    ["name", "description", copy.description],
    ["property", "og:title", copy.title],
    ["property", "og:description", copy.description],
    ["name", "twitter:title", copy.title],
    ["name", "twitter:description", copy.description],
  ]) output = replaceMeta(output, attr, key, text);

  // No Dataset JSON-LD to refresh any more: Google Search stopped using that
  // type on 5 November 2025 and the site cannot assert a redistribution
  // licence, so the block was removed (see CLAUDE.md, "Structured data"). The
  // dates a reader or a crawler needs are in #seo-data-snapshot above, which
  // this function writes from the same run.

  // "What changed this week", from the same records: see public/week-changes.js
  // for why the page ships this baked and not only drawn by a script.
  const changeModel = buildChanges(records);
  output = replaceBlock(output, "chg", renderChanges(changeModel));
  output = replaceElementText(output, "chg-when", whenText(changeModel));

  // The headline 3-week dollar verdict, from the same records: one question
  // (did RBI buy or sell dollars over the last 3 weeks?) answered in words.
  output = replaceBlock(output, "trend", renderTrend(buildTrend(records)));

  const footer = footerLastWeek(latest);
  output = replaceTagAttr(output, "footer-last-week", "href", footer.href);
  output = replaceElementText(output, "footer-last-week-label", footer.label);

  for (const [id, value] of Object.entries({
    "hero-week": dateText,
    "hero-updated": generatedText,
    "snapshot-observation": dateText,
    "snapshot-generated": generatedText,
    "snapshot-reserves": formatNumber(latest.total_usd),
    "snapshot-gold": formatNumber(latest.gold_usd),
    "snapshot-usdinr": formatNumber(latest.usd_inr, 2),
    "snapshot-nifty": formatNumber(latest.nifty, 1),
    "snapshot-sensex": formatNumber(latest.sensex, 1),
    "snapshot-vintage": `Latest committed static RBI WSS observation: week ended ${dateText}. Snapshot generated ${generatedText}. Other series may use different source dates.`,
    "weekly-summary-text": `Latest WSS observation, week ended ${dateText}: foreign-exchange reserves were USD ${formatNumber(latest.total_usd)} million and gold holdings were USD ${formatNumber(latest.gold_usd)} million. The dashboard displays each observation with its reporting date; other series may have separate source dates.`,
    "snapshot-date-res": dateText,
    "snapshot-date-gold": dateText,
    "snapshot-date-fx": dateText,
    "snapshot-date-nifty": dateText,
    "snapshot-date-sensex": dateText,
    "m-res-usd": formatNumber(latest.total_usd),
    "m-gold-usd": formatNumber(latest.gold_usd),
    "m-usd-inr": formatNumber(latest.usd_inr, 2),
    "m-nifty": formatNumber(latest.nifty, 1),
    "m-sensex": formatNumber(latest.sensex, 1),
  })) output = replaceElementText(output, id, value);

  return output;
}

module.exports = { injectSnapshot, seoCopy, formatDate, formatNumber, shortDate };
