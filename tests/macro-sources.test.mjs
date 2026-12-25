// tests/macro-sources.test.mjs - the five macro scrapers that used to answer
// with a publisher fallback page.
//
// The failure was quiet: NSDL's Latest.aspx was read from the wrong row, Yahoo
// retired every India 10-year ticker, RBI DBIE and PIB no longer serve a table a
// scraper can read, so five tiles re-showed hard-coded numbers with a date that
// moved forward every month. These tests pin the fixes and the guard:
//
//   - a real NSDL table parses to the day's Equity and Debt nets;
//   - a real BIS REER CSV parses to India's latest month;
//   - RBI's Current Statistics page parses to the FBIL 10-year yield and repo;
//   - an empty body yields nulls and a stopped/unavailable status, never a
//     fabricated number;
//   - the committed macro snapshot has no fallback payload and no stopped
//     source without a stated reason;
//   - the service worker caches macro-snapshot.json so the tiles work offline.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { deflateRawSync } from "node:zlib";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

// Stub the shared HTTP helper before the scrapers load: each one destructures
// `get` at require time, so a mutable map is what per-test pages go through.
const httpPath = require.resolve("../netlify/functions/_utils/http.js");
const realHttp = { ...require("../netlify/functions/_utils/http.js") };
let servedPages = {};
let servedStatus = {};
const httpStub = {
  ...realHttp,
  get: async (url) => {
    for (const key of Object.keys(servedPages)) {
      if (url.includes(key)) {
        if (servedStatus[key]) {
          const body = servedPages[key];
          return { ok: false, status: servedStatus[key], text: async () => body };
        }
        const page = servedPages[key];
        if (Buffer.isBuffer(page)) {
          return {
            text: async () => page.toString("utf8"),
            arrayBuffer: async () => page.buffer.slice(page.byteOffset, page.byteOffset + page.byteLength),
          };
        }
        return { text: async () => page };
      }
    }
    throw new Error("stub: no page for " + url);
  },
};
require.cache[httpPath] = { id: httpPath, filename: httpPath, loaded: true, exports: httpStub };

// `get` throws on a non-ok response in the real helper, so a mapped 500 must
// throw here too rather than silently serving the body.
const originalGet = httpStub.get;
httpStub.get = async (url) => {
  const res = await originalGet(url);
  if (res.ok === false) throw new Error(`HTTP ${res.status} on ${url}`);
  return res;
};

const fii = require("../netlify/functions/fetch-fii.js");
const reer = require("../netlify/functions/fetch-reer.js");
const gsec = require("../netlify/functions/fetch-gsec.js");
const snapshot = require("../scripts/snapshot/snapshot-macro.js");

const NSDL = `
<table>
<tr><td>Stock exchanges compile the provisional FII/FPI trade data.</td></tr>
<tr><td>Daily Trends in FPI Investments on 11-Dec-2026</td></tr>
<tr><td>Reporting Date</td><td>Debt/Debt-VRR/Equity/Hybrid</td><td>Investment Route</td>
<td>Gross Purchases(Rs. Crore)</td><td>Gross Sales (Rs. Crore)</td><td>Net Investment (Rs. Crore)</td>
<td>Net Investment US($) million</td><td>Conversion (1 USD TO INR)*</td></tr>
<tr><td>11-Dec-2026</td><td>Equity</td><td>Stock Exchange</td><td>21182.31</td><td>15291.61</td><td>5890.70</td><td>635.36</td><td>Rs.92.7148</td></tr>
<tr><td>Primary market &amp; others</td><td>1101.23</td><td>4.93</td><td>1096.30</td><td>118.24</td></tr>
<tr><td>Sub-total</td><td>22283.54</td><td>15296.54</td><td>6987.00</td><td>753.60</td></tr>
<tr><td>Debt-General Limit</td><td>Stock Exchange</td><td>264.77</td><td>20.29</td><td>244.48</td><td>26.37</td></tr>
<tr><td>Sub-total</td><td>292.87</td><td>20.29</td><td>272.58</td><td>29.40</td></tr>
<tr><td>Debt-VRR</td><td>Stock Exchange</td><td>0.00</td><td>2.97</td><td>(2.97)</td><td>(0.32)</td></tr>
<tr><td>Sub-total</td><td>0.00</td><td>2.97</td><td>(2.97)</td><td>(0.32)</td></tr>
<tr><td>Debt-FAR</td><td>Stock Exchange</td><td>529.34</td><td>436.84</td><td>92.50</td><td>9.98</td></tr>
<tr><td>Sub-total</td><td>534.34</td><td>439.74</td><td>94.60</td><td>10.21</td></tr>
</table>`;

const BIS_CSV = `FREQ,EER_TYPE,EER_BASKET,REF_AREA,UNIT_MEASURE,TIME_FORMAT,COLLECTION,TITLE_TS,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK
M,R,B,IN,882,,A,India - Real - Broad (64 economies),2026-08,92.01,A,F,
M,R,B,IN,882,,A,India - Real - Broad (64 economies),2026-09,90.48,A,F,
M,R,B,IN,882,,A,India - Real - Broad (64 economies),2026-10,91.28,A,F,`;

const RBI_STATS = `
<table>
<tr><td>( 11 kb )</td></tr>
<tr><td>Date : Dec 11, 2026</td></tr>
<tr><td>Item/Week Ended</td><td>2025</td><td>2026</td></tr>
<tr><td>Dec. 5</td><td>Nov. 6</td><td>Nov. 13</td><td>Nov. 20</td><td>Nov. 27</td><td>Dec. 4</td></tr>
<tr><td>1</td><td>2</td><td>3</td><td>4</td><td>5</td><td>6</td></tr>
<tr><td>Policy Repo Rate</td><td>5.25</td><td>5.50</td><td>5.50</td><td>5.50</td><td>5.50</td><td>6.00</td></tr>
<tr><td>10-Year G-Sec Par Yield (FBIL)</td><td>6.55</td><td>7.21</td><td>7.34</td><td>7.28</td><td>7.32</td><td>7.34</td></tr>
</table>`;

function serve(pages) { servedPages = pages; servedStatus = {}; }

test("NSDL FPI page parses the day's Equity and Debt sub-totals", async () => {
  serve({ "https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx": NSDL });
  const body = JSON.parse((await fii.handler()).body);
  assert.equal(body.status, "ok");
  assert.equal(body.as_of_date, "2026-12-11");
  assert.equal(body.equity_net_cr, 6987);
  assert.equal(body.debt_net_cr, 364.21, "272.58 - 2.97 + 94.60");
  assert.equal(body.error, undefined);
});

test("an unreadable NSDL page yields nulls, not the old December 2025 fallback", async () => {
  serve({ "https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx": "<html><body>maintenance</body></html>" });
  const body = JSON.parse((await fii.handler()).body);
  assert.equal(body.status, "unavailable");
  assert.equal(body.equity_net_cr, null);
  assert.equal(body.debt_net_cr, null);
  assert.equal(body.as_of_date, null);
});

test("BIS REER for India parses to the newest month", async () => {
  serve({ "https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN": BIS_CSV });
  const body = JSON.parse((await reer.handler()).body);
  assert.equal(body.status, "ok");
  assert.equal(body.latest, 91.28);
  assert.equal(body.latest_date, "2026-10");
  assert.equal(body.reer_36.length, 3);
  assert.match(body.source, /BIS/);
});

test("an empty BIS body yields no REER series, never a made-up one", async () => {
  serve({ "https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN": "" });
  const body = JSON.parse((await reer.handler()).body);
  assert.equal(body.status, "unavailable");
  assert.equal(body.latest, null);
  assert.deepEqual(body.reer_36, []);
});

// The stats.bis.org API answered HTTP 503 for every route from 21 December
// 2026. The same series is still published as a bulk zip on the BIS data
// portal, so the handler reads the India real-broad row from that file.
const BIS_BULK_CSV = [
  "FREQ,Frequency,EER_TYPE,Type,EER_BASKET,Basket,REF_AREA,Reference area,TIME_FORMAT,Time Format,COLLECTION,Collection Indicator,TITLE_TS,Series,2026-09,2026-10,2026-11",
  "M,Monthly,N,Nominal,B,Broad (64 economies),IN,India,,,A,Average,India - Nominal - Broad,2026-09,90.10,91.20,92.30",
  "M,Monthly,R,Real,B,Broad (64 economies),IN,India,,,A,Average,India - Real - Broad (64 economies),M:R:B:IN,90.15,90.91,93.76",
  "M,Monthly,R,Real,N,Narrow (27 economies),IN,India,,,A,Average,India - Real - Narrow,2026-09,91.00,91.50,94.00",
].join("\n");

/** A one-entry deflated zip, the same shape as the BIS bulk file. */
function storedZip(name, text) {
  const nameBuf = Buffer.from(name, "utf8");
  const raw = Buffer.from(text, "utf8");
  const data = deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  const body = Buffer.concat([local, nameBuf, data]);
  const cdOffset = body.length;
  const cd = Buffer.concat([central, nameBuf]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([body, cd, eocd]);
}

test("BIS bulk wide CSV parses the India real-broad monthly row only", () => {
  const points = reer.parseBisBulkCsv(BIS_BULK_CSV);
  assert.deepEqual(points, [
    { date: "2026-09", value: 90.15 },
    { date: "2026-10", value: 90.91 },
    { date: "2026-11", value: 93.76 },
  ]);
});

test("when the BIS API is down, REER falls back to the BIS bulk file", async () => {
  serve({ "https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN": "<html>503</html>" });
  servedStatus["https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN"] = 503;
  servedPages["https://data.bis.org/static/bulk/WS_EER_csv_col.zip"] = storedZip("WS_EER_csv_col.csv", BIS_BULK_CSV);
  const body = JSON.parse((await reer.handler()).body);
  assert.equal(body.status, "ok");
  assert.equal(body.error, undefined);
  assert.equal(body.latest, 93.76);
  assert.equal(body.latest_date, "2026-11");
  assert.equal(body.reer_36.length, 3);
});

test("when both BIS routes fail, REER stays unavailable with the reason", async () => {
  serve({ "https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN": "<html>503</html>" });
  servedStatus["https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN"] = 503;
  servedPages["https://data.bis.org/static/bulk/WS_EER_csv_col.zip"] = "<html>503</html>";
  servedStatus["https://data.bis.org/static/bulk/WS_EER_csv_col.zip"] = 503;
  const body = JSON.parse((await reer.handler()).body);
  assert.equal(body.status, "unavailable");
  assert.equal(body.latest, null);
  assert.match(body.error, /HTTP 503/);
});

test("RBI Current Statistics gives the FBIL 10-year yield and the repo rate", async () => {
  serve({ "https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4": RBI_STATS });
  const body = JSON.parse((await gsec.handler()).body);
  assert.equal(body.status, "ok");
  assert.equal(body.gsec_10y_yield_pct, 7.34);
  assert.equal(body.gsec_10y_date, "2026-12-04");
  assert.equal(body.yield_series.length, 6);
  assert.equal(body.yield_series[0].date, "2025-12-05", "the year-ago week keeps its own year");
  assert.equal(body.repo_rate_pct, 6);
  assert.equal(body.repo_rate_date, "2026-12-04");
  assert.equal(body.repo_history[0].decision, "hike");
  assert.match(body.source_yield, /RBI/);
});

test("no readable yield source returns null with a stopped status, not 6.85", async () => {
  serve({});
  const body = JSON.parse((await gsec.handler()).body);
  assert.equal(body.status, "stopped");
  assert.equal(body.gsec_10y_yield_pct, null);
  assert.equal(body.gsec_10y_date, null);
  assert.match(body.yield_note, /guessed/);
  assert.match(body.stopped_reason, /RBI Current Statistics/, "the payload says which source failed and why");
  assert.match(body.stopped_reason, /did not answer in time|read failed/);
});

// The 13 December 2026 failure, both ways: a source that answers fills the
// week-end series, and a source that comes back stopped leaves the stored
// series alone and fails the step by name.
const GOOD_SERIES = [
  { date: "2025-12-05", v: 6.55 },
  { date: "2026-11-06", v: 7.21 },
  { date: "2026-11-13", v: 7.34 },
  { date: "2026-11-20", v: 7.28 },
  { date: "2026-11-27", v: 7.32 },
  { date: "2026-12-04", v: 7.34 },
];
const PRIOR_WITH_SERIES = JSON.stringify({
  sources: {
    gsec: {
      label: "10-year G-Sec yield (RBI/FBIL) and repo path",
      status: "ok",
      stale: false,
      fetched_at: "2026-12-06T00:00:00.000Z",
      stale_reason: null,
      payload: { status: "ok", gsec_10y_yield_pct: 7.34, gsec_10y_date: "2026-12-04", yield_series: GOOD_SERIES },
    },
  },
});

test("a source that returns data fills the week-end series", async () => {
  serve({ "https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4": RBI_STATS });
  const built = await snapshot.buildMacroSnapshot({ priorText: JSON.stringify({ sources: {} }), only: ["gsec"] });
  const doc = JSON.parse(built.text);
  assert.equal(doc.sources.gsec.status, "ok");
  assert.equal(doc.sources.gsec.stale, false);
  assert.equal(doc.sources.gsec.payload.yield_series.length, 6, "all six week-end points are stored");
  assert.deepEqual(built.failed, [], "nothing failed");
  assert.ok(!built.problems.some((p) => p.startsWith("gsec")), built.problems.join("; "));
});

test("a stopped source keeps the stored series and fails the step by name", async () => {
  // The page answers, but with no table a scraper can read - the state RBI's
  // own page was in for that one minute on 13 December 2026.
  serve({ "https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4": "<html><body>maintenance</body></html>" });
  const built = await snapshot.buildMacroSnapshot({ priorText: PRIOR_WITH_SERIES, only: ["gsec"] });
  const doc = JSON.parse(built.text);
  assert.deepEqual(doc.sources.gsec.payload.yield_series, GOOD_SERIES, "the stored series is unchanged, never emptied");
  assert.equal(doc.sources.gsec.stale, true, "the kept copy is marked stale");
  assert.equal(built.failed.length, 1, "and the run must go red");
  assert.match(built.failed[0], /^gsec \(10-year G-Sec/);
  // The entry now says `stopped` (item 335), so the problem names that status
  // and still says the last good copy was kept - one meaning, not two.
  assert.ok(built.problems.some((p) => /^gsec: came back stopped .*last good copy was kept/.test(p)), built.problems.join("; "));
});



// The tax series moved to tests/tax-source.test.mjs: it reads GSTN's monthly
// workbook now, so it needs a spreadsheet reply, not the HTML pages this stub
// serves. The snapshot guard below still covers it.

test("the committed macro snapshot has no fallback and no unexplained stop", () => {
  const doc = JSON.parse(readFileSync(path.join(ROOT, "public", "macro-snapshot.json"), "utf8"));
  assert.deepEqual(snapshot.sourceProblems(doc), []);
  for (const id of ["fii", "fxintv", "gsec", "tax", "reer"]) {
    const entry = doc.sources[id];
    assert.ok(entry, `${id} is in the snapshot`);
    assert.notEqual(entry.status, "fallback", `${id} is not a fallback`);
  }
});

test("one macro source list, and an unknown id fails", () => {
  const ids = snapshot.SOURCES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "no id appears twice");
  assert.deepEqual(snapshot.GUARDED, ["fii", "fxintv", "gsec", "tax", "reer", "debt"], "the guarded set is derived from the same list");
  for (const id of snapshot.GUARDED) assert.equal(snapshot.SOURCES.find((s) => s.id === id).guarded, true);
  assert.equal(snapshot.hasSeries("fii", { equity_net_cr: 1 }), true, "a one-day source is checked by its payload");
  assert.equal(snapshot.hasSeries("gsec", { yield_series: [] }), false, "an empty series is not a reading");
  assert.throws(() => snapshot.hasSeries("sec", { yield_series: [1] }), /unknown macro source id: sec/, "a typo fails instead of passing");
});

test("sourceProblems names a fallback and an empty payload", () => {
  const problems = snapshot.sourceProblems({
    sources: {
      fii: { status: "fallback", payload: { equity_net_cr: 1 } },
      fxintv: { status: "ok", payload: null },
      gsec: { status: "stopped", payload: {}, stale_reason: "" },
      tax: { status: "stopped", payload: { month: "2026-11", series: [] }, stale_reason: "series stopped" },
      reer: { status: "ok", payload: { latest: 91.28, reer_36: [{ date: "2026-10", value: 91.28 }] } },
      debt: { status: "fallback", payload: { status: "static fallback", fallback_saved_at: "2026-09-11" } },
    },
  });
  assert.ok(problems.some((p) => /fii: returned a fallback/.test(p)), problems.join("; "));
  assert.ok(problems.some((p) => /fxintv: empty payload/.test(p)), problems.join("; "));
  assert.ok(problems.some((p) => /gsec: came back stopped/.test(p)), problems.join("; "));
  assert.ok(problems.some((p) => /^tax: came back stopped/.test(p)), "a stopped guarded source is a failed run, not a labelled tile");
  assert.ok(problems.some((p) => /^debt: returned a fallback/.test(p)), "the World Bank fallback is guarded like the rest");
  assert.ok(!problems.some((p) => /^reer/.test(p)), problems.join("; "));
});

test("a thrown error fails the snapshot check and never the deploy run", () => {
  const said = [];
  const realError = console.error;
  console.error = (line) => said.push(String(line));
  try {
    assert.equal(snapshot.reportFailure(new Error("boom"), { check: true }), 1, "--check exits 1");
    assert.equal(snapshot.reportFailure(new Error("boom"), { check: false }), 0, "a deploy run still exits 0");
  } finally {
    console.error = realError;
  }
  assert.match(said[0], /check failed: boom/);
  assert.match(said[1], /keeps the snapshot already on disk/);
  const cli = readFileSync(path.join(ROOT, "scripts", "snapshot", "snapshot-macro.js"), "utf8");
  assert.match(cli, /process\.exitCode = reportFailure\(e, options\)/, "the CLI takes the exit code from the mode");
});

test("the service worker lists the macro snapshot as a non-cached data file", () => {
  const sw = readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
  const list = sw.match(/const DATA_URLS = \[([^\]]+)\]/)[1];
  assert.match(list, /'macro-snapshot\.json'/, "macro-snapshot.json is in DATA_URLS");
  assert.match(sw, /const CACHE_VERSION = 'rbi-dash-v12'/, "the cache version was bumped");
});
