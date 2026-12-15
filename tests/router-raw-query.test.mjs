// tests/router-raw-query.test.mjs - `?refresh=1` reaches the handler.
//
// Item 407. fetch-external-debt.js reads `event.rawQuery` to decide whether
// `?refresh=1` bypasses its 6-hour memo, but functions/_router.js built the
// event with `rawUrl` and `queryStringParameters` only - so on Pages `force`
// was always false and the Reload button's refresh=1 did nothing. The router
// now passes `rawQuery: url.search`. This drives the real router and the real
// handler with the World Bank API stubbed, and watches the memo: a plain repeat
// hits the memo, `?refresh=1` reads upstream again and returns the new number.
import test from "node:test";
import assert from "node:assert/strict";

import worker from "../functions/_router.js";

/** World Bank API responses shaped like the real ones ([meta, rows]). */
function worldBank(url, usaValue) {
  if (url.includes("DT.DOD.DECT.CD.AR.US")) {
    if (url.includes("/country/IND/")) {
      return [{}, [{ date: "2025Q1", value: 7.0e11 }, { date: "2026Q1", value: 7.6e11 }]];
    }
    if (url.includes("date=")) return [{}, []];
    return [
      { lastupdated: "2026-08-07" },
      [
        { countryiso3code: "USA", value: usaValue, date: "2026Q1", country: { value: "United States" } },
        { countryiso3code: "IND", value: 7.6e11, date: "2026Q1", country: { value: "India" } },
      ],
    ];
  }
  if (url.includes("DT.DOD.DECT.CD.TL.US")) return [{}, []];
  if (url.includes("FI.RES.TOTL.CD")) {
    return [
      {},
      [
        { countryiso3code: "USA", value: 1.3854e12, date: "2025" },
        { countryiso3code: "IND", value: 7.001e11, date: "2025" },
      ],
    ];
  }
  if (url.includes("/country?format=json")) {
    return [
      {},
      [
        { id: "USA", name: "United States", region: { id: "LCN" } },
        { id: "IND", name: "India", region: { id: "SAS" } },
      ],
    ];
  }
  if (url.includes("DT.DOD.DSTC.CD.US")) return [{}, [{ date: "2026Q1", value: 1.492e11 }]];
  return [{}, []];
}

test("?refresh=1 reaches the handler as true and clears the memo", async () => {
  const realFetch = globalThis.fetch;
  const realCaches = globalThis.caches;
  let usaValue = 3.0e13;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => worldBank(String(url), usaValue),
      text: async () => "",
    };
  };
  globalThis.caches = {
    default: {
      async match() { return undefined; },
      async put() {},
    },
  };
  try {
    const env = {};
    const ctx = { waitUntil() {} };
    const call = (path) => worker.fetch(new Request(`https://dashboard.test${path}`), env, ctx);

    let res = await call("/data/external-debt.json");
    let body = JSON.parse(await res.text());
    assert.equal(body.status, "ok");
    assert.equal(body.top_borrowers[0].value_bn, 30000);
    const first = calls;
    assert.ok(first >= 8, "the first request read the World Bank API");

    // A plain repeat hits the in-process memo: no upstream read.
    res = await call("/data/external-debt.json");
    body = JSON.parse(await res.text());
    assert.equal(calls, first, "a memo hit does not read the World Bank again");
    assert.equal(body.top_borrowers[0].value_bn, 30000);

    // A new value upstream plus ?refresh=1 must rebuild, not serve the memo.
    usaValue = 3.4e13;
    res = await call("/data/external-debt.json?refresh=1");
    body = JSON.parse(await res.text());
    assert.equal(body.top_borrowers[0].value_bn, 34000, "?refresh=1 reached the handler and cleared the memo");
    assert.equal(calls, first * 2, "the refresh read the World Bank again");
  } finally {
    globalThis.fetch = realFetch;
    globalThis.caches = realCaches;
  }
});
