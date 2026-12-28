// netlify/functions/_utils/wss-html.js - one WSS issue, read from its HTML view.
//
// RBI publishes every WSS issue twice: the .XLSX on rbidocs - behind an F5 bot
// check, and refused outright to Cloudflare's egress - and the same table as
// HTML at /Scripts/WSSView.aspx?Id=N on www.rbi.org.in, which the edge CAN read.
// That is the live check's way in when the download is refused: same figures,
// same [rupee crore | US$ mn] column order the Excel parser reads. The id comes
// from the detail page's own link, else the monthly archive on BS_ViewWss.aspx
// (an ASP.NET postback - the form's hidden fields are replayed here), and the
// page's own "As on" date must equal the requested week or the issue is refused.
//
// This block used to sit inside fetch-data.js. It is the same code, moved so the
// scraper core reads as the scrape and this file reads as one transport.

const { get: httpGet, extractHtmlTables, parseNum: toNum, UA } = require("./http");

// The RBI referer wrapper, one copy for the detail page and this view.
const get = (url, timeoutMs) => httpGet(url, { timeoutMs, referer: "https://www.rbi.org.in/", accept: false });
const isoDay = (date) => date.toISOString().slice(0, 10);

const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];
const two = n => String(n).padStart(2, "0");

// The shared WSS reserve fields, so the HTML view and the Excel parser cannot
// drift on a field name. Each parser extends this base with its own extras
// (`as_on` on the HTML side, `gold_tonnes` on the Excel side).
const EMPTY_RESERVES = Object.freeze({
  total_usd: null, total_inr: null,
  gold_usd: null, gold_inr: null,
  fca_usd: null, fca_inr: null,
  sdr_usd: null, sdr_inr: null,
  imf_reserve_usd: null, imf_reserve_inr: null,
});
function emptyReserves() {
  return { ...EMPTY_RESERVES };
}

// Parse one issue's HTML view into the field names the Excel parser produces.
// `as_on` is the page's own "As on <date>" line, so the caller can prove the
// page is the week it asked for before a single figure is used.
function parseWssHtml(html) {
  const out = {
    as_on: null,
    ...emptyReserves(),
  };
  const text = String(html || "");
  const asOn = text.match(/As on\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/i);
  if (asOn) {
    const mi = MONTHS.indexOf(asOn[1].toLowerCase());
    if (mi >= 0) out.as_on = `${asOn[3]}-${two(mi + 1)}-${two(Number(asOn[2]))}`;
  }
  const rows = [];
  for (const table of extractHtmlTables(text)) for (const row of table) rows.push(row);
  // [label | ₹ cr | US$ mn | ...variations] - read only the first two numerics,
  // and only from a row whose ₹cr-per-$mn ratio passes the same 4-25 gate the
  // Excel decomposition uses, so a variations-first layout or a decoy row can
  // never be mistaken for a level.
  const read = (labelRe) => {
    for (const row of rows) {
      const label = String(row[0] || "");
      if (!labelRe.test(label)) continue;
      const inr = toNum(row[1]);
      const usd = toNum(row[2]);
      if (!isFinite(inr) || !isFinite(usd) || inr <= 0 || usd <= 0) continue;
      if (inr / usd < 4 || inr / usd > 25) continue;
      return { inr, usd };
    }
    return null;
  };
  const total = read(/total reserves/i);
  if (total) { out.total_inr = total.inr; out.total_usd = total.usd; }
  const fca = read(/foreign currency assets/i);
  if (fca) { out.fca_inr = fca.inr; out.fca_usd = fca.usd; }
  const gold = read(/^\s*\d+(?:\.\d+)?\s*gold\b/i);
  if (gold) { out.gold_inr = gold.inr; out.gold_usd = gold.usd; }
  const sdr = read(/^\s*\d+(?:\.\d+)?\s*sdrs?\b/i);
  if (sdr) { out.sdr_inr = sdr.inr; out.sdr_usd = sdr.usd; }
  const imf = read(/reserve position in the imf/i);
  if (imf) { out.imf_reserve_inr = imf.inr; out.imf_reserve_usd = imf.usd; }
  return out;
}

// The WSSView.aspx?Id= of an issue, taken from any page that links it.
function findHtmlViewId(html) {
  const rows = String(html || "").match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const row of rows) {
    if (!/foreign exchange reserves/i.test(row.replace(/<[^>]+>/g, " "))) continue;
    const id = row.match(/WSSView\.aspx\?Id=(\d+)/i);
    if (id) return id[1];
  }
  const any = String(html || "").match(/WSSView\.aspx\?Id=(\d+)/i);
  return any ? any[1] : null;
}

// The monthly archive, mapping publication Friday → HTML-view id. Megabytes of
// markup, so it is fetched at most once per month per isolate, and only when
// the cheap lookup above came up empty.
let archiveCache = null;
async function archiveViewIds(pubFriday) {
  const key = `${pubFriday.getUTCFullYear()}-${two(pubFriday.getUTCMonth() + 1)}`;
  if (archiveCache && archiveCache.key === key && Date.now() - archiveCache.at < 30 * 60 * 1000) return archiveCache.map;
  const form = await (await get("https://www.rbi.org.in/Scripts/BS_ViewWss.aspx", 12000)).text();
  const body = new URLSearchParams();
  for (const m of form.matchAll(/<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/gi)) {
    body.set(m[1], m[2].replace(/&amp;/gi, "&"));
  }
  if (!body.get("__VIEWSTATE")) return {}; // a bot-challenge page, not the form
  body.set("ddlYear", String(pubFriday.getUTCFullYear()));
  body.set("ddlMonth", String(pubFriday.getUTCMonth() + 1));
  body.set("ddlSection", "2"); // Foreign Exchange Reserves
  body.set("btnGo", "Go");
  const res = await fetch("https://www.rbi.org.in/Scripts/BS_ViewWss.aspx", {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Referer": "https://www.rbi.org.in/",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });
  const listing = await res.text();
  // Each issue is a date heading followed by one row per section; the row whose
  // link text is "Foreign Exchange Reserves" carries the HTML view's id.
  const map = {};
  const heads = [...listing.matchAll(/<th[^>]*>\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\s*<\/th>/gi)];
  for (let i = 0; i < heads.length; i++) {
    const start = heads[i].index + heads[i][0].length;
    const end = i + 1 < heads.length ? heads[i + 1].index : listing.length;
    const id = listing.slice(start, end).match(/WSSView\.aspx\?Id=(\d+)[^>]*>\s*Foreign Exchange Reserves/i);
    const token = heads[i][2].toLowerCase();
    const mi = MONTHS.findIndex(m => m.slice(0, 3) === token.slice(0, 3));
    if (!id || mi < 0) continue;
    map[`${heads[i][3]}-${two(mi + 1)}-${two(Number(heads[i][1]))}`] = id[1];
  }
  archiveCache = { key, at: Date.now(), map };
  return map;
}

// One issue's fields, read from its HTML view. Null when the page is
// unreachable, or when it turns out to be a different week than the one asked
// for - the guard that keeps a stale or adjacent issue out of the series.
async function reservesFromHtmlView(detailHtml, pubFriday, asOnIso) {
  try {
    let id = findHtmlViewId(detailHtml);
    if (!id) {
      const map = await archiveViewIds(pubFriday);
      id = map[isoDay(pubFriday)] || null;
    }
    if (!id) return null;
    const page = await get(`https://www.rbi.org.in/Scripts/WSSView.aspx?Id=${id}`, 12000);
    const parsed = parseWssHtml(await page.text());
    if (parsed.as_on !== asOnIso || parsed.total_usd == null) return null;
    return parsed;
  } catch (_) {
    return null; // a bonus path: any failure leaves the committed snapshot in charge
  }
}

module.exports = { rbiGet: get, parseWssHtml, findHtmlViewId, reservesFromHtmlView, emptyReserves };
