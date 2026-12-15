// Public JSON API - lightweight crude snapshot.
//
// For the FULL crude pipeline (PPAC + TankerMap + reconciled daily BPD),
// call GET /.netlify/functions/fetch-crude?action=all directly - that's the
// endpoint the dashboard already uses. This thin endpoint serves a
// cache-friendly subset so an embed widget or third-party site can pull
// just the price headline.
//
// GET /data/crude-bpd.json  →  { brent, wti, urals?, fetched_at }
//
// Yahoo Finance is hit directly (no net hop to fetch-crude) to keep the
// response fast and cacheable. The read is the same 15-day close read the full
// crude pipeline uses (`_utils/yahoo.js`). urals is best-effort - Yahoo
// sometimes delists it. A partial answer is a 200 with empty fields; an answer
// with no price at all is a 502, so a caller cannot read "status: error" as a
// successful price list.

const { yahooLastClose } = require("./_utils/yahoo");

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
  "Cache-Control":                 "public, max-age=300", // 5 min - prices move
  "Content-Type":                  "application/json",
};

const yahooPrice = (symbol) => yahooLastClose(symbol, { timeoutMs: 6000 });

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS, body: "" };
  }

  try {
    // Fetch the three benchmarks in parallel - they're independent.
    // urals is included for completeness; many dashboards show Brent + WTI only.
    const [brent, wti, urals] = await Promise.all([
      yahooPrice("BZ=F"),
      yahooPrice("CL=F"),
      yahooPrice("URC=F"),
    ]);

    // No price from any benchmark is not a price list: answer with the failure
    // status a client can act on, not a 200 that says `status: "error"`.
    if (brent.price === null && wti.price === null && urals.price === null) {
      return {
        statusCode: 502,
        headers: { ...CORS, "Cache-Control": "no-store" },
        body: JSON.stringify({
          fetched_at: new Date().toISOString(),
          source: "Yahoo Finance (spot, USD/bbl)",
          status: "error",
          error: "price fetch failed - Yahoo answered with no price; retry in a few minutes",
          brent: null, brent_date: null,
          wti: null, wti_date: null,
          urals: null, urals_date: null,
        }),
      };
    }

    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({
        fetched_at: new Date().toISOString(),
        source:     "Yahoo Finance (spot, USD/bbl)",
        brent:      brent.price,  brent_date:  brent.date,
        wti:        wti.price,    wti_date:    wti.date,
        urals:      urals?.price ?? null, urals_date: urals?.date ?? null,
      }),
    };
  } catch (err) {
    return {
      statusCode: 500, headers: { ...CORS, "Cache-Control": "no-store" },
      body: JSON.stringify({
        fetched_at:  new Date().toISOString(),
        source:      "Yahoo Finance (spot, USD/bbl)",
        status:      "error",
        error:       "price fetch failed - " + err.message + "; retry in a few minutes",
        brent:       null, brent_date: null,
        wti:         null, wti_date:   null,
        urals:       null, urals_date: null,
      }),
    };
  }
};
