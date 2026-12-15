// tests/dublin-date.test.mjs - the one calendar-day rule for dates the site
// writes for "today".
//
// The failure this pins is the quiet one item 40p fixed for the sitemap: rbi-data
// still cut date_modified from the UTC timestamp, so a run after 23:00 UTC in
// summer dated the data one day before the sitemap (Dublin is UTC+1 then).
// netlify/functions/_utils/dublin-date.js is now the only implementation, and both sides use it.
//
// The fixed timestamps below cross both 2026 clock changes: 23:30 UTC in winter
// and summer, and the hour before/after the March and October changes. The test
// fails on the old UTC cut and passes on the Dublin day.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { datePart, dublinDate } = require("../netlify/functions/_utils/dublin-date.js");
const dates = require("../scripts/lib/sitemap-dates.js");
const { buildRbiDataFile } = require("../scripts/fetch/fetch-all.js");
const { mergeSentimentHistory } = require("../scripts/snapshot/snapshot-sentiment.js");

// [UTC timestamp, Dublin day, why it is in the set]
const CASES = [
  ["2026-01-15T23:30:00Z", "2026-01-15", "23:30 UTC in winter is still the same Dublin day"],
  ["2026-07-10T23:30:00Z", "2026-07-11", "23:30 UTC in summer is 00:30 the next Dublin day"],
  ["2026-03-28T23:30:00Z", "2026-03-28", "the night before the March change is still GMT"],
  ["2026-03-29T00:30:00Z", "2026-03-29", "the hour before the March change"],
  ["2026-03-29T01:30:00Z", "2026-03-29", "the hour after the March change is +1"],
  ["2026-03-29T23:30:00Z", "2026-03-30", "the night after the March change is +1"],
  ["2026-10-24T23:30:00Z", "2026-10-25", "the night before the October change is still +1"],
  ["2026-10-25T00:30:00Z", "2026-10-25", "the hour before the October change"],
  ["2026-10-25T01:30:00Z", "2026-10-25", "the hour after the October change is GMT again"],
  ["2026-10-25T23:30:00Z", "2026-10-25", "the night after the October change is GMT"],
];

// Two records on one date: the merge dedupes them, which makes the run count as
// changed without fetching a week or touching the network.
const PRIOR = JSON.stringify({
  fetched_at: "2026-01-01T00:00:00.000Z",
  data_updated_at: "2026-01-01T00:00:00.000Z",
  date_modified: "2026-01-01",
  temporal_coverage: "2099-12-31/2099-12-31",
  source: "test",
  generated_by: "test",
  count: 2,
  records: [
    { date: "2099-12-31", total_usd: 1 },
    { date: "2099-12-31", total_usd: 2 },
  ],
});

test("the Dublin day is the calendar day, across both clock changes", () => {
  for (const [stamp, day, why] of CASES) {
    assert.equal(datePart(stamp), day, `${stamp}: ${why}`);
  }
  assert.equal(datePart(new Date("2026-07-10T23:30:00Z")), "2026-07-11", "a Date is an instant");
  assert.equal(datePart("not a date"), null);
});

test("rbi-data's date_modified is the same Dublin day as the sitemap input", async () => {
  for (const [stamp, day, why] of CASES) {
    const built = await buildRbiDataFile({
      priorText: PRIOR,
      now: new Date(stamp),
      log: () => {},
    });
    const doc = JSON.parse(built.text);
    assert.equal(built.fresh, 0, "the fixture fetches nothing");
    assert.equal(doc.date_modified, day, `${stamp}: ${why}`);
    // The sitemap dates the home page from data_updated_at. Both sides must read
    // the same day from the same instant, or the file and the sitemap disagree.
    assert.equal(doc.date_modified, dates.datePart(doc.data_updated_at), "the sitemap's day");
    assert.equal(doc.date_modified, dates.datePart(doc.fetched_at), "the fetch instant's day");
  }
});

test("there is one Dublin rule, not a copy", () => {
  assert.equal(dates.datePart, datePart, "the sitemap re-exports the shared datePart");
  assert.equal(dates.dublinDate, dublinDate, "and the shared dublinDate");
});

// The rule is only really one rule if no other server script formats the zone
// itself. scripts/check/check-citations.js used to keep its own Intl copy, which is
// the drift this catches. public/app.js carries a browser copy on purpose: it
// runs in the page, is served verbatim and cannot require a Node module.
test("no server script carries a second copy of the zone rule", () => {
  const OWNER = path.join("netlify", "functions", "_utils", "dublin-date.js");
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(js|mjs|cjs)$/.test(entry.name)) continue;
      const relative = path.relative(ROOT, full);
      if (relative === OWNER) continue;
      if (readFileSync(full, "utf8").includes("Europe/Dublin")) offenders.push(relative);
    }
  };
  for (const dir of ["scripts", "netlify", "tools", "functions"]) walk(path.join(ROOT, dir));
  assert.deepEqual(offenders, [], "these files format Europe/Dublin themselves instead of requiring netlify/functions/_utils/dublin-date.js");
});

test("the sentiment point is dated by the same Dublin day", () => {
  const summer = mergeSentimentHistory(
    "{}",
    { score: 41, label: "Fear", source: "test" },
    new Date("2026-07-10T23:30:00Z")
  );
  assert.equal(summer.row.date, "2026-07-11", "a late summer run writes the next Dublin day");
  assert.equal(summer.points, 1);

  const winter = mergeSentimentHistory(
    "{}",
    { score: 41, label: "Fear", source: "test" },
    new Date("2026-01-15T23:30:00Z")
  );
  assert.equal(winter.row.date, "2026-01-15", "in winter the same clock time is the same day");
});
