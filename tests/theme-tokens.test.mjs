// tests/theme-tokens.test.mjs - the theme token layer, its contrast and the
// rule that no component paints a raw colour of its own.
//
//   npm test          (node --test, no dependencies)
//
// 1. Both theme blocks in public/styles.css define the same tokens, and the
//    Carbon-style semantic aliases exist for surface, elevated surface, border,
//    text, secondary text, link, hover, focus, success, warning and error.
// 2. Measured WCAG contrast: normal text tokens clear 4.5:1 on --bg, --surface
//    and --surface2 in both themes; dark chart labels, grid and series clear
//    the 3:1 graphics threshold on the chart surfaces. The light palette is
//    kept at its existing values because the light theme must stay identical.
// 3. Component CSS, chart JS and inline styles carry no hex/rgb/hsl literals;
//    colour literals live only in the :root token blocks.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function block(source, start) {
  const at = source.indexOf(start);
  assert.ok(at >= 0, `${start} is present in styles.css`);
  const open = source.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  assert.fail(`unbalanced braces after ${start}`);
}

function declarations(src) {
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map();
  for (const m of clean.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim());
  return out;
}

const styles = read("public/styles.css");
const dark = declarations(block(styles, ':root[data-theme="dark"]{'));
const light = declarations(block(styles, ':root[data-theme="light"]{'));
const shared = declarations(block(styles, ":root{"));
const aliases = declarations(block(styles, ":root[data-theme]{"));

const SEMANTIC = {
  "--color-surface": "--surface",
  "--color-surface-elevated": "--surface2",
  "--color-border": "--border",
  "--color-border-strong": "--border2",
  "--color-text": "--ink",
  "--color-text-secondary": "--ink2",
  "--color-text-muted": "--ink3",
  "--color-link": "--brand",
  "--color-link-hover": "--brand2",
  "--color-hover": "--row-hover",
  "--color-focus": "--brand",
  "--color-success": "--pos",
  "--color-warning": "--warn-fg",
  "--color-error": "--neg",
};

function parseColor(value, base = null) {
  let v = value.trim();
  if (v.startsWith("#")) {
    let h = v.slice(1);
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a };
  }
  const m = v.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  let a = 1;
  if (m[4]) a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { r: +m[1], g: +m[2], b: +m[3], a };
}

function composite(fg, bg = { r: 255, g: 255, b: 255 }) {
  const a = fg.a;
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

function luminance(c) {
  const f = (x) => {
    const v = x / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

function contrast(fg, bg) {
  const a = composite(fg, bg);
  const [hi, lo] = [luminance(a), luminance(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function tokenColor(theme, name) {
  const raw = theme.get(name);
  assert.ok(raw, `${name} is defined in the theme`);
  const c = parseColor(raw);
  assert.ok(c, `${name} (${raw}) parses as a colour`);
  return c;
}

test("both theme blocks define the same colour tokens and the semantic aliases", () => {
  const darkNames = [...dark.keys()].sort();
  const lightNames = [...light.keys()].sort();
  assert.deepEqual(darkNames, lightNames, "dark and light define the same token names");
  for (const [name, target] of Object.entries(SEMANTIC)) {
    assert.ok(dark.has(target), `${target} is in the dark theme`);
    assert.ok(light.has(target), `${target} is in the light theme`);
    assert.equal(aliases.get(name), `var(${target})`, `${name} aliases ${target}`);
  }
  for (const name of ["--link", "--focus", "--hover", "--success", "--warning", "--error"]) {
    assert.ok(!name.startsWith("--color-"), "the semantic set is the --color-* table");
  }
});

test("normal text tokens clear WCAG AA 4.5:1 on every main surface in both themes", () => {
  const textTokens = ["--ink", "--ink2", "--ink3", "--brand", "--brand2", "--pos", "--neg", "--warn-fg", "--info-fg"];
  const surfaces = ["--bg", "--surface", "--surface2"];
  const problems = [];
  for (const [themeName, theme] of [["dark", dark], ["light", light]]) {
    for (const surfaceName of surfaces) {
      const bg = tokenColor(theme, surfaceName);
      for (const textName of textTokens) {
        const ratio = contrast(tokenColor(theme, textName), bg);
        if (ratio < 4.5) problems.push(`${themeName} ${textName} on ${surfaceName}: ${ratio.toFixed(2)}:1`);
      }
    }
    // Solid action/button and verdict chips carry their own foreground.
    for (const pair of [["--on-brand", "--brand"], ["--active-fg", "--active-bg"], ["--chip-pos-fg", "--chip-pos-bg"], ["--chip-neg-fg", "--chip-neg-bg"]]) {
      const ratio = contrast(tokenColor(theme, pair[0]), tokenColor(theme, pair[1]));
      if (ratio < 4.5) problems.push(`${themeName} ${pair[0]} on ${pair[1]}: ${ratio.toFixed(2)}:1`);
    }
    // The tooltip paints its text on an almost-opaque dark/light paper.
    const paper = composite(tokenColor(theme, "--tt-bg"), tokenColor(theme, "--surface"));
    for (const t of ["--tt-t", "--tt-b"]) {
      const ratio = contrast(tokenColor(theme, t), paper);
      if (ratio < 4.5) problems.push(`${themeName} ${t} on --tt-bg: ${ratio.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(problems, [], `contrast under 4.5:1:\n${problems.join("\n")}`);
});

test("dark chart labels, grid and series clear their contrast thresholds", () => {
  const surfaces = ["--surface", "--surface2"];
  const labels = ["--chart-tick", "--chart-legend"];
  const series = [
    "--chart-gold", "--chart-blue", "--chart-violet", "--chart-teal", "--chart-amber", "--chart-neutral",
    "--chart-peer-ind", "--chart-peer-bra", "--chart-peer-chn", "--chart-peer-rus",
    "--chart-fng-extreme-fear", "--chart-fng-fear", "--chart-fng-neutral", "--chart-fng-greed", "--chart-fng-extreme-greed",
  ];
  const problems = [];
  for (const surfaceName of surfaces) {
    const bg = tokenColor(dark, surfaceName);
    for (const name of labels) {
      const ratio = contrast(tokenColor(dark, name), bg);
      if (ratio < 4.5) problems.push(`dark ${name} on ${surfaceName}: ${ratio.toFixed(2)}:1 (needs 4.5)`);
    }
    for (const name of [...series, "--chart-grid", "--brand"]) {
      const ratio = contrast(tokenColor(dark, name), bg);
      if (ratio < 3) problems.push(`dark ${name} on ${surfaceName}: ${ratio.toFixed(2)}:1 (needs 3)`);
    }
    // Light labels keep their existing values and still clear 4.5:1.
    const lightBg = tokenColor(light, surfaceName === "--surface2" ? "--surface" : surfaceName);
    for (const name of labels) {
      const ratio = contrast(tokenColor(light, name), lightBg);
      if (ratio < 4.5) problems.push(`light ${name} on ${surfaceName}: ${ratio.toFixed(2)}:1 (needs 4.5)`);
    }
  }
  assert.deepEqual(problems, [], `chart contrast problems:\n${problems.join("\n")}`);
});

/* Raw colour literals must live only in :root token blocks. */
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)/g;

function rawCssColours(file) {
  const src = read(file);
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length));
  const bad = [];
  for (const rule of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = rule[1].trim().replace(/\s+/g, " ");
    const isTokenRoot = /:root\b/.test(sel);
    const body = rule[2];
    for (const decl of body.split(";")) {
      const at = decl.indexOf(":");
      if (at < 0) continue;
      const prop = decl.slice(0, at).trim();
      const val = decl.slice(at + 1).trim();
      if (prop.startsWith("--") && isTokenRoot) continue;
      if (COLOR_RE.test(val)) {
        const line = clean.slice(0, rule.index + rule[0].indexOf(decl)).split("\n").length;
        bad.push(`${file}:${line} ${sel} { ${prop}: ${val} }`);
      }
      COLOR_RE.lastIndex = 0;
    }
  }
  return bad;
}

test("no raw hex, rgb or hsl colour is left in component CSS", () => {
  const files = [
    "public/styles.css", "public/dashboard.css", "public/pages.css",
    "public/embed/this-week.css", "public/404.css",
  ];
  const bad = files.flatMap(rawCssColours);
  assert.deepEqual(bad, [], `raw colours outside :root token blocks:\n${bad.join("\n")}`);
});

test("no raw colour literal is left in chart code or inline HTML styles", () => {
  const bad = [];
  const jsColor = /(['"])(#[0-9a-fA-F]{3,8}|(?:rgb|hsl)a?\(\s*[\d.,\s%/]+\))\1/g;
  for (const file of ["public/app.js", "public/app-tabs.js", "public/analytics-chart.js"]) {
    const src = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const m of src.matchAll(jsColor)) {
      const line = src.slice(0, m.index).split("\n").length;
      bad.push(`${file}:${line} ${m[0]}`);
    }
  }
  for (const file of ["public/index.html", "public/about.html", "public/contact.html", "public/privacy.html", "public/this-week.html", "public/404.html"]) {
    const html = read(file);
    for (const m of html.matchAll(/style="([^"]*)"/g)) {
      if (COLOR_RE.test(m[1])) bad.push(`${file} inline style: ${m[1]}`);
      COLOR_RE.lastIndex = 0;
    }
  }
  assert.deepEqual(bad, [], `raw colours outside the token layer:\n${bad.join("\n")}`);
});

test("print paper stays fixed in both themes through the print tokens", () => {
  assert.equal(shared.get("--print-bg"), "#fff");
  assert.equal(shared.get("--print-fg"), "#111");
  assert.equal(shared.get("--print-muted"), "#555");
  assert.equal(shared.get("--print-line"), "#ccc");
  assert.match(styles, /@media print\{[\s\S]*background:var\(--print-bg\);color:var\(--print-fg\)/);
});
