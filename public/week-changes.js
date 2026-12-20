/* week-changes.js - the "What changed this week" lines.
 *
 * One implementation, two callers:
 *   - scripts/build/inject-snapshot.js bakes the lines into index.html at build
 *     time, so a reader with no JavaScript still gets them (the page is a
 *     static site);
 *   - app.js re-renders them from the data it loaded, so a week merged by
 *     "Reload data" is not left out of the card.
 *
 * Every line is the difference between two dated rows of the same series in
 * rbi-data.json. A field with no reading for this week says so; a field with no
 * reading last week says it has no comparison. Nothing is filled in, shown as
 * zero, or guessed.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WeekChanges = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // The five weekly figures the dashboard keeps in rbi-data.json and can back
  // with two dated rows. Order matters: biggest number first.
  const FIELDS = [
    { key: "total_usd", label: "Foreign exchange reserves", kind: "usd" },
    { key: "fca_usd", label: "Foreign currency assets", kind: "usd" },
    { key: "gold_usd", label: "Gold reserves", kind: "usd" },
    { key: "usd_inr", label: "Rupee (USD/INR)", kind: "inr" },
    { key: "nifty", label: "Nifty 50", kind: "index" },
  ];

  function num(value, dp) {
    return Number(value).toLocaleString("en-IN", {
      minimumFractionDigits: dp,
      maximumFractionDigits: dp,
    });
  }

  /** "2026-11-27" -> "27 Nov 2026" (empty string for anything else). */
  function dateText(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return "";
    return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  }

  /** The new total, in the unit a reader thinks in. */
  function levelText(kind, value) {
    if (kind === "usd") return "$" + num(value / 1000, 1) + " billion";
    if (kind === "inr") return "\u20b9" + num(value, 2) + " per US dollar";
    return num(value, 0);
  }

  /** The size of the move, or null when it rounds away to nothing. */
  function changeText(kind, change) {
    const abs = Math.abs(change);
    if (kind === "usd") {
      if (abs === 0) return null;
      // Under a tenth of a billion the billion figure would read as $0.0.
      if (abs < 100) return "$" + num(abs, 0) + " million";
      if (abs < 1000) return "$" + num(abs / 1000, 2) + " billion";
      return "$" + num(abs / 1000, 1) + " billion";
    }
    if (kind === "inr") return abs < 0.005 ? null : "\u20b9" + num(abs, 2);
    const points = Math.round(abs);
    return points === 0 ? null : num(points, 0) + " points";
  }

  function lineFor(field, latest, previous) {
    const base = { label: field.label, date: latest ? latest.date : null, previousDate: previous ? previous.date : null };
    if (!latest) return { ...base, text: "no figure for this week", state: "missing" };

    const current = latest[field.key];
    const hasCurrent = typeof current === "number" && Number.isFinite(current);
    if (!hasCurrent) return { ...base, text: "no figure for this week", state: "missing" };

    const prior = previous ? previous[field.key] : null;
    const hasPrior = typeof prior === "number" && Number.isFinite(prior);
    if (!hasPrior) {
      // The dashboard keeps no reading for last week, so there is no change to
      // state - not a zero, and not the level on its own pretending to be one.
      return { ...base, text: "no comparison - last week's figure is missing", state: "missing" };
    }

    const change = current - prior;
    const amount = changeText(field.kind, change);
    const level = levelText(field.kind, current);
    if (amount == null) return { ...base, text: "no change at " + level, state: "flat" };

    // A fall in USD/INR means the rupee got stronger, so the words follow the
    // rate's meaning, not the number's sign.
    const word = field.kind === "inr" ? (change < 0 ? "stronger" : "weaker") : change > 0 ? "up" : "down";
    return { ...base, text: word + " " + amount + " to " + level, state: change > 0 ? "up" : "down" };
  }

  /** { latest, previous, lines } from the records array rbi-data.json holds. */
  function build(records) {
    const rows = (Array.isArray(records) ? records : [])
      .filter((row) => row && DATE_ONLY.test(String(row.date || "")))
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    const latest = rows.length ? rows[rows.length - 1] : null;
    const previous = rows.length > 1 ? rows[rows.length - 2] : null;
    return { latest, previous, lines: FIELDS.map((field) => lineFor(field, latest, previous)) };
  }

  /** The <li> markup both callers write. Text is numeric or a fixed label. */
  function render(model) {
    const lines = model && Array.isArray(model.lines) ? model.lines : [];
    return lines.map((line) => {
      const dates = line.date
        ? `<span class="chg-date"><time datetime="${line.date}">${dateText(line.date)}</time>${
            line.previousDate
              ? ` vs <time datetime="${line.previousDate}">${dateText(line.previousDate)}</time>`
              : ""
          }</span>`
        : "";
      return `<li class="chg"><span class="chg-line"><span class="chg-what">${line.label}</span>: ${line.text}</span>${dates}</li>`;
    }).join("\n      ");
  }

  /* ── The 3-week dollar verdict (headline KPI) ──────────────────────────
   * One question in plain words: over the last 3 weeks, did RBI buy or sell
   * dollars? The proxy is the total reserve level: a rise means RBI added to
   * reserves (bought dollars), a fall means RBI sold dollars. Every move is
   * the difference between two dated total_usd readings in rbi-data.json.
   * When the weeks disagree the verdict is "mixed" and every weekly move is
   * shown; no single buy or sell answer is forced. */
  const TREND_WEEKS = 3;

  /** "+$1.14 billion" / "-$30.15 billion" / "+$392 million"; null at zero. */
  function signedAmountText(change) {
    const abs = Math.abs(change);
    if (!(abs > 0)) return null;
    const body = abs < 1000 ? "$" + num(abs, 0) + " million" : "$" + num(abs / 1000, 2) + " billion";
    return (change > 0 ? "+" : "-") + body;
  }

  /** "up $3.45 billion" / "down $802 million" / "no change". */
  function moveText(change) {
    const abs = Math.abs(change);
    if (!(abs > 0)) return "no change";
    const body = abs < 1000 ? "$" + num(abs, 0) + " million" : "$" + num(abs / 1000, 2) + " billion";
    return (change > 0 ? "up " : "down ") + body;
  }

  /** "2 of 3 weeks, rose in 1 of 3 weeks" → joined plain list. */
  function joinParts(parts) {
    if (parts.length <= 1) return parts.join("");
    if (parts.length === 2) return parts[0] + " and " + parts[1];
    return parts.slice(0, -1).join(", ") + ", and " + parts[parts.length - 1];
  }

  /** { weeks, state, label, amountText, sentence, from, to, changes } for the headline KPI. */
  function buildTrend(records, weeks) {
    const span = Number.isInteger(weeks) && weeks > 0 ? weeks : TREND_WEEKS;
    const rows = (Array.isArray(records) ? records : [])
      .filter((row) => row && DATE_ONLY.test(String(row.date || "")) && typeof row.total_usd === "number" && Number.isFinite(row.total_usd))
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    const missing = {
      weeks: span,
      state: "missing",
      label: "Not enough weeks to compare",
      amountText: "",
      sentence: `The ${span}-week comparison needs ${span + 1} weekly reserve readings; the data has fewer.`,
      from: null,
      to: null,
      changes: [],
    };
    if (rows.length < span + 1) return missing;

    const window = rows.slice(-(span + 1));
    const from = window[0];
    const to = window[window.length - 1];
    const changes = [];
    for (let i = 1; i < window.length; i += 1) {
      const change = window[i].total_usd - window[i - 1].total_usd;
      changes.push({
        date: window[i].date,
        previousDate: window[i - 1].date,
        change,
        text: moveText(change),
        direction: change > 0 ? "up" : change < 0 ? "down" : "flat",
      });
    }
    const upCount = changes.filter((c) => c.direction === "up").length;
    const downCount = changes.filter((c) => c.direction === "down").length;
    const flatCount = changes.length - upCount - downCount;
    const net = to.total_usd - from.total_usd;
    const amount = signedAmountText(net);

    let state;
    let label;
    let sentence;
    if (downCount === 0 && flatCount === 0) {
      state = "up";
      label = "RBI bought dollars";
      sentence = `Reserves rose in all ${span} weeks, so RBI added to reserves.`;
    } else if (upCount === 0 && flatCount === 0) {
      state = "down";
      label = "RBI sold dollars";
      sentence = `Reserves fell in all ${span} weeks, so RBI sold dollars.`;
    } else if (upCount === 0 && downCount === 0) {
      state = "flat";
      label = `Reserves were flat over the last ${span} weeks`;
      sentence = `Reserves did not change over the ${span} weeks, so there is no buy or sell to report.`;
    } else {
      state = "mixed";
      if (downCount > upCount) label = `Mixed: RBI sold dollars in ${downCount} of ${span} weeks`;
      else if (upCount > downCount) label = `Mixed: RBI bought dollars in ${upCount} of ${span} weeks`;
      else label = `Mixed over the last ${span} weeks`;
      const parts = [];
      if (downCount) parts.push(`fell in ${downCount} of ${span} weeks`);
      if (upCount) parts.push(`rose in ${upCount} of ${span} weeks`);
      if (flatCount) parts.push(`was flat in ${flatCount} of ${span} weeks`);
      sentence = `Reserves ${joinParts(parts)}, so the ${span} weeks were mixed and there is no single buy or sell verdict.`;
    }

    return {
      weeks: span,
      state,
      label,
      amountText: amount ? (state === "mixed" ? amount + " net" : amount) : "no change",
      sentence,
      from: { date: from.date, total: from.total_usd },
      to: { date: to.date, total: to.total_usd },
      changes,
    };
  }

  /** The headline KPI markup both callers write. Everything is numeric or fixed wording. */
  function renderTrend(model) {
    const m = model || {};
    const changes = Array.isArray(m.changes) ? m.changes : [];
    const weeks = changes
      .map((c) => `<li class="trend-week"><span class="trend-week-date">Week ended <time datetime="${c.date}">${dateText(c.date)}</time></span><span class="trend-week-move ${c.direction}">${c.text}</span></li>`)
      .join("\n      ");
    const amount = m.amountText ? ` <span class="trend-amount" id="trend-amount">${m.amountText}</span>` : "";
    const base = m.from && m.to
      ? `<p class="trend-base" id="trend-base">From week ended ${dateText(m.from.date)} (${levelText("usd", m.from.total)}) to week ended ${dateText(m.to.date)} (${levelText("usd", m.to.total)}). Latest week: ${dateText(m.to.date)}.</p>`
      : "";
    return `<div class="trend-inner" data-state="${m.state || "missing"}">
      <div class="panel-label">RBI dollars over the last ${m.weeks} weeks</div>
      <div class="trend-verdict" id="trend-verdict"><span class="trend-label">${m.label || ""}</span>${amount}</div>
      <p class="trend-say" id="trend-say">${m.sentence || ""}</p>
      ${weeks ? `<ul class="trend-weeks" id="trend-weeks">
      ${weeks}
      </ul>` : ""}
      ${base}
    </div>`;
  }

  return { build, render, buildTrend, renderTrend, dateText, levelText, changeText, FIELDS, TREND_WEEKS };
});
