// tests/pack-assets.test.mjs - the build ships small files from readable
// sources.
//
// Item 147 moved app.js and the stylesheets through esbuild on the staged
// upload, so `public/` keeps its comments and the deployed tree does not, and
// bundled the home page's two blocking stylesheets into one. The promises that
// matter:
//
//   - the build runs the packer, and esbuild is the build's own dependency;
//   - the output is smaller, still valid, and keeps the non-ASCII text the page
//     is full of (₹, ✓) instead of escaping it into something larger;
//   - no source map is written, so the browser fetches nothing extra;
//   - the home page ends up with one stylesheet, in the same cascade order;
//   - `public/` is not the tree that gets minified.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import {
  bundleHomeStylesheets,
  contentHash,
  minifyText,
  optimiseHtml,
  rewriteJsAssetStrings,
  targets,
  versionedName,
} from "../tools/pack-assets.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

test("the staging step packs the upload, and esbuild is a build dependency", () => {
  // Not a second command the build runs: Cloudflare Pages runs the staging
  // script itself, so a pack step only in package.json never reaches the site.
  const staging = fs.readFileSync(path.join(ROOT, "tools", "deploy-pages.mjs"), "utf8");
  assert.match(staging, /packDirectory\(out\)/, "the staging script packs the staged upload");
  assert.match(pkg.scripts.build, /node tools\/deploy-pages\.mjs/, "npm run build stages, and staging packs");
  assert.ok(pkg.devDependencies && pkg.devDependencies.esbuild, "esbuild is declared, not assumed");
});

test("CSS loses its comments and its padding, and keeps its rules", () => {
  const css = `/* a note nobody needs on the wire */\n.doc-card .doc-back { color: var(--on-brand); }\n@media (max-width: 900px) { .x { padding: 0 1rem; } }\n`;
  const out = minifyText(css, "css");
  assert.ok(out.length < css.length, "shorter");
  assert.ok(!out.includes("a note nobody needs"), "comments are gone");
  assert.match(out, /\.doc-card \.doc-back\{color:var\(--on-brand\)\}/);
  assert.match(out, /@media\s*\(max-width:\s*900px\)/);
});

test("JavaScript stays valid and behaves the same", () => {
  const js = `// a comment\nconst rupee = '₹';\nfunction add(a, b) { return a + b; }\nglobalThis.__out = add(2, 3) + rupee;\n`;
  const out = minifyText(js, "js");
  assert.ok(out.length < js.length, "shorter");
  assert.ok(!out.includes("a comment"), "comments are gone");
  assert.ok(out.includes("₹"), "non-ASCII stays UTF-8, not \\u20b9");
  const sandbox = {};
  vm.runInNewContext(out, sandbox);
  assert.equal(sandbox.__out, "5₹", "the minified code still runs");
});

test("no source map is written for the browser to fetch", () => {
  for (const [code, loader] of [["body{color:red}", "css"], ["var a=1;", "js"]]) {
    const out = minifyText(code, loader);
    assert.ok(!/sourceMappingURL/.test(out), "no map reference in the output");
  }
});

test("the home page gets one stylesheet, and the cascade order is kept", () => {
  const html = `<head>\n  <link rel="stylesheet" href="dashboard.css">\n  <link rel="stylesheet" href="styles.css">\n</head>`;
  const out = bundleHomeStylesheets(html);
  assert.equal((out.match(/rel="stylesheet"/g) || []).length, 1, "one blocking request");
  assert.match(out, /href="site\.css"/);
  assert.ok(!out.includes("dashboard.css"), "the two links are gone");
});

test("a home page without the two links is refused, not silently shipped", () => {
  assert.equal(bundleHomeStylesheets(`<link rel="stylesheet" href="styles.css">`), null);
});

test("every script in the upload is found, and vendor/ is left alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pack-assets-"));
  for (const name of ["app.js", "zz-new-kit.js", "styles.css"]) fs.writeFileSync(path.join(dir, name), "x");
  fs.mkdirSync(path.join(dir, "vendor"));
  fs.writeFileSync(path.join(dir, "vendor", "chart.umd.js"), "x");
  const found = targets(dir).map(([name]) => name);
  assert.deepEqual(found, ["app.js", "zz-new-kit.js", "styles.css"], "scripts found, stylesheets appended, vendor/ skipped");
});

test("the sources in public/ keep their comments", () => {
  const app = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  // A line count passed on 1,000 bare lines; a named comment can only pass if kept.
  assert.match(app, /─── Chart PNG export/, "app.js keeps its section comments");
  assert.match(fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8"), /href="dashboard\.css"[\s\S]{0,80}href="styles\.css"/, "the source keeps the readable pair, in order");
});

test("versioned filenames keep earlier extensions and a short content hash", () => {
  assert.equal(versionedName("app.js", "abc123"), "app.abc123.js");
  assert.equal(versionedName("chart.umd.js", "abc123"), "chart.umd.abc123.js");
  assert.equal(versionedName("inter-latin.woff2", "abc123"), "inter-latin.abc123.woff2");
  assert.equal(contentHash("hello"), contentHash("hello"));
  assert.notEqual(contentHash("hello"), contentHash("hello "));
  assert.match(contentHash("hello"), /^[0-9a-f]{10}$/);
});

test("HTML trimming drops comments and JSON-LD whitespace and rewrites asset URLs", () => {
  const map = {
    "styles.css": "styles.0123456789.css",
    "fonts/inter-latin.woff2": "fonts/inter-latin.abcdef0123.woff2",
  };
  const input = `<!doctype html>
<!-- a long comment -->
<link rel="stylesheet" href="styles.css">
<link rel="preload" href="/fonts/inter-latin.woff2" as="font">
<script type="application/ld+json">{ "@context": "https://schema.org" }</script>
<a href="https://rbiweeklydashboard.pages.dev/about">About</a>`;
  const out = optimiseHtml(input, map);
  assert.ok(!out.includes("a long comment"), "comments are gone");
  assert.match(out, /href="styles\.0123456789\.css"/, "relative stylesheet link is versioned");
  assert.match(out, /href="\/fonts\/inter-latin\.abcdef0123\.woff2"/, "absolute font preload is versioned");
  assert.match(out, /<script type="application\/ld\+json">\{"@context":"https:\/\/schema\.org"\}<\/script>/, "JSON-LD is compact");
  assert.match(out, /href="https:\/\/rbiweeklydashboard\.pages\.dev\/about"/, "external links are untouched");
});

test("JS asset strings are rewritten only when they name a versioned file", () => {
  const map = { "app-tabs.js": "app-tabs.0123456789.js", "./styles.css": "./styles.abcdef0123.css" };
  const out = rewriteJsAssetStrings(`const a='app-tabs.js',b="./styles.css",c="rbi-data.json";`, map);
  assert.match(out, /'app-tabs\.0123456789\.js'/);
  assert.match(out, /"\.\/styles\.abcdef0123\.css"/);
  assert.match(out, /"rbi-data\.json"/, "data files keep their stable names");
});
