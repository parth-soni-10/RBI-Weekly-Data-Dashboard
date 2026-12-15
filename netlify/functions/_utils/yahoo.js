// netlify/functions/_utils/yahoo.js - one Yahoo daily-close read.
//
// Two files carried their own copy of the same read: fetch-crude.js (the full
// crude pipeline) and data-crude-bpd.js (the light /data/crude-bpd.json
// endpoint). Both asked Yahoo for the 15-day chart and walked back to the
// newest close. A fix to one never reached the other.
//
// `yahooLastClose()` is that read, once. It never throws: a failed or empty
// answer is `{ price: null, date: null }`, so a caller decides whether a missing
// price is a soft or a hard failure.

const { get } = require("./http");
const { yahooChartUrl } = require("./common");

async function yahooLastClose(symbol, { range = "15d", timeoutMs = 8000, decimals = 2 } = {}) {
  try {
    const res = await get(yahooChartUrl(symbol, { range }), { timeoutMs });
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    const closes = result?.indicators?.quote?.[0]?.close || [];
    const timestamps = result?.timestamp || [];
    for (let i = closes.length - 1; i >= 0; i--) {
      if (closes[i] != null) {
        return {
          price: +Number(closes[i]).toFixed(decimals),
          date: timestamps[i] ? new Date(timestamps[i] * 1000).toISOString().slice(0, 10) : null,
        };
      }
    }
    return { price: null, date: null };
  } catch (_) {
    return { price: null, date: null };
  }
}

module.exports = { yahooLastClose };
