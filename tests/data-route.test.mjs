// tests/data-route.test.mjs - the /data/*.json route, and the files the pages
// and scripts point at.
//
//   npm test          (node --test, no dependencies)
//
// Item 148. Two addresses - /data/sentiment-history.json and
// /data/fii-dii-history.json - answered 404 on the live site while their files
// sat at the site root and answered 200. Nothing was broken in the build: the
// /data/ route is a fixed table in functions/_router.js, and those two were
// never in it. The markup that named them had guessed the address.
//
// The gap was silence, so this file closes it from three directions:
//
//   1. the router's table, `public/_redirects` and `public/llms.txt` must
//      describe the same API - three records of one contract, checked against
//      each other;
//   2. every /data/*.json address any page or script mentions must be in that
//      table, so a guess cannot ship again;
//   3. every file the browser fetches by name (app.js, sw.js) must be in the
//      upload the deploy stages, not only in `public/`.
//
// And an unknown /data/ address answers JSON, not the HTML 404 page, so the
// next wrong address explains itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import router from "../functions/_router.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** The addresses the route answers, read out of the router's own table. */
function servedAddresses() {
  const src = read("functions/_router.js");
  const start = src.indexOf("const PUBLIC_API = {");
  assert.ok(start > 0, "the router still holds a PUBLIC_API table");
  const block = src.slice(start, src.indexOf("};", start));
  return [...block.matchAll(/"(\/data\/[^"]+\.json)"/g)].map((m) => m[1]).sort();
}

/** The addresses `public/_redirects` records, the Netlify-era form of it. */
function redirectAddresses() {
  return [...read("public/_redirects").matchAll(/^(\/data\/[^\s]+\.json)/gm)].map((m) => m[1]).sort();
}

/** The addresses the published API reference names. */
function documentedAddresses() {
  const named = [...read("public/llms.txt").matchAll(/(\/data\/[a-z0-9-]+\.json)/g)].map((m) => m[1]);
  return [...new Set(named)].sort();
}

const ADDRESS = /\/data\/[a-z0-9-]+\.json/g;

/** Every /data/ address a page, script or function body mentions. */
function mentionedAddresses() {
  const found = new Map();
  const roots = ["public", "scripts", "functions", "netlify"];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "vendor" || entry.name === "node_modules" || entry.name === "fonts") continue;
        walk(full);
        continue;
      }
      if (!/\.(html|js|mjs|md|txt|xml|json)$/.test(entry.name)) continue;
      if (entry.name === "_redirects") continue; // checked on its own, above
      const text = fs.readFileSync(full, "utf8");
      for (const match of text.matchAll(ADDRESS)) {
        if (!found.has(match[0])) found.set(match[0], path.relative(ROOT, full));
      }
    }
  };
  for (const dir of roots) if (fs.existsSync(path.join(ROOT, dir))) walk(path.join(ROOT, dir));
  return found;
}

test("the router, _redirects and the API reference name the same addresses", () => {
  const served = servedAddresses();
  assert.ok(served.length >= 11, "the API is still the eleven endpoints it was");
  assert.deepEqual(redirectAddresses(), served, "public/_redirects records the same contract");
  assert.deepEqual(documentedAddresses(), served, "public/llms.txt lists exactly what answers");
});

test("every /data/ address a page or a script mentions is served", () => {
  const served = new Set(servedAddresses());
  const missing = [...mentionedAddresses()].filter(([address]) => !served.has(address));
  assert.deepEqual(
    missing.map(([address, where]) => `${address} (mentioned in ${where})`),
    [],
    "a mention of an address the route does not answer is how /data/sentiment-history.json shipped"
  );
});

test("the files the browser fetches by name are in public/ and in the staged upload", () => {
  // app.js fetches these relative to the page, so they answer at the site root;
  // sw.js precaches the same names. Both are committed files the weekly refresh
  // writes - if one stops being generated, the page must fail this test, not a
  // 404 in the browser.
  const app = read("public/app.js");
  const fetched = [...app.matchAll(/fetch\(\s*["']([a-z0-9-]+\.json)["']/g)].map((m) => m[1]);
  assert.ok(fetched.includes("sentiment-history.json"), "the sentiment history is still read");
  assert.ok(fetched.includes("fii-dii-history.json"), "the FII/DII history is still read");

  const sw = read("public/sw.js");
  const dataBlock = sw.slice(sw.indexOf("const DATA_URLS"), sw.indexOf("]", sw.indexOf("const DATA_URLS")) + 1);
  const cached = [...dataBlock.matchAll(/["']([a-z0-9-]+\.json)["']/g)].map((m) => m[1]);

  const needed = [...new Set([...fetched, ...cached])];
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "data-route-"));
  try {
    execFileSync(process.execPath, ["tools/deploy-pages.mjs", "--assets", "public", "--out", out, "--no-pack"], {
      cwd: ROOT,
      stdio: "pipe",
    });
    for (const name of needed) {
      assert.ok(fs.existsSync(path.join(ROOT, "public", name)), `public/${name} exists`);
      assert.ok(fs.existsSync(path.join(out, name)), `${name} reaches the upload`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test("an unknown /data/ address answers JSON naming the ones that exist", async () => {
  const response = await router.fetch(new Request("https://rbiweeklydashboard.pages.dev/data/sentiment-history.json"), {}, {});
  assert.equal(response.status, 404);
  assert.match(response.headers.get("Content-Type") || "", /application\/json/);
  const body = await response.json();
  assert.equal(body.error, "not_found");
  assert.deepEqual(body.served.sort(), servedAddresses(), "the answer lists what does exist");
  assert.match(body.message, /site root/, "and says where those files really are");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*", "the same CORS answer the handlers give");
});

test("a HEAD on an unknown /data/ address sends the headers and no body", async () => {
  const response = await router.fetch(new Request("https://rbiweeklydashboard.pages.dev/data/nope.json", { method: "HEAD" }), {}, {});
  assert.equal(response.status, 404);
  assert.equal(await response.text(), "");
});
