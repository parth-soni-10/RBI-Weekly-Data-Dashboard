#!/usr/bin/env node
/**
 * pack-assets.mjs - ship small files from readable sources.
 *
 * Two jobs, both of them on the staged upload directory (`.pages-dist`) and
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
 *   node tools/pack-assets.mjs               # .pages-dist
 *   node tools/pack-assets.mjs --dir <dir>
 */
import { buildSync } from "esbuild";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, resolve } from "node:path";

/** Every stylesheet the pages load, plus whatever scripts the upload holds. */
const CSS_TARGETS = ["styles.css", "dashboard.css", "pages.css"];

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
    // The pages are UTF-8 and the text is full of ₹ and ✓: escaping them would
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
}

function main() {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--dir");
  packDirectory(resolve(at >= 0 ? argv[at + 1] : ".pages-dist"));
}

if (process.argv[1] && process.argv[1].endsWith("pack-assets.mjs")) main();
