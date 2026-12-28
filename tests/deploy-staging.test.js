// tests/deploy-staging.test.js - the staging step the deploy depends on.
//
// The Cloudflare Pages project builds this site with
//
//   node tools/deploy-pages.mjs --assets public --out .pages-dist
//
// and uploads whatever lands in `.pages-dist` (wrangler.toml's
// `pages_build_output_dir`). When tools/ was removed from the repository the
// build command had nothing left to run: the build failed on every push, the
// site silently kept serving an older commit, and nothing in the repo said so
// - the data pipeline looked broken (stale weeks, "reserves Excel download
// failed") when the real fault was one missing file.
//
// This test runs the script the way the build does and asserts the upload it
// produces: index.html present, the platform's directive files kept, a 404
// generated, and the ignore rules honoured.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const SCRIPT = path.join(ROOT, "tools", "deploy-pages.mjs");
const OUT = path.join(ROOT, ".deploy-staging-test");

test("the deploy staging script the build command runs is in the repository", () => {
  assert.ok(fs.existsSync(SCRIPT), "tools/deploy-pages.mjs exists (the Pages build command runs it)");
});

test("staging public/ produces the upload the Pages project expects", () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  try {
    execFileSync(process.execPath, [SCRIPT, "--assets", "public", "--out", OUT], {
      cwd: ROOT,
      stdio: "pipe",
      encoding: "utf8",
    });

    // The page itself - an upload without it serves nothing.
    assert.ok(fs.existsSync(path.join(OUT, "index.html")), "index.html is staged");
    // Directives the platform consumes rather than serves: dropping them
    // silently loses CSP, the /data/*.json routes and the SPA fallback.
    for (const directive of ["_headers", "_redirects"]) {
      assert.ok(fs.existsSync(path.join(OUT, directive)), `${directive} is staged`);
    }
    // Without a 404.html, Pages answers 200 with index.html for every unknown
    // path - which makes a typo look like a real page.
    assert.ok(fs.existsSync(path.join(OUT, "404.html")), "a 404.html is generated");
    // The committed data is the upload - the build regenerates nothing.
    assert.ok(fs.existsSync(path.join(OUT, "rbi-data.json")), "rbi-data.json is staged");
    // Never published, whatever the repository says.
    for (const secret of [".env", ".dev.vars", ".assetsignore", "node_modules"]) {
      assert.ok(!fs.existsSync(path.join(OUT, secret)), `${secret} is not uploaded`);
    }

    // The upload is the packed, versioned one. This is the production path:
    // the platform runs this script, so anything the pack step does has to
    // happen here or the site keeps shipping the unminified sources.
    const files = fs.readdirSync(OUT);
    const appName = files.find((name) => /^app\.[0-9a-f]{10}\.js$/.test(name));
    assert.ok(appName, "app.js is staged with a content-hashed filename");
    const staged = fs.readFileSync(path.join(OUT, appName), "utf8");
    const source = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
    assert.ok(staged.length < source.length * 0.75, "app.js is minified before upload");
    assert.ok(!staged.includes("// "), "the staged app.js carries no line comments");
    const siteName = files.find((name) => /^site\.[0-9a-f]{10}\.css$/.test(name));
    assert.ok(siteName, "the home page's one stylesheet is staged with a content hash");
    const home = fs.readFileSync(path.join(OUT, "index.html"), "utf8");
    assert.equal((home.match(/rel="stylesheet"/g) || []).length, 1, "the home page has one blocking stylesheet");
    assert.match(home, new RegExp(`<link rel="stylesheet" href="${siteName.replace(/\./g, "\\.")}">`), "the home page points at the hashed stylesheet");
    assert.match(home, /<script src="boot\.[0-9a-f]{10}\.js" defer><\/script>/, "the boot loader is hashed too");
    assert.doesNotMatch(home, /<!--/, "HTML comments are trimmed from the staged page");

    // Everything a staged page or script loads by name exists under the name
    // it now references: late tabs, the lazily loaded chart library, the 3D
    // library, fonts, and every entry in the service worker shell.
    const stagedBoot = files.find((name) => /^boot\./.test(name));
    const boot = fs.readFileSync(path.join(OUT, stagedBoot), "utf8");
    for (const ref of [...boot.matchAll(/"([a-z0-9.-]+\.[0-9a-f]{10}\.js)"/g)].map((m) => m[1])) {
      assert.ok(files.includes(ref), `boot.js references the staged ${ref}`);
    }
    assert.match(staged, /TABS_SRC\s*=\s*"app-tabs\.[0-9a-f]{10}\.js"/, "the late tab loader points at the hashed chunk");
    assert.ok(files.some((name) => /^app-tabs\.[0-9a-f]{10}\.js$/.test(name)), "app-tabs.js is staged hashed");
    const gateName = files.find((name) => /^chart-gate\./.test(name));
    const gate = fs.readFileSync(path.join(OUT, gateName), "utf8");
    const chartLib = (gate.match(/vendor\/chart\.umd\.[0-9a-f]{10}\.js/) || [])[0];
    assert.ok(chartLib && fs.existsSync(path.join(OUT, chartLib)), "chart-gate points at the hashed Chart.js file");
    const threeLib = (staged.match(/vendor\/three\.min\.[0-9a-f]{10}\.js/) || [])[0];
    assert.ok(threeLib && fs.existsSync(path.join(OUT, threeLib)), "app.js points at the hashed three.js file");
    const siteCss = fs.readFileSync(path.join(OUT, siteName), "utf8");
    for (const font of [...siteCss.matchAll(/url\((fonts\/[^)]+)\)/g)].map((m) => m[1])) {
      assert.ok(fs.existsSync(path.join(OUT, font)), `site.css references the staged font ${font}`);
      assert.match(font, /\.[0-9a-f]{10}\.woff2$/, "fonts are content-hashed");
    }
    const sw = fs.readFileSync(path.join(OUT, "sw.js"), "utf8");
    assert.match(sw, /CACHE_VERSION\s*=\s*"rbi-dash-[0-9a-f]{10}"/, "the service worker cache version moves with the asset hashes");
    for (const shellRef of [...sw.matchAll(/"\.\/([^"]+)"/g)].map((m) => m[1])) {
      assert.ok(fs.existsSync(path.join(OUT, shellRef)), `sw.js precaches the staged ${shellRef}`);
    }

    // Hashed root CSS/JS get exact long-cache rules in the staged _headers;
    // the source headers promise the same for the hashed fonts and vendor files.
    const headers = fs.readFileSync(path.join(OUT, "_headers"), "utf8");
    for (const name of files.filter((f) => /^[a-z0-9.-]+\.[0-9a-f]{10}\.(js|css)$/.test(f))) {
      assert.ok(
        headers.includes(`/${name}\n  Cache-Control: public, max-age=31536000, immutable`),
        `_headers long-caches /${name}`
      );
    }
    const sourceHeaders = fs.readFileSync(path.join(ROOT, "public", "_headers"), "utf8");
    for (const dir of ["/fonts/*", "/vendor/*"]) {
      assert.match(sourceHeaders, new RegExp(`${dir.replace("*", "\\*")}\\n\\s+Cache-Control: public, max-age=31536000, immutable`), `${dir} is immutable`);
    }
  } finally {
    fs.rmSync(OUT, { recursive: true, force: true });
  }
});
