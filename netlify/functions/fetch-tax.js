// Netlify callable: CBIC indirect tax receipts (GST + Customs + Excise), monthly.
//
// The series is STOPPED, on purpose, and the page says so.
//
// The old source was a PIB press release about GST collection. PIB's listing
// page is now rendered by script (a scraper sees no release titles), and the
// monthly GST statement has moved to GSTN, where it is published as a PDF:
//
//   https://tutorial.gst.gov.in/downloads/news/final_monthly_gst_data_for_nov_2026_for_publishing.pdf
//
// This endpoint cannot read a PDF, and gst.gov.in / tutorial.gst.gov.in are not
// reachable from this network. So rather than inventing a GST, customs and
// excise figure for a rolling month - what the old fallback did - the handler
// returns the LAST REAL PUBLISHED FIGURE with its own month and marks the
// series stopped. `stopped_reason` is shown on the page.
//
// The value below is gross GST for November 2026 (₹2,16,548 crore), from the
// GSTN release of 1 December 2026. Customs and excise are null because that
// release does not publish them; the page shows "-", never a guess.
//
// To restart the series, point it at a machine-readable GST source (JSON/CSV)
// and remove `stopped`.
//
// Override: set REPO_TAX_OVERRIDE env var as JSON
//   {"month":"2026-11","gst_cr":216548,"customs_cr":null,"excise_cr":null}
//
// CORS: open.

const CORS = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400" };

// Last published figure, not a forecast and not re-dated. Update only from a
// real GSTN release, and keep the month it belongs to.
const LAST_PUBLISHED = {
  month:      "2026-11",
  gst_cr:     216548,
  customs_cr: null,
  excise_cr:  null,
  published_at: "2026-12-01",
  source:     "GSTN monthly GST release, November 2026 (gross GST)",
  source_url: "https://tutorial.gst.gov.in/downloads/news/final_monthly_gst_data_for_nov_2026_for_publishing.pdf",
  stopped_reason:
    "PIB no longer publishes a monthly GST release this scraper can read, and GSTN publishes the figure as a PDF. " +
    "The series is stopped; the month and figures shown are the last real published ones, not a new estimate.",
};

exports.handler = async () => {
  const override = process.env.REPO_TAX_OVERRIDE ? (() => {
    try { return JSON.parse(process.env.REPO_TAX_OVERRIDE); }
    catch (_) { return null; }
  })() : null;

  if (override) {
    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({
        fetched_at: new Date().toISOString(),
        source:     "manual override (REPO_TAX_OVERRIDE env var)",
        status:     "ok",
        ...override,
      }),
    };
  }

  return {
    statusCode: 200,
    headers: CORS,
    body: JSON.stringify({
      fetched_at: new Date().toISOString(),
      status:     "stopped",
      ...LAST_PUBLISHED,
      note:
        "Indirect tax receipts, monthly. The series is stopped: see stopped_reason. " +
        "The values shown are the last published month, not a new reading.",
    }),
  };
};
