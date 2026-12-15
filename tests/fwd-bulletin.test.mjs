// tests/fwd-bulletin.test.mjs - one way to share the Bulletin read.
//
// fetch-fwd-latest.js is a deployed function; scripts/fetch/update-fwd-monthly.js is a
// build CLI that writes a source file. The function used to require the CLI to
// reuse one parser, which bundled build code into the function. The read now
// lives in _utils/fwd-bulletin.js and both sides import it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const bulletin = require("../netlify/functions/_utils/fwd-bulletin.js");

const TABLE = `<html><body>
  <p>As on June 30, 2026</p>
  <table>
    <tr><td>Long position</td><td>1,000</td><td>500</td><td>500</td></tr>
    <tr><td>Total (1+2+3+4)</td><td>1,000</td><td>500</td><td>500</td></tr>
  </table>
</body></html>`;

test("Table 4A parses to the month and the net figure, or nothing", () => {
  const fig = bulletin.parseFwdTable(TABLE);
  assert.equal(fig.period, "2026-06");
  assert.equal(fig.asOn, "June 30, 2026");
  assert.equal(fig.longMn, 1000);
  assert.equal(fig.shortMn, 500);
  assert.equal(fig.netMn, 500);
  assert.equal(bulletin.parseFwdTable("<html><body>maintenance</body></html>"), null);
});

test("the function reads the shared module, never the build script", () => {
  const fn = readFileSync(path.join(ROOT, "netlify", "functions", "fetch-fwd-latest.js"), "utf8");
  assert.match(fn, /require\("\.\/_utils\/fwd-bulletin\.js"\)/);
  assert.doesNotMatch(fn, /require\("\.\.\/\.\.\/scripts\//, "a function must not bundle build code");
  assert.equal(typeof bulletin.fetchLatestOfficial, "function");
});

test("the build script uses the same read and keeps only the write half", () => {
  const script = readFileSync(path.join(ROOT, "scripts", "fetch", "update-fwd-monthly.js"), "utf8");
  assert.match(script, /require\("\.\.\/\.\.\/netlify\/functions\/_utils\/fwd-bulletin\.js"\)/);
  assert.doesNotMatch(script, /^function parseFwdTable/m, "one copy of the parser");
  assert.match(script, /^async function buildFwdMonthlyFile/m, "the write half stays here");
});
