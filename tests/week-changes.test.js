// tests/week-changes.test.js - the "What changed this week" lines.
//
// The card is the one block on the dashboard meant to be read on its own, so
// these pin the three cases its wording depends on: a real move, no change, and
// a figure the dashboard does not have for one of the two weeks. A wrong line
// here is worse than no line: it would state a change the data cannot back.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build, render, dateText } = require("../public/week-changes.js");
const { injectSnapshot } = require("../scripts/build/inject-snapshot.js");

const root = path.join(__dirname, "..");
const template = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const data = JSON.parse(fs.readFileSync(path.join(root, "public/rbi-data.json"), "utf8"));

const line = (model, label) => model.lines.find(row => row.label === label);

test("a real move reads as up or down, with the amount and the new total", () => {
  const model = build([
    { date: "2026-11-20", total_usd: 700898, fca_usd: 583186, gold_usd: 94519, usd_inr: 93.295, nifty: 25800.6 },
    { date: "2026-11-27", total_usd: 699390, fca_usd: 585045, gold_usd: 91191, usd_inr: 92.4499, nifty: 25607.2 },
  ]);
  assert.equal(model.lines.length, 5, "four or five lines, never a table");
  assert.equal(line(model, "Foreign exchange reserves").text, "down $1.5 billion to $699.4 billion");
  assert.equal(line(model, "Foreign currency assets").text, "up $1.9 billion to $585.0 billion");
  assert.equal(line(model, "Gold reserves").text, "down $3.3 billion to $91.2 billion");
  // A fall in USD/INR is a stronger rupee: the words follow the meaning.
  assert.equal(line(model, "Rupee (USD/INR)").text, "stronger ₹0.85 to ₹92.45 per US dollar");
  assert.equal(line(model, "Nifty 50").text, "down 193 points to 25,607");
  assert.equal(model.lines[0].date, "2026-11-27");
  assert.equal(model.lines[0].previousDate, "2026-11-20");
});

test("a move too small to round says no change, and never shows a zero", () => {
  const week = { total_usd: 700000, fca_usd: 583000, gold_usd: 91000, usd_inr: 92.45, nifty: 25000 };
  const model = build([
    { date: "2026-11-20", ...week },
    { date: "2026-11-27", ...week },
  ]);
  assert.equal(line(model, "Foreign exchange reserves").text, "no change at $700.0 billion");
  assert.equal(line(model, "Gold reserves").text, "no change at $91.0 billion");
  assert.equal(line(model, "Rupee (USD/INR)").text, "no change at ₹92.45 per US dollar");
  assert.equal(line(model, "Nifty 50").text, "no change at 25,000");
  assert.ok(model.lines.every(row => row.state === "flat"));
  assert.doesNotMatch(render(model).replace(/<[^>]+>/g, ""), /\b(?:up|down) \$0(?:\.0+)?/, "no zero dressed up as a move");
});

test("a figure missing this week is said in words, not shown as zero", () => {
  const model = build([
    { date: "2026-11-20", total_usd: 700898, fca_usd: 583186, gold_usd: 94519, usd_inr: 93.295, nifty: 25800.6 },
    { date: "2026-11-27", total_usd: 699390, fca_usd: null, gold_usd: 91191, usd_inr: 92.4499, nifty: 25607.2 },
  ]);
  const fca = line(model, "Foreign currency assets");
  assert.equal(fca.text, "no figure for this week");
  assert.equal(fca.state, "missing");
  assert.doesNotMatch(fca.text, /0/, "no placeholder zero");
  assert.match(line(model, "Foreign exchange reserves").text, /^down \$1\.5 billion to \$699\.4 billion$/);
});

test("a figure missing last week is said as no comparison, not as a change from zero", () => {
  const model = build([
    { date: "2026-11-20", total_usd: 700898, usd_inr: 93.295 },
    { date: "2026-11-27", total_usd: 699390, fca_usd: 585045, usd_inr: 92.4499 },
  ]);
  const fca = line(model, "Foreign currency assets");
  assert.equal(fca.text, "no comparison - last week's figure is missing");
  assert.doesNotMatch(fca.text, /up \$|\bdown \$/);
});

test("one record alone has no change to report", () => {
  const model = build([{ date: "2026-11-27", total_usd: 699390, fca_usd: 585045, gold_usd: 91191, usd_inr: 92.4499, nifty: 25607.2 }]);
  assert.equal(model.previous, null);
  assert.ok(model.lines.every(row => row.text === "no comparison - last week's figure is missing"),
    "one week cannot show a move - every line says so");
  // A field the one record does not carry says that, not "no comparison".
  const partial = build([{ date: "2026-11-27", total_usd: 699390 }]);
  assert.equal(partial.lines.find(row => row.label === "Gold reserves").text, "no figure for this week");
});

test("the baked card carries the label, the words and one date pair for the whole card", () => {
  const html = injectSnapshot(template, JSON.stringify(data));
  const block = html.match(/<!-- chg:start -->([\s\S]*?)<!-- chg:end -->/);
  assert.ok(block, "the card has its generated block in index.html");
  const latest = data.records.at(-1);
  const previous = data.records.at(-2);
  assert.match(block[1], /<span class="chg-what">Foreign exchange reserves<\/span>: (up|down|no change)/);
  assert.doesNotMatch(block[1], /chg-date/, "the date pair is not repeated under every line");
  const when = html.match(/<div class="chg-when" id="chg-when">([^<]*)<\/div>/);
  assert.ok(when, "the card has its date-pair subtitle");
  assert.equal(when[1], `${dateText(latest.date)} vs ${dateText(previous.date)}`);
  assert.doesNotMatch(block[1], /Loading the committed week/, "the placeholder never survives a bake");
});
