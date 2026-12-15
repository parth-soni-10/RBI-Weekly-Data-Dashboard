// tests/crude-bpd.test.mjs - /data/crude-bpd.json fails like a failure.
//
// It answered 200 with `status: "error"` whenever Yahoo gave nothing, so a
// client that checked the HTTP status read an empty price list as success. It
// also carried its own copy of the 15-day Yahoo close read. Both are fixed: the
// read is `_utils/yahoo.js` (one copy), and no price means a 502.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const httpPath = require.resolve("../netlify/functions/_utils/http.js");
const realHttp = require("../netlify/functions/_utils/http.js");
let reply = async () => { throw new Error("no network"); };
require.cache[httpPath] = {
  id: httpPath,
  filename: httpPath,
  loaded: true,
  exports: { ...realHttp, get: (url) => reply(url) },
};

const crude = require("../netlify/functions/data-crude-bpd.js");

const quote = (close) => ({
  json: async () => ({ chart: { result: [{ timestamp: [1765000000], indicators: { quote: [{ close: [close] }] } }] } }),
});

test("no price from Yahoo is a 502, not a 200 that says error", async () => {
  reply = async () => { throw new Error("fetch failed"); };
  const res = await crude.handler({ httpMethod: "GET", queryStringParameters: {} });
  assert.equal(res.statusCode, 502, "the status says the read failed");
  const body = JSON.parse(res.body);
  assert.equal(body.status, "error");
  assert.equal(body.brent, null);
  assert.equal(res.headers["Cache-Control"], "no-store", "a failure is not cached");
});

test("a partial answer stays a 200 and carries the price it has", async () => {
  reply = async (url) => {
    if (decodeURIComponent(String(url)).includes("BZ=F")) return quote(85.284);
    throw new Error("fetch failed");
  };
  const res = await crude.handler({ httpMethod: "GET", queryStringParameters: {} });
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.brent, 85.28);
  assert.equal(body.wti, null);
});

test("the endpoint reads the one shared 15-day read", () => {
  const src = readFileSync(path.join(ROOT, "netlify", "functions", "data-crude-bpd.js"), "utf8");
  assert.match(src, /require\("\.\/_utils\/yahoo"\)/);
  assert.doesNotMatch(src, /range: "15d"/, "no private copy of the Yahoo read");
  const heavy = readFileSync(path.join(ROOT, "netlify", "functions", "fetch-crude.js"), "utf8");
  assert.match(heavy, /require\("\.\/_utils\/yahoo"\)/, "the pipeline reads the same one");
});
