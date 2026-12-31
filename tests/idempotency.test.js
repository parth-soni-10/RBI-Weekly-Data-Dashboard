// tests/idempotency.test.js - double-run and concurrency tests for the write
// paths. Every test exercises the real module; no network is used.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  writeIfChanged,
  writeFileAtomic,
  sameIgnoringStamps,
  acquireLock,
  withLock,
} = require("../scripts/lib/write-guard.js");
const { comparable, runRefresh } = require("../netlify/functions/refresh-data.js");
const { buildRbiDataFile } = require("../scripts/fetch/fetch-all.js");
const { applyDecompFields, decompNeeds, decompSanityOk } = require("../scripts/fetch/backfill-decomp.js");
const { bakePeersSection } = require("../scripts/fetch/fetch-reserves-peers.js");
const { mergeFiiHistory } = require("../scripts/snapshot/snapshot-fii-dii.js");
const { mergeSentimentHistory } = require("../scripts/snapshot/snapshot-sentiment.js");
const { sameSnapshotData } = require("../scripts/snapshot/snapshot-macro.js");

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rbi-idem-"));
}

// ── write guard ─────────────────────────────────────────────────────────────
test("writeIfChanged writes once, then a second identical write is a no-op", () => {
  const dir = tmpdir();
  const file = path.join(dir, "data.json");
  assert.equal(writeIfChanged(file, '{"a":1}\n'), true);
  const first = fs.statSync(file).mtimeMs;
  assert.equal(writeIfChanged(file, '{"a":1}\n'), false, "identical bytes are not rewritten");
  assert.equal(fs.statSync(file).mtimeMs, first);
  assert.equal(writeIfChanged(file, '{"a":2}\n'), true);
  assert.equal(fs.readFileSync(file, "utf8"), '{"a":2}\n');
  assert.deepEqual(fs.readdirSync(dir), ["data.json"], "no temp file left behind");
});

test("an atomic write leaves no partial file and replaces the old one whole", () => {
  const dir = tmpdir();
  const file = path.join(dir, "nested", "data.json");
  writeFileAtomic(file, "one");
  writeFileAtomic(file, "two");
  assert.equal(fs.readFileSync(file, "utf8"), "two");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["data.json"]);
});

test("sameIgnoringStamps ignores scrape timestamps but not data", () => {
  const a = JSON.stringify({ fetched_at: "2026-01-01T00:00:00Z", sources: { fxintv: { payload: { live_checked_at: "2026-01-01T00:00:00Z", net_fwd: 1 } } } });
  const b = JSON.stringify({ fetched_at: "2026-02-02T00:00:00Z", sources: { fxintv: { payload: { live_checked_at: "2026-02-02T00:00:00Z", net_fwd: 1 } } } });
  const c = JSON.stringify({ fetched_at: "2026-02-02T00:00:00Z", sources: { fxintv: { payload: { live_checked_at: "2026-02-02T00:00:00Z", net_fwd: 2 } } } });
  assert.equal(sameIgnoringStamps(a, b), true);
  assert.equal(sameIgnoringStamps(a, c), false);
  assert.equal(sameIgnoringStamps("not json", a), false);
});

test("macro snapshot: wait duration in a failure reason is not a data change", () => {
  const a = JSON.stringify({ fetched_at: "2026-01-01", sources: { gsec: { status: "stopped", stale: true, fetched_at: "2026-01-01", stale_reason: "page failed (3 attempts, waited 4.3s)", payload: { yield_series: [1] } } } });
  const b = JSON.stringify({ fetched_at: "2026-01-02", sources: { gsec: { status: "stopped", stale: true, fetched_at: "2026-01-01", stale_reason: "page failed (3 attempts, waited 4.2s)", payload: { yield_series: [1] } } } });
  assert.equal(sameSnapshotData(a, b), true);
  const c = b.replace("yield_series\":[1]", "yield_series\":[2]");
  assert.equal(sameSnapshotData(a, c), false);
});

test("the refresh driver ignores live_checked_at as well as fetched_at", () => {
  const a = '{"fetched_at":"2026-01-01","sources":{"fxintv":{"payload":{"live_checked_at":"2026-01-01"}}}}';
  const b = '{"fetched_at":"2026-09-09","sources":{"fxintv":{"payload":{"live_checked_at":"2026-09-09"}}}}';
  assert.equal(comparable(a), comparable(b), "only scrape stamps moved → not a data change");
  assert.notEqual(
    comparable(a),
    comparable('{"fetched_at":"2026-01-01","sources":{"fxintv":{"payload":{"live_checked_at":"2026-01-01","net_fwd":9}}}}'),
  );
});

test("a lock serializes two writers: the second waits, then runs", async () => {
  const dir = tmpdir();
  const lock = path.join(dir, ".refresh.lock");
  const order = [];
  const first = withLock(lock, async () => {
    order.push("first-start");
    await new Promise((r) => setTimeout(r, 80));
    order.push("first-end");
  });
  const second = withLock(lock, async () => {
    order.push("second-start");
  }, { waitMs: 2000, pollMs: 10 });
  await Promise.all([first, second]);
  assert.deepEqual(order, ["first-start", "first-end", "second-start"], "second waited for the first");
  assert.equal(fs.existsSync(lock), false, "lock released");
});

test("a held lock fails clearly after the wait instead of double writing", async () => {
  const dir = tmpdir();
  const lock = path.join(dir, ".refresh.lock");
  const release = await acquireLock(lock, { waitMs: 500 });
  let ran = false;
  await assert.rejects(
    () => withLock(lock, async () => { ran = true; }, { waitMs: 30, pollMs: 5 }),
    (err) => err.code === "LOCK_BUSY" && /holds \.refresh\.lock/.test(err.message),
  );
  assert.equal(ran, false, "the body did not run while the lock was held");
  release();
  await withLock(lock, async () => { ran = true; }, { waitMs: 100 });
  assert.equal(ran, true, "after release the next run proceeds");
});

test("a stale lock from a crashed run is reclaimed", async () => {
  const dir = tmpdir();
  const lock = path.join(dir, ".refresh.lock");
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, token: "dead", startedAt: "2000-01-01T00:00:00Z" }));
  const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
  fs.utimesSync(lock, old, old);
  let ran = false;
  await withLock(lock, async () => { ran = true; }, { waitMs: 100, staleMs: 60 * 60 * 1000 });
  assert.equal(ran, true);
  assert.equal(fs.existsSync(lock), false);
});

// ── rbi-data (fetch-all) ────────────────────────────────────────────────────
test("rbi-data: a same-data rerun returns the prior text verbatim (no re-stamp)", async () => {
  const prior = JSON.stringify({
    fetched_at: "2026-10-17T00:00:00.000Z",
    data_updated_at: "2026-10-17T00:00:00.000Z",
    date_modified: "2026-10-17",
    temporal_coverage: "2099-12-31/2099-12-31",
    count: 1,
    records: [{ date: "2099-12-31", total_usd: 1 }],
  }, null, 2);
  const built = await buildRbiDataFile({ priorText: prior, limit: 8, log: () => {} });
  assert.equal(built.fresh, 0);
  assert.equal(built.text, prior, "byte-identical to the stored file");
  const again = await buildRbiDataFile({ priorText: built.text, limit: 8, log: () => {} });
  assert.equal(again.text, built.text, "second run identical too");
  assert.equal(again.count, 1);
});

test("rbi-data: duplicate dates collapse to one row and the stored week wins", async () => {
  const prior = JSON.stringify({
    records: [
      { date: "2099-12-31", total_usd: 100 },
      { date: "2099-12-31", total_usd: 999 },
    ],
  });
  const built = await buildRbiDataFile({ priorText: prior, limit: 8, log: () => {} });
  const doc = JSON.parse(built.text);
  assert.equal(built.count, 1);
  assert.equal(doc.records.length, 1);
  assert.equal(doc.records[0].total_usd, 100, "first stored value kept, not overwritten");
  // And a second run on the cleaned file changes nothing.
  const again = await buildRbiDataFile({ priorText: built.text, limit: 8, log: () => {} });
  assert.equal(again.text, built.text);
  assert.equal(again.count, 1);
});

// ── backfill-decomp ─────────────────────────────────────────────────────────
test("backfill-decomp fills missing fields once and never overwrites a value", () => {
  const rec = { date: "2026-01-02", total_usd: 100, fca_usd: null, sdr_usd: 0 };
  assert.equal(decompNeeds(rec), true);
  const parsed = { fca_usd: 60, fca_inr: 5000, sdr_usd: 10, sdr_inr: 800, imf_reserve_usd: 12, imf_reserve_inr: 900, gold_tonnes: 800 };
  assert.equal(decompSanityOk({ total_usd: 82 }, { ...parsed, gold_tonnes: undefined }), true);
  const first = applyDecompFields(rec, parsed);
  assert.deepEqual(first.sort(), ["fca_inr", "fca_usd", "imf_reserve_inr", "imf_reserve_usd", "sdr_inr", "sdr_usd", "gold_tonnes"].sort());
  assert.equal(rec.fca_usd, 60);
  // Second run, same source data: nothing left to add, values unchanged.
  const snapshot = JSON.stringify(rec);
  const second = applyDecompFields(rec, parsed);
  assert.deepEqual(second, []);
  assert.equal(JSON.stringify(rec), snapshot);
  assert.equal(decompNeeds(rec), false);
  // A different parsed value cannot overwrite a stored field.
  const third = applyDecompFields(rec, { fca_usd: 999 });
  assert.deepEqual(third, []);
  assert.equal(rec.fca_usd, 60);
  // Sanity gate rejects a decomposition that does not sum to the total.
  assert.equal(decompSanityOk({ total_usd: 100 }, { fca_usd: 50 }), false);
});

// ── histories ───────────────────────────────────────────────────────────────
test("FII/DII and sentiment double-runs are byte no-ops", () => {
  const fiiPayload = { source: "NSDL + NSE", series: [{ date: "2026-10-01", fii_equity_cr: -1, dii_equity_cr: 2 }] };
  const f1 = mergeFiiHistory(null, fiiPayload);
  const f2 = mergeFiiHistory(f1.text, fiiPayload);
  assert.equal(f2.changed, false);
  assert.equal(f2.text, f1.text);
  assert.equal(JSON.parse(f2.text).series.length, 1);

  const day = "2026-10-01";
  const now = new Date(`${day}T12:00:00Z`);
  const s1 = mergeSentimentHistory(null, { score: 40, label: "Fear", source: "Yahoo" }, now);
  const s2 = mergeSentimentHistory(s1.text, { score: 40, label: "Fear", source: "Yahoo" }, now);
  assert.equal(s2.changed, false);
  assert.equal(s2.text, s1.text);
  assert.equal(JSON.parse(s2.text).points.length, 1);
  // Corrected same-day reading replaces in place, still one row.
  const s3 = mergeSentimentHistory(s2.text, { score: 55, label: "Greed", source: "Yahoo" }, now);
  assert.equal(s3.changed, true);
  assert.equal(JSON.parse(s3.text).points.length, 1);
  assert.equal(JSON.parse(s3.text).points[0].score, 55);
});

test("the peers table bake is stable when run twice", () => {
  const html = "<!-- peers-sources:start -->\nold\n<!-- peers-sources:end -->\n<!-- peers-table:start -->\nold\n<!-- peers-table:end -->";
  const payload = {
    generated_by: "scripts/fetch/fetch-reserves-peers.js",
    source: "World Bank World Development Indicators (WDI)",
    indicator: "FI.RES.TOTL.CD",
    countries: [{ iso3: "IND", name: "India", series: [{ date: "2024", usd_bn: 700 }], latest: { date: "2024", usd_bn: 700 } }],
    missing: [],
  };
  const once = bakePeersSection(html, payload);
  const twice = bakePeersSection(once, payload);
  assert.equal(twice, once);
});

// ── data-sync ───────────────────────────────────────────────────────────────
const dataSync = require("../netlify/functions/data-sync.js");
const HOST = "rbi-dashboard.example.netlify.app";
const post = (body, headers = {}) => dataSync.handler({
  httpMethod: "POST",
  headers: { host: HOST, origin: `https://${HOST}`, ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const get = () => dataSync.handler({ httpMethod: "GET", headers: { host: HOST } });
const record = (date = "2026-09-04", total = 785706) => ({ date, total_usd: total, gold_usd: 113816, usd_inr: 94.49 });

function memoryStore(delayMs = 0) {
  const store = {
    saved: null,
    writes: [],
    async get() {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      return store.saved;
    },
    async setJSON(_key, value) {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      store.saved = value;
      store.writes.push(value);
    },
  };
  return store;
}

test("data-sync: duplicate dates in one payload collapse to one sorted row (later wins)", async () => {
  const store = memoryStore();
  dataSync.setStore(store);
  const res = await post({ records: [record("2026-09-11", 2), record("2026-09-04", 1), record("2026-09-11", 3)] });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(store.saved.records.map((r) => r.date), ["2026-09-04", "2026-09-11"]);
  assert.equal(store.saved.records.find((r) => r.date === "2026-09-11").total_usd, 3);
  const back = JSON.parse((await get()).body);
  assert.equal(back.records.length, 2);
  assert.equal(back.records[1].total_usd, 3, "GET also dedupes and keeps the newest value");
});

test("data-sync: a second identical POST writes nothing and keeps savedAt", async () => {
  const store = memoryStore();
  dataSync.setStore(store);
  const body = {
    records: [record("2026-09-04"), record("2026-09-11")],
    forward: { date: "2026-07", net_fwd: -136.768 },
    pmcares: { rows: [{ fy: "2019-20", close: 1 }], checkedAt: "2026-09-04T00:00:00.000Z" },
  };
  const first = await post(body);
  assert.equal(first.statusCode, 200);
  assert.equal(store.writes.length, 1);
  const savedAt = store.saved.savedAt;

  const second = await post(body);
  assert.equal(second.statusCode, 200);
  assert.equal(store.writes.length, 1, "identical payload did not reach store.setJSON again");
  assert.equal(store.saved.savedAt, savedAt);
  assert.equal(JSON.parse(second.body).savedAt, savedAt);
  assert.equal(store.saved.pmcares.checkedAt, "2026-09-04T00:00:00.000Z", "checkedAt not churned");
  assert.equal(store.saved.records.length, 2, "no duplicate rows");
});

test("data-sync: corrected same-date value overwrites in place; other stored dates are kept", async () => {
  const store = memoryStore();
  dataSync.setStore(store);
  await post({ records: [record("2026-09-04", 100), record("2026-09-11", 200)] });
  // A later request with only one corrected week.
  const res = await post({ records: [record("2026-09-11", 250)] });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(store.saved.records.map((r) => r.date), ["2026-09-04", "2026-09-11"]);
  assert.equal(store.saved.records[0].total_usd, 100, "older stored date preserved");
  assert.equal(store.saved.records[1].total_usd, 250, "same-date corrected value wins");
  assert.equal(store.saved.records.length, 2);
});

test("data-sync: overlapping POSTs are serialized - no row is lost and none duplicates", async () => {
  const store = memoryStore(15);
  dataSync.setStore(store);
  const [a, b] = await Promise.all([
    post({ records: [record("2026-09-04", 1)] }),
    post({ records: [record("2026-09-11", 2)] }),
  ]);
  assert.equal(a.statusCode, 200);
  assert.equal(b.statusCode, 200);
  assert.equal(store.writes.length, 2, "two different writes");
  assert.deepEqual(store.saved.records.map((r) => r.date), ["2026-09-04", "2026-09-11"], "both writes landed");
  assert.equal(new Set(store.saved.records.map((r) => r.date)).size, 2, "no duplicate date");
});

test("data-sync: pmcares checkedAt and em fetchedAt are preserved when content is unchanged", async () => {
  const store = memoryStore();
  dataSync.setStore(store);
  const checkedAt = "2026-09-04T00:00:00.000Z";
  const fetchedAt = "2026-09-04T01:00:00.000Z";
  const rows = [{ fy: "2019-20", close: 1 }];
  const peers = [{ code: "BRL", points: [1, 2], dates: ["2026-09-04"] }];
  await post({ records: [record()], pmcares: { rows, checkedAt }, em: { "6mo": { peers, fetchedAt } } });
  // New checkedAt/fetchedAt but same rows/peers → kept prior stamps, no rewrite.
  const writesBefore = store.writes.length;
  const res = await post({
    records: [record()],
    pmcares: { rows, checkedAt: "2026-12-31T00:00:00.000Z" },
    em: { "6mo": { peers, fetchedAt: "2026-12-31T00:00:00.000Z" } },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(store.writes.length, writesBefore);
  assert.equal(store.saved.pmcares.checkedAt, checkedAt);
  assert.equal(store.saved.em["6mo"].fetchedAt, fetchedAt);
});

test("data-sync: empty records still keeps the stored rows", async () => {
  const store = memoryStore();
  dataSync.setStore(store);
  await post({ records: [record("2026-09-04"), record("2026-09-11")] });
  const res = await post({ records: [], forward: { date: "2026-07", net_fwd: 1 } });
  assert.equal(res.statusCode, 200);
  assert.equal(store.saved.records.length, 2);
});

// ── browser local state (source-level guards) ───────────────────────────────
test("app local cache writes only on change and live merge dedupes incoming dates", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  assert.match(app, /function syncLocalWrite\(patch\)\{[\s\S]*?if \(JSON\.stringify\(cur\) === nextText\) return;/, "no-op guard present");
  assert.match(app, /if \(!storedRows \|\| JSON\.stringify\(storedRows\) !== JSON\.stringify\(rows\)\)/, "PM CARES checkedAt not churned");
  assert.match(app, /if \(!r \|\| !ISO_DAY_RE\.test\(String\(r\.date \|\| ''\)\) \|\| known\.has\(r\.date\)\) return false;\s*known\.add\(r\.date\);/, "incoming duplicate dates are added once");
});

// ── refresh driver double run ───────────────────────────────────────────────
test("running the same refresh plan twice commits once, then nothing", async () => {
  const initial = {
    "public/rbi-data.json": '{"fetched_at":"2026-10-01T00:00:00.000Z","records":[{"date":"2026-09-25","total_usd":1}]}',
    "public/macro-snapshot.json": '{"fetched_at":"2026-10-01T00:00:00.000Z","sources":{"fxintv":{"fetched_at":"2026-10-01T00:00:00.000Z","payload":{"live_checked_at":"2026-10-01T00:00:00.000Z","net_fwd":-1}}}}',
  };
  const repo = { ...initial };
  const commits = [];
  const io = {
    async read(p) { return { ok: true, text: p in repo ? repo[p] : null }; },
    async commit({ files }) {
      commits.push(files.map((f) => f.path));
      for (const f of files) repo[f.path] = f.content;
      return { ok: true, commit: "c".repeat(40) };
    },
  };
  const steps = [
    { id: "rbi-data", path: "public/rbi-data.json", run: async ({ priorText }) => ({ text: priorText, detail: "1 week" }) },
    {
      id: "macro",
      path: "public/macro-snapshot.json",
      run: async ({ priorText }) => ({
        // Only scrape stamps moved, including live_checked_at: not a data change.
        text: priorText.replace(/2026-10-01T00:00:00\.000Z/g, "2026-10-09T00:00:00.000Z"),
        detail: "unchanged",
      }),
    },
  ];
  const first = await runRefresh({ io, steps });
  assert.equal(first.files.length, 0, "timestamps alone are not a change");
  assert.equal(commits.length, 0);
  const second = await runRefresh({ io, steps });
  assert.equal(second.files.length, 0);
  assert.equal(commits.length, 0);
});
