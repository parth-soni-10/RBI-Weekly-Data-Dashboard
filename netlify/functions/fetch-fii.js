// Netlify callable: NSDL Foreign Portfolio Investor (FPI) daily flows.
// Equity + Debt flows in INR crores. Useful for explaining Rupee / Reserves moves.
//
// Source: https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx
//
// The page has ONE table: a header row ("Reporting Date" ... "Net Investment
// (Rs. Crore)"), then a block for the reporting date:
//
//   11-Dec-2026 | Equity             | Stock Exchange        | ... | 5890.70
//               | Primary market ... |                       | ... | 1096.30
//               | Sub-total          |                       | ... | 6987.00
//               | Debt-General Limit | Stock Exchange        | ... |  244.48
//               | Sub-total          |                       | ... |  272.58
//               | Debt-VRR           | ...                   | ... |   (2.97)
//               | Debt-FAR           | ...                   | ... |   94.60
//
// The old reader only looked at row 0 for "Equity"/"Debt", which is the
// explanatory note, so every run fell through to a hard-coded December 2025
// figure. This one finds the real header row and reads the Equity sub-total and
// the three Debt sub-totals for the newest reporting date.
//
// On a failed read it returns nulls with `status: "unavailable"`. It never
// invents a number: the weekly snapshot keeps the previous good copy instead.
//
// CORS: open.
//
// Output shape:
//   {
//     fetched_at, source, status, error?,
//     equity_net_cr, debt_net_cr, as_of_date
//   }

const { get, extractHtmlTables, parseNum } = require("./_utils/http");
const { cacheHeaders } = require("./_utils/common");

const NSDL_URL   = "https://www.fpi.nsdl.co.in/web/Reports/Latest.aspx";
const CORS       = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=600" };

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** "11-Dec-2026" or "11/12/2026" or "2026-12-11" → "2026-12-11", or null. */
function isoDate(value) {
  const text = String(value == null ? "" : value).trim();
  let m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = text.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (m) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month) return `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  m = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/** "(2.97)" is NSDL's negative convention; "1,096.30" is a plain number. */
function cr(value) {
  const text = String(value == null ? "" : value).trim();
  const negative = /^\(.*\)$/.test(text);
  const n = parseNum(text.replace(/[()]/g, ""));
  if (Number.isNaN(n)) return NaN;
  return negative ? -n : n;
}

/**
 * Read the newest reporting date's Equity and Debt nets from the NSDL table.
 * Returns { asOf, equity, debt } with nulls when the page is not the expected
 * table.
 */
function readLatestFlows(html) {
  const tables = extractHtmlTables(html);
  for (const rows of tables) {
    const headerAt = rows.findIndex(
      (row) => row.join(" ").includes("Reporting Date") && row.some((cell) => /Net Investment/i.test(cell))
    );
    if (headerAt < 0) continue;

    const header = rows[headerAt];
    const typeAt = header.findIndex((cell) => /Debt\s*\/\s*Equity|Equity/i.test(cell));
    const dateAt = header.findIndex((cell) => /Reporting Date/i.test(cell));
    if (typeAt < 0 || dateAt < 0) continue;

    // The newest date sits on the first data row; the page lists one day.
    const first = rows[headerAt + 1] || [];
    const asOf = isoDate(first[dateAt]) || isoDate(first[0]);
    if (!asOf) continue;

    let group = null;
    const subTotals = {};
    for (const row of rows.slice(headerAt + 1)) {
      if (!row.length) continue;
      const rowDate = isoDate(row[dateAt]) || isoDate(row[0]);
      if (rowDate) {
        // A dated row starts a group; its label sits in the type column.
        group = String(row[typeAt] || row[1] || "").trim();
        continue;
      }
      const label = String(row[0] || "").trim();
      if (/^Sub-total$/i.test(label)) {
        if (group) subTotals[group] = cr(row[3]);
        continue;
      }
      if (/^Primary market/i.test(label)) continue;
      if (label && !/^Total$/i.test(label)) group = label;
    }

    const equity = Number.isFinite(subTotals.Equity) ? subTotals.Equity : null;
    const debtParts = Object.keys(subTotals)
      .filter((key) => /^Debt\b/i.test(key))
      .map((key) => subTotals[key])
      .filter((v) => Number.isFinite(v));
    const debt = debtParts.length ? +debtParts.reduce((sum, v) => sum + v, 0).toFixed(2) : null;
    return { asOf, equity, debt };
  }
  return { asOf: null, equity: null, debt: null };
}

exports.handler = async () => {
  let flows = { asOf: null, equity: null, debt: null };
  let status = "ok";
  let error = null;

  try {
    const res = await get(NSDL_URL, { timeoutMs: 15000 });
    flows = readLatestFlows(await res.text());
    if (flows.equity == null && flows.debt == null) {
      status = "unavailable";
      error = "NSDL answered, but no Equity or Debt sub-total row could be read from the page";
    }
  } catch (e) {
    status = "unavailable";
    error = e.message;
  }

  return {
    statusCode: 200,
    headers: cacheHeaders(CORS, status),
    body: JSON.stringify({
      fetched_at:    new Date().toISOString(),
      source:        "NSDL FPI daily flows",
      status,
      error:         error || undefined,
      as_of_date:    flows.asOf,
      equity_net_cr: flows.equity,
      debt_net_cr:   flows.debt,
    }),
  };
};
