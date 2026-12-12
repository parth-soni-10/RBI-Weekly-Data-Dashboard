#!/usr/bin/env node
/**
 * minify-assets.mjs - shrink the shipped JavaScript and CSS; the sources stay
 * readable.
 *
 * This runs on the staged upload directory (`.pages-dist`), never on `public/`,
 * so `public/app.js` and `public/*.css` keep their comments and their line
 * breaks and this file is the only thing that has to stay honest about the
 * minified output. esbuild does both languages, and it is the build's own
 * dependency: no separate CSS minifier and no second tool to keep in step.
 *
 *   node tools/minify-assets.mjs               # .pages-dist
 *   node tools/minify-assets.mjs --dir <dir>
 *
 * No source map is written. A map the browser fetches on the first paint is a
 * request and a parse for a reader who is not debugging, and nothing here needs
 * one: the readable file is one directory away.
 */
import { buildSync } from "esbuild";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, resolve } from "node:path";

/** The files that head up a first paint: the dashboard's JS and every stylesheet. */
const TARGETS = [
  ["app.js", "js"],
  ["styles.css", "css"],
  ["dashboard.css", "css"],
  ["pages.css", "css"],
];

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

function main() {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--dir");
  const dir = resolve(at >= 0 ? argv[at + 1] : ".pages-dist");
  if (!existsSync(dir)) {
    console.error(`minify-assets: ${dir} does not exist - stage the upload first`);
    process.exit(1);
  }

  console.log(`minify-assets: ${dir}`);
  let rawSaved = 0;
  let gzSaved = 0;
  for (const [name, loader] of TARGETS) {
    const file = join(dir, name);
    if (!existsSync(file)) {
      console.log(`  skip  ${name} (not staged)`);
      continue;
    }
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
  console.log(`  total saved: ${rawSaved} B raw, ${gzSaved} B gzipped`);
}

if (process.argv[1] && process.argv[1].endsWith("minify-assets.mjs")) main();
