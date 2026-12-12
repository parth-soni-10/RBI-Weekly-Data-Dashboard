// scripts/sitemap-dates.js - the sitemap <lastmod> of the home page and the
// three written pages: the home page's from the data snapshot's timestamp (its
// Dublin calendar day), the others from each page's own last commit instead of
// a typed date.
//
// WHY
//
// `/about`, `/contact` and `/privacy` are hand-written HTML with no build step,
// so their sitemap dates used to sit in make-week-pages.js as constants. A
// constant goes stale when the page changes, and gets bumped by hand when it
// does not - both tell Google something untrue. The page's last commit is the
// only date the repository can prove, so `git log -1 --format=%cs -- <file>`
// is what this reads.
//
// RULES
//
//   • The date is the commit's own date (ISO YYYY-MM-DD), never the build date.
//   • A commit dated ahead of today is clamped to today: a sitemap must not
//     claim a future change.
//   • A page with no commit of its own takes the newest page date, and every
//     page that falls back shares that one date.
//   • When git cannot answer for any of the three (no repository, a shallow
//     clone), the date already in the sitemap is kept rather than inventing
//     one.
//
// `scripts/make-week-pages.js` calls this when it writes the sitemap,
// `tools/build-sitemap-dates.mjs` runs it with --check/--print, and
// `tools/deploy-pages.mjs` (the Pages build command) applies it before staging.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SITEMAP = "public/sitemap.xml";

// The home page is the one entry dated by the data snapshot, not by a commit;
// `file` is what git is asked about when that snapshot has no usable date.
const HOME = { path: "/", file: "public/index.html" };

// The three written pages. `file` is where the page's content lives, which is
// what git is asked about.
const PAGES = [
  { path: "/about", file: "public/about.html", priority: "0.6" },
  { path: "/contact", file: "public/contact.html", priority: "0.6" },
  { path: "/privacy", file: "public/privacy.html", priority: "0.5" },
];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// The site is run from Dublin, so a sitemap day is the Dublin calendar day.
// Ireland is UTC+0 in winter and UTC+1 from the last Sunday in March to the
// last Sunday in October; `Intl` applies that rule for us, including both
// clock changes, so no date library is needed.
const DUBLIN_TZ = "Europe/Dublin";
const dublinDay = new Intl.DateTimeFormat("en-GB", {
  timeZone: DUBLIN_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Dublin calendar day of an instant, as YYYY-MM-DD. */
function dublinDate(date) {
  const part = (type) => dublinDay.formatToParts(date).find((piece) => piece.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Today as YYYY-MM-DD in Dublin - the clamp, so no sitemap date is in the future. */
function todayIso(now = new Date()) {
  return dublinDate(now);
}

/** True for a real calendar date in the one format a sitemap accepts here. */
function isIsoDate(value) {
  const text = String(value == null ? "" : value);
  if (!ISO_DATE.test(text)) return false;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** A commit dated ahead of today becomes today. */
function clampDate(date, today = todayIso()) {
  return date > today ? today : date;
}

const shallow = new Map();

/**
 * True for a shallow clone (or no repository): history cannot be trusted.
 * In a depth-1 clone the newest commit has no parent, so git treats it as a
 * root commit and reports it as the last change to EVERY file - which once
 * dated all three pages with the deploy's own date.
 */
function hasNoHistory(root = ROOT) {
  if (shallow.has(root)) return shallow.get(root);
  let empty = true;
  try {
    const out = execFileSync("git", ["rev-parse", "--is-shallow-repository"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    empty = String(out).trim() === "true";
  } catch {
    empty = true;
  }
  shallow.set(root, empty);
  return empty;
}

/** The commit date of one file, or null when git has no usable answer. */
function gitDate(file, { root = ROOT } = {}) {
  if (hasNoHistory(root)) return null;
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", file], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const date = String(out).trim();
    return isIsoDate(date) ? date : null;
  } catch {
    return null;
  }
}

/**
 * The Dublin calendar day of a timestamp ("2026-12-11T15:35:48Z" ->
 * "2026-12-11"), or null. A timestamp without a zone is read as UTC, so the
 * answer never depends on the machine's own time zone. A plain YYYY-MM-DD is
 * already a calendar day and is returned unchanged.
 */
function datePart(value) {
  const text = String(value == null ? "" : value).trim();
  if (ISO_DATE.test(text)) return isIsoDate(text) ? text : null;
  const match = text.match(
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}${match[3] || "Z"}`);
  return Number.isNaN(date.getTime()) ? null : dublinDate(date);
}

/**
 * The home page's one date: the Dublin calendar day of `data_updated_at`, else
 * the last commit of index.html, else the date already published. Never empty,
 * never in the future.
 */
function resolveHomeDate({ dataUpdatedAt = null, root = ROOT, today = todayIso(), git = null, previous = null } = {}) {
  const stamped = datePart(dataUpdatedAt);
  if (stamped) {
    const date = clampDate(stamped, today);
    return { path: HOME.path, file: HOME.file, date, source: stamped > today ? "data-clamped" : "data" };
  }
  const read = git || ((file) => gitDate(file, { root }));
  const commit = read(HOME.file);
  if (commit && isIsoDate(commit)) {
    const date = clampDate(commit, today);
    return { path: HOME.path, file: HOME.file, date, source: commit > today ? "git-clamped" : "git" };
  }
  const kept = datePart(previous);
  if (kept) return { path: HOME.path, file: HOME.file, date: clampDate(kept, today), source: "previous" };
  // No snapshot, no history and no published date: today is the last resort,
  // because a sitemap entry must never carry an empty <lastmod>.
  return { path: HOME.path, file: HOME.file, date: today, source: "build-date" };
}

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The <url> block of one page, capturing the text around its <lastmod>. */
function urlPattern(pagePath) {
  return new RegExp(
    `(<url>\\s*<loc>[^<]*${escapeRegex(pagePath)}</loc>\\s*<lastmod>)([^<]*)(</lastmod>)`
  );
}

/** The home page's <lastmod> as written, or null. */
function sitemapHomeDate(xml) {
  const match = String(xml || "").match(
    /(<url>\s*<loc>https?:\/\/[^/]+\/<\/loc>\s*<lastmod>)([^<]*)(<\/lastmod>)/
  );
  return match ? match[2] : null;
}

/** Replace the home page's <lastmod> with a plain date; add one when it is missing. */
function applyHomeDate(xml, date) {
  const source = String(xml || "");
  const pattern = /(<url>\s*<loc>https?:\/\/[^/]+\/<\/loc>\s*)(?:<lastmod>[^<]*<\/lastmod>\s*)?/;
  const match = source.match(pattern);
  const from = sitemapHomeDate(source);
  if (!match || !date) {
    return { xml: source, change: { path: HOME.path, from, to: date || null, written: false } };
  }
  if (from === date) return { xml: source, change: { path: HOME.path, from, to: date, written: false } };
  const next = source.replace(pattern, () => `${match[1]}<lastmod>${date}</lastmod>\n    `);
  return { xml: next, change: { path: HOME.path, from, to: date, written: true } };
}

/** { "/about": "2026-12-10", ... } read from an existing sitemap. */
function sitemapDates(xml) {
  const dates = {};
  for (const page of PAGES) {
    const match = String(xml || "").match(urlPattern(page.path));
    dates[page.path] = match ? match[2] : null;
  }
  return dates;
}

/**
 * One date per written page: its own commit, else the newest page date, else
 * the date already in the sitemap. `git` and `today` are injectable so a test
 * can pin the rules without a repository.
 */
function resolveDocPageDates({ root = ROOT, today = todayIso(), git = null, previous = {} } = {}) {
  const read = git || ((file) => gitDate(file, { root }));
  const rows = PAGES.map((page) => ({
    path: page.path,
    file: page.file,
    commit: read(page.file),
  }));
  const fromGit = rows
    .filter((row) => row.commit && isIsoDate(row.commit))
    .map((row) => clampDate(row.commit, today))
    .sort();
  const newest = fromGit.length ? fromGit[fromGit.length - 1] : null;

  return rows.map((row) => {
    let date = null;
    let source = "unknown";
    if (row.commit && isIsoDate(row.commit)) {
      date = clampDate(row.commit, today);
      source = row.commit > today ? "git-clamped" : "git";
    } else if (newest) {
      // No commit of its own: share the newest page date, so the pages that
      // fall back all carry one date rather than three guesses.
      date = newest;
      source = "fallback";
    } else if (isIsoDate(previous[row.path])) {
      // No history to read (a shallow clone): keep what the file says.
      date = previous[row.path];
      source = "previous";
    }
    return { path: row.path, file: row.file, date, source };
  });
}

/** Replace the <lastmod> of each written page; leave every other entry alone. */
function applySitemapDates(xml, resolved) {
  let next = String(xml || "");
  const changes = [];
  for (const page of resolved || []) {
    if (!page.date) {
      changes.push({ path: page.path, from: null, to: null, written: false });
      continue;
    }
    const pattern = urlPattern(page.path);
    const match = next.match(pattern);
    if (!match) {
      changes.push({ path: page.path, from: null, to: page.date, written: false });
      continue;
    }
    const from = match[2];
    if (from !== page.date) {
      next = next.replace(pattern, `$1${page.date}$3`);
      changes.push({ path: page.path, from, to: page.date, written: true });
    } else {
      changes.push({ path: page.path, from, to: page.date, written: false });
    }
  }
  return { xml: next, changes };
}

/** Read a sitemap, resolve the dates, and write only when something moved. */
function applyDocPageDatesToFile({ sitemapPath = path.join(ROOT, SITEMAP), ...options } = {}) {
  const xml = fs.readFileSync(sitemapPath, "utf8");
  const previous = sitemapDates(xml);
  const resolved = resolveDocPageDates({ previous, ...options });
  const result = applySitemapDates(xml, resolved);
  if (result.xml !== xml) fs.writeFileSync(sitemapPath, result.xml);
  return { ...result, previous, resolved };
}

/**
 * What is wrong with the sitemap's dates: a bad format, a future date, or a
 * date that disagrees with git. Empty means the file is honest.
 */
function describeProblems(previous, resolved, today = todayIso()) {
  const problems = [];
  for (const page of resolved || []) {
    const current = previous[page.path];
    if (current && !isIsoDate(current)) {
      problems.push(`${page.path}: <lastmod>${current}</lastmod> is not a YYYY-MM-DD date`);
    } else if (current && current > today) {
      problems.push(`${page.path}: <lastmod>${current}</lastmod> is in the future (today is ${today})`);
    } else if (page.date && current !== page.date) {
      problems.push(
        `${page.path}: the sitemap says ${current || "nothing"}, git says ${page.date}`
      );
    } else if (!page.date && !current) {
      problems.push(`${page.path}: no date from git and none in the sitemap`);
    }
  }
  return problems;
}

module.exports = {
  PAGES,
  SITEMAP,
  ROOT,
  isIsoDate,
  dublinDate,
  todayIso,
  clampDate,
  hasNoHistory,
  gitDate,
  sitemapDates,
  resolveDocPageDates,
  applySitemapDates,
  applyDocPageDatesToFile,
  describeProblems,
  HOME,
  datePart,
  resolveHomeDate,
  sitemapHomeDate,
  applyHomeDate,
};
