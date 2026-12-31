// tests/design-tokens.test.mjs - raw colour, spacing, radius and font-size
// values stay in the token layer.
//
// The design system lives in public/styles.css (:root, [data-theme="dark"],
// [data-theme="light"], [data-theme]). This guard reads the three token-driven
// stylesheets (styles.css, pages.css, dashboard.css), skips custom-property
// declarations, ignores token plumbing (var() fallbacks and calc/clamp/min/max
// built from tokens), and fails on any colour, spacing, border-radius or
// font-size literal that is not a listed known gap in DESIGN.md.
//
// public/embed/this-week.css and public/404.css are not scanned: both are
// standalone stylesheets whose own :root palettes are literal on purpose (the
// embed loads inside an iframe and cannot inherit the site's variables; the 404
// must render without the app stylesheet). DESIGN.md records them as token
// layers of their own.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["public/styles.css", "public/pages.css", "public/dashboard.css"];

/* Known gaps, listed with file and line in DESIGN.md. Value -> allowed. */
const GAPS = {
  "public/styles.css": {
    "spacing": [
      "-1px",
      ".15rem",
      ".1rem",
      ".2rem",
      ".35rem",
      ".3rem",
      ".42rem",
      ".45rem",
      ".4rem",
      ".55rem",
      ".62rem",
      ".65rem",
      ".6rem",
      ".7rem",
      ".85rem",
      ".8rem",
      ".95rem",
      ".9rem",
      "1.05rem",
      "1.15rem",
      "1.1rem",
      "1.2rem",
      "1.35rem",
      "1.3rem",
      "1.75rem",
      "12px",
      "14px",
      "2.8rem",
      "2px",
      "3.5rem",
      "3px",
      "3rem",
      "4.5px",
      "4px",
      "4rem",
      "5px"
    ],
    "radius": [
      "2px",
      "3px",
      "4px",
      "50%",
      "5px",
      "6px",
      "8px",
      "99px"
    ],
    "colour": [
      "#111",
      "#555",
      "#ccc",
      "#fff",
      "rgba(3,7,18,.45)"
    ],
    "font-size": [
      ".6em",
      "1.45rem",
      "12.5px",
      "13.5px",
      "14.5px",
      "15px",
      "17.5px",
      "17px",
      "18px",
      "21px"
    ]
  },
  "public/pages.css": {
    "spacing": [
      "0.06em",
      "0.22rem",
      "0.2rem",
      "0.32em",
      "0.35rem",
      "0.3rem",
      "0.42rem",
      "0.45rem",
      "0.4rem",
      "0.55rem",
      "0.65rem",
      "0.6rem",
      "0.7rem",
      "0.85rem",
      "0.8rem",
      "0.95rem",
      "0.9rem",
      "1.15rem",
      "1.1rem",
      "1.2rem",
      "1.35rem",
      "1.3rem",
      "2.2rem",
      "2.6rem",
      "3.2rem",
      "3px",
      "3rem"
    ],
    "font-size": [
      "0.76rem",
      "0.78rem",
      "0.82em",
      "0.82rem",
      "0.84rem",
      "0.85rem",
      "0.88rem",
      "0.92rem",
      "0.9rem",
      "1.02rem",
      "1.55rem",
      "12.5px",
      "14.5px",
      "1rem",
      "2rem"
    ],
    "radius": [
      "3px",
      "4px"
    ]
  },
  "public/dashboard.css": {
    "spacing": [
      "-1px",
      ".4em",
      "0.6rem",
      "0.8rem",
      "10px",
      "12px",
      "18px",
      "1px",
      "2px",
      "3px",
      "4px",
      "5px",
      "6px",
      "8px",
      "9px"
    ],
    "font-size": [
      ".6em",
      "1.12em",
      "12.5px",
      "13.5px",
      "1px",
      "26px",
      "2px"
    ],
    "colour": [
      "rgb(0 0 0 / 0.08)",
      "rgb(0 0 0 / 0.28)",
      "rgba(0, 0, 0, .08)",
      "rgba(0, 0, 0, .45)",
      "rgba(0, 0, 0, 0.12)",
      "rgba(0, 0, 0, 0.22)"
    ],
    "radius": [
      "4px",
      "6px",
      "8px"
    ]
  }
};

const SPACE_PROPS = new Set([
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "gap", "row-gap", "column-gap",
]);
const RADIUS_PROPS = new Set([
  "border-radius", "border-top-left-radius", "border-top-right-radius",
  "border-bottom-left-radius", "border-bottom-right-radius",
]);
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)/g;
const LEN_RE = /-?\d*\.?\d+(?:px|rem|em|%)/g;

function maskComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length));
}

/* Remove name(...) with balanced parentheses. */
function stripFn(s, name) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const m = s.slice(i).match(new RegExp("^\\b" + name + "\\("));
    if (!m) { out += s[i]; i += 1; continue; }
    let j = i + m[0].length;
    let depth = 1;
    while (j < s.length && depth > 0) {
      if (s[j] === "(") depth += 1;
      else if (s[j] === ")") depth -= 1;
      j += 1;
    }
    i = j;
  }
  return out;
}

/* Token plumbing is not a raw value: drop var() (and its fallback), and drop
   calc/clamp/min/max when they are built from tokens. */
function stripTokens(val) {
  let v = stripFn(val, "var");
  for (const fn of ["calc", "clamp", "min", "max"]) {
    let out = "";
    let i = 0;
    while (i < v.length) {
      const m = v.slice(i).match(new RegExp("^\\b" + fn + "\\("));
      if (!m) { out += v[i]; i += 1; continue; }
      let j = i + m[0].length;
      let depth = 1;
      while (j < v.length && depth > 0) {
        if (v[j] === "(") depth += 1;
        else if (v[j] === ")") depth -= 1;
        j += 1;
      }
      const block = v.slice(i, j);
      if (block.includes("var(")) i = j;
      else { out += v[i]; i += 1; }
    }
    v = out;
  }
  return v;
}

function scan() {
  const found = [];
  for (const file of FILES) {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    const masked = maskComments(src);
    const declRe = /([;{]\s*)([a-zA-Z-]+)(\s*:\s*)([^;}]+)/g;
    let m;
    while ((m = declRe.exec(masked))) {
      const prop = m[2].toLowerCase();
      if (prop.startsWith("--")) continue;
      const start = m.index + m[0].length - m[4].length;
      const line = src.slice(0, start).split("\n").length;
      const val = src.slice(start, start + m[4].length);
      const clean = stripTokens(val);
      const add = (cat, value) => found.push({ file, line, prop, cat, value });
      for (const c of clean.match(COLOR_RE) || []) add("colour", c.trim());
      if (prop === "font-size") for (const v of clean.match(LEN_RE) || []) add("font-size", v);
      if (RADIUS_PROPS.has(prop)) {
        for (const v of clean.match(LEN_RE) || []) if (!["0", "0px", "0%"].includes(v)) add("radius", v);
      }
      if (SPACE_PROPS.has(prop)) {
        for (const v of clean.match(LEN_RE) || []) if (!/^-?0+(px|rem|em|%)?$/.test(v)) add("spacing", v);
      }
    }
  }
  return found;
}

test("no new raw colour, spacing, radius or font-size values outside the token layer", () => {
  const bad = scan().filter((f) => !(GAPS[f.file]?.[f.cat] || []).includes(f.value));
  const lines = bad.map((f) => `${f.file}:${f.line} ${f.prop}: ${f.value} (raw ${f.cat})`);
  assert.deepEqual(lines, [], `Use a token, or list the gap in DESIGN.md and GAPS:\n${lines.join("\n")}`);
});

test("the known-gap allowlist is current and matches DESIGN.md", () => {
  const found = scan();
  const seen = new Set(found.map((f) => `${f.file}|${f.cat}|${f.value}`));
  const stale = [];
  for (const [file, cats] of Object.entries(GAPS)) {
    for (const [cat, vals] of Object.entries(cats)) {
      for (const v of vals) if (!seen.has(`${file}|${cat}|${v}`)) stale.push(`${file} ${cat} ${v}`);
    }
  }
  assert.deepEqual(stale, [], "Allowlist entries no longer in the CSS; remove them from GAPS and DESIGN.md");
  const doc = fs.readFileSync(path.join(ROOT, "DESIGN.md"), "utf8");
  const missing = [];
  for (const [file, cats] of Object.entries(GAPS)) {
    for (const [cat, vals] of Object.entries(cats)) {
      for (const v of vals) if (!doc.includes("`" + v + "`")) missing.push(`${file} ${cat} ${v}`);
    }
  }
  assert.deepEqual(missing, [], "Every allowed gap must be listed in DESIGN.md as a known gap");
});

test("icons share one size token and one stroke width", () => {
  const styles = fs.readFileSync(path.join(ROOT, "public/styles.css"), "utf8");
  assert.match(styles, /--icon-size:16px/);
  assert.match(styles, /\.lucide\{width:var\(--icon-size\);height:var\(--icon-size\);stroke-width:2/);
  const ruleRe = /([^{}]*)\{([^{}]*)\}/g;
  let m;
  while ((m = ruleRe.exec(styles))) {
    const sel = m[1].trim();
    const body = m[2];
    if (!/\.lucide\b/.test(sel)) continue;
    for (const dim of ["width", "height"]) {
      const d = body.match(new RegExp(`(?:^|;)\\s*${dim}\\s*:\\s*([^;]+)`));
      if (d) assert.equal(d[1].trim(), "var(--icon-size)", `${sel} ${dim} must use --icon-size`);
    }
    const sw = body.match(/(?:^|;)\s*stroke-width\s*:\s*([^;]+)/);
    if (sw) assert.equal(sw[1].trim(), "2", `${sel} must use the 2px icon stroke`);
  }
  assert.match(styles, /\.src-link svg\{[^}]*width:var\(--icon-size\);height:var\(--icon-size\)[^}]*stroke-width:2/, "the inline external-link icon follows the same set, size and stroke");
});

test("long unbroken names wrap instead of overflowing their card", () => {
  const styles = fs.readFileSync(path.join(ROOT, "public/styles.css"), "utf8");
  assert.match(styles, /body\{overflow-wrap:anywhere\}/);
});
