// write-guard.js - the shared guard for every pipeline file writer.
//
// Three rules, one implementation:
//
//   1. Atomic writes. A file is written to a sibling temp file and renamed into
//      place, so a run killed halfway never leaves a half-written JSON/HTML file
//      for the next run (or a deploy) to read.
//   2. Skip unchanged writes. writeIfChanged() compares the exact bytes first:
//      a second run with the same source data leaves the file (and its mtime)
//      untouched, so git sees no diff and nothing is rewritten.
//   3. One writer at a time. withLock() takes a cross-process lock file next to
//      the repository root (`.refresh.lock`). A second run waits briefly for the
//      first to finish, then re-reads the file the first one wrote; if the lock
//      is still held after `waitMs`, it fails with a clear LOCK_BUSY error
//      instead of writing at the same time. A lock older than `staleMs` (a
//      crashed run) is reclaimed. The lock file is in .gitignore.
//
// The weekly workflow also serializes its own runs with `concurrency: group:
// refresh-data, cancel-in-progress: false`.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_WAIT_MS = 120000;
const DEFAULT_STALE_MS = 2 * 60 * 60 * 1000;
const DEFAULT_POLL_MS = 100;

const STAMP_KEY = /^(?:fetched_at|updated_at|generated_at|live_checked_at)$/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Write `content` to `file` through a sibling temp file + rename. */
function writeFileAtomic(file, content) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
  );
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch (_) { /* already gone */ }
    throw error;
  }
}

/** Write only when the bytes differ. Returns true when the file was written. */
function writeIfChanged(file, content) {
  let existing = null;
  try { existing = fs.readFileSync(file, "utf8"); } catch (_) { /* new file */ }
  if (existing === content) return false;
  writeFileAtomic(file, content);
  return true;
}

/**
 * A stable form of a document with scrape timestamps removed. Accepts JSON text
 * or an object; returns null when the text is not valid JSON. Used to decide
 * whether a rerun learned anything: only the data counts, not when it was read.
 */
function canonicalWithoutStamps(value) {
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch (_) { return null; }
  }
  const scrub = (v) => {
    if (Array.isArray(v)) return v.map(scrub);
    if (v && typeof v === "object") {
      const out = {};
      for (const key of Object.keys(v)) {
        if (STAMP_KEY.test(key)) continue;
        out[key] = scrub(v[key]);
      }
      return out;
    }
    return v;
  };
  try { return JSON.stringify(scrub(parsed)); } catch (_) { return null; }
}

/** True when two documents hold the same data, ignoring scrape timestamps. */
function sameIgnoringStamps(a, b) {
  if (a == null || b == null) return false;
  const ca = canonicalWithoutStamps(a);
  const cb = canonicalWithoutStamps(b);
  return ca != null && ca === cb;
}

function lockInfo(lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, "utf8");
    const stat = fs.statSync(lockPath);
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (_) { /* legacy/partial file */ }
    return { raw, mtimeMs: stat.mtimeMs, pid: parsed && parsed.pid, startedAt: parsed && parsed.startedAt };
  } catch (_) {
    return null;
  }
}

/**
 * Acquire `lockPath`. Returns a release function. Waits up to `waitMs` for a
 * live holder to finish; fails with code LOCK_BUSY if it is still held. A lock
 * older than `staleMs` is treated as a crashed run and reclaimed.
 */
async function acquireLock(lockPath, { waitMs = DEFAULT_WAIT_MS, staleMs = DEFAULT_STALE_MS, pollMs = DEFAULT_POLL_MS } = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const token = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  const started = Date.now();
  for (;;) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, token, startedAt: new Date().toISOString() }));
      } finally {
        fs.closeSync(fd);
      }
      return function release() {
        try {
          const info = lockInfo(lockPath);
          if (info && info.raw && info.raw.includes(token)) fs.unlinkSync(lockPath);
        } catch (_) { /* already released */ }
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const info = lockInfo(lockPath);
    if (!info) continue; // holder released between our open and stat
    if (Date.now() - info.mtimeMs > staleMs) {
      // Crashed holder: reclaim only if the lock file is still the same one we
      // judged stale (a fresh holder may have replaced it in the meantime).
      try {
        const again = lockInfo(lockPath);
        if (again && again.raw === info.raw && Date.now() - again.mtimeMs > staleMs) fs.unlinkSync(lockPath);
      } catch (_) { /* someone else reclaimed it */ }
      continue;
    }
    if (Date.now() - started >= waitMs) {
      const holder = info.pid ? `pid ${info.pid}` : "another process";
      const err = new Error(
        `another pipeline write holds ${path.basename(lockPath)} (${holder}); waited ${Math.round(waitMs / 1000)}s - run again after it finishes`,
      );
      err.code = "LOCK_BUSY";
      throw err;
    }
    await sleep(pollMs);
  }
}

/** Run `fn` while holding `lockPath`; always releases on success or failure. */
async function withLock(lockPath, fn, options = {}) {
  const release = await acquireLock(lockPath, options);
  try {
    return await fn();
  } finally {
    release();
  }
}

/** The repository-root lock every local pipeline CLI shares. */
function repoLockPath(root) {
  return path.join(root, ".refresh.lock");
}

module.exports = {
  writeFileAtomic,
  writeIfChanged,
  canonicalWithoutStamps,
  sameIgnoringStamps,
  acquireLock,
  withLock,
  repoLockPath,
  DEFAULT_WAIT_MS,
  DEFAULT_STALE_MS,
};
