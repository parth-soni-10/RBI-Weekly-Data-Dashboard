#!/usr/bin/env node
/**
 * Stage the directory a `wrangler pages deploy` should upload.
 *
 *   node tools/deploy-pages.mjs --assets <dir> --out <dir>
 *
 * This is also the Cloudflare Pages build command, so the pack step lives here
 * and not in a second command the project does not run: every staged upload is
 * minified (tools/pack-assets.mjs), whether a person ran `npm run build` or the
 * platform ran this file. `--no-pack` stages the files untouched.
 *
 * Why this exists. Cloudflare Pages uploads whatever directory it is handed and
 * serves it, and - unlike the Workers static-assets layer - it reads no ignore
 * file. Measured, not assumed: a probe deployment whose `.assetsignore` listed
 * `secret.txt` still answered 200 for `/secret.txt`, `.assetsignore` itself
 * included. So the repository's own `.assetsignore` is applied here, before the
 * upload, which makes what reaches the host exactly what the repository says is
 * published.
 *
 * The function half of the site is deliberately not part of this: it lives in
 * `functions/`, which Pages compiles from the repository (`functions/[[path]].js`
 * is the catch-all route). An upload needs no `_worker.js` and no bundle step -
 * that file was how a Workers module reached a Pages deployment, and there is no
 * Worker here any more.
 *
 * `_headers` / `_redirects` / `_routes.json` are always kept: the platform
 * consumes those as directives, it does not serve them as files. A `404.html` is
 * generated when the assets have none, because without one Pages answers 200
 * with index.html for every unmatched path - which makes an unknown path
 * indistinguishable from a real page.
 */
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sitemapDates from "../scripts/lib/sitemap-dates.js";
import { packDirectory } from "./pack-assets.mjs";

const flags = { assets: null, out: null, pack: true };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === "--no-pack") {
    flags.pack = false;
    continue;
  }
  const key = argv[i].replace(/^--/, "");
  if (!(key in flags)) {
    console.error(`deploy-pages: unknown option ${argv[i]}`);
    process.exit(2);
  }
  flags[key] = argv[i + 1];
  i += 1;
}
if (!flags.assets || !flags.out) {
  console.error("usage: node tools/deploy-pages.mjs --assets <dir> --out <dir>");
  process.exit(2);
}

const assets = resolve(flags.assets);
const out = resolve(flags.out);

// The sitemap's dates for /about, /contact and /privacy come from each page's
// own last commit, never from a typed date (scripts/lib/sitemap-dates.js). Applying
// them here, in the build command itself, is what stops the deployed sitemap
// from drifting: a page's date is true because the repository says so, not
// because someone remembered to edit it. A shallow build clone has no history
// to read (git would report the deploy's own commit for every file), so the
// committed dates are kept - this never invents a change.
const sitemapPath = join(assets, "sitemap.xml");
if (existsSync(sitemapPath)) {
  try {
    const { resolved, changes } = sitemapDates.applyDocPageDatesToFile({ sitemapPath });
    const moved = changes.filter((change) => change.written);
    const kept = resolved.every((page) => page.source === "previous");
    // The home page's date is the Dublin calendar day of the shipped snapshot's
    // data_updated_at (its last commit when that stamp is unusable), so one
    // site never gets two date shapes and no <lastmod> is ever empty.
    let dataUpdatedAt = null;
    try {
      dataUpdatedAt = JSON.parse(readFileSync(join(assets, "rbi-data.json"), "utf8")).data_updated_at || null;
    } catch {
      dataUpdatedAt = null;
    }
    const xml = readFileSync(sitemapPath, "utf8");
    const home = sitemapDates.resolveHomeDate({ dataUpdatedAt, previous: sitemapDates.sitemapHomeDate(xml) });
    const applied = sitemapDates.applyHomeDate(xml, home.date);
    if (applied.xml !== xml) writeFileSync(sitemapPath, applied.xml);
    console.log(
      `sitemap-dates: ${[home, ...resolved].map((page) => `${page.path} ${page.date || "(none)"}`).join(", ")}` +
        (kept ? " (no git history here - committed dates kept)" : moved.length || applied.change.written ? ` (${moved.length + (applied.change.written ? 1 : 0)} updated)` : "")
    );
  } catch (error) {
    console.warn(`sitemap-dates: skipped (${error.message})`);
  }
}

// Directives the platform reads from the upload rather than serving as files.
const HONOURED_FILES = new Set(["_headers", "_redirects", "_routes.json"]);
// Never uploaded, whatever a repository's rules say: version control, caches,
// the staging directories themselves, and the two things that must never be
// published - the Workers-only ignore file, and local secret files.
const ALWAYS_SKIP = new Set([
  ".git", "node_modules", ".freebuff", ".wrangler", ".kilo", ".pytest_cache", "__pycache__",
  ".assetsignore", ".gitignore", ".gitattributes", ".gitmodules",
  ".netlifyignore", ".dev.vars", ".env", ".env.local", ".pages-dist",
]);

/** `.assetsignore` rules, reduced to what these repositories use. */
function matcher(patterns) {
  const rules = patterns
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter(Boolean)
    .map((pattern) => {
      const dir = pattern.endsWith("/");
      const bare = pattern.replace(/\/$/, "");
      const glob = bare.includes("*")
        ? new RegExp(
            "^" +
              bare
                .replace(/[.+^${}()|[\]\\]/g, "\\$&")
                .replace(/\*\*/g, ".*")
                .replace(/\*/g, "[^/]*") +
              "$"
          )
        : null;
      return { dir, bare, glob };
    });
  return (relPath, name, isDir) => {
    for (const rule of rules) {
      const hit = rule.glob
        ? rule.glob.test(name) || rule.glob.test(relPath)
        : name === rule.bare ||
          relPath === rule.bare ||
          (rule.dir && relPath.startsWith(rule.bare + "/"));
      if (hit) return true;
    }
    return isDir && ALWAYS_SKIP.has(name);
  };
}

const ignorePath = join(assets, ".assetsignore");
const isIgnored = matcher(
  existsSync(ignorePath) ? (await readFile(ignorePath, "utf8")).split("\n") : []
);

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const copied = [];
const skipped = [];
async function walk(dir, prefix = "") {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    const full = join(dir, item.name);
    if (resolve(full) === out) continue;
    const honoured = HONOURED_FILES.has(item.name) && !item.isDirectory();
    if (!honoured && (ALWAYS_SKIP.has(item.name) || isIgnored(rel, item.name, item.isDirectory()))) {
      skipped.push(rel + (item.isDirectory() ? "/" : ""));
      continue;
    }
    if (item.isDirectory()) {
      await mkdir(join(out, rel), { recursive: true });
      await walk(full, rel);
    } else {
      await cp(full, join(out, rel));
      copied.push(rel);
    }
  }
}
await walk(assets);

if (!existsSync(join(out, "404.html"))) {
  await writeFile(
    join(out, "404.html"),
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Not found</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#e9e9ea;font:16px/1.6 system-ui,sans-serif}main{text-align:center;padding:2rem}a{color:inherit}</style>
</head>
<body><main><h1>404</h1><p>Nothing here.</p><p><a href="/">Back to the site</a></p></main></body>
</html>
`,
    "utf8"
  );
  copied.push("404.html (generated)");
}

if (flags.pack) packDirectory(out);

const indexPresent = existsSync(join(out, "index.html"));
console.log(`deploy-pages: ${assets} -> ${out}`);
console.log(`  uploaded ${copied.length} file(s)${indexPresent ? "" : "  ⚠ no index.html"}`);
for (const s of skipped) console.log(`  left out  ${s}`);
process.exit(indexPresent ? 0 : 1);
