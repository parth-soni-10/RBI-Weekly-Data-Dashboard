// tests/functions-no-build-code.test.mjs - no deployed function reaches fs, path
// or build code (item 408, finishing item 339).
//
// The Pages Function is functions/[[path]].js -> _router.js -> the sixteen
// handlers under netlify/functions/. One of them, fetch-fx-intervention.js,
// used to require scripts/fetch/update-fwd-monthly.js - a build CLI that
// requires fs and path and writes a source file. A deployed Function must never
// pull that in. This loads the real router and records every require the module
// loader makes while the whole function graph loads, then checks:
//   - no loaded module comes from scripts/,
//   - every top-level require from repo code is a relative path inside the
//     deployed function, or one of the two allowed packages (node-xlsx,
//     node:crypto),
//   - no require/import of fs, path or child_process appears in the loaded
//     function source.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import Module from "node:module";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

test("no deployed function reaches fs, path or scripts/ build code", async () => {
  const requests = [];
  const originalLoad = Module._load;
  const before = new Set(Object.keys(require.cache));
  Module._load = function (request, parent) {
    const parentFile = parent && parent.filename
      ? path.relative(ROOT, parent.filename).split(path.sep).join("/")
      : null;
    requests.push({ request: String(request), parent: parentFile });
    return originalLoad.apply(this, arguments);
  };
  let worker;
  try {
    const mod = await import("../functions/_router.js");
    worker = mod.default;
  } finally {
    Module._load = originalLoad;
  }
  assert.equal(typeof worker.fetch, "function", "the Pages Function still loads");

  const added = Object.keys(require.cache)
    .filter((k) => !before.has(k))
    .map((k) => path.relative(ROOT, k).split(path.sep).join("/"));

  // The graph really is the deployed function, not an empty load.
  assert.ok(added.includes("netlify/functions/fetch-fx-intervention.js"), "fx-intervention is in the graph");
  assert.ok(added.includes("netlify/functions/_utils/fwd-bulletin.js"), "the shared Bulletin read is in the graph");
  assert.ok(added.includes("netlify/functions/_utils/dublin-date.js"), "the shared Dublin day is in the graph");

  // 1. No build code (scripts/) is loaded - neither directly nor through a
  //    module that itself lives in scripts/.
  const buildModules = added.filter((f) => f.startsWith("scripts/"));
  assert.deepEqual(buildModules, [], "a deployed function must not load build code");

  // 2. Direct requires from deployed-function code only: relative files inside
  //    the function, or the two allowed packages. This refuses fs, node:fs,
  //    path, node:path, child_process and anything else unlisted.
  const ALLOWED_PACKAGES = new Set(["node-xlsx", "node:crypto"]);
  const offenders = [];
  const touched = new Set();
  for (const { request, parent } of requests) {
    if (!parent) continue; // the ESM entry import of each handler from the router
    if (parent.includes("node_modules/")) continue; // inside allowed package code
    if (parent.startsWith("scripts/")) continue; // already failed above
    if (parent === "functions/_router.js" || parent === "functions/[[path]].js") {
      if (request.includes("node_modules/")) continue; // not reached from repo code
      if (request.startsWith(".")) continue; // router's static handler imports
    }
    const relParent = parent.replace(/^.*node_modules\//, "node_modules/");
    if (request.startsWith(".")) {
      const resolved = path.relative(ROOT, require.resolve(request, { paths: [path.dirname(path.join(ROOT, parent))] }))
        .split(path.sep).join("/");
      touched.add(resolved);
      if (!resolved.startsWith("netlify/functions/") && !resolved.startsWith("functions/")) {
        offenders.push(`${relParent} requires ${request} -> ${resolved}`);
      }
    } else if (!ALLOWED_PACKAGES.has(request)) {
      offenders.push(`${relParent} requires ${request}`);
    }
  }
  assert.deepEqual(offenders, [], "deployed functions may only require their own files or node-xlsx / node:crypto");

  // 3. Static guard on the loaded function source: no builtin fs/path/child_process
  //    import can hide on a code path the load above did not take.
  const repoFiles = added.filter((f) => !f.startsWith("node_modules/"));
  const forbidden = [];
  for (const f of repoFiles) {
    const src = readFileSync(path.join(ROOT, f), "utf8");
    const m = src.match(/(?:require\s*\(\s*|from\s+|import\s*\(\s*)["'](node:)?(fs|path|child_process)["']/);
    if (m) forbidden.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(forbidden, [], "no fs, path or child_process in deployed function source");
});
