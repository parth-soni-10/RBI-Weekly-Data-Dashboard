// tests/linkedin-profile.test.mjs - every LinkedIn link on the site and in the
// builders points at Parth Soni's real profile.
//
// `linkedin.com/in/parth-soni` is a different person (a namesake in Florida).
// The site links Parth in its JSON-LD `sameAs` on /, /about, /contact,
// /privacy, every dated week page and the builder that writes the week pages.
// This walks every tracked text file, finds every LinkedIn profile URL, and
// fails if any of them is not the real profile.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL = "https://www.linkedin.com/in/parth-soni-1a6025191";
const SKIP_DIRS = new Set([".git", "node_modules", ".pages-dist", "screens", "tools"]);
const TEXT_EXT = new Set([".html", ".js", ".mjs", ".json", ".css", ".xml", ".txt", ".md", ".webmanifest", ".yml", ".yaml", ".toml", ""]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".github" && entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, out);
    } else if (TEXT_EXT.has(path.extname(entry.name)) && entry.name !== "package-lock.json") {
      out.push(full);
    }
  }
  return out;
}

/** Every LinkedIn profile URL in a string: `linkedin.com/in/<slug>`. */
function linkedinProfiles(text) {
  return [...text.matchAll(/https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com\/in\/[A-Za-z0-9_.-]*/gi)].map((m) => m[0].replace(/\/$/, ""));
}

test("no file links a LinkedIn profile other than Parth Soni's", () => {
  const bad = [];
  for (const file of walk(ROOT)) {
    const text = fs.readFileSync(file, "utf8");
    for (const url of linkedinProfiles(text)) {
      if (url !== REAL) bad.push(`${path.relative(ROOT, file)}: ${url}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("the live pages and the week-page builder carry the real LinkedIn profile", () => {
  const pages = [
    "public/index.html",
    "public/about.html",
    "public/contact.html",
    "public/privacy.html",
    "scripts/lib/week-pages.js",
  ];
  const dated = path.join(ROOT, "public", "forex-reserves");
  for (const name of fs.readdirSync(dated).filter((n) => n.endsWith(".html"))) {
    pages.push(path.join("public", "forex-reserves", name));
  }
  for (const rel of pages) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(linkedinProfiles(text).includes(REAL), `${rel} should link ${REAL}`);
  }
});
