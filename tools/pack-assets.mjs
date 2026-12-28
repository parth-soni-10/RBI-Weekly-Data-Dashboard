#!/usr/bin/env node
/**
 * pack-assets.mjs - ship small files from readable sources.
 *
 * Three jobs, all of them on the staged upload directory (`.pages-dist`) and
 * never on `public/`, so `public/app.js` and `public/*.css` keep their comments
 * and their line breaks and this file is the only thing that has to stay honest
 * about the shipped output.
 *
 *   minify  every top-level script in the upload and the stylesheets, with
 *           esbuild - the build's own dependency, and it does both languages,
 *           so there is no second minifier to keep in step. The scripts are
 *           found rather than listed, so a file added to boot.js is packed
 *           without anyone remembering to add it here. `vendor/` is left alone:
 *           those two libraries are already minified upstream. No source map is
 *           written: a map the browser fetches on the first paint is a request
 *           and a parse for a reader who is not debugging.
 *
 *   bundle  the home page's two stylesheets into one `site.css`. Both were
 *           render-blocking, and the home page's first paint waited for two
 *           round trips over the same connection to read 15 KB of CSS. The
 *           concatenation order is the link order, so the cascade is untouched.
 *
 *   version content-hash the shipped CSS, JS, fonts and vendor files, rewrite
 *           every reference to them (HTML, boot.js, sw.js, dynamic loaders, CSS
 *           font URLs), and add exact long-cache rules to the staged `_headers`.
 *           HTML gets its comments removed and its JSON-LD compacted; it stays
 *           no-cache because it carries the weekly figures and the hashed names.
 *           The source tree keeps its readable names.
 *
 *   node tools/pack-assets.mjs               # .pages-dist
 *   node tools/pack-assets.mjs --dir <dir>
 */
import { buildSync } from "esbuild";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { basename, dirname, extname, join, resolve } from "node:path";

/** Every stylesheet the pages load, plus whatever scripts the upload holds. */
const CSS_TARGETS = ["styles.css", "dashboard.css", "pages.css", "404.css"];

export function targets(dir) {
  const scripts = readdirSync(dir)
    .filter((name) => name.endsWith(".js"))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => [name, "js"]);
  return [...scripts, ...CSS_TARGETS.filter((name) => existsSync(join(dir, name))).map((name) => [name, "css"])];
}

/** The home page's blocking stylesheets, in cascade order. */
const HOME_CSS = ["dashboard.css", "styles.css"];
const HOME_BUNDLE = "site.css";

/** Minify one string. Exported so a test can hold it to its promises. */
export function minifyText(code, loader) {
  const result = buildSync({
    stdin: { contents: code, loader, sourcefile: `inline.${loader}` },
    write: false,
    bundle: false,
    minify: true,
    // The pages are UTF-8 and the text is full of ? and �: escaping them would
    // make the file bigger, not smaller.
    charset: "utf8",
    legalComments: "none",
    sourcemap: false,
    target: "es2020",
  });
  return result.outputFiles[0].text;
}

/**
 * Swap the home page's two stylesheet links for the one bundle. Exported so a
 * test can check the cascade order survives.
 */
export function bundleHomeStylesheets(html, bundleName = HOME_BUNDLE) {
  const links = new RegExp(
    HOME_CSS.map((name) => `\\s*<link\\s+rel="stylesheet"\\s+href="${name.replace(".", "\\.")}">`).join("") + "\\s*",
    "i"
  );
  if (!links.test(html)) return null;
  return html.replace(links, `\n<link rel="stylesheet" href="${bundleName}">\n`);
}

/** Short content hash used in versioned asset filenames. */
export function contentHash(bytes) {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 10);
}

/** `app.js` + hash -> `app.<hash>.js`, keeping every earlier extension. */
export function versionedName(name, hash) {
  const ext = extname(name);
  return `${name.slice(0, -ext.length)}.${hash}${ext}`;
}

/** Replace quoted asset filenames in minified JS with their versioned names. */
export function rewriteJsAssetStrings(text, map) {
  return text.replace(/(["'])((?:\.\/)?[A-Za-z0-9_./-]+\.(?:js|css|woff2))\1/g, (match, quote, value) => {
    const next = map[value];
    return next ? `${quote}${next}${quote}` : match;
  });
}

/**
 * Trim an HTML document's inline overhead and point its asset URLs at the
 * versioned filenames. Comments are dropped, JSON-LD is compacted, and
 * href/src attributes are remapped while preserving `/`, `./` or relative
 * prefixes.
 */
export function optimiseHtml(html, map = {}) {
  let out = html.replace(/<!--[\s\S]*?-->/g, " ");
  out = out.replace(
    /(<script[^>]*type=["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)/gi,
    (match, open, body, close) => {
      try {
        return `${open}${JSON.stringify(JSON.parse(body))}${close}`;
      } catch {
        return match;
      }
    }
  );
  out = out.replace(/\b(href|src)="([^"]+)"/g, (match, attr, url) => {
    const parts = url.match(/^(\.?\/)?([^?#]+)([?#].*)?$/);
    if (!parts) return match;
    const mapped = map[parts[2]];
    if (!mapped) return match;
    return `${attr}="${parts[1] || ""}${mapped}${parts[3] || ""}"`;
  });
  return out;
}

/** Files the build gives a content-hashed name. */
function versionableFiles(dir) {
  const root = readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isFile())
    .sort((a, b) => a.localeCompare(b));
  const files = [];
  for (const name of root) {
    if (name.endsWith(".js") && name !== "sw.js") files.push(name);
    else if (CSS_TARGETS.includes(name) || name === HOME_BUNDLE) files.push(name);
  }
  if (existsSync(join(dir, "vendor"))) {
    for (const name of readdirSync(join(dir, "vendor")).sort()) {
      if (name.endsWith(".js")) files.push(`vendor/${name}`);
    }
  }
  if (existsSync(join(dir, "fonts"))) {
    for (const name of readdirSync(join(dir, "fonts")).sort()) {
      if (name.endsWith(".woff2")) files.push(`fonts/${name}`);
    }
  }
  return files;
}

function htmlFiles(dir, prefix = "") {
  const out = [];
  for (const item of readdirSync(prefix ? join(dir, prefix) : dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) out.push(...htmlFiles(dir, rel));
    else if (item.name.endsWith(".html")) out.push(rel);
  }
  return out;
}

/**
 * Rename every shippable asset to a content-hashed filename, rewrite all of its
 * references, and append exact long-cache rules to the staged `_headers`.
 * Returns the filename map and the root files that got an explicit rule.
 */
export function versionAssets(dir) {
  const files = versionableFiles(dir);
  const map = {};
  const hashed = {};
  const longCache = [];

  for (const rel of files) {
    const full = join(dir, rel);
    const bytes = readFileSync(full);
    const newBase = versionedName(basename(rel), contentHash(bytes));
    const dirPart = dirname(rel);
    const newRel = dirPart === "." ? newBase : `${dirPart}/${newBase}`;
    renameSync(full, join(dir, newRel));
    map[rel] = newRel;
    map[`./${rel}`] = `./${newRel}`;
    hashed[rel] = newRel;
    if (!rel.includes("/")) longCache.push(`/${newRel}`);
  }

  // JS: boot's list, the service worker's shell, and the late loaders
  // (app-tabs.js, chart-gate's Chart.js, the 3D view's three.js).
  const shellHash = contentHash(Buffer.from(files.map((rel) => `${rel}:${hashed[rel]}`).join("|")));
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    const full = join(dir, name);
    let text = rewriteJsAssetStrings(readFileSync(full, "utf8"), map);
    if (name === "sw.js") {
      text = text.replace(/(CACHE_VERSION\s*=\s*)(["'])[^"']*\2/, `$1"rbi-dash-${shellHash}"`);
    }
    writeFileSync(full, text);
  }

  // CSS: fonts are relative to the stylesheet, so rewrite their filenames.
  const fontMap = Object.entries(map).filter(([oldRel]) => oldRel.startsWith("fonts/"));
  for (const rel of Object.values(hashed).filter((name) => name.endsWith(".css"))) {
    const full = join(dir, rel);
    let text = readFileSync(full, "utf8");
    for (const [oldRel, newRel] of fontMap) text = text.split(oldRel).join(newRel);
    writeFileSync(full, text);
  }

  // HTML: trim comments and JSON-LD indentation, then point links at the
  // versioned files (including week pages in subdirectories).
  for (const rel of htmlFiles(dir)) {
    const full = join(dir, rel);
    writeFileSync(full, optimiseHtml(readFileSync(full, "utf8"), map));
  }

  // Long cache for hashed root CSS/JS. Fonts and vendor are covered by their
  // existing directory rules, which are immutable once their names are hashed.
  if (longCache.length) {
    const headersPath = join(dir, "_headers");
    let headers = readFileSync(headersPath, "utf8").replace(/\s*$/, "\n");
    headers += "\n# Content-hashed build output: the URL changes whenever the bytes do.\n";
    for (const urlPath of longCache) {
      headers += `${urlPath}\n  Cache-Control: public, max-age=31536000, immutable\n`;
    }
    writeFileSync(headersPath, headers);
  }

  return { map, hashed, longCache, shellHash };
}

/** Pack one staged directory. Called by the staging script and by hand. */
export function packDirectory(dir) {
  if (!existsSync(dir)) {
    console.error(`pack-assets: ${dir} does not exist - stage the upload first`);
    process.exit(1);
  }

  console.log(`pack-assets: ${dir}`);
  let rawSaved = 0;
  let gzSaved = 0;
  for (const [name, loader] of targets(dir)) {
    const file = join(dir, name);
    const before = readFileSync(file);
    const after = minifyText(before.toString("utf8"), loader);
    writeFileSync(file, after);
    const rawBefore = before.length;
    const rawAfter = Buffer.byteLength(after);
    const gzBefore = gzipSync(before).length;
    const gzAfter = gzipSync(after).length;
    rawSaved += rawBefore - rawAfter;
    gzSaved += gzBefore - gzAfter;
    const pct = (100 * (1 - rawAfter / rawBefore)).toFixed(1);
    console.log(
      `  ${name.padEnd(14)} ${rawBefore} -> ${rawAfter} B (-${pct}%), gzip ${gzBefore} -> ${gzAfter} B`
    );
  }
  console.log(`  minified: ${rawSaved} B raw, ${gzSaved} B gzipped`);

  // Now the home page's blocking CSS: one file instead of two.
  const staged = HOME_CSS.map((name) => join(dir, name));
  if (staged.every((file) => existsSync(file))) {
    const css = staged.map((file) => readFileSync(file, "utf8").trim()).join("\n");
    writeFileSync(join(dir, HOME_BUNDLE), css);
    const indexFile = join(dir, "index.html");
    const html = readFileSync(indexFile, "utf8");
    const packed = bundleHomeStylesheets(html, HOME_BUNDLE);
    if (!packed) {
      // The links moved or were renamed: say so instead of shipping two again.
      console.error(`pack-assets: could not find the home page's stylesheet links in ${indexFile}`);
      process.exit(1);
    }
    writeFileSync(indexFile, packed);
    const gz = gzipSync(Buffer.from(css)).length;
    const parts = HOME_CSS.map((name) => `${name} ${gzipSync(readFileSync(join(dir, name))).length}`);
    console.log(`  ${HOME_BUNDLE.padEnd(14)} ${Buffer.byteLength(css)} B, gzip ${gz} B (was ${parts.join(" + ")} B gzip, 2 requests)`);
  } else {
    console.log(`  skip  ${HOME_BUNDLE} (a home stylesheet is not staged)`);
  }

  const versioned = versionAssets(dir);
  console.log(
    `  versioned ${Object.keys(versioned.hashed).length} assets (hash ${versioned.shellHash}), ` +
      `${versioned.longCache.length} explicit long-cache rules in _headers`
  );
}

function main() {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--dir");
  packDirectory(resolve(at >= 0 ? argv[at + 1] : ".pages-dist"));
}

if (process.argv[1] && process.argv[1].endsWith("pack-assets.mjs")) main();
