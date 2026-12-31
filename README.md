# RBI Weekly Dashboard

The Reserve Bank of India's weekly numbers - foreign exchange reserves, gold, the rupee and the markets - in one readable place.

**Live:** https://rbiweeklydashboard.pages.dev

## Watch it

A 30-second trailer - click the poster to play:

[![Play the RBI trailer](brag-output/brag.jpg)](brag-output/brag.mp4)

## What you can see

- **The week at a glance** - reserves, gold, the rupee against the dollar and euro, and the main market indexes, each with its move on the previous week
- **History** - trend lines and searchable tables, switchable between 10, 26 and 52 weeks, with the whole fetched history as a CSV download
- **Compare any two weeks** - pick two Fridays and see every headline metric's absolute and percent move, with a shareable link
- **Context** - crude-oil import estimates, FII flows, the repo path with the live 10Y yield, REER, reserves composition, and RBI and Fed decisions marked on the rupee chart
- **The world's biggest borrowers** - a quarterly World Bank ranking of external debt, with India's rank, its maturity split and a debt-to-reserves cover comparison
- **A PM CARES section** - a snapshot of the COVID-era relief fund from its audited accounts
- **Zoomable charts, PNG export, sticky headers, date filters and keys 1–5**
- **Installable and offline-friendly** - the app shell opens offline; data loads once the connection returns

## How it stays current

A scheduled job runs once a week, after Friday's RBI report. It pulls the RBI weekly figures, the World Bank ranking, the forward-book series, FII/DII flows, the rupee and index closes, crude imports and the macro tiles, and writes them into committed JSON files. The push that follows is what deploys the site, so the page serves what the job fetched.

Every figure on the page prints the date it was fetched, in plain words, in the panel above the charts. The page itself reads only those committed files - no browser scrape - and the public JSON API at `/data/*.json` serves the same figures through the Pages Functions in `functions/`. A source that is down for an hour keeps its last good figure and says so, instead of freezing the site or failing the deploy.

## Idempotency and corrected-source policy

Running any pipeline command or data write twice with the same source data gives the same result: the same keys, the same row counts and the same numbers. There is no SQL database and no D1 table - every dataset is a JSON file (or a single KV blob), keyed as follows.

| Dataset / writer | Key | Second run with same data | Corrected value for an existing key |
| --- | --- | --- | --- |
| `public/rbi-data.json` (`fetch-all.js`) | `date` (as-on Friday) | No new row, no re-stamp; prior text returned verbatim | **Stored week wins**: the scrape only adds dates newer than the newest stored week. Correcting a stored week is a manual edit. |
| `public/fii-dii-history.json` (`snapshot-fii-dii.js`) | `date`, field-wise | Prior text returned; no timestamp-only diff | Same date updates the fields in place (newer value wins). |
| `public/sentiment-history.json` (`snapshot-sentiment.js`) | Dublin `date` | Prior text returned; one row per day | Same day's row is replaced in place. |
| `FWD_SERIES` (`update-fwd-series.js`, `update-fwd-monthly.js`) | `YYYY-MM` month | No write (`text: null`) | Matching month upgraded to the official figure; half-yearly report anchors are **kept** over a differing Bulletin figure. |
| `public/macro-snapshot.json` (`snapshot-macro.js`) | source `id` | Prior text returned when only scrape stamps moved | Fresh payload replaces the source; a failed/guarded source keeps its prior copy, marked stale. |
| `public/external-debt.json` (`fetch-debt-rankings.js`) | payload (no run stamp) | Identical bytes, write skipped | Live payload replaces; API failure keeps the prior live copy. |
| `public/reserves-peers.json` + baked table (`fetch-reserves-peers.js`) | country `iso3` + year | Prior JSON kept and table unchanged | Live series replaces; failed country keeps its committed series, marked stale. |
| Decomposition fields (`backfill-decomp.js`) | `date` + field | Only null/zero fields are filled; a rerun adds nothing | First stored value is never overwritten. |
| `public/forex-reserves/*`, `this-week`, `embed`, sitemap, feed, icons (`make-week-pages.js`, `make-rss.js`, `make-icons.js`) | generated from `rbi-data.json` | Pure function of the data; `writeIfChanged` skips identical bytes | Regenerated from the new data. |
| `data-sync` KV blob `rbi-data-sync/records` | `date` row key | Identical payload is not written again (`savedAt` unchanged) | Incoming same-date row overwrites in place; stored dates not in the request are kept; duplicates are collapsed. |
| Browser local state (`public/app.js`) | `rbi-sync-cache-v1` PM CARES rows; `rbi-theme`; `rbi-macro` | No write when rows/values are unchanged; theme/macro values are deterministic | New PM CARES rows replace the cached set. |

Concurrency:

- Every local pipeline CLI shares one cross-process lock file, `.refresh.lock` (gitignored; `scripts/lib/write-guard.js`). A second run waits up to 120 s for the first, then re-reads what it wrote; after that it fails clearly with `LOCK_BUSY`. A lock older than 2 hours from a crashed run is reclaimed. Writes are atomic (temp file + rename), and `writeIfChanged` leaves identical files untouched.
- The scheduled workflow serializes its runs with `concurrency: group: refresh-data, cancel-in-progress: false`, and its commit step runs `git add -u` and commits only when the staged diff is non-empty.
- `data-sync` serializes overlapping POSTs inside one Worker isolate (second waits for the first). Cloudflare KV has no cross-isolate compare-and-swap, so two writes in different isolates are last-write-wins on the whole blob; rows are still deduped by date and cannot duplicate. Closing that fully would need D1 or a Durable Object; this repo binds only KV.

## Built with

Hand-written **HTML / CSS / JavaScript** on **Cloudflare Pages**, with **Cloudflare Pages Functions** for the public JSON API, **Node** automation behind the scrapers and a weekly **GitHub Actions** run refreshing the committed data. No database, no accounts, no sign-up.

---

*Figures correspond to weekly RBI reporting dates. Personal, reference use.*
