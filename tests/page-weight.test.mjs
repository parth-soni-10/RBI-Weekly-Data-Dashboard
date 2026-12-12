// tests/page-weight.test.mjs - the bytes the first screen carries.
//
// Item 143 cut the two biggest first-paint costs on `/`: 184 KB of webfonts and
// 220 KB of script, of which 82 KB gzipped was the whole Lucide bundle loaded
// to draw 21 icons. Both cuts are invisible when they regress - the page looks
// the same, only slower - so they are pinned here:
//   • the font set is the four files the page needs, one preloaded, all swap,
//   • the icon subset covers every name the shipped files ask for,
//   • the script and font totals stay under the Lighthouse budgets,
//   • the "Open the dashboard" label keeps a readable colour on its fill.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const size = (p) => fs.statSync(path.join(ROOT, p)).size;
const gz = (p) => zlib.gzipSync(fs.readFileSync(path.join(ROOT, p))).length;

const html = read("public/index.html");
const css = read("public/styles.css");
const pagesCss = read("public/pages.css");
const budgets = JSON.parse(read("lighthouse-budget.json"))[0];

/* ── Fonts ─────────────────────────────────────────────────────────────── */

const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
const webfaces = faces.filter((block) => /url\('fonts\//.test(block));
const fontFiles = webfaces.map((block) => block.match(/url\('fonts\/([^']+)'\)/)[1]);

test("the page ships four font files, and every one of them is declared", () => {
  const onDisk = fs.readdirSync(path.join(ROOT, "public", "fonts")).sort();
  assert.deepEqual(onDisk, [...new Set(fontFiles)].sort(), "no orphan file, no missing file");
  assert.deepEqual(onDisk, [
    "dmmono-400-latin.woff2",
    "dmmono-500-latin.woff2",
    "inter-latin-ext.woff2",
    "inter-latin.woff2",
  ]);
});

test("the latin-ext file is the rupee subset, not the full 85 KB block", () => {
  // U+20B9 is the only character the page uses that falls inside the latin-ext
  // range; the DM Mono latin-ext files never contained it and are gone.
  assert.ok(size("public/fonts/inter-latin-ext.woff2") < 4096, "the ext file is a subset");
  assert.ok(!fs.existsSync(path.join(ROOT, "public/fonts/dmmono-400-latin-ext.woff2")));
  assert.ok(!fs.existsSync(path.join(ROOT, "public/fonts/dmmono-500-latin-ext.woff2")));
  assert.doesNotMatch(css, /dmmono-\d00-latin-ext/, "no @font-face points at a deleted file");
});

test("every face swaps, and only the first-screen face is preloaded", () => {
  for (const block of webfaces) {
    assert.match(block, /font-display:\s*swap/, "a face without swap blocks the text paint");
  }
  const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*>/g)].map((m) => m[0]);
  const fontPreloads = preloads.filter((tag) => /as="font"/.test(tag));
  assert.equal(fontPreloads.length, 1, "at most one font on the critical path");
  assert.match(fontPreloads[0], /href="fonts\/inter-latin\.woff2"/);
  assert.match(fontPreloads[0], /crossorigin/, "a font preload without crossorigin is fetched twice");
  assert.match(fontPreloads[0], /type="font\/woff2"/);
});

test("the font total stays under the Lighthouse font budget", () => {
  const total = fs
    .readdirSync(path.join(ROOT, "public", "fonts"))
    .reduce((sum, name) => sum + size(`public/fonts/${name}`), 0);
  const budget = budgets.resourceSizes.find((item) => item.resourceType === "font").budget * 1024;
  assert.ok(total < budget, `${total} B of fonts is over the ${budget} B budget`);
  assert.ok(total < 90_000, `${total} B is more than the four files need`);
});

/* ── Icons ─────────────────────────────────────────────────────────────── */

const iconsJs = read("public/icons.js");
const subset = JSON.parse(iconsJs.match(/var ICONS = (\{[\s\S]*?\});\n/)[1]);

test("the icon subset is generated, current, and small", () => {
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "make-icons.js"), "--check"], {
    cwd: ROOT,
    stdio: "pipe",
  });
  assert.ok(size("public/icons.js") < 12_000, "the subset stays a few KB");
  assert.ok(!fs.existsSync(path.join(ROOT, "public", "lucide.min.js")), "the full bundle is not served");
  assert.ok(fs.existsSync(path.join(ROOT, "tools", "vendor", "lucide.min.js")), "the build input is kept");
});

test("every icon the shipped files ask for is in the subset", () => {
  const sources = [
    "public/index.html",
    ...fs
      .readdirSync(path.join(ROOT, "public"))
      .filter((n) => n.endsWith(".js"))
      .map((n) => `public/${n}`),
  ];
  const wanted = new Set();
  for (const file of sources) {
    const text = read(file);
    for (const match of text.matchAll(/data-lucide="([a-z0-9-]+)"/g)) wanted.add(match[1]);
    // The theme toggle picks its icon at runtime.
    for (const match of text.matchAll(/'(sun|moon)'\s*:\s*'(sun|moon)'/g)) {
      wanted.add(match[1]);
      wanted.add(match[2]);
    }
  }
  assert.ok(wanted.size > 15, "the scan found the icons the page draws");
  for (const name of wanted) {
    assert.ok(subset[name], `data-lucide="${name}" has no icon in public/icons.js`);
  }
});

test("the page loads the subset, not the bundle", () => {
  assert.match(html, /<script src="icons\.js" defer><\/script>/);
  assert.doesNotMatch(html, /lucide\.min\.js/);
  const sw = read("public/sw.js");
  assert.match(sw, /'\.\/icons\.js'/, "the offline shell precaches the file that exists");
  assert.doesNotMatch(sw, /lucide\.min\.js/);
});

/* ── Script ────────────────────────────────────────────────────────────── */

test("the scripts the page loads stay under the Lighthouse script budget", () => {
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.length > 10, "the scan found the script tags");
  const total = srcs.reduce((sum, src) => sum + gz(`public/${src}`), 0);
  const budget = budgets.resourceSizes.find((item) => item.resourceType === "script").budget * 1024;
  assert.ok(total < budget, `${total} B of script is over the ${budget} B budget`);
  assert.ok(total < 160_000, `${total} B of script is more than the page needs`);
});

test("the chart gate still runs before app.js and nothing loads Chart.js eagerly", () => {
  const gateAt = html.indexOf('<script src="chart-gate.js"');
  const appAt = html.indexOf('<script src="app.js"');
  assert.ok(gateAt > 0 && appAt > gateAt, "chart-gate.js comes first");
  assert.doesNotMatch(html, /<script[^>]*vendor\/chart\.umd\.js/);
});

/* ── The button label ──────────────────────────────────────────────────── */

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex) {
  const [r, g, b] = hex
    .replace("#", "")
    .match(/../g)
    .map((part) => parseInt(part, 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("the doc pages' button label is readable on its fill, in both themes", () => {
  // `.doc-card a` (0,1,1) beat `.doc-back` (0,1,0), so the label took the brand
  // colour on the brand fill. The fix is one class more, declared after it.
  const cardRule = pagesCss.indexOf(".doc-card a {");
  const fixRule = pagesCss.indexOf(".doc-card .doc-back");
  assert.ok(cardRule > 0 && fixRule > cardRule, "the fix comes after the rule it outranks");
  assert.match(pagesCss.slice(fixRule, fixRule + 200), /color:\s*var\(--on-brand\)/);

  const pairs = [...css.matchAll(/--brand:(#[0-9a-f]{6});[^\n]*--on-brand:(#[0-9a-f]{6});/gi)];
  assert.equal(pairs.length, 2, "one pair per theme");
  for (const [, brand, onBrand] of pairs) {
    const ratio = contrast(brand, onBrand);
    assert.ok(ratio >= 4.5, `${brand} on ${onBrand} is ${ratio.toFixed(2)}:1, under 4.5:1`);
  }
});
