// netlify/functions/_utils/fwd-bulletin.js - read RBI Bulletin Table 4A.
//
// WHY
//
// `netlify/functions/fetch-fwd-latest.js` (the Reload button's live forward-book
// check) used to `require("../../scripts/fetch/update-fwd-monthly.js")`. That worked,
// but it bundled a build CLI - file paths, a backfill walk, a write to a source
// file - into a deployed function to reuse one parser. Two paths, one file.
//
// The reading half lives here now: discover the newest "4A. Maturity Breakdown
// (by Residual Maturity) of Outstanding Forwards of RBI" table, read it, parse
// it. The function imports this module. The build script
// (scripts/fetch/update-fwd-monthly.js) imports the same module for the same read and
// keeps the writing half to itself. Shared one way: function code never depends
// on build code.

const FRONT_URL = "https://www.rbi.org.in/Scripts/BS_ViewBulletin.aspx";
const TABLE_URL = (id) => `https://www.rbi.org.in/Scripts/BS_ViewBulletin.aspx?Id=${id}`;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthNum(name) {
  const n = MONTHS.findIndex((m) => m.toLowerCase().startsWith(String(name).slice(0, 3).toLowerCase()));
  return n + 1; // 0 = not found
}
const fmt = (mo) => String(mo).padStart(2, "0");

async function getText(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.text();
}

// Tag-strip to a cell stream: HTML cells → text separated by " | " so tables
// survive as ordered lists of cell values.
function cells(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, "|")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&minus;/gi, "-")
    .split(/\|+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
const num = (s) => {
  const m = String(s).replace(/,/g, "").match(/^-?\d+(\.\d+)?$/);
  return m ? parseFloat(m[0]) : NaN;
};

// ── Table 4A parsing ────────────────────────────────────────────────────
// Returns { period:"2026-06", asOn:"June 30, 2026", netMn, longMn, shortMn }
// or null when the page is not the expected table.
function parseFwdTable(html) {
  // Row-based so stray page content can never leak into the numbers: find the
  // <tr> whose cells start with the "Total (1+2+3+4)" label and read only that
  // row's long / short / net cells. A nil cell renders as ".." (e.g. the
  // May-2026 issue has all-long zero) - treat a nil LONG as zero only when
  // short + net then balance. Net (1-2) = long − short is enforced, so a
  // mis-parse can never silently ship a wrong figure.
  const asOnM = html.match(/As on\s+([A-Za-z]+)\s+(\d{1,2})\s*,\s*(\d{4})/i);
  if (!asOnM) return null;
  const mo = monthNum(asOnM[1]);
  if (!mo) return null;
  const rows = html.split(/<tr[\s>]/i).map((part) => {
    const tds = [...part.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((mm) => cells(mm[1]).join(" "));
    return tds.filter(Boolean);
  });
  const total = rows.find((t) => t.length >= 2 && /^Total/i.test(t[0]));
  if (!total) return null;
  const col = total.slice(1);
  const nums = [];
  const nilAt = [];
  col.forEach((c2, i) => {
    if (/^\.{1,3}$/.test(c2)) { nilAt.push(i); return; }
    const n = num(c2);
    if (!Number.isNaN(n)) nums.push(n);
  });
  let longMn = 0, shortMn = 0, netMn = 0;
  if (nums.length === 3) {
    [longMn, shortMn, netMn] = nums;
  } else if (nums.length === 2 && nilAt.length === 1 && nilAt[0] === 0 && nums[1] === -nums[0]) {
    [shortMn, netMn] = nums; // nil long ".." → zero
  } else {
    return null;
  }
  if (Math.abs(longMn - shortMn - netMn) > 1) return null;
  return { period: `${asOnM[3]}-${fmt(mo)}`, asOn: `${asOnM[1]} ${asOnM[2]}, ${asOnM[3]}`, netMn, longMn, shortMn };
}

// ── Discovery (newest issue) ────────────────────────────────────────────
// The Bulletin front page renders the current issue's table list server-side;
// the 4A table link is the anchor just before its title.
async function newestTableId() {
  const html = await getText(FRONT_URL);
  const i = html.indexOf("4A. Maturity Breakdown");
  if (i < 0) return null;
  const back = html.slice(0, i);
  const m = [...back.matchAll(/BS_ViewBulletin\.aspx\?Id=(\d+)/g)].pop();
  return m ? m[1] : null;
}

// ── Issue-month navigation (backfill) ───────────────────────────────────
// The month selector is an ASP.NET postback (GetYearMonth sets hdnYear /
// hdnMonth and clicks UsrFontCntr$btn). Replaying it returns the selected
// issue's table list; each issue has its own 4A page id. Only the one-off
// backfill uses this walk, but it is the same read, so it lives with the rest.
async function issueTableId(year, month, formId) {
  const base = await getText(TABLE_URL(formId));
  const grab = (name) => {
    const m = base.match(new RegExp('name="' + name + '"[^>]*value="([^"]*)"')) || base.match(new RegExp('id="' + name + '"[^>]*value="([^"]*)"'));
    return m ? m[1] : null;
  };
  const body = new URLSearchParams();
  body.set("__EVENTTARGET", "");
  body.set("__EVENTARGUMENT", "");
  body.set("__VIEWSTATE", grab("__VIEWSTATE") || "");
  body.set("__EVENTVALIDATION", grab("__EVENTVALIDATION") || "");
  body.set("hdnYear", String(year));
  body.set("hdnMonth", String(month));
  body.set("ddlSubSection", "0");
  body.set("UsrFontCntr$btn", "");
  const res = await fetch(TABLE_URL(formId), {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body.toString()) },
    body: body.toString(),
  });
  const html = await res.text();
  const i = html.indexOf("4A. Maturity");
  if (i < 0) return null;
  const pre = html.slice(Math.max(0, i - 900), i);
  const m = [...pre.matchAll(/BS_ViewBulletin\.aspx\?Id=(\d+)/g)].pop();
  return m ? m[1] : null;
}

const SRC_PREFIX = (date, asOn) => `RBI Bulletin Table 4A (Maturity Breakdown of Outstanding Forwards), as on ${asOn}`;

// ── Newest-issue discovery + parse (no file writes) ─────────────────────
// Shared with netlify/functions/fetch-fwd-latest.js so the Reload button can
// live-check the newest official figure without running the CLI. Returns
//   { id, date, asOn, netMn, longMn, shortMn, netFwd, source }  - newest figure
//   { error: "no-table" | "unparseable", id? }                  - nothing usable
async function fetchLatestOfficial() {
  const id = await newestTableId();
  if (!id) return { error: "no-table" };
  const fig = parseFwdTable(await getText(TABLE_URL(id)));
  if (!fig) return { error: "unparseable", id };
  return {
    id,
    date: fig.period,
    asOn: fig.asOn,
    netMn: fig.netMn,
    longMn: fig.longMn,
    shortMn: fig.shortMn,
    netFwd: +(fig.netMn / 1000).toFixed(3),
    source: SRC_PREFIX(fig.period, fig.asOn),
  };
}

module.exports = {
  FRONT_URL,
  TABLE_URL,
  UA,
  MONTHS,
  monthNum,
  fmt,
  getText,
  cells,
  num,
  parseFwdTable,
  newestTableId,
  issueTableId,
  fetchLatestOfficial,
  SRC_PREFIX,
};
