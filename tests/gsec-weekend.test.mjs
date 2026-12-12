// tests/gsec-weekend.test.mjs - the 10Y G-Sec chart is six week-end points.
//
// The chart drew six points on an evenly spaced category axis under a title
// that read like a daily series, and nothing on the page said how far apart
// the points are: the first sits a year before the other five, yet the line
// joined them as if they were consecutive closes. There is no public daily
// FBIL yield file this site can read (Yahoo retired every India 10Y ticker,
// FBIL's site is a reCAPTCHA app, NSE's index API carries bond price indices,
// not yields), so the fix is to label the data for what it is:
//
//   - the committed series really is six week-end Fridays, one a year early;
//   - the note under the title names the count, the frequency and the newest
//     date, and calls out the long first gap;
//   - the tooltip and the x-axis say "week-end" too;
//   - no copy on the page or in app.js still calls it a daily series.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");

const APP = read("public/app.js");
const HTML = read("public/index.html");
const SNAPSHOT = JSON.parse(read("public/macro-snapshot.json"));

/** The real gsecNoteText() out of app.js, with the date helper it uses. */
function loadNoteText() {
  const grab = (from, to) => {
    const start = APP.indexOf(from);
    assert.ok(start > -1, `app.js still has ${from.trim()}`);
    const end = to ? APP.indexOf(to, start + from.length) : APP.length;
    return APP.slice(start, end);
  };
  const source = [
    grab("const FWD_MONTHS", "\nfunction "),
    grab("function wkLabel(", "\nfunction fwdYFmt"),
    grab("function gsecNoteText(", "\nfunction labelGsecAsWeekEnd"),
    "return gsecNoteText;",
  ].join("\n");
  return new Function(source)();
}

const weekEndSeries = SNAPSHOT.sources.gsec.payload.yield_series;

test("the committed series is six week-end Fridays, one of them a year early", () => {
  assert.ok(Array.isArray(weekEndSeries), "the snapshot carries yield_series");
  assert.equal(weekEndSeries.length, 6, "six points, not a year of closes");
  for (const p of weekEndSeries) {
    const day = new Date(p.date + "T00:00:00Z").getUTCDay();
    assert.equal(day, 5, `${p.date} is a Friday (week-end), not a trading day of a daily run`);
  }
  const gaps = weekEndSeries.slice(1).map((p, i) =>
    Math.round((Date.parse(p.date) - Date.parse(weekEndSeries[i].date)) / 86400000));
  assert.deepEqual(gaps.slice(1), [7, 7, 7, 7], "the last four gaps are one week each");
  assert.ok(gaps[0] > 300, `the first gap is ${gaps[0]} days, so the line spans a year`);
});

test("the note names the count, the frequency and the newest date, and calls out the gap", () => {
  const note = loadNoteText()(weekEndSeries);
  assert.match(note, /6 week-end points/, "the count and the frequency are in the note");
  assert.match(note, /newest \d{1,2} [A-Z][a-z]{2} '\d{2}/, "the newest point carries its date");
  assert.match(note, /months earlier, so the line joins two runs/, "the year-long first gap is called out");
  assert.match(note, /% per annum/, "the unit stays");
});

test("a clean run of consecutive Fridays is described as one point per Friday", () => {
  const fridays = ["2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27", "2026-12-04", "2026-12-11"];
  const note = loadNoteText()(fridays.map((date, i) => ({ date, v: 7 + i / 100 })));
  assert.doesNotMatch(note, /joins two runs/, "no gap sentence when the gaps are all a week");
});

test("the page says week-end where it used to imply a daily or live feed", () => {
  const note = HTML.match(/<div class="chart-note" id="gsec-note">([^<]*)<\/div>/);
  assert.ok(note, "the G-Sec note has an id so the script can complete it");
  assert.match(note[1], /week-end/);
  const empty = HTML.match(/<div class="chart-empty" id="gsec-empty" hidden>([^<]*)<\/div>/);
  assert.ok(empty, "the empty state is still in the markup");
  assert.doesNotMatch(empty[1], /daily|live Yahoo series/, "the empty state no longer promises a live daily feed");
  assert.match(empty[1], /week-end/);
  const spread = HTML.match(/<div class="chart-empty" id="spread-empty" hidden>([^<]*)<\/div>/);
  assert.match(spread[1], /week-end/, "the spread card names the week-end series too");
  assert.match(HTML, /aria-label="Line chart of the India 10-year government bond yield, one point per week-end Friday"/);
});

test("app.js labels the axis and the tooltip as week-end, and claims no daily series", () => {
  assert.doesNotMatch(APP, /1-year daily series/, "the old comment called it a daily series");
  assert.match(APP, /function labelGsecAsWeekEnd\(chart, points\)/);
  assert.match(APP, /'Week-end ' \+ wkLabel\(p\.date\)/, "the tooltip title names the Friday");
  assert.match(APP, /week-end yield: /, "the tooltip body says week-end");
  assert.match(APP, /text: 'week-end Fridays'/, "the x-axis carries the frequency");
  assert.match(APP, /labelGsecAsWeekEnd\(c, ys\)/, "the labels are applied to the drawn chart");
  assert.match(APP, /setGsecNote\(ys\)/, "the note is written even before the chart is drawn");
  // The chart gate queues the draw when the canvas is off-screen: the labels
  // have to travel with that queued draw, or a chart drawn on scroll keeps the
  // default tooltip and axis.
  assert.match(APP, /function drawSeriesLine\(canvasId, emptyId, points, color, yFmt, tipFmt, decorate\)/);
  assert.match(APP, /if\(typeof decorate === 'function'\) decorate\(c\)/, "the decorate hook runs inside the gated draw");
});
