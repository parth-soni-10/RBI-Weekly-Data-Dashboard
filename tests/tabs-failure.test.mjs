// tests/tabs-failure.test.mjs - a failed app-tabs.js load says so in the pane (item 416).
//
// The Crude and Compare panes used to keep their waiting text ("Load data
// first ...") when app-tabs.js failed to load, and the only report was a
// console warning. Now each pane has a plain sentence that appears when the
// late script fails, and the waiting placeholders step aside so the reader sees
// one message and knows to reload.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const html = read("public/index.html");
const app = read("public/app.js");
const MESSAGE = "This part of the page did not load, so reload the page to try again.";

function grabBlock(source, head, open = "{", close = "}") {
  const at = source.indexOf(head);
  assert.ok(at >= 0, `${head} is in app.js`);
  let depth = 0;
  for (let i = source.indexOf(open, at); i < source.length; i += 1) {
    if (source[i] === open) depth += 1;
    else if (source[i] === close) {
      depth -= 1;
      if (!depth) return source.slice(at, i + 1);
    }
  }
  assert.fail(`unbalanced ${open} after ${head}`);
}

/** Build the real loadTabs() with a fake DOM and one script tag to fail. */
function harness() {
  const elements = {};
  for (const id of ["tabs-error-crude", "tabs-error-compare", "cmp-empty", "crude-daily-empty"]) {
    elements[id] = { id, hidden: id.startsWith("tabs-error-"), textContent: "" };
  }
  let appended = null;
  const document = {
    getElementById: (id) => elements[id] || null,
    createElement: () => ({}),
    head: { appendChild: (tag) => { appended = tag; } },
  };
  const src = app.match(/^const TABS_SRC = .*;$/m);
  const msg = app.match(/^const TABS_ERROR = .*;$/m);
  assert.ok(src && msg, "TABS_SRC and TABS_ERROR are in app.js");
  const code = [
    src[0],
    msg[0],
    "let tabsPromise = null;",
    grabBlock(app, "function setTabsError(") + ";",
    grabBlock(app, "function tabsLoaded(") + ";",
    grabBlock(app, "function loadTabs(") + ";",
    "return { loadTabs, TABS_ERROR };",
  ].join("\n");
  const api = new Function("document", "console", code)(document, { warn() {} });
  return { api, elements, tag: () => appended };
}

test("both panes carry one plain sentence for a failed tab script, with no old placeholder", () => {
  for (const id of ["tabs-error-compare", "tabs-error-crude"]) {
    const tag = html.match(new RegExp(`<div id="${id}"[^>]*>([^<]*)</div>`));
    assert.ok(tag, `#${id} exists in index.html`);
    assert.match(tag[0], /\bhidden\b/, `#${id} starts hidden`);
    assert.equal(tag[1].trim(), MESSAGE);
  }
  assert.doesNotMatch(html, /Load data first/i, "the old placeholder is gone from the page");
  assert.doesNotMatch(app, /Load data first/i, "the old placeholder is gone from app.js");
  assert.doesNotMatch(html, /Load crude data to see table/i);
  // The error text is one plain sentence with no developer words.
  assert.equal(MESSAGE.split(".").filter(Boolean).length, 1, "one sentence");
  assert.doesNotMatch(MESSAGE, /app-tabs|\.js\b|fetch|error|script|console/i);
});

test("when app-tabs.js fails to load, the pane shows the plain message and not a stale placeholder", async () => {
  const { api, elements, tag } = harness();
  const pending = api.loadTabs();
  assert.ok(tag(), "a script tag was added");
  const failure = pending.catch((error) => error);
  tag().onerror();
  const error = await failure;
  assert.ok(error instanceof Error, "loadTabs still rejects for the caller");

  for (const id of ["tabs-error-compare", "tabs-error-crude"]) {
    assert.equal(elements[id].hidden, false, `${id} is shown`);
    assert.equal(elements[id].textContent, MESSAGE);
  }
  assert.equal(elements["cmp-empty"].hidden, true, "the compare wait line is hidden");
  assert.equal(elements["crude-daily-empty"].hidden, true, "the crude table wait line is hidden");
});

test("a script that loads without the tab renderers also shows the plain message", async () => {
  const { api, elements, tag } = harness();
  const pending = api.loadTabs();
  const failure = pending.catch((error) => error);
  tag().onload();
  const error = await failure;
  assert.ok(error instanceof Error);
  assert.equal(elements["tabs-error-compare"].hidden, false);
  assert.equal(elements["tabs-error-crude"].textContent, MESSAGE);
});
