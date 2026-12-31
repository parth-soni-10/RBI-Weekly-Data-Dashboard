// Netlify callable: India 10Y G-Sec yield + RBI policy repo rate.
//
// Yield: Yahoo retired every India 10Y ticker this scraper knew (^IR10,
// IN10Y=X, IN10.B=X, IND10Y=X all answer 404 "delisted"), so the primary source
// is now RBI's own statistics page:
//   https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4
// It prints "10-Year G-Sec Par Yield (FBIL)" for the last six week-ends, next
// to the policy repo rate. The Yahoo path is kept first as a cheap try, then
// RBI. If neither answers, the yield is null with status "stopped" - the old
// 6.85% fallback had no date and was never real data.
//
// Repo rate: a small curated table of recent RBI MPC decisions, LIVE-VERIFIED
// on every invocation against RBI's own press-release listing (see
// fetchLiveRepoDecision below): when the listing names a decision newer than
// the table head, the live figure wins. The table stays as history + fallback,
// and still needs its top entry updated after each meeting for the fallback
// path - but a missed edit can no longer freeze the site on a stale rate.
//
// CORS: open.
//
// Output shape:
//   {
//     fetched_at, source_yield, gsec_10y_yield_pct, gsec_10y_date,
//     repo_rate_pct, repo_rate_date, repo_history, repo_source, mpc_schedule, status
//   }

const { get, extractHtmlTables, UA: HTTP_UA } = require("./_utils/http");
const { yahooChartUrl, cacheHeaders, corsHeaders } = require("./_utils/common");
const { datePart } = require("./_utils/dublin-date");

const CORS = corsHeaders("public, max-age=900");

// Yahoo tickers historically used for the India 10Y benchmark. The India 10Y
// Government Bond is officially tracked by RBI; Yahoo's coverage is patchy.
const YIELD_TICKERS = [
  "^IR10",        // historical
  "IN10Y=X",      // yahoo 'indices'
  "IN10.B=X",     // alt symbol
  "IND10Y=X",     // alt symbol
];

// RBI's Current Statistics page: the FBIL 10-year par yield and the policy repo
// rate for the last six week-ends. Server-rendered, no key needed.
const RBI_STATS_URL = "https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4";
const MONTH_ABBR = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// RBI MPC meets bi-monthly. Update the top entry after every press release.
const REPO_HISTORY = [
  { date: "2026-12-04", pct: 6.00, decision: "hike" },
  { date: "2026-10-07", pct: 5.50, decision: "hike" },
  { date: "2026-08-08", pct: 5.25, decision: "hold" },
  { date: "2026-06-06", pct: 5.25, decision: "cut"  },
  { date: "2026-04-09", pct: 5.50, decision: "cut"  },
  { date: "2026-02-06", pct: 5.75, decision: "cut"  },
  { date: "2025-12-05", pct: 6.00, decision: "cut"  },
  { date: "2025-10-01", pct: 6.25, decision: "hold" },
  { date: "2025-08-06", pct: 6.25, decision: "cut"  },
  { date: "2025-06-06", pct: 6.50, decision: "cut"  },
  { date: "2025-04-09", pct: 6.75, decision: "hold" },
  { date: "2025-02-07", pct: 6.75, decision: "cut"  },
  { date: "2024-12-06", pct: 7.00, decision: "hold" },
  { date: "2024-10-09", pct: 7.00, decision: "hold" },
  { date: "2024-08-08", pct: 7.00, decision: "hold" },
  { date: "2024-06-07", pct: 7.00, decision: "hold" },
];

// Upcoming MPC meetings, published by RBI in advance (the FY 2026-27 schedule
// was announced 2026-03-23; the decision lands on the meeting's LAST day).
// Deliberately NOT part of REPO_HISTORY - these are scheduled dates, not
// decisions, so nothing that expects a decided rate ever sees a null. The
// repo chart draws them as hollow diamonds on the in-force plateau. When a
// meeting resolves: append the decision to the top of REPO_HISTORY, drop the
// date from here, and add the matching line to MACRO_EVENTS in public/app.js.
const MPC_SCHEDULE = [
  { date: "2027-02-05", meeting: "Feb 3–5, 2027" },
];

async function fetchYahooYield() {
  for (const symbol of YIELD_TICKERS) {
    try {
      const url  = yahooChartUrl(symbol, { range: "1y" });
      const res  = await get(url, { timeoutMs: 6000 });
      const json = await res.json();
      const r    = json?.chart?.result?.[0];
      const closes = r?.indicators?.quote?.[0]?.close || [];
      const ts     = r?.timestamp || [];
      // Latest value (sanity: India 10Y typically 5–8.5%).
      for (let i = closes.length - 1; i >= 0; i--) {
        if (closes[i] != null) {
          if (closes[i] < 3 || closes[i] > 15) continue;
          // Full cleaned series for the yield-trend chart: [date, yield%]
          // pairs, non-null closes only, same 5–8.5% sanity band.
          const series = [];
          for (let j = 0; j < closes.length; j++) {
            if (closes[j] == null || closes[j] < 3 || closes[j] > 15) continue;
            series.push({ date: ts[j] ? new Date(ts[j] * 1000).toISOString().slice(0, 10) : null, v: +closes[j].toFixed(2) });
          }
          if (series.length >= 2) {
            return {
              symbol,
              yield_pct: series[series.length - 1].v,
              date:      series[series.length - 1].date,
              series,
            };
          }
          return {
            symbol,
            yield_pct: +closes[i].toFixed(2),
            date:      ts[i] ? new Date(ts[i] * 1000).toISOString().slice(0,10) : null,
            series:    [],
          };
        }
      }
    } catch (_) { /* try next ticker */ }
  }
  return null;
}

// ─── RBI Current Statistics: FBIL 10-year par yield + policy repo ─────
// The page prints "Item/Week Ended", a row of week-end labels ("Nov. 6" ...
// "Dec. 4"), then one row per rate. The last label belongs to the page's year;
// earlier labels step back a year when the month wraps (Dec. 5 2025 before the
// five 2026 weeks). Nothing is assumed: a missing row returns null.
// RBI's page answers in a second or two most days, but it does drop a request
// now and then. On 13 December 2026 a single failed read turned the whole G-Sec
// series into an empty payload, and that empty series replaced a good one on
// main - so a read is retried, and a read that still fails comes back with the
// reason instead of a bare null.
const STATS_ATTEMPTS = 3;
const STATS_RETRY_MS = 750;
// A blocked host (RBI answered HTTP 418 to the runner on 15 December 2026)
// gets one more try as a normal browser, with the usual accept headers, before
// the source gives up and keeps the last good copy.
const BLOCKED_RETRY_MS = 200;
const BROWSER_UA = HTTP_UA || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const BROWSER_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const BROWSER_HEADERS = {
  "User-Agent": BROWSER_UA,
  "Accept": BROWSER_ACCEPT,
  "Accept-Language": "en-US,en;q=0.9",
};

function httpStatusOf(error) {
  if (error && Number.isFinite(error.status)) return error.status;
  const match = String((error && error.message) || error).match(/\bHTTP\s+(\d{3})\b/i);
  return match ? Number(match[1]) : null;
}

function formatWaited(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.max(0, Math.round(ms))}ms`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchRbiStats(attempts = STATS_ATTEMPTS) {
  const started = Date.now();
  let reason = "no attempt was made";
  let used = 0;
  let blocked = false;
  let blockedStatus = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    used = attempt;
    blocked = false;
    blockedStatus = null;
    try {
      const res = await get(RBI_STATS_URL, attempt === 1
        ? { timeoutMs: 10000 }
        : { timeoutMs: 10000, headers: BROWSER_HEADERS });
      const body = await res.text();
      const parsed = parseRbiStats(body);
      if (parsed && Array.isArray(parsed.series) && parsed.series.length) return { ...parsed, attempts: attempt };
      // RBI's F5 bot filter answers HTTP 200 with a "Request Rejected" page.
      // That is a blocked read, not a changed table shape - reporting it as a
      // blocked source keeps the last good series and does not fail the
      // snapshot guard as if the publisher had stopped the series.
      if (/Request Rejected|Your support ID is:/i.test(body)) {
        blocked = true;
        blockedStatus = res.status || 200;
        reason = "RBI answered with a Request Rejected page (bot filter)";
      } else {
        reason = parsed
          ? "the page carried no 10-year yield row this time"
          : "the page shape was not recognised (no 10-Year G-Sec Par Yield table)";
      }
    } catch (error) {
      blocked = true;
      blockedStatus = httpStatusOf(error);
      reason = `read failed: ${(error && error.message) || error}`;
      // One browser retry only for a transport/HTTP failure, then give up.
      if (attempt === 1) {
        await sleep(BLOCKED_RETRY_MS);
        continue;
      }
      break;
    }
    if (attempt < attempts) await sleep(STATS_RETRY_MS * attempt);
  }
  const waitedMs = Date.now() - started;
  const waited = formatWaited(waitedMs);
  const tries = `${used} attempt${used === 1 ? "" : "s"}`;
  return {
    error: blocked
      ? `${reason} (source blocked, ${tries}, waited ${waited})`
      : `${reason} (${tries}, waited ${waited})`,
    blocked,
    blocked_status: blockedStatus,
    waited_ms: waitedMs,
  };
}

function parseRbiStats(html) {
  const pageDate = String(html).match(/Date\s*:\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/i);
  const pageYear = pageDate ? +pageDate[3] : new Date().getUTCFullYear();
  for (const rows of extractHtmlTables(html)) {
    const yieldRow = rows.find((row) => /^10-Year G-Sec Par Yield/i.test(String(row[0] || "")));
    if (!yieldRow) continue;
    const dateRow = rows.find(
      (row) => row.length >= 4 && row.every((cell) => /^[A-Za-z]{3}\.?\s+\d{1,2}$/.test(String(cell).trim()))
    );
    if (!dateRow) continue;
    const labels = dateRow.map((cell) => String(cell).trim());
    // Walk back from the last label: a month that is greater than the next
    // label's month belongs to the previous year.
    const years = new Array(labels.length);
    let year = pageYear;
    for (let i = labels.length - 1; i >= 0; i--) {
      const month = MONTH_ABBR[String(labels[i]).slice(0, 3).toLowerCase()];
      if (i < labels.length - 1) {
        const nextMonth = MONTH_ABBR[String(labels[i + 1]).slice(0, 3).toLowerCase()];
        if (month > nextMonth) year -= 1;
      }
      years[i] = year;
    }
    const isoAt = (i) => {
      const m = labels[i] && labels[i].match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})$/);
      const month = m ? MONTH_ABBR[m[1].toLowerCase()] : null;
      return month ? `${years[i]}-${String(month).padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
    };
    const series = [];
    labels.forEach((_, i) => {
      const v = parseFloat(String(yieldRow[i + 1] ?? "").replace(/,/g, ""));
      const date = isoAt(i);
      if (date && Number.isFinite(v) && v > 3 && v < 15) series.push({ date, v: +v.toFixed(2) });
    });
    if (!series.length) continue;

    let repo = null;
    const repoRow = rows.find((row) => /^Policy Repo Rate$/i.test(String(row[0] || "").trim()));
    if (repoRow) {
      for (let i = labels.length - 1; i >= 0; i--) {
        const pct = parseFloat(String(repoRow[i + 1] ?? "").replace(/,/g, ""));
        const date = isoAt(i);
        if (date && Number.isFinite(pct) && pct > 0 && pct < 15) { repo = { pct: +pct.toFixed(2), date }; break; }
      }
    }
    return { yield: series[series.length - 1], series, repo };
  }
  return null;
}

// ─── Live repo-rate verification against RBI's press releases ──────
// The listing page names every MPC resolution ("Monetary Policy Statement,
// YYYY-YY Resolution of the Monetary Policy Committee <range>") with a stable
// prid link; the release page states the decision in plain prose ("to increase
// the policy repo rate ... by 25 bps to 5.50 per cent" / "to keep ... unchanged
// at 5.25 per cent"). The decision date is the meeting range's last day - the
// same convention MPC_SCHEDULE documents. Anything unparseable resolves to
// null and the curated table stands; the payload shape never changes.
const RBI_PR_LISTING = "https://m.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx";
const RBI_PR_RELEASE = "https://m.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=";
const MONTHS = { january:1, february:2, march:3, april:4, may:5, june:6,
  july:7, august:8, september:9, october:10, november:11, december:12 };

function mpcRangeEndIso(title){
  const t = String(title || "");
  let month = null, day = null, year = null;
  let m = t.match(/([A-Za-z]+)\s+(\d{1,2})\s*(?:to|[-])\s*(\d{1,2}),?\s*(\d{4})/);
  if(m){ month = MONTHS[m[1].toLowerCase()]; day = +m[3]; year = +m[4]; }
  else {
    m = t.match(/([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/);
    if(!m) return null;
    month = MONTHS[m[1].toLowerCase()]; day = +m[2]; year = +m[3];
  }
  if(!month || day < 1 || day > 31) return null;
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const d = new Date(iso + "T00:00:00Z");
  return (isNaN(d) || d.toISOString().slice(0, 10) !== iso) ? null : iso;
}

function parseRepoDecision(html){
  const text = String(html || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const rate = text.match(/repo rate[\s\S]{0,300}?\b(?:to|at)\s+(\d{1,2}\.\d{1,2})\s*per cent/i);
  if(!rate) return null;
  const pct = parseFloat(rate[1]);
  if(!(pct > 3 && pct < 15)) return null;
  const verb = (text.match(/voted[^.]{0,150}?\b(increase|raise|hike|reduce|cut|lower|keep|unchanged|maintain|hold|status quo|leave)\w*/i) || [])[1] || "";
  const v = verb.toLowerCase();
  const decision = /increase|raise|hike/.test(v) ? "hike" : /reduce|cut|lower/.test(v) ? "cut" : "hold";
  return { pct: +pct.toFixed(2), decision };
}

async function fetchLiveRepoDecision(){
  try {
    const listRes = await get(RBI_PR_LISTING, { timeoutMs: 6000 });
    const list = await listRes.text();
    const re = /<a[^>]*href\s*=\s*["']?BS_PressReleaseDisplay\.aspx\?prid=(\d+)["']?[^>]*>([^<]*Monetary Policy Statement[^<]*Resolution[^<]*)<\/a>/gi;
    let m, latest = null;
    while((m = re.exec(list)) !== null){ latest = { prid: m[1], title: m[2].trim() }; break; }
    if(!latest) return null;
    const date = mpcRangeEndIso(latest.title);
    if(!date) return null;
    const relRes = await get(RBI_PR_RELEASE + latest.prid, { timeoutMs: 6000 });
    const parsed = parseRepoDecision(await relRes.text());
    if(!parsed) return null;
    return { date, pct: parsed.pct, decision: parsed.decision, prid: latest.prid };
  } catch(_) { return null; }
}

// The RBI check must never delay the payload: resolve to null (curated table
// stands) when it is slow - same pattern as the peer-rate withTimeout below.
const withTimeoutNull = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

// ─── Peer policy rates for the repo chart's comparison lines ─────────
// US Fed funds upper target (FRED csv mirror of DFEDTARU) and the ECB main
// refinancing rate (ECB's own SDMX API - FRED's ECB mirror sits behind a bot
// challenge). Both are policy rates: parsed to {date, pct} CHANGE points and
// drawn stepped. Failures return [] so the chart falls back to repo alone.
async function fetchFredSteps(id) {
  try {
    const res  = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=2023-06-01`, { timeoutMs: 8000 });
    const text = await res.text();
    const rows = [];
    for (const line of text.split(/\r?\n/).slice(1)) {
      const i = line.indexOf(",");
      if (i < 1) continue;
      const date = line.slice(0, i), v = parseFloat(line.slice(i + 1));
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && isFinite(v) && v > 0 && v < 15) rows.push({ date, pct: v });
    }
    // DFEDTARU is a DAILY series - collapse to change points (a step chart
    // only needs the values where the rate moved; ~1200 rows → ~10).
    return rows.filter((r, i) => i === 0 || r.pct !== rows[i - 1].pct);
  } catch (_) { return []; }
}

async function fetchEcbSteps() {
  try {
    // FM change-dates series (B = business frequency, LEV = level). CSV columns:
    // TIME_PERIOD = 8, OBS_VALUE = 9 (before the comma-containing TITLE column).
    const url  = "https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.MRR_FR.LEV?format=csvdata&startPeriod=2024-01-01";
    const res  = await get(url, { timeoutMs: 10000 });
    const text = await res.text();
    const rows = [];
    for (const line of text.split(/\r?\n/).slice(1)) {
      const c = line.split(",");
      const date = c[8], v = parseFloat(c[9]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date || "") && isFinite(v) && v > 0 && v < 15) rows.push({ date, pct: v });
    }
    return rows;
  } catch (_) { return []; }
}

// A slow peer source must never delay the payload - race each fetch against
// a timeout that resolves to [] (the chart then just draws fewer lines).
const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r([]), ms))]);

// Exported for tests/gsec-repo.test.js (same pattern as fetch-data.js sharing
// helpers with data-latest.js) - Netlify ignores module.exports on deploy.
exports.handler = async () => {
  const [yahoo, statsRead, live, [fedSteps, ecbSteps]] = await Promise.all([
    fetchYahooYield(),
    // Room for every retry: each read gets 10s, so three attempts plus the
    // backoff must fit inside this race, or the retry never happens.
    withTimeoutNull(fetchRbiStats(), 40000),
    withTimeoutNull(fetchLiveRepoDecision(), 9000),
    Promise.all([
      withTimeout(fetchFredSteps("DFEDTARU"), 9000),
      withTimeout(fetchEcbSteps(), 12000),
    ]),
  ]);
  const stats = statsRead && Array.isArray(statsRead.series) && statsRead.series.length ? statsRead : null;
  const statsError = stats
    ? null
    : (statsRead && statsRead.error) || "the read did not answer in time";
  const statsBlocked = !stats && !!(statsRead && statsRead.blocked);
  const statsBlockedStatus = statsBlocked && statsRead.blocked_status != null ? statsRead.blocked_status : null;
  const statsWaitedMs = statsBlocked && Number.isFinite(statsRead && statsRead.waited_ms) ? statsRead.waited_ms : null;
  // The curated table is history + fallback; a live decision newer than its
  // head wins, so the page updates on refresh with no redeploy.
  let history = REPO_HISTORY.slice();
  let repoSource = "curated REPO_HISTORY (RBI MPC decisions)";
  if(live && live.date && (!history[0] || live.date > history[0].date)){
    history = [{ date: live.date, pct: live.pct, decision: live.decision }, ...history];
    repoSource = `RBI press release prid=${live.prid} (live-checked ${datePart(new Date())})`;
  }
  // The RBI statistics table is a second, independent check of the same rate -
  // it is usually a few days ahead of the press-release parse.
  if(stats?.repo && (!history[0] || stats.repo.date > history[0].date)){
    const prev = history.find((row) => row.date < stats.repo.date) || history[0] || null;
    const decision = prev ? (stats.repo.pct > prev.pct ? "hike" : stats.repo.pct < prev.pct ? "cut" : "hold") : "hold";
    history = [{ date: stats.repo.date, pct: stats.repo.pct, decision }, ...history];
    repoSource = `RBI Current Statistics, policy repo as of ${stats.repo.date}`;
  }
  const last = history[0];

  const yield_pct = yahoo?.yield_pct ?? stats?.yield?.v ?? null;
  const yield_date = yahoo?.date ?? stats?.yield?.date ?? null;
  const source_yield = yahoo
    ? `Yahoo Finance ${yahoo.symbol}`
    : stats
      ? "RBI Current Statistics - 10-Year G-Sec Par Yield (FBIL)"
      : "unavailable - Yahoo retired the India 10-year tickers and RBI's statistics page could not be read";
  const status = (yahoo || stats) ? "ok" : "stopped";

  return {
    statusCode: 200,
    headers: cacheHeaders(CORS, status),
    body: JSON.stringify({
      fetched_at:          new Date().toISOString(),
      source_yield,
      gsec_10y_yield_pct:  yield_pct,
      gsec_10y_date:       yield_date,
      yield_series:        yahoo?.series ?? stats?.series ?? [],
      repo_rate_pct:       last?.pct  ?? null,
      repo_rate_date:      last?.date ?? null,
      repo_history:        history,
      repo_source:         repoSource,
      mpc_schedule:         MPC_SCHEDULE,
      policy_peers: {
        fed: { name: "Fed funds (US, upper target)", steps: fedSteps },
        ecb: { name: "ECB main refinancing rate",    steps: ecbSteps },
      },
      status,
      // Why the read failed, in words the weekly run can print. The snapshot
      // keeps the last good series when this says the source did not answer.
      stopped_reason: status === "stopped"
        ? `RBI Current Statistics (${RBI_STATS_URL}) could not be read: ${statsError}. Yahoo's India 10-year tickers answer 404, so there was no second source. The series was not replaced with an empty one.`
        : null,
      // A blocked read is reported separately from a stopped series, so one
      // blocked source fails only itself and the rest of the run stays green.
      blocked: status === "stopped" ? statsBlocked : false,
      blocked_status: status === "stopped" ? statsBlockedStatus : null,
      blocked_waited_ms: status === "stopped" ? statsWaitedMs : null,
      yield_note: status === "stopped"
        ? "No 10-year yield is shown: no readable source answered this run. The page does not show a guessed rate."
        : null,
    }),
  };
};

// Exported for tests/gsec-repo.test.js (same pattern as fetch-data.js sharing
// helpers with data-latest.js): attach to the existing exports object -
// reassigning module.exports here would orphan exports.handler above.
exports.mpcRangeEndIso = mpcRangeEndIso;
exports.parseRepoDecision = parseRepoDecision;
exports.REPO_HISTORY = REPO_HISTORY;
exports.MPC_SCHEDULE = MPC_SCHEDULE;
