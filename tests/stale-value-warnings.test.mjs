// tests/stale-value-warnings.test.mjs - every guarded source warns when old.
//
// The stale-value warning used to cover the World Bank debt fallback and the
// GST month only. The other four guarded sources (FII, the forward book, the
// 10-year G-Sec yield and REER) could sit two months old on the page with no
// sign. `scripts/check/verify-live.js` now ages all six through one rule
// (`FALLBACK_MAX_DAYS = 45`, `savedAgeDays()`, `staleValueWarning()` in
// scripts/snapshot/snapshot-macro.js) and names the source in the line.
//
// These tests pin the line itself, offline: a 92-day-old value warns for every
// one of the six, a 29-day-old one warns for none, the warning names the right
// source, and the window is one constant.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const guards = require("../scripts/check/verify-live.js");
const snapshot = require("../scripts/snapshot/snapshot-macro.js");

const NOW = new Date("2026-12-13T00:00:00Z");
const dayAgo = (n) => new Date(NOW.getTime() - n * 86400000).toISOString().slice(0, 10);
const NAMES = {
  fii: "FPI flows",
  fxintv: "RBI forward book",
  gsec: "10-year G-Sec",
  tax: "GST receipts",
  reer: "Rupee REER",
  debt: "World Bank debt",
};

/** The six guarded sources, each stamped `age` days before NOW. */
function sources(age) {
  const saved = dayAgo(age);
  const month = saved.slice(0, 7);
  return {
    fii: { status: "ok", payload: { as_of_date: saved, equity_net_cr: 1 } },
    fxintv: { status: "ok", payload: { as_of: month, net_fwd: -1 } },
    gsec: { status: "ok", payload: { gsec_10y_date: saved, gsec_10y_yield_pct: 7.34 } },
    tax: { status: "ok", payload: { month, gst_cr: 216548, published_at: saved } },
    reer: { status: "ok", payload: { latest_date: saved, latest: 91.3 } },
    debt: { status: "fallback", payload: { status: "static fallback", fallback: true, fallback_saved_at: saved } },
  };
}

test("a 92-day-old value warns for every one of the six sources", () => {
  const { warnings } = guards.staleValueWarnings(sources(92), NOW);
  assert.equal(warnings.length, 6, `one warning per source:\n${warnings.join("\n")}`);
  for (const [id, name] of Object.entries(NAMES)) {
    assert.ok(
      warnings.some((w) => w.startsWith(`${name}: `)),
      `${id} warns as "${name}":\n${warnings.join("\n")}`,
    );
  }
});

test("a 29-day-old value does not warn", () => {
  assert.deepEqual(guards.staleValueWarnings(sources(29), NOW).warnings, [], "29 days is inside the window");
});

test("the warning names the right source and no other", () => {
  const { fii, gsec } = sources(92);
  const { warnings } = guards.staleValueWarnings({ fii, gsec }, NOW);
  assert.equal(warnings.length, 2);
  const fpi = warnings.find((w) => w.startsWith("FPI flows: "));
  assert.ok(fpi, warnings.join("\n"));
  assert.match(fpi, /the newest NSDL reading is \d{4}-\d{2}-\d{2} \(92 days old\)/);
  assert.match(fpi, /past the 45-day window\./);
  assert.doesNotMatch(fpi, /G-Sec/, "one source per line");
  const bond = warnings.find((w) => w.startsWith("10-year G-Sec: "));
  assert.match(bond, /the newest FBIL yield point is \d{4}-\d{2}-\d{2} \(92 days old\)/);
});

test("one constant and one line shape cover all six", () => {
  assert.equal(snapshot.FALLBACK_MAX_DAYS, 45, "one window, not one per source");
  const { warnings } = guards.staleValueWarnings(sources(92), NOW);
  assert.equal(warnings.length, 6, `six lines to check:\n${warnings.join("\n")}`);
  for (const warning of warnings) {
    assert.match(warning, /, past the 45-day window\. /, `every line carries the shared window: ${warning}`);
  }
});

test("a monthly value ages from the last day of its month", () => {
  assert.equal(snapshot.savedAgeDays("2026-09", NOW), 74, "September 2026 is 74 days old on 13 Dec 2026");
  assert.equal(snapshot.savedAgeDays("2026-11-14", NOW), 29);
  assert.ok(Number.isNaN(snapshot.savedAgeDays(undefined, NOW)), "no date is not a date");
});

test("a stale value warns, and a value-age check that cannot run fails", () => {
  const src = readFileSync(path.join(ROOT, "scripts", "check", "verify-live.js"), "utf8");
  assert.match(
    src,
    /if \(!fresh\.ok \|\| !stale\.ok \|\| !live\.ok \|\| !week\.ok \|\| !statics\.ok\)/,
    "the five data-path checks fail a run, the live week check included; a stale value sets no ok:false",
  );
  assert.match(src, /console\.log\(`::warning::\$\{warning\}`\)/, "each stale source prints a warning annotation");
});

test("a snapshot that cannot be read is a failed check, not a quiet pass", () => {
  const missing = path.join(ROOT, "public", "no-such-macro-snapshot.json");
  const out = guards.checkStaleValues(NOW, missing);
  assert.equal(out.ok, false, "a check that did not run must not read as a pass");
  assert.deepEqual(out.warnings, [], "and it names no source as healthy either");
  assert.match(out.message, /could not be read/);
  assert.match(out.message, /not checked/);
  assert.equal(guards.checkStaleValues(NOW).ok, true, "the committed file reads, so the check itself passes");
});

test("the committed snapshot carries a date for every guarded source", () => {
  const doc = JSON.parse(readFileSync(path.join(ROOT, "public", "macro-snapshot.json"), "utf8"));
  for (const source of guards.STALE_SOURCES) {
    const payload = doc.sources[source.id] && doc.sources[source.id].payload;
    assert.ok(payload, `${source.id} has a payload in the committed file`);
    if (source.applies && !source.applies(payload, doc.sources[source.id])) continue;
    assert.ok(
      Number.isFinite(snapshot.savedAgeDays(source.saved(payload), NOW)),
      `${source.id} carries a date its age can be measured from`,
    );
  }
});
