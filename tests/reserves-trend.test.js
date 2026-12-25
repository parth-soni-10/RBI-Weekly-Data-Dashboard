// tests/reserves-trend.test.js - the headline 3-week dollar verdict.
//
// The KPI answers one question in plain words: over the last 3 weeks, did RBI
// buy dollars or sell dollars? Total reserves are the proxy: a rise means RBI
// added to reserves, a fall means RBI sold dollars. Each case below uses real
// weekly reserve readings from public/rbi-data.json, and the mixed case is the
// latest four weeks in the committed data.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildTrend, renderTrend, dateText } = require("../public/week-changes.js");
const { injectSnapshot } = require("../scripts/build/inject-snapshot.js");

const root = path.join(__dirname, "..");
const template = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const data = JSON.parse(fs.readFileSync(path.join(root, "public/rbi-data.json"), "utf8"));

/** Real readings for the given dates, in order, straight from rbi-data.json. */
function rowsOn(...dates) {
  return dates.map((date) => {
    const row = data.records.find((r) => r.date === date);
    assert.ok(row, `rbi-data.json carries ${date}`);
    return row;
  });
}

test("three rising weeks with real readings say RBI bought dollars", () => {
  // 2 Jan 2026: 686,801 -> 9 Jan: 687,193 -> 16 Jan: 701,360 -> 23 Jan: 709,413
  const model = buildTrend(rowsOn("2026-01-02", "2026-01-09", "2026-01-16", "2026-01-23"));
  assert.equal(model.state, "up");
  assert.equal(model.label, "RBI bought dollars");
  assert.equal(model.amountText, "+$22.61 billion");
  assert.equal(model.sentence, "Reserves rose in all 3 weeks, so RBI added to reserves.");
  assert.deepEqual(model.changes.map((c) => c.text), ["up $392 million", "up $14.17 billion", "up $8.05 billion"]);
  assert.equal(model.from.date, "2026-01-02");
  assert.equal(model.to.date, "2026-01-23");
  assert.equal(model.changes[0].date, "2026-01-09");
  const html = renderTrend(model);
  assert.match(html, /data-state="up"/);
  assert.match(html, /RBI bought dollars/);
  assert.match(html, /\+\$22\.61 billion/);
  assert.match(html, /<time datetime="2026-01-23">23 Jan 2026<\/time>/);
});

test("three falling weeks with real readings say RBI sold dollars", () => {
  // 27 Feb 2026: 728,494 -> 6 Mar: 716,810 -> 13 Mar: 709,759 -> 20 Mar: 698,346
  const model = buildTrend(rowsOn("2026-02-27", "2026-03-06", "2026-03-13", "2026-03-20"));
  assert.equal(model.state, "down");
  assert.equal(model.label, "RBI sold dollars");
  assert.equal(model.amountText, "-$30.15 billion");
  assert.equal(model.sentence, "Reserves fell in all 3 weeks, so RBI sold dollars.");
  assert.deepEqual(model.changes.map((c) => c.text), ["down $11.68 billion", "down $7.05 billion", "down $11.41 billion"]);
  const html = renderTrend(model);
  assert.match(html, /data-state="down"/);
  assert.match(html, /RBI sold dollars/);
  assert.match(html, /-\$30\.15 billion/);
});

test("mixed weeks with the latest real readings say mixed and list every weekly move", () => {
  // Latest four weeks in rbi-data.json:
  // 27 Nov 2026: 699,390 -> 4 Dec: 698,588 -> 11 Dec: 702,042 -> 18 Dec: 700,869
  const model = buildTrend(data.records);
  assert.equal(model.state, "mixed");
  assert.equal(model.label, "Mixed: RBI sold dollars in 2 of 3 weeks");
  assert.equal(model.amountText, "+$1.48 billion net");
  assert.equal(model.sentence, "Reserves fell in 2 of 3 weeks and rose in 1 of 3 weeks, so the 3 weeks were mixed and there is no single buy or sell verdict.");
  assert.deepEqual(model.changes.map((c) => c.text), ["down $802 million", "up $3.45 billion", "down $1.17 billion"]);
  assert.deepEqual(model.changes.map((c) => c.direction), ["down", "up", "down"]);
  assert.equal(model.from.date, "2026-11-27");
  assert.equal(model.to.date, "2026-12-18");
  const html = renderTrend(model);
  assert.match(html, /data-state="mixed"/);
  assert.match(html, /Mixed: RBI sold dollars in 2 of 3 weeks/);
  assert.doesNotMatch(html, /<span class="trend-label">RBI (bought|sold) dollars<\/span>/, "no single verdict is forced on mixed weeks");
  assert.doesNotMatch(html, /class="panel-label"/, "no eyebrow above the verdict");
  assert.doesNotMatch(html, /trend-say/, "the verdict is not repeated in a subtitle");
  assert.doesNotMatch(html, /Latest week:/, "the newest week is already the last list item");
  assert.match(html, /From week ended 27 Nov 2026 \(\$699\.4 billion\) to week ended 18 Dec 2026 \(\$700\.9 billion\)\./);
  for (const date of ["2026-12-04", "2026-12-11", "2026-12-18"]) {
    assert.match(html, new RegExp(`<time datetime="${date}">${dateText(date)}</time>`));
  }
});

test("flat weeks and too few readings are said in words, never guessed", () => {
  const flat = [
    { date: "2026-01-02", total_usd: 700000 },
    { date: "2026-01-09", total_usd: 700000 },
    { date: "2026-01-16", total_usd: 700000 },
    { date: "2026-01-23", total_usd: 700000 },
  ];
  const flatModel = buildTrend(flat);
  assert.equal(flatModel.state, "flat");
  assert.equal(flatModel.label, "Reserves were flat over the last 3 weeks");
  assert.equal(flatModel.amountText, "no change");
  assert.ok(flatModel.changes.every((c) => c.text === "no change" && c.direction === "flat"));

  const short = buildTrend(data.records.slice(0, 3));
  assert.equal(short.state, "missing");
  assert.equal(short.label, "Not enough weeks to compare");
  assert.equal(short.changes.length, 0);
  assert.equal(short.amountText, "");
  assert.doesNotMatch(renderTrend(short), /bought|sold|net/);
});

test("the baked KPI in index.html carries the same verdict as the committed data", () => {
  const html = injectSnapshot(template, JSON.stringify(data));
  const block = html.match(/<!-- trend:start -->([\s\S]*?)<!-- trend:end -->/);
  assert.ok(block, "the KPI has its generated block in index.html");
  assert.match(block[1], /Mixed: RBI sold dollars in 2 of 3 weeks/);
  assert.match(block[1], /\+ \$1\.48 billion net|\+\$1\.48 billion net/);
  assert.match(block[1], /<time datetime="2026-12-18">18 Dec 2026<\/time>/);
  assert.match(block[1], /down \$1\.17 billion/);
  assert.match(block[1], /up \$3\.45 billion/);
  assert.doesNotMatch(block[1], /Loading the committed week/, "no placeholder survives a bake");
});
