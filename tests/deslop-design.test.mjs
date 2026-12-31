// tests/deslop-design.test.mjs - the de-slop design pass.
//
// The five rules this pins: no eyebrow text above headings, 4px between a
// title and its subtitle, more space between sections, selected states that do
// not reuse the primary button fill, and one clear labelled header action.
// It also pins the changes that cut weight and noise: unused nav icons are out
// of the subset, and long chart and table notes sit behind a disclosure.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const html = read("public/index.html");
const styles = read("public/styles.css");
const pagesCss = read("public/pages.css");
const app = read("public/app.js");
const weekChanges = read("public/week-changes.js");
const weekPages = read("scripts/lib/week-pages.js");
const iconList = read("scripts/build/make-icons.js");

test("no eyebrow text sits above a heading", () => {
  for (const page of ["public/about.html", "public/contact.html", "public/privacy.html", "public/this-week.html"]) {
    assert.doesNotMatch(read(page), /doc-eyebrow/, `${page} has no eyebrow`);
  }
  assert.doesNotMatch(weekPages, /doc-eyebrow/, "generated week pages have no eyebrow");
  assert.doesNotMatch(pagesCss, /\.doc-eyebrow/, "the eyebrow rule is gone");
  assert.doesNotMatch(weekChanges, /panel-label|trend-say/, "the trend card has no eyebrow or repeated subtitle");
  assert.doesNotMatch(html, /<div class="panel-label">RBI dollars over the last/);
  assert.doesNotMatch(html, /class="trend-say"/);
});

test("titles and their subtitles sit 4px apart, and sections get more space", () => {
  assert.match(styles, /\.chart-note\{font-size:var\(--type-caption\);color:var\(--ink3\);margin-top:var\(--space-1\)\}/);
  assert.match(pagesCss, /\.doc-card h1 \{\s*margin: 0 0 var\(--space-1\);/);
  assert.match(styles, /\.section\{display:none;max-width:var\(--w\);margin:0 auto;padding:var\(--space-8\) clamp\(var\(--space-4\),3vw,var\(--space-8\)\) 4rem\}/);
  assert.match(styles, /\.hero\{margin-bottom:1\.75rem\}/);
  assert.match(styles, /#charts\{[\s\S]*?gap:var\(--space-6\);margin-bottom:1\.75rem;/);
  assert.match(styles, /\.macro-context\{padding:1\.35rem 1\.3rem;margin-bottom:1\.75rem\}/);
  assert.match(styles, /\.chart-card\{padding:var\(--space-5\) 1\.3rem;margin-bottom:1\.75rem/);
});

test("selected states use the quiet selection wash, never the primary button fill", () => {
  assert.match(styles, /--sel-bg:rgba\(233,185,73,\.18\);--sel-fg:#f6cf7e;--sel-line:rgba\(233,185,73,\.38\)/);
  assert.match(styles, /--sel-bg:rgba\(180,112,10,\.13\);--sel-fg:#7a4a04;--sel-line:rgba\(154,94,6,\.35\)/);
  assert.match(styles, /\.tab\.on\{background:var\(--sel-bg\);color:var\(--sel-fg\);font-weight:650\}/);
  assert.match(styles, /\.nav-link\.active\{background:var\(--sel-bg\);color:var\(--sel-fg\);font-weight:650\}/);
  assert.doesNotMatch(styles, /\.tab\.on\{background:var\(--active-bg\)/);
  assert.doesNotMatch(styles, /\.nav-link\.active\{background:var\(--active-bg\)/);
  assert.match(styles, /\.tab-row\[data-rubber-segment\]\{--rs-thumb:var\(--sel-bg\)\}/);
  assert.match(styles, /--gn-fill:var\(--sel-bg\)/);
  assert.match(pagesCss, /\.doc-nav a\[aria-current="page"\] \{\s*background: var\(--sel-bg\);\s*color: var\(--sel-fg\);/);
  assert.match(styles, /\.btn\{[\s\S]*?background:var\(--active-bg\);color:var\(--active-fg\)/, "the primary button keeps the only solid fill");
});

test("the stepper is a neutral control, not a second primary button", () => {
  assert.match(styles, /\.stp-field-row \.stp\{--stp-bg:var\(--surface\);--stp-btn-bg:var\(--surface2\);--stp-btn-ink:var\(--ink\);/);
  assert.doesNotMatch(styles, /\.stp-field-row \.stp\{[^}]*--stp-btn-bg:var\(--active-bg\)/);
  assert.match(styles, /\.stp-field-row \.stp \.stp-btn\{box-shadow:inset 0 0 0 1px var\(--border\)\}/);
});

test("the full nav fits at 1280 and the hamburger takes over below 1180", () => {
  assert.doesNotMatch(styles, /max-width:1440px/, "the old 1440 breakpoint is gone");
  assert.match(styles, /@media\(max-width:1180px\)\{\n  header\{/);
  assert.doesNotMatch(html, /class="nav-link[^"]*"[^>]*><i data-lucide=/, "nav links are text only");
});

test("the More menu names its actions and keeps the Share label after copying", () => {
  assert.match(html, /class="theme-toggle head-more-btn"[^>]*>More<\/summary>/);
  assert.match(html, /id="share-btn"[^>]*><i data-lucide="share-2"><\/i><span>Share<\/span><\/button>/);
  assert.match(html, /id="print-btn"[^>]*><i data-lucide="printer"><\/i><span>Print<\/span><\/button>/);
  assert.match(html, /id="install-btn"[^>]*><i data-lucide="download"><\/i><span>Install<\/span><\/button>/);
  assert.match(app, /b\.innerHTML = '<i data-lucide="check"><\/i><span>Copied<\/span>';/);
  assert.match(app, /b\.innerHTML = '<i data-lucide="share-2"><\/i><span>Share<\/span>';/);
});

test("long chart and table notes sit behind a disclosure, and the visible note is short", () => {
  assert.match(html, /<details class="read-more"><summary>How to read this<\/summary><div class="chart-note">Among economies reporting to the World Bank/);
  assert.match(html, /<summary>Units, dates and the change column<\/summary>/);
  assert.match(html, /<summary>How the comparison works<\/summary>/);
  assert.match(html, /<summary>Units and estimates<\/summary>/);
  assert.match(html, /Composite score, 0–100 · one point per weekly refresh/);
  assert.match(html, /USD billion · weekly · forward book from RBI Bulletin month-end/);
  assert.match(html, /Green = FII equity · amber = FII debt · blue = DII · net, hover for gross buy\/sell · NSDL \+ NSE/);
});

test("the week-changes card states the date pair once, not under every line", () => {
  assert.match(html, /<div class="chg-when" id="chg-when">18 Dec 2026 vs 11 Dec 2026<\/div>/);
  assert.match(styles, /\.chg-when\{display:block;margin-top:var\(--space-1\);font-size:var\(--type-caption\);color:var\(--ink3\);font-family:var\(--mono\);letter-spacing:-\.01em\}/);
  assert.doesNotMatch(weekChanges, /chg-date/);
  assert.match(weekChanges, /function whenText\(model\)/);
  assert.match(app, /const whenNext = WeekChanges\.whenText\(model\);/);
  assert.match(app, /if\(when && when\.textContent !== whenNext\) when\.textContent = whenNext;/);
  assert.match(read("scripts/build/inject-snapshot.js"), /replaceElementText\(output, "chg-when", whenText\(changeModel\)\)/);
});

test("the macro heading is short and the chart pairs sit two per row", () => {
  assert.match(html, /<h3><span>Macroeconomic context<\/span>/);
  assert.doesNotMatch(html, /Macroeconomic context: FII flows/);
  assert.match(styles, /\.chart-pair\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(420px,100%\),1fr\)\);gap:var\(--space-6\);margin:0 0 1\.75rem\}/);
});

test("the 10-point UI check: no coloured left borders, no latest badge, quiet table text", () => {
  assert.doesNotMatch(styles, /border-left\s*:\s*3px solid var\(--brand\)/, "no coloured left border in styles.css");
  assert.doesNotMatch(pagesCss, /border-left\s*:\s*3px solid var\(--brand\)/, "no coloured left border in pages.css");
  assert.doesNotMatch(styles, /box-shadow:inset [23]px 0 0 var\(--brand/, "no coloured left inset on rows or cards");
  for (const cls of [".note-strip", ".chg-card", ".trend-kpi", ".new-week-toast"]) {
    const at = styles.indexOf(cls + "{");
    if (at >= 0) {
      const rule = styles.slice(at, styles.indexOf("}", at) + 1);
      assert.doesNotMatch(rule, /border-left/, `${cls} has no left stripe`);
    }
  }
  // A "latest" chip and two coloured pills on every PM CARES row were labels
  // for normal states, not exceptions.
  assert.doesNotMatch(app, /latest-badge|latestBadge/, "no latest badge is rendered");
  assert.doesNotMatch(styles, /\.latest-badge/, "the latest badge rule is gone");
  assert.doesNotMatch(app, /cal-chip|rel-chip/, "PM CARES cells are plain text");
  assert.doesNotMatch(styles, /\.cal-chip|\.rel-chip/, "the PM CARES chip rules are gone");
  assert.doesNotMatch(html, /class="latest-badge"/);
});

test("the 10-point UI check: table rows open from anywhere on the row", () => {
  assert.match(styles, /tbody tr\.row-link\{position:relative;cursor:pointer\}/);
  assert.match(styles, /tbody tr\.row-link a::after\{content:"";position:absolute;inset:0\}/);
  assert.match(app, /tr\.className='row-link';/, "the weekly table rows carry the stretched link");
  assert.match(app, /closest\('tr\.row-link'\)/, "a row click opens the row's link where the overlay paints under cells");
  const evidence = html.match(/<tr class="row-link">/g) || [];
  assert.equal(evidence.length, 7, "all seven PM CARES evidence rows are row links");
});

test("the 10-point UI check: repeated copy is deleted", () => {
  assert.doesNotMatch(html, /class="chg-note"/, "the change card carries no method note");
  assert.doesNotMatch(styles, /\.chg-note\{/, "the chg-note rule is gone");
  assert.doesNotMatch(html, /id="weekly-summary"/, "the repeated snapshot block is gone");
  assert.doesNotMatch(weekPages, /class="doc-note"/, "generated pages do not repeat the footer disclaimer in a note");
  const thisWeek = read("public/this-week.html");
  assert.doesNotMatch(thisWeek, /class="doc-note"/);
  assert.match(thisWeek, /Independent project\. Not an RBI publication\. No redistribution licence is asserted\./, "the footer states it once");
  assert.doesNotMatch(thisWeek, /Reserves rose by US\$3,454 million from the week before/, "the lede does not repeat the summary sentence");
});

test("the 10-point UI check: doc pages preload the first-screen font so it cannot reflow the text", () => {
  for (const rel of ["public/about.html", "public/contact.html", "public/privacy.html", "public/this-week.html", "public/forex-reserves/2026-12-18.html"]) {
    assert.match(read(rel), /<link rel="preload" href="\/?fonts\/inter-latin\.woff2" as="font" type="font\/woff2" crossorigin>/, `${rel} preloads Inter`);
  }
  assert.match(weekPages, /<link rel="preload" href="\/fonts\/inter-latin\.woff2" as="font" type="font\/woff2" crossorigin>\n<link rel="stylesheet" href="\/styles.css">/, "the generator writes the preload");
});

test("the 10-point UI check: one loading treatment, no nested modals or skeletons", () => {
  assert.doesNotMatch(styles, /skeleton|shimmer/, "no second skeleton style exists");
  assert.doesNotMatch(html, /<dialog|role="dialog"|aria-modal/, "no modal dialog is used");
  assert.doesNotMatch(app, /showModal\(|<dialog/, "no nested modal code");
  for (const rel of ["public/index.html", "public/this-week.html", "public/about.html", "public/contact.html", "public/privacy.html"]) {
    assert.doesNotMatch(read(rel), /<dialog|role="dialog"|aria-modal/, `${rel} has no modal`);
  }
});

test("the icon subset carries only the icons the pages still draw", () => {
  for (const name of ["activity", "hand-heart", "layout-dashboard", "ship", "table-2"]) {
    assert.doesNotMatch(iconList, new RegExp(`"${name}"`), `${name} is no longer used and is out of the subset`);
  }
  const used = new Set();
  for (const file of ["public/index.html", "public/about.html", "public/this-week.html", "public/404.html"]) {
    for (const m of read(file).matchAll(/data-lucide="([a-z0-9-]+)"/g)) used.add(m[1]);
  }
  for (const m of app.matchAll(/data-lucide="([a-z0-9-]+)"/g)) used.add(m[1]);
  assert.ok(used.size >= 10, "the scan still finds the page's icons");
});
