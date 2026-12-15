// tests/edge-cache-failures.test.mjs - a failed read is not cached at the edge.
//
// Item 406. The macro scrapers share one CORS object carrying the handler's
// public max-age; their failure branches answer HTTP 200 with
// `status: "unavailable"`. With `functions/_router.js` caching any response
// that says public + max-age, one failed read sat in the colo cache for 10
// minutes to 24 hours. Now a payload whose status is not `ok` or `partial`
// carries `Cache-Control: no-store`, and `storeable()` refuses a 2xx JSON body
// whose status is a failure even if a handler forgets. This file pins the
// handler half; tests/worker-edge-cache.test.mjs pins `storeable()`.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

// Stub the shared HTTP helper before the handlers load: each destructures `get`
// at require time, so a mutable reply is what every handler goes through.
const httpPath = require.resolve("../netlify/functions/_utils/http.js");
const realHttp = { ...require("../netlify/functions/_utils/http.js") };
let reply = null;
const httpStub = {
  ...realHttp,
  get: async () => {
    if (reply instanceof Error) throw reply;
    return reply;
  },
};
require.cache[httpPath] = { id: httpPath, filename: httpPath, loaded: true, exports: httpStub };

const reer = require("../netlify/functions/fetch-reer.js");
const tax = require("../netlify/functions/fetch-tax.js");
const fii = require("../netlify/functions/fetch-fii.js");
const sentiment = require("../netlify/functions/fetch-sentiment.js");
const peers = require("../netlify/functions/fetch-em-peers.js");
const externalDebt = require("../netlify/functions/fetch-external-debt.js");
const gsec = require("../netlify/functions/fetch-gsec.js");

const DECH = (res) => {
  const body = JSON.parse(res.body);
  return { body, cache: res.headers["Cache-Control"] || "", headers: res.headers };
};
const NO_STORE = "no-store";
const IS_CACHED = /\bpublic\b/;

const BIS_CSV = "TIME_PERIOD,OBS_VALUE\n2026-09,90.48\n2026-10,91.28\n";

const NSDL = `
<table>
<tr><td>Reporting Date</td><td>Debt/Debt-VRR/Equity/Hybrid</td><td>Investment Route</td>
<td>Gross Purchases(Rs. Crore)</td><td>Gross Sales (Rs. Crore)</td><td>Net Investment (Rs. Crore)</td></tr>
<tr><td>11-Dec-2026</td><td>Equity</td><td>Stock Exchange</td><td>21182.31</td><td>15291.61</td><td>5890.70</td></tr>
<tr><td>Sub-total</td><td>22283.54</td><td>15296.54</td><td>6987.00</td></tr>
<tr><td>Debt-General Limit</td><td>Stock Exchange</td><td>264.77</td><td>20.29</td><td>244.48</td></tr>
<tr><td>Sub-total</td><td>292.87</td><td>20.29</td><td>272.58</td></tr>
</table>`;

const YAHOO_CHART = {
  chart: {
    result: [{
      timestamp: [1765000000, 1765086400, 1765172800, 1765259200, 1765345600],
      indicators: { quote: [{ close: [100, 101, 102, 103, 104] }] },
    }],
  },
};

test("fetch-reer: an unavailable read is no-store, a real one keeps its max-age", async () => {
  reply = new Error("BIS is down");
  let out = DECH(await reer.handler());
  assert.equal(out.body.status, "unavailable");
  assert.equal(out.cache, NO_STORE);

  reply = { text: async () => BIS_CSV };
  out = DECH(await reer.handler());
  assert.equal(out.body.status, "ok");
  assert.match(out.cache, IS_CACHED);
  assert.match(out.cache, /max-age=86400/);
});

test("fetch-tax: an unavailable read is no-store, an ok read keeps its max-age", async () => {
  reply = new Error("GSTN workbook refused");
  let out = DECH(await tax.handler());
  assert.equal(out.body.status, "unavailable");
  assert.equal(out.cache, NO_STORE);

  process.env.REPO_TAX_OVERRIDE = JSON.stringify({ month: "2026-11", gst_cr: 216548 });
  try {
    out = DECH(await tax.handler());
    assert.equal(out.body.status, "ok");
    assert.match(out.cache, IS_CACHED);
    assert.match(out.cache, /max-age=86400/);
  } finally {
    delete process.env.REPO_TAX_OVERRIDE;
  }
});

test("fetch-fii: an unavailable read is no-store, a real table keeps its max-age", async () => {
  reply = new Error("NSDL is down");
  let out = DECH(await fii.handler());
  assert.equal(out.body.status, "unavailable");
  assert.equal(out.cache, NO_STORE);

  reply = { text: async () => NSDL };
  out = DECH(await fii.handler());
  assert.equal(out.body.status, "ok");
  assert.equal(out.body.equity_net_cr, 6987);
  assert.match(out.cache, IS_CACHED);
  assert.match(out.cache, /max-age=600/);
});

test("fetch-sentiment: no quotes and no saved copy is no-store", async () => {
  reply = new Error("Yahoo is down");
  const out = DECH(await sentiment.handler());
  assert.equal(out.body.status, "unavailable");
  assert.equal(out.cache, NO_STORE);
});

test("fetch-em-peers: no peer series is no-store, a real series keeps its max-age", async () => {
  reply = new Error("Yahoo is down");
  let out = DECH(await peers.handler({ queryStringParameters: {} }));
  assert.equal(out.body.status, "unavailable");
  assert.equal(out.cache, NO_STORE);

  reply = { json: async () => YAHOO_CHART };
  out = DECH(await peers.handler({ queryStringParameters: {} }));
  assert.equal(out.body.status, "ok");
  assert.match(out.cache, IS_CACHED);
  assert.match(out.cache, /max-age=600/);
});

test("fetch-external-debt: a saved fallback is no-store", async () => {
  reply = new Error("World Bank API is down");
  const out = DECH(await externalDebt.handler({}));
  assert.equal(out.body.status, "static fallback");
  assert.equal(out.cache, NO_STORE);
});

test("fetch-gsec: a stopped read is no-store", async () => {
  reply = new Error("RBI statistics refused");
  const out = DECH(await gsec.handler({ queryStringParameters: {} }));
  assert.equal(out.body.status, "stopped");
  assert.equal(out.cache, NO_STORE);
});
