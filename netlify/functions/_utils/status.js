// netlify/functions/_utils/status.js - the one status vocabulary for a stored
// macro source.
//
// WHY
//
// A stored source entry used to carry two separate facts - `status` and
// `stale` - written at four places in scripts/snapshot/snapshot-macro.js. They could
// disagree: a source that answered `status: "stopped"` was written with
// `stale: false`, and a `partial` answer was recorded as `ok`, so the page could
// say "stopped" and "fresh" about the same record. A reader could not tell which
// one to believe.
//
// Now every entry is built here, and `stale` is DERIVED from `status`:
//
//   ok        a complete reading from this run                 - fresh
//   partial   a real reading that is missing part of its data   - fresh, but incomplete
//   fallback  the source re-shows a saved copy, not a reading   - stale
//   stopped   the publisher stopped serving this series         - stale
//   error     the read failed; any payload is an older copy     - stale
//
// One status, one meaning. `sourceEntry()` is the only place that writes an
// entry, so nothing can set `stale` to a value its status contradicts.

const STATUS = Object.freeze({
  OK: "ok",
  PARTIAL: "partial",
  FALLBACK: "fallback",
  STOPPED: "stopped",
  ERROR: "error",
});

const STATUS_VALUES = Object.freeze(Object.values(STATUS));

/** Only a real reading may be cached at the edge (the router and cacheHeaders share this list). */
const CACHEABLE_STATUSES = Object.freeze([STATUS.OK, STATUS.PARTIAL]);

/** Only these three mean the stored payload is not a reading from this run. */
const STALE_STATUSES = Object.freeze([STATUS.FALLBACK, STATUS.STOPPED, STATUS.ERROR]);

function isStaleStatus(status) {
  return STALE_STATUSES.includes(status);
}

const DEFAULT_REASON = {
  [STATUS.FALLBACK]: "the source answered with a saved copy",
  [STATUS.STOPPED]: "this series is stopped",
  [STATUS.ERROR]: "the read failed",
  [STATUS.PARTIAL]: null,
};

/**
 * The status a payload reports about itself. `partial` is a real reading that
 * is missing part of its set, so it is not stored as `ok`. A payload with no
 * status field at all (the committed crude snapshot) is a reading; any other
 * status string the vocabulary does not name is a failed read, not `ok`.
 */
function statusOfPayload(payload) {
  if (!payload) return STATUS.ERROR;
  if (payload.status === STATUS.STOPPED) return STATUS.STOPPED;
  if (payload.status === "static fallback" || payload.error) return STATUS.FALLBACK;
  if (payload.status === STATUS.PARTIAL) return STATUS.PARTIAL;
  if (payload.status === STATUS.OK || payload.status === undefined || payload.status === null) return STATUS.OK;
  return STATUS.ERROR;
}

/**
 * One stored source entry. `stale` and `stale_reason` are derived here, never
 * passed in, so a caller cannot write a stopped source as fresh.
 */
function sourceEntry({ label, status, fetchedAt = null, reason = null, payload = null }) {
  if (!STATUS_VALUES.includes(status)) throw new Error(`unknown source status: ${status}`);
  const stale = isStaleStatus(status);
  return {
    label: label || "",
    status,
    stale,
    fetched_at: fetchedAt || null,
    stale_reason: stale ? String(reason || DEFAULT_REASON[status] || "no reason given") : null,
    payload: payload === undefined ? null : payload,
  };
}

/**
 * Carry a previous copy forward. The label and payload come from the stored
 * record; the status says why this run could not refresh it, and `stale`
 * follows from that status instead of staying `ok`.
 */
function keptEntry(prior, { status, reason = null, fetchedAt = null }) {
  if (!prior) throw new Error("keptEntry needs the stored entry to keep");
  return sourceEntry({
    label: prior.label,
    status,
    fetchedAt: prior.fetched_at || fetchedAt,
    reason,
    payload: prior.payload === undefined ? null : prior.payload,
  });
}

module.exports = { STATUS, STATUS_VALUES, CACHEABLE_STATUSES, STALE_STATUSES, isStaleStatus, statusOfPayload, sourceEntry, keptEntry };
