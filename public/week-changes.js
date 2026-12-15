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

  return { build, render, dateText, levelText, changeText, FIELDS };
});
