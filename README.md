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

## Built with

Hand-written **HTML / CSS / JavaScript** on **Cloudflare Pages**, with **Cloudflare Pages Functions** for the public JSON API, **Node** automation behind the scrapers and a weekly **GitHub Actions** run refreshing the committed data. No database, no accounts, no sign-up.

---

*Figures correspond to weekly RBI reporting dates. Personal, reference use.*
