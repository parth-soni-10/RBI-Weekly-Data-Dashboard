// tests/shape-single-source.test.mjs - dedicated tests for shared types/shapes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const status = require("../netlify/functions/_utils/status.js");
const common = require("../netlify/functions/_utils/common.js");
const wss = require("../netlify/functions/_utils/wss-html.js");
const data = require("../netlify/functions/fetch-data.js");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("the HTML and Excel reserve parsers derive from the same reserve shape", () => {
  const htmlKeys = Object.keys(wss.parseWssHtml("")).filter((k) => k !== "as_on").sort();
  const excelKeys = Object.keys(data._parseReservesExcel(Buffer.from("not an xlsx"))).filter((k) => k !== "gold_tonnes").sort();
  assert.deepEqual(htmlKeys, Object.keys(wss.emptyReserves()).sort());
  assert.deepEqual(excelKeys, htmlKeys, "both parsers expose the same reserve fields");
});

test("cacheable statuses have one definition, shared by cacheHeaders and the router", () => {
  assert.equal(common.CACHEABLE_STATUSES, status.CACHEABLE_STATUSES, "common re-exports the status list");
  assert.deepEqual([...status.CACHEABLE_STATUSES], [status.STATUS.OK, status.STATUS.PARTIAL]);
  const router = read("functions/_router.js");
  assert.match(router, /new Set\(common\.CACHEABLE_STATUSES\)/);
  assert.doesNotMatch(router, /new Set\(\[["']ok["']/);
});

test("JSON CORS headers share one base, with endpoint cache/method additions", () => {
  const plain = common.corsHeaders();
  assert.deepEqual(plain, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
  const cached = common.corsHeaders("public, max-age=600");
  assert.equal(cached["Cache-Control"], "public, max-age=600");
  assert.equal(cached["Access-Control-Allow-Methods"], undefined);
  const dataApi = common.corsHeaders("public, max-age=900", { methods: true });
  assert.equal(dataApi["Access-Control-Allow-Methods"], "GET,OPTIONS");
  assert.equal(dataApi["Cache-Control"], "public, max-age=900");
  for (const file of ["fetch-fii.js", "fetch-reer.js", "fetch-gsec.js", "data-latest.js"]) {
    const source = read(`netlify/functions/${file}`);
    assert.doesNotMatch(source, /"Access-Control-Allow-Origin"\s*:/, `${file} uses corsHeaders()`);
    assert.match(source, /corsHeaders\(/, `${file} imports corsHeaders`);
  }
});
