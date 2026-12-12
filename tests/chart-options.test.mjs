// tests/chart-options.test.mjs - the Fear & Greed history chart's own options.
//
//   npm test          (node --test, no dependencies)
//
// Item 149. `renderFngHistory()` built its Chart.js config with `plugins`
// written twice inside `options`: first an object (legend off, themed
// tooltip), then an array (the fngZones band painter). A duplicate key is not
// an error in JavaScript - the later one wins and the first is dropped - so
// the tooltip settings never reached the chart and the band plugin, which
// Chart.js reads from the config's own `plugins` array, never ran. Nothing
// threw. The chart simply drew a plain line with a default grey tooltip.
//
// Chart.js has two homes for a plugin:
//   config.plugins   - the inline plugin objects themselves,
//   options.plugins  - their options, plus the legend and tooltip config.
// So this test reads the real config object out of app.js and checks that
// each home holds what it should, and that no object in it names a key twice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");

/** The index just past a string that opens at `i`. */
function skipString(src, i) {
  const quote = src[i];
  for (let j = i + 1; j < src.length; j += 1) {
    if (src[j] === "\\") j += 1;
    else if (src[j] === quote) return j;
  }
  assert.fail(`unterminated string at offset ${i}`);
}

/** The object literal handed to `new Chart(el, {...})` inside one renderer. */
function chartConfig(fnName) {
  const fnAt = app.indexOf(`function ${fnName}(`);
  assert.ok(fnAt > 0, `${fnName} still exists`);
  const callAt = app.indexOf("new Chart(", fnAt);
  assert.ok(callAt > 0, `${fnName} still builds a Chart`);
  const open = app.indexOf("{", app.indexOf(",", callAt));
  assert.ok(open > 0, `the ${fnName} Chart call still takes a config object`);

  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    const ch = app[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(app, i);
      continue;
    }
    if (ch === "/" && app[i + 1] === "*") {
      i = app.indexOf("*/", i) + 1;
      continue;
    }
    if (ch === "/" && app[i + 1] === "/") {
      i = app.indexOf("\n", i);
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}" && (depth -= 1) === 0) return app.slice(open, i + 1);
  }
  assert.fail(`the ${fnName} config object is not closed`);
}

/** Every key that one object literal sets twice, as `first.then` paths. */
function duplicateKeys(src) {
  const names = [];
  const seen = [];
  const dupes = [];
  const key = /[A-Za-z_$][\w$]*\s*:/y;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(src, i);
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      i = src.indexOf("*/", i) + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      i = src.indexOf("\n", i);
      continue;
    }
    if (ch === "{") {
      names.push([]);
      seen.push(new Set());
      continue;
    }
    if (ch === "[") {
      names.push(names[names.length - 1]);
      seen.push(null); // keys inside an array item belong to a deeper object
      continue;
    }
    if (ch === "}" || ch === "]") {
      names.pop();
      seen.pop();
      continue;
    }
    const frame = seen[seen.length - 1];
    if (!frame) continue;
    key.lastIndex = i;
    const match = key.exec(src);
    if (!match) continue;
    let before = i - 1;
    while (before >= 0 && /\s/.test(src[before])) before -= 1;
    if (before >= 0 && src[before] !== "{" && src[before] !== ",") continue;
    const name = match[0].replace(/\s*:$/, "");
    const here = [...names.slice(0, -1), name].join(".");
    if (frame.has(name)) dupes.push(here);
    frame.add(name);
  }
  return dupes;
}

const CH = { tbg: "rgba(17,24,39,0.95)", tt: "#f8fafc", tb: "#cbd5e1" };
const AMB = "#f59e0b";
const points = [{ date: "2026-12-12", score: 64, label: "Greed" }];

/** The chart config as the browser builds it, from the shipped source. */
function buildConfig() {
  const literal = chartConfig("renderFngHistory");
  const args = ["Chart", "el", "charts", "pts", "scores", "AMB", "CH", "axOpts", "tickC", "gridC", "fngColor", "labelForFng"];
  const values = [
    function Chart() {},
    {},
    {},
    points,
    points.map((p) => p.score),
    AMB,
    CH,
    (scale) => ({ x: { ticks: scale } }),
    "#8a94a6",
    "#e5e7eb",
    () => "#22c55e",
    (s) => (s < 25 ? "Extreme fear" : s < 45 ? "Fear" : s <= 55 ? "Neutral" : s <= 75 ? "Greed" : "Extreme greed"),
  ];
  return new Function(...args, `return (${literal});`)(...values);
}

test("no object in the Fear & Greed history config names a key twice", () => {
  // This is the fault itself: one `plugins` object and one `plugins` array in
  // the same options object. The second silently wins.
  assert.deepEqual(duplicateKeys(chartConfig("renderFngHistory")), [], "one key, one value, per object");
});

test("the legend and tooltip settings survive in options.plugins", () => {
  const config = buildConfig();
  const plugins = config.options.plugins;
  assert.equal(Array.isArray(plugins), false, "options.plugins is the options object, not the inline plugin list");
  assert.equal(plugins.legend.display, false, "the single-series legend stays off");
  assert.equal(plugins.tooltip.backgroundColor, CH.tbg, "the tooltip keeps the dashboard's surface colour");
  assert.equal(plugins.tooltip.borderColor, AMB, "and its amber border");
  assert.equal(
    plugins.tooltip.callbacks.label({ parsed: { y: 64 }, dataIndex: 0 }),
    "64 - Greed",
    "the tooltip reads the score and its zone, not just the raw number"
  );
});

test("the zone bands ride in the config's own plugins array", () => {
  const config = buildConfig();
  assert.ok(Array.isArray(config.plugins), "inline plugins live at the top of the config");
  assert.deepEqual(config.plugins.map((p) => p.id), ["fngZones"], "the band painter is the one inline plugin");
  assert.equal(typeof config.plugins[0].beforeDatasetsDraw, "function", "and it still paints before the line");
  assert.equal(config.options.plugins.fngZones, undefined, "it is not also listed as an options key");
});
