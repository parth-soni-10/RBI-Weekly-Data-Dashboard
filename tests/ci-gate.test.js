// tests/ci-gate.test.js - checks run before a merge, the refresh runs on every
// push to main, and workflow actions stay pinned to full commit SHAs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("every pull request to main runs the syntax check and the test suite", () => {
  const verify = read(".github/workflows/verify.yml");
  assert.match(verify, /^name:\s*Verify\s*$/m);
  assert.match(verify, /^on:\s*\n\s+pull_request:\s*\n\s+branches:\s*\[\s*main\s*\]/m);
  assert.match(verify, /^\s+name:\s*Check and test\s*$/m, "the job name required on main is pinned");
  assert.match(verify, /runs-on:\s*ubuntu-latest/);
  assert.match(
    verify,
    /uses: actions\/checkout@[0-9a-f]{40}(?:\s+#.*)?[\s\S]*?fetch-depth:\s*0/,
    "the checkout has the git history the sitemap date tests read"
  );
  assert.match(verify, /run:\s*npm ci/);
  assert.match(verify, /run:\s*npm run check/);
  assert.match(verify, /run:\s*npm test/);
  assert.ok(
    verify.indexOf("npm run check") < verify.indexOf("npm test"),
    "the syntax check runs before the tests"
  );
});

test("a merge or push to main runs the full refresh, with no paths filter", () => {
  const refresh = read(".github/workflows/refresh-data.yml");
  const onBlock = refresh.slice(refresh.indexOf("\non:"), refresh.indexOf("\npermissions:"));
  const pushAt = onBlock.indexOf("\n  push:");
  assert.ok(pushAt >= 0, "the push trigger is there");
  const push = onBlock.slice(pushAt);
  assert.match(push, /branches:\s*\[\s*main\s*\]/);
  assert.doesNotMatch(push, /paths:/, "a merge to main must not skip the full live scrape");
  assert.doesNotMatch(push, /paths-ignore:/, "a merge to main must not skip the full live scrape");
});

test("every workflow action is pinned to a full commit SHA", () => {
  const dir = path.join(ROOT, ".github", "workflows");
  const workflows = fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name));
  assert.ok(workflows.length >= 4, "all four workflows are checked");
  for (const file of workflows) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    const uses = [...source.matchAll(/^\s*-?\s*uses:\s*(\S+)(?:\s+#.*)?$/gm)].map((m) => m[1]);
    assert.ok(uses.length > 0, `${file} uses actions`);
    for (const ref of uses) {
      assert.match(
        ref,
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/,
        `${file}: ${ref} must be pinned to a full commit SHA`
      );
    }
  }
});

test("the refresh bot marks its data commit checked so the required check lets the push land", () => {
  const refresh = read(".github/workflows/refresh-data.yml");
  assert.match(
    refresh,
    /permissions:\s*\n\s+contents:\s*write\s*\n\s+statuses:\s*write/,
    "the workflow token can post commit statuses"
  );
  assert.match(refresh, /mark_checked\(\)/, "the commit step defines the status marker");
  assert.match(refresh, /statuses\/\$\{sha\}/, "it posts to the new data commit's status URL");
    assert.match(refresh, /"state":"success","context":"Check and test"/, "the status matches the required check context");
  assert.match(
    refresh,
    /git push -q origin "HEAD:refs\/heads\/\$\{scratch\}"/,
    "the commit is published on a temporary branch so its SHA exists before the status is posted"
  );
  assert.match(
    refresh,
    /git push -q origin --delete "\$\{scratch\}"/,
    "the temporary branch is deleted after the status is posted"
  );
  const pushes = refresh.match(/mark_checked\s*\n\s+if git push/g) || [];
  assert.equal(pushes.length, 2, "both push paths mark the commit checked first");
  const checkAt = refresh.indexOf("npm run check");
  const markAt = refresh.indexOf("mark_checked()");
  assert.ok(checkAt !== -1 && markAt > checkAt, "check and tests run before the data commit is marked checked");
});
