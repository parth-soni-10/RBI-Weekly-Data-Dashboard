// tests/stale-lines-a11y.test.mjs - stale docs/comments, moved script paths,
// the GSTN tax source label, text size and target size (item 420).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

function cssFiles(dir) {
  const out = [];
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...cssFiles(rel));
    else if (entry.name.endsWith(".css")) out.push(rel);
  }
  return out;
}

function ruleBlocks(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`, "g");
  return [...css.matchAll(re)].map((m) => m[1]);
}

function px(block, prop) {
  const m = block.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([\\d.]+)px`));
  return m ? parseFloat(m[1]) : null;
}

test("README no longer advertises a removed language toggle or stale offline data", () => {
  const readme = read("README.md");
  assert.ok(!readme.includes("हि/EN"), "the removed language toggle is not advertised");
  assert.ok(
    !/last week it fetched still renders when the network is down/i.test(readme),
    "offline data is not described as a stale cached week"
  );
  assert.match(readme, /app shell opens offline/i);
  assert.ok(!readme.includes("no serverless function"), "README does not deny the serverless API");
  assert.match(readme, /public JSON API at `\/data\/\*\.json` serves the same figures/);
});

test("CLAUDE describes the split frontend and the current offline service worker", () => {
  const claude = read("CLAUDE.md");
  assert.ok(!claude.includes("all markup, CSS, and JS inline in one file"));
  assert.ok(!claude.includes("single-file frontend"));
  assert.ok(!claude.includes("zero build step"));
  assert.ok(!claude.includes("24h-tolerant data-cache fallback"));
  assert.ok(!claude.includes("GSAP number tween"));
  assert.ok(!claude.includes("always return 200"));
  assert.match(claude, /public\/app\.js/);
  assert.match(claude, /Response\.error\(\)/);
  assert.match(claude, /scripts\/build\/make-icons\.js/);
  assert.ok(!claude.includes("Google Fonts"), "CLAUDE no longer says fonts load from Google Fonts");
  assert.ok(!claude.includes("past 26h"), "CLAUDE names the 45m stale window, not 26h");
  assert.match(claude, /self-hosted under \/fonts\//);
  assert.match(claude, /real page stylesheets/);
});

test("API docs describe crude-bpd errors and the GSTN tax source honestly", () => {
  for (const rel of ["public/llms.txt", "functions/_agent-docs.js"]) {
    const text = read(rel);
    assert.ok(!text.includes("failed quote is `null`, and the response is still 200"), rel);
    assert.ok(!text.includes("a failed price is `null` rather than an error"), rel);
    assert.ok(!text.includes("stopped at its last published month"), rel);
    assert.match(text, /GSTN/, rel);
    assert.match(text, /502 error/, rel);
  }
});

test("index comments name the moved script paths and the skip link targets main", () => {
  const html = read("public/index.html");
  for (const old of ["scripts/inject-snapshot.js", "scripts/snapshot-macro.js", "scripts/make-icons.js"]) {
    assert.ok(!html.includes(old), `no stale path ${old}`);
  }
  for (const moved of [
    "scripts/build/inject-snapshot.js",
    "scripts/snapshot/snapshot-macro.js",
    "scripts/build/make-icons.js",
  ]) {
    assert.ok(html.includes(moved), moved);
  }
  assert.match(html, /<a class="skip-link" href="#main">Skip to content<\/a>/);
  assert.match(html, /<main id="main">/);
});

test("snapshot tax source label names GSTN and refresh notes the eight-day guard", () => {
  const script = read("scripts/snapshot/snapshot-macro.js");
  const doc = JSON.parse(read("public/macro-snapshot.json"));
  assert.equal(doc.sources.tax.label, "GST receipts (GSTN monthly statistics)");
  assert.ok(!script.includes("CBIC tax receipts (PIB)"));
  assert.match(script, /label: "GST receipts \(GSTN monthly statistics\)"/);
  const workflow = read(".github/workflows/refresh-data.yml");
  assert.ok(!workflow.includes("past nine days"));
  assert.match(workflow, /past eight days/);
  assert.ok(!read("tests/tax-source.test.mjs").includes("CBIC tax receipts (PIB)"));
});

test("all public CSS text is at least 12px", () => {
  for (const rel of cssFiles("public")) {
    const css = read(rel);
    for (const m of css.matchAll(/font-size\s*:\s*([\d.]+)(px|rem)/g)) {
      const size = m[2] === "px" ? parseFloat(m[1]) : parseFloat(m[1]) * 16;
      assert.ok(size >= 12, `${rel}: ${m[0]} is below 12px`);
    }
  }
});

test("interactive controls in public CSS meet the 44px target", () => {
  const styles = read("public/styles.css");
  const pages = read("public/pages.css");
  const cases = [
    [styles, "public/styles.css", ".theme-toggle", true],
    [styles, "public/styles.css", ".nav-toggle", true],
    [styles, "public/styles.css", ".btn", false],
    [styles, "public/styles.css", ".dl", false],
    [styles, "public/styles.css", ".tab", false],
    [styles, "public/styles.css", ".nav-link", false],
    [styles, "public/styles.css", ".cmp-select", false],
    [styles, "public/styles.css", ".src-link.last-week", false],
    [styles, "public/styles.css", ".new-week-badge", false],
    [styles, "public/styles.css", ".glide-select .glide-select__trigger", false],
    [styles, "public/styles.css", '.range-row input[type="date"]', false],
    [pages, "public/pages.css", ".doc-nav a", false],
    [pages, "public/pages.css", ".doc-back", false],
  ];
  for (const [css, rel, selector, square] of cases) {
    const blocks = ruleBlocks(css, selector);
    assert.ok(blocks.length > 0, `${rel} has ${selector}`);
    let sawWidth = false;
    for (const block of blocks) {
      const height = px(block, "height");
      if (height !== null) assert.ok(height >= 44, `${rel} ${selector} height ${height}px`);
      const width = px(block, "width");
      if (width !== null) {
        sawWidth = true;
        assert.ok(width >= 44, `${rel} ${selector} width ${width}px`);
      }
    }
    if (square) assert.ok(sawWidth, `${rel} ${selector} declares a width`);
  }
  const toastClose = ruleBlocks(styles, ".new-week-toast .toast-x")[0];
  assert.match(toastClose, /min-width:\s*44px/);
  assert.match(toastClose, /min-height:\s*44px/);
});
