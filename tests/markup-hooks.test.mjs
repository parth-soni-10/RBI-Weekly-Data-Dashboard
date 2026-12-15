// tests/markup-hooks.test.mjs - the markup's hooks and the script's one action list.
//
// Every data-click / data-change attribute in public/index.html is a hook: it
// names an action and its arguments in a small grammar, and the delegated
// listeners at the bottom of app.js run it. Those names used to exist three
// times - in the attribute, in a hand-typed ACTIONS set, and again as a
// window[name] lookup - so renaming a handler stopped a button with no error
// anywhere. Item 398 put one list in charge: ACTIONS in app.js holds the
// function itself, app-tabs.js registers its four by reference, and this file
// fails when a hook name exists on one side only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const HTML = read("public/index.html");
const APP = read("public/app.js");
const TABS = read("public/app-tabs.js");

/** The same grammar as parseAct() in app.js: `[return ]name[(arg,arg)]`. */
function parseHook(raw) {
  const text = String(raw).trim();
  const honourReturn = text.startsWith("return ");
  const expr = (honourReturn ? text.slice(7) : text).trim();
  const m = /^([A-Za-z_$][\w$]*)\s*(?:\(([\s\S]*)\))?$/.exec(expr);
  if (!m) return null;
  const args = m[2] === undefined || m[2].trim() === "" ? [] : m[2].split(",").map((part) => part.trim());
  return { name: m[1], args, returns: honourReturn };
}

/** Every data-click / data-change attribute in a page. */
function markupHooks(html) {
  return [...html.matchAll(/\bdata-(click|change)="([^"]*)"/g)].map((m) => ({
    attr: `data-${m[1]}`,
    raw: m[2],
    parsed: parseHook(m[2]),
  }));
}

/** The entries of a flat `{ a, b, ... }` object literal, by its opening text. */
function listEntries(source, head, file) {
  const at = source.indexOf(head);
  assert.ok(at >= 0, `"${head}" is in ${file}`);
  const open = source.indexOf("{", at);
  const close = source.indexOf("}", open);
  assert.ok(open >= 0 && close > open, `"${head}" in ${file} has a closed object literal`);
  const body = source.slice(open + 1, close);
  assert.ok(!/[{}]/.test(body), `"${head}" in ${file} is a flat list - one name per line, no nesting`);
  return body.split(",").map((part) => part.trim()).filter(Boolean);
}

/** The one list, read from both files that fill it. */
function actionList() {
  const rows = [
    ...listEntries(APP, "const ACTIONS = {", "public/app.js").map((entry) => ({ file: "public/app.js", source: APP, entry })),
    ...listEntries(TABS, "registerActions({", "public/app-tabs.js").map((entry) => ({ file: "public/app-tabs.js", source: TABS, entry })),
  ];
  return rows.map(({ file, source, entry }) => {
    const m = /^([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?$/.exec(entry);
    assert.ok(m, `${file}: "${entry}" is a name beside its function, not an expression`);
    const name = m[1];
    const value = m[2] || m[1];
    assert.equal(value, name, `${file}: ${name} is the function's own name, written once`);
    assert.match(
      source,
      new RegExp(`^(?:async\\s+)?function ${name}\\(`, "m"),
      `${file}: ${name} names a function declared in the same file`
    );
    return { file, name };
  });
}

/** What exists on one side only. Both lists must be empty for the real page. */
function namesOnOneSide(hookNames, actionNames) {
  const hooks = new Set(hookNames);
  const actions = new Set(actionNames);
  return {
    markupOnly: [...hooks].filter((name) => !actions.has(name)).sort(),
    scriptOnly: [...actions].filter((name) => !hooks.has(name)).sort(),
  };
}

test("every hook in the markup has an action in the script, and every action has a hook", () => {
  const hooks = markupHooks(HTML);
  assert.ok(hooks.length > 0, "the page still carries data-click / data-change hooks");
  const unparsed = hooks.filter((h) => !h.parsed);
  assert.deepEqual(
    unparsed.map((h) => `${h.attr}="${h.raw}"`),
    [],
    "every hook parses in the same grammar parseAct() reads"
  );

  const hookNames = [...new Set(hooks.map((h) => h.parsed.name))];
  const actions = actionList();
  const actionNames = [...new Set(actions.map((a) => a.name))];
  assert.equal(actionNames.length, actions.length, "no action is listed twice across the two files");

  const { markupOnly, scriptOnly } = namesOnOneSide(hookNames, actionNames);
  assert.deepEqual(markupOnly, [], "hook names in the markup with no function on the script side");
  assert.deepEqual(scriptOnly, [], "actions on the script side that no markup hook uses");
});

test("the one-side check fires on a name that is on one side only", () => {
  const side = namesOnOneSide(["sw", "ghost"], ["sw", "showSection"]);
  assert.deepEqual(side.markupOnly, ["ghost"], "a markup name with no action is reported");
  assert.deepEqual(side.scriptOnly, ["showSection"], "an action with no markup hook is reported");
});

test("the script dispatches through the one list, not a name on window", () => {
  assert.match(APP, /const ACTIONS = \{/, "the list is an object literal of functions");
  assert.doesNotMatch(APP, /const ACTIONS = new Set\(/, "the hand-typed string set is gone");
  assert.doesNotMatch(APP, /ACTIONS\.has\(/, "nothing asks the old set");
  assert.doesNotMatch(APP, /window\s*\[\s*parsed\.name\s*\]/, "no window[name] lookup");
  assert.doesNotMatch(APP, /\bwindow\s*\[/, "no action is found by a string on window");
  assert.match(APP, /ACTIONS\[parsed\.name\]/, "dispatchAct reads the one list");
  assert.match(TABS, /registerActions\(\{/, "app-tabs.js joins the same list");
});

test("every $id: argument names an element in the markup", () => {
  const ids = new Set([...HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const targets = markupHooks(HTML)
    .flatMap((h) => (h.parsed ? h.parsed.args : []))
    .filter((arg) => arg.startsWith("$id:"));
  assert.ok(targets.length > 0, "the markup still uses $id: arguments");
  for (const arg of targets) {
    assert.ok(ids.has(arg.slice(4)), `${arg} points at an id that exists in public/index.html`);
  }
});
