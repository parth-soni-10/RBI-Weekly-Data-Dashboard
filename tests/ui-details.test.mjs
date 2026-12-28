import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const PUBLIC = new URL("../public/", import.meta.url);
const read = (name) => readFile(new URL(name, PUBLIC), "utf8");

test("export and more menus grow from their button corner in 160 ms", async () => {
  const css = await read("styles.css");
  assert.match(css, /\.xmenu\[open\] \.xmenu-panel,\.head-more\[open\] \.head-more-panel\{[^}]*transform-origin:\s*top right;[^}]*animation:\s*menuGrow \.16s/);
  assert.match(css, /@keyframes menuGrow\{[^}]*scale\(\.96\)/);
});

test("GlideSelect grows its menu from the side and edge it opens on", async () => {
  const js = await read("glide-select.js");
  assert.match(js, /style\.setProperty\('--gs-origin',\s*\(side === 'top' \? 'bottom' : 'top'\) \+ ' ' \+ \(align === 'right' \? 'right' : 'left'\)\)/);
});

test("the theme and share icons blur-swap in 180 ms", async () => {
  const css = await read("styles.css");
  assert.match(css, /#theme-toggle \.lucide,#share-btn \.lucide\{animation:iconSwap \.18s/);
  assert.match(css, /@keyframes iconSwap\{[^}]*filter:blur\(3px\)/);
});

test("the share checkmark draws in 220 ms", async () => {
  const css = await read("styles.css");
  assert.match(css, /#share-btn \.lucide-check path\{[^}]*stroke-dasharray:30;stroke-dashoffset:30;[^}]*animation:checkDraw \.22s/);
  assert.match(css, /@keyframes checkDraw\{to\{stroke-dashoffset:0\}\}/);
});

test("copy and share confirm with one 200 ms pulse at the button", async () => {
  const css = await read("styles.css");
  const app = await read("app.js");
  assert.match(css, /\.btn\.confirm-pulse,\.tab\.confirm-pulse\{animation:confirmPulse \.2s/);
  assert.match(css, /@keyframes confirmPulse\{/);
  assert.match(app, /function pulseConfirm\(btn\)\{/);
  assert.match(app, /if\(ok\) pulseConfirm\(btn\);/);
  assert.match(app, /pulseConfirm\(b\);/);
});

test("the header More menu opens inside the viewport on the collapsed header", async () => {
  const css = await read("styles.css");
  const start = css.indexOf("@media(max-width:1180px){\n  header{");
  assert.ok(start > 0, "the collapsed-header media query exists");
  let depth = 0;
  let end = start;
  for (let i = css.indexOf("{", start); i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (!depth) { end = i + 1; break; }
    }
  }
  const block = css.slice(start, end);
  assert.match(block, /\.head-more-panel\{left:0;right:auto\}/, "the panel opens rightward from the More button");
  assert.match(block, /\.head-more\[open\] \.head-more-panel\{transform-origin:top left\}/, "it grows from the corner nearest its button");
});

test("the new effects stay within 120-250 ms and reduced motion still disables animation", async () => {
  const css = await read("styles.css");
  for (const m of css.matchAll(/animation:(?:menuGrow|iconSwap|checkDraw|confirmPulse)\s+(\.[0-9]+)s/g)) {
    const ms = Math.round(parseFloat(m[1]) * 1000);
    assert.ok(ms >= 120 && ms <= 250, `${m[0]} is ${ms} ms`);
  }
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?animation-duration:\.01ms!important/);
});
