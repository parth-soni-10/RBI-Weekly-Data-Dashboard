// tests/blocked-source.test.mjs - one blocked source must not take the run down.
//
// On 15 December 2026 rbi.org.in answered HTTP 418 to the GitHub runner and 200
// to a normal browser. The gsec source was marked stopped, the refresh exited 1
// after pushing, and main stayed red until PR #43 refreshed the snapshot.
//
// These tests pin the rule:
//   - a blocked source retries once with a normal browser user-agent and the
//     usual accept headers;
//   - the run log says which source was blocked, what status it got and how
//     long it waited;
//   - the blocked source keeps its last good copy, the other sources refresh,
//     the snapshot is committed and the run exits 0.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const httpPath = require.resolve("../netlify/functions/_utils/http.js");
const realHttp = { ...require("../netlify/functions/_utils/http.js") };
let pages = {};
let statuses = {};
let calls = [];
const httpStub = {
  ...realHttp,
  get: async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    for (const key of Object.keys(statuses)) {
      if (String(url).includes(key) && statuses[key]) {
        const error = new Error(`HTTP ${statuses[key]} on ${url}`);
        error.status = statuses[key];
        throw error;
      }
    }
    for (const key of Object.keys(pages)) {
      if (String(url).includes(key)) {
        return { ok: true, status: 200, text: async () => pages[key] };
      }
    }
    throw new Error("stub: no page for " + url);
  },
};
require.cache[httpPath] = { id: httpPath, filename: httpPath, loaded: true, exports: httpStub };

const snapshot = require("../scripts/snapshot/snapshot-macro.js");
const { runRefresh } = require("../netlify/functions/refresh-data.js");

const RBI_STATS_URL = "https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4";
const TAX_URL = "https://tutorial.gst.gov.in/offlineutilities/gst_statistics/Gross_Net_Tax_collection.xlsx";

const NSDL = `
<table>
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

function priorDoc() {
  const entry = (label, payload) => ({
    label,
    status: "ok",
    stale: false,
    fetched_at: "2026-12-14T00:00:00.000Z",
    stale_reason: null,
    payload,
  });
  return {
    sources: {
      fii: entry("FPI equity and debt flows (NSDL)", { status: "ok", equity_net_cr: 1, debt_net_cr: 2 }),
      fxintv: entry("RBI forward book (RBI Bulletin)", { status: "ok", history: [{ date: "2026-11-27", net_fwd: 1 }] }),
      gsec: entry("10-year G-Sec yield (RBI/FBIL) and repo path", {
        status: "ok",
        gsec_10y_yield_pct: 7.34,
        gsec_10y_date: "2026-12-04",
        yield_series: [{ date: "2026-12-04", v: 7.34 }],
      }),
      tax: entry("GST receipts (GSTN monthly statistics)", {
        status: "ok",
        month: "2026-11",
        gst_cr: 216548,
        series: [{ month: "2026-10", gst_cr: 231290.37 }],
      }),
      reer: entry("Rupee REER (BIS broad basket)", {
        status: "ok",
        latest: 91.28,
        latest_date: "2026-10",
        reer_36: [{ date: "2026-10", v: 91.28 }],
      }),
      debt: entry("World Bank QEDS borrower ranking", { status: "ok", top_borrowers: [{ name: "x" }] }),
    },
  };
}

test("one source answering 418 leaves the others green and the run exits 0", async () => {
  pages = {
    "https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx": NSDL,
    "https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN": BIS_CSV,
  };
  statuses = { [RBI_STATS_URL]: 418 };
  calls = [];
  const logged = [];
  const priorText = JSON.stringify(priorDoc());
  const macroStep = {
    id: "macro",
    path: "public/macro-snapshot.json",
    label: "Macro snapshot",
    run: async ({ priorText, log }) => {
      const built = await snapshot.buildMacroSnapshot({ priorText, only: ["fii", "reer", "gsec"], log, timeoutMs: 5000 });
      return { text: built.text, detail: built.detail, failed: built.problems };
    },
  };
  const io = {
    read: async (file) => (file === "public/macro-snapshot.json" ? { ok: true, text: priorText } : { ok: false, error: "missing" }),
    commit: async ({ files, message }) => {
      io.committed = files;
      io.commitMessage = message;
      return { ok: true, commit: "abc1234" };
    },
  };

  const summary = await runRefresh({ io, steps: [macroStep], log: (line) => logged.push(String(line)) });

  assert.equal(summary.ok, true, summary.failed.join("; "));
  assert.equal(summary.failed.length, 0, "the run stays green and exits 0");
  assert.equal(summary.steps[0].status, "updated", "the snapshot still publishes");
  assert.ok(io.committed && io.committed.length === 1, "the round commits the kept copy");

  const after = JSON.parse(io.committed[0].content);
  assert.equal(after.sources.gsec.stale, true, "gsec keeps its last good copy, marked stale");
  assert.deepEqual(after.sources.gsec.payload.yield_series, [{ date: "2026-12-04", v: 7.34 }]);
  assert.equal(after.sources.fii.status, "ok");
  assert.equal(after.sources.fii.stale, false, "fii stays green");
  assert.equal(after.sources.reer.status, "ok");
  assert.equal(after.sources.reer.stale, false, "reer stays green");

  const rbiCalls = calls.filter((call) => call.url === RBI_STATS_URL);
  assert.equal(rbiCalls.length, 2, "one request, then one retry with browser headers");
  const retryHeaders = (rbiCalls[1].opts && rbiCalls[1].opts.headers) || {};
  assert.match(String(retryHeaders["User-Agent"]), /Mozilla\/5\.0.*Chrome\//);
  assert.match(String(retryHeaders["Accept"]), /text\/html/);
  assert.match(String(retryHeaders["Accept"]), /application\/xhtml\+xml/);

  const logText = logged.join("\n");
  assert.match(logText, /gsec/, "the log names the source");
  assert.match(logText, /418/, "the log says what status it got");
  assert.match(logText, /waited \d+(?:\.\d+)?(?:ms|s)/, "the log says how long it waited");
});

test("the tax source failing alone leaves the rest of the snapshot fresh", async () => {
  pages = {
    "https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx": NSDL,
    "https://stats.bis.org/api/v1/data/WS_EER/M.R.B.IN": BIS_CSV,
  };
  statuses = { [TAX_URL]: 503 };
  calls = [];
  const logged = [];
  const priorText = JSON.stringify(priorDoc());
  let builtProblems = null;
  const macroStep = {
    id: "macro",
    path: "public/macro-snapshot.json",
    label: "Macro snapshot",
    run: async ({ priorText, log }) => {
      const built = await snapshot.buildMacroSnapshot({ priorText, only: ["fii", "reer", "tax"], log, timeoutMs: 5000 });
      builtProblems = built.problems;
      return { text: built.text, detail: built.detail, failed: built.problems };
    },
  };
  const io = {
    read: async (file) => (file === "public/macro-snapshot.json" ? { ok: true, text: priorText } : { ok: false, error: "missing" }),
    commit: async ({ files }) => {
      io.committed = files;
      return { ok: true, commit: "abc1234" };
    },
  };

  const summary = await runRefresh({ io, steps: [macroStep], log: (line) => logged.push(String(line)) });

  assert.equal(summary.ok, true, summary.failed.join("; "));
  assert.equal(summary.failed.length, 0, "tax failing alone does not turn the run red");
  assert.equal(summary.steps[0].status, "updated");
  assert.deepEqual(builtProblems, [], "no snapshot problem is raised for the blocked tax source");

  const after = JSON.parse(io.committed[0].content);
  assert.equal(after.sources.tax.stale, true, "tax keeps its last good copy, marked stale");
  assert.equal(after.sources.tax.payload.month, "2026-11");
  assert.equal(after.sources.tax.payload.gst_cr, 216548, "the last good figure stands");
  assert.equal(after.sources.tax.fetched_at, priorDoc().sources.tax.fetched_at, "with the date of that copy");
  for (const id of ["fii", "reer", "gsec", "fxintv", "debt"]) {
    assert.equal(after.sources[id].status, "ok", `${id} stays fresh`);
    assert.equal(after.sources[id].stale, false, `${id} is not stale`);
  }
  assert.equal(after.sources.fii.payload.equity_net_cr, 6987, "fii refreshed in the same run");
  assert.equal(after.sources.reer.payload.latest, 91.28, "reer refreshed in the same run");

  const taxCalls = calls.filter((call) => call.url === TAX_URL);
  assert.equal(taxCalls.length, 2, "tax retries once before giving up");
  const retryHeaders = (taxCalls[1].opts && taxCalls[1].opts.headers) || {};
  assert.match(String(retryHeaders["User-Agent"]), /Mozilla\/5\.0.*Chrome\//);
  assert.match(String(retryHeaders["Accept"]), /text\/html/);
  assert.match(String(retryHeaders["Accept"]), /application\/xhtml\+xml/);

  const logText = logged.join("\n");
  assert.match(logText, /tax/, "the log names the tax source");
  assert.match(logText, /503/, "the log says what status it got");
  assert.match(logText, /waited \d+(?:\.\d+)?(?:ms|s)/, "the log says how long it waited");
});

test("the live page shows a stale tax figure with its age", () => {
  const app = readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  assert.match(app, /function ageWords/);
  assert.match(app, /macroSource\('tax'\)/);
  assert.match(app, /ageWords\(taxSrc\.fetched_at\)/);
  assert.match(app, /stale, last good/);
  assert.match(app, /last good copy from/);
});
