// tests/lighthouse-config.test.mjs - the Lighthouse job must be able to fail.
//
// It was green while it checked nothing: the workflow passed a budgets file
// AND a config full of assertions to one `lhci assert`, which refuses both
// ("Cannot use both budgets AND assertions"), and the treosh action ignored
// the exit code of its assert child process. So the checks are:
//   • no single assert command carries budgets and assertions together,
//   • the assert steps are plain workflow steps (no action, no continue-on-error,
//     no `|| true`), so their exit code is the job's,
//   • both checks are still asked for: page scores and resource budgets.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const workflow = read(".github/workflows/lighthouse.yml");
const collect = JSON.parse(read("lighthouserc.json"));
const scores = JSON.parse(read("lighthouserc-assert.json"));
const budgets = JSON.parse(read("lighthouse-budget.json"));

/* The `run:` commands of the workflow, one per line, as the shell sees them. */
const runCommands = [...workflow.matchAll(/^\s*run:\s*(.+)$/gm)].map((m) => m[1].trim());
const assertCommands = runCommands.filter((cmd) => /@lhci\/cli@[\d.]+ assert\b/.test(cmd));

test("no assert command asks for budgets and assertions at the same time", () => {
  for (const cmd of assertCommands) {
    const wantsBudgets = /--budgets-file|--budget-path/.test(cmd);
    const wantsAssertions = /--assertions|--config=/.test(cmd);
    assert.ok(!(wantsBudgets && wantsAssertions), `one command carries both: ${cmd}`);
  }
  for (const [name, cfg] of [["lighthouserc.json", collect], ["lighthouserc-assert.json", scores]]) {
    const assertCfg = (cfg.ci && cfg.ci.assert) || {};
    assert.ok(
      !(assertCfg.assertions && (assertCfg.budgetsFile || assertCfg.budgets)),
      `${name} would hand both to one assert`
    );
  }
});

test("the job fails when an assertion fails", () => {
  assert.doesNotMatch(workflow, /treosh\/lighthouse-ci-action/, "the action ignored the assert exit code");
  assert.doesNotMatch(workflow, /continue-on-error/, "a failing assert step must stop the job");
  assert.doesNotMatch(workflow, /\|\|\s*true/, "a failing assert step must not be swallowed");
  assert.equal(assertCommands.length, 2, "one step for the page scores, one for the budgets");
});

test("both checks are asked for: page scores and resource budgets", () => {
  assert.ok(
    assertCommands.some((cmd) => cmd.includes("--budgets-file=./lighthouse-budget.json")),
    "a step asserts the resource budgets"
  );
  assert.ok(
    assertCommands.some((cmd) => cmd.includes("--config=./lighthouserc-assert.json")),
    "a step reports the page scores"
  );
  const assertions = scores.ci.assert.assertions;
  assert.deepEqual(assertions["categories:performance"], ["warn", { minScore: 0.9 }]);
  assert.deepEqual(assertions["categories:accessibility"], ["warn", { minScore: 0.95 }]);
  assert.deepEqual(assertions["categories:best-practices"], ["warn", { minScore: 0.9 }]);
  assert.deepEqual(assertions["categories:seo"], ["warn", { minScore: 0.95 }]);
  assert.deepEqual(assertions["categories:pwa"], ["warn", { minScore: 0.8 }]);
});

// The thresholds are targets, and the page misses two of them under CI's mobile
// emulation (0.71 performance, 0.92 SEO on /). Gating on them would make every
// run red for debt this job did not create, so they stay warnings: only the
// resource budgets stop the job.
test("a page score alone cannot fail the job", () => {
  const assertions = scores.ci.assert.assertions;
  const errors = Object.entries(assertions).filter(([, [level]]) => level === "error");
  assert.deepEqual(errors, [], "every score is a warning");
  assert.ok(
    assertCommands.some((cmd) => cmd.includes("--budgets-file") && !cmd.includes("--config=")),
    "the budget step is the one that fails"
  );
});

test("the reports the assert steps read come from the collect step", () => {
  assert.ok(
    runCommands.some((cmd) => /@lhci\/cli@[\d.]+ collect\b/.test(cmd) && cmd.includes("--config=./lighthouserc.json")),
    "a step collects the reports first"
  );
  assert.equal(collect.ci.collect.numberOfRuns, 3, "three runs per page");
  assert.deepEqual(collect.ci.collect.url, [
    "http://localhost:8080/",
    "http://localhost:8080/forex-reserves/2026-11-20",
    "http://localhost:8080/about",
    "http://localhost:8080/contact",
  ]);
  assert.equal(collect.ci.assert, undefined, "the collect config carries no assert block");
});

// Lighthouse's own validator rejects a bare budget object - "Budget file is not
// defined as an array of budgets" - and that error only appears once the budget
// step is allowed to run, which is why it survived this long.
// The names Lighthouse accepts in a budget. The file said "css", which its
// validator rejects ("Invalid resource type: css") before it can measure a byte.
const RESOURCE_TYPES = new Set([
  "total", "document", "script", "stylesheet", "image", "media", "font", "other", "third-party",
]);

test("the budget file is the array of budgets Lighthouse validates", () => {
  assert.ok(Array.isArray(budgets) && budgets.length > 0, "an array of budgets, not one bare object");
  for (const budget of budgets) {
    assert.equal(typeof budget.path, "string", "each budget says which pages it covers");
    assert.ok(Array.isArray(budget.resourceSizes) && budget.resourceSizes.length > 0);
    for (const item of [...budget.resourceSizes, ...budget.resourceCounts]) {
      assert.ok(RESOURCE_TYPES.has(item.resourceType), `${item.resourceType} is a resource type Lighthouse knows`);
      assert.equal(typeof item.budget, "number");
      assert.ok(item.budget > 0, `${item.resourceType} has a positive budget`);
    }
    assert.ok(budget.resourceSizes.length > 0);
  }
});
