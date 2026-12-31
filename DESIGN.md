# Design system - RBI Weekly Dashboard

This is the real design system in this repository. It is IBM Carbon's
principles applied to this dashboard's dense, institutional "reserve terminal"
look: flat surfaces, hairline borders, restrained colour, one accent for
interaction and identity, a real type scale, and explicit spacing and radius
steps. Every value below is read from the source; the guard is
`tests/design-tokens.test.mjs`.

## Where the tokens live

| Layer | File | Lines | What it holds |
| --- | --- | --- | --- |
| Shared tokens | `public/styles.css` `:root` | 47-63 | radius, width, fonts, body size, type scale, spacing scale, peer-dot colours, easing |
| Dark theme | `public/styles.css` `:root[data-theme="dark"]` | 65-110 | every colour and shadow token for dark |
| Light theme | `public/styles.css` `:root[data-theme="light"]` | 112-150 | every colour and shadow token for light |
| Semantic tokens | `public/styles.css` `:root[data-theme]` | 153-165 | Carbon-style `--color-surface`, `--color-surface-elevated`, `--color-border`, `--color-text`, `--color-text-secondary`, `--color-link`, `--color-hover`, `--color-focus`, `--color-success`, `--color-warning`, `--color-error` and their aliases, mapped onto the palette above for both themes |
| Component tokens | `public/dashboard.css` | 34-48, 388-398, 506-520, 622, 772, 805-808, 912-920, 1106-1140, 1554-1557 | scoped `--gs-*`, `--jr-*`, `--rs-*`, `--ac-*`, `--ss-*`, `--stp-*`, `--gl-*` defaults, with host overrides in `public/styles.css` (lines 447-448, 525-531, 549, 575, 897, 1099-1105) |
| Embed tokens | `public/embed/this-week.css` `:root` | 10-31 | its own literal `--wed-*` palette for dark and `prefers-color-scheme: light`; the embed loads in an iframe and cannot inherit the site's variables, and its behaviour is unchanged |
| 404 tokens | `public/404.css` `:root` | 18-57 | its own literal palette, `data-theme="dark"` / `data-theme="light"` overrides from the saved choice, `prefers-color-scheme: dark` fallback, and shared `--print-*` tokens; the page loads `theme-init.js` and still renders without the app stylesheet |

`public/theme-init.js` sets `data-theme` on `<html>` before first paint: a
stored `rbi-theme` of `dark` or `light` wins, otherwise automatic follows
`prefers-color-scheme`. The header theme button cycles automatic -> the
opposite theme -> the other explicit theme -> automatic; automatic removes the
stored key, so every choice survives a reload. The dark and light blocks
override the same token names, so components never branch on theme.

## Shared tokens (`public/styles.css:47-63`)

- Radius: `--r2: 7px` (controls), `--r3: 10px` (cards), `--pill: 999px`
- Measure: `--w: 1180px` (content column)
- Type: `--font` Inter (self-hosted variable 400-800 with the metric-matched
  `Inter Fallback`), `--mono` DM Mono (self-hosted 400 and 500), `--fs-body: 14px`
- Type scale: `--type-micro: 11px`, `--type-caption: 12px`, `--type-small: 13px`,
  `--type-body: 14px`, `--type-lead: 16px`, `--type-title: 19px`,
  `--type-metric: 22px`, `--type-display: 24px`
- Spacing scale: `--space-1: .25rem`, `--space-2: .5rem`, `--space-3: .75rem`,
  `--space-4: 1rem`, `--space-5: 1.25rem`, `--space-6: 1.5rem`, `--space-8: 2rem`,
  `--space-10: 2.5rem`; `--icon-size: 16px` (Lucide icon size; stroke stays 2px)
- Peer-dot colours (fixed in both themes): `--peer-ind: #f59e0b`,
  `--peer-bra: #2fb67c`, `--peer-chn: #f97070`, `--peer-rus: #8b9bb4`
- Motion: `--ease-out: cubic-bezier(.2,.9,.3,1)`; state changes ease 150-300ms
  and nothing animates layout

## Colour tokens (`public/styles.css:65-150`)

| Token | Dark | Light | Used for |
| --- | --- | --- | --- |
| `--bg` | `#070b15` | `#f1f3f7` | page background |
| `--surface` | `#0d1526` | `#ffffff` | header, cards |
| `--surface2` | `#111c31` | `#f4f6fa` | nested/secondary surface |
| `--border` / `--border2` / `--border3` | `rgba(148,163,184,.13 / .28 / .4)` | `rgba(15,30,55,.11 / .22 / .35)` | hairline, hover/strong, stronger edges |
| `--ink` / `--ink2` / `--ink3` | `#e9eff8` / `#a2b2c9` / `#7d8da6` | `#101d33` / `#4d5e78` / `#5c6d85` | primary, secondary, quiet text |
| `--brand` / `--brand2` | `#e9b949` / `#f6cf7e` | `#9a5e06` / `#7a4a04` | accent, hover/link accent |
| `--on-brand` | `#241a04` | `#ffffff` | text on the accent fill |
| `--brand-soft` / `--brand-line` | `rgba(233,185,73,.13 / .4)` | `rgba(180,112,10,.1)` / `rgba(154,94,6,.45)` | accent wash and accent border |
| `--active-bg` / `--active-fg` | `#e9b949` / `#241a04` | `#d9a02c` / `#332106` | the one primary button fill |
| `--sel-bg` / `--sel-fg` / `--sel-line` | `rgba(233,185,73,.18)` / `#f6cf7e` / `rgba(233,185,73,.38)` | `rgba(180,112,10,.13)` / `#7a4a04` / `rgba(154,94,6,.35)` | selected tabs, nav, chips |
| `--pos` / `--neg` | `#3ecf8e` / `#fb7d7d` | `#047857` / `#c22b2b` | up/down semantics |
| `--pos-c` / `--neg-c` | `#2fb67c` / `#f97070` | `#10a06e` / `#e04545` | chart up/down lines |
| `--warn-fg` / `--warn-bg` | `#eec06a` / `rgba(238,192,106,.12)` | `#965b00` / `rgba(217,160,44,.16)` | stale/warning |
| `--info-fg` / `--info-bg` | `#7fbdf0` / `rgba(96,165,250,.13)` | `#1d5fb0` / `rgba(37,99,235,.09)` | info notes |
| `--sel` | `rgba(233,185,73,.32)` | `rgba(210,150,40,.25)` | text selection |
| `--console-bg` | `#050910` | `#f8fafd` | log console |
| `--shadow-sm` / `--shadow` / `--shadow-lg` | `0 1px 2px rgba(3,7,18,.4)` / `0 2px 10px -4px rgba(3,7,18,.55)` / `0 12px 28px -12px rgba(2,5,14,.7)` | `0 1px 2px rgba(16,30,55,.06)` / `0 2px 10px -6px rgba(16,30,55,.16)` / `0 12px 26px -14px rgba(16,30,55,.25)` | elevation |
| `--chip-pos-bg` / `--chip-pos-fg` | `#3ecf8e` / `#04170f` | `#047857` / `#ffffff` | positive verdict chip |
| `--chip-neg-bg` / `--chip-neg-fg` | `#fb7d7d` / `#2b0808` | `#b3261e` / `#ffffff` | negative verdict chip |
| `--row-hover` / `--row-latest` | `rgba(148,163,184,.06)` / `rgba(233,185,73,.05)` | `rgba(15,30,55,.045)` / `rgba(180,112,10,.05)` | table row hover / latest row |
| `--chart-tick` / `--chart-grid` / `--chart-legend` | `#8b9bb4` / `#5f7089` / `#aab8cc` | `#64748b` / `rgba(15,30,55,.07)` / `#5a6a82` | chart axes, grid, legend |
| `--chart-gold` / `--chart-blue` / `--chart-violet` / `--chart-teal` / `--chart-amber` / `--chart-neutral` | `#eab308` / `#60a5fa` / `#a78bfa` / `#5eead4` / `#fbbf24` / `#9ca3af` | `#eab308` / `#3b82f6` / `#8b5cf6` / `#2dd4bf` / `#f59e0b` / `#64748b` | chart series |
| `--chart-fng-*` / `--chart-track` / `--chart-grid-strong` / `--chart-ridge-fill` | Fear & Greed bands (`#3ecf8e`, `#f59e0b`, `#eab308`, `#a3e635`, `#22c55e`), track and ridge tokens | lighter bands (`#047857`, `#b45309`, `#a16207`, `#4d7c0f`, `#15803d`) and track/ridge tokens | Fear & Greed, track, ridge |
| `--peer-ind` / `--peer-bra` / `--peer-chn` / `--peer-rus` | `#fbbf24` / `#60a5fa` / `#5eead4` / `#fb7d7d` | `#b45309` / `#2563eb` / `#0f766e` / `#b91c1c` | peer-table dots and swatches |
| `--tt-bg` / `--tt-t` / `--tt-b` / `--tt-border` | `rgba(10,17,34,.97)` / `#eef3fb` / `#c9d6ea` / `rgba(148,163,184,.35)` | `rgba(255,255,255,.98)` / `#101d33` / `#41516a` / `rgba(15,30,55,.18)` | chart tooltip |

The Carbon-style semantic aliases live in `:root[data-theme]`
(`public/styles.css:153-165`): `--color-surface` / `--color-surface-elevated`
(`--surface` / `--surface2`), `--color-border` / `--color-border-strong`,
`--color-text` / `--color-text-secondary` / `--color-text-muted`,
`--color-link` / `--color-link-hover`, `--color-hover`, `--color-focus`,
`--color-success`, `--color-warning`, `--color-error`, `--color-info`, plus
the older `--color-bg`, `--color-surface-2`, `--color-text-2`,
`--color-text-3`, `--color-border-2`, `--color-accent`, `--color-accent-soft`,
`--color-positive` and `--color-negative` names kept for existing callers.
They resolve differently in the two themes because both theme blocks define
the underlying palette.

## Embed and 404 palettes

- `public/embed/this-week.css`: dark `--wed-bg: #0d1526`, `--wed-ink: #eef3fb`,
  `--wed-dim: #9fb0c9`, `--wed-line: rgba(148,163,184,.28)`,
  `--wed-up: #2fb67c`, `--wed-down: #f97070`, `--wed-link: #6ea8ff` (lines 12-18);
  light `--wed-bg: #ffffff`, `--wed-ink: #0e1a2b`, `--wed-dim: #56657c`,
  `--wed-line: rgba(15,30,51,.14)`, `--wed-up: #0f6b42`,
  `--wed-down: #bf2d2d`, `--wed-link: #1450b4` (lines 23-29). Literal on purpose:
  an iframe cannot rely on variables from the host page.
- `public/404.css`: light `--ink: #16171a`, `--muted: #5d626b`, `--bg: #f6f7f9`,
  `--card: #ffffff`, `--line: #e2e5ea`, `--accent: #1f6b47` (lines 18-26,
  45-52); dark `--ink: #e9ecf1`, `--muted: #9aa2ae`, `--bg: #0d0f13`,
  `--card: #151a20`, `--line: #252b33`, `--accent: #6cc79a` (lines 27-44).
  `public/theme-init.js` applies a saved light/dark choice through
  `:root[data-theme]`; with no saved choice the OS media query decides. Print
  paper is fixed through `--print-bg`, `--print-fg` and `--print-muted`
  (lines 53-57, 88-93).

## Rules the code already follows

- **Surfaces**: `body` paints `var(--bg)` and text `var(--ink)` with
  `var(--fs-body)` 14px and line-height 1.5 (`public/styles.css:135-139`).
  Cards use `var(--surface)` with a 1px `var(--border)` and `var(--shadow)`
  (e.g. `.doc-card`, `public/pages.css:160-166`); nested blocks use
  `var(--surface2)` (e.g. `.mctx`, `public/styles.css:464`). The header is
  `color-mix(in srgb, var(--surface) 88%, transparent)` over a 10px blur with a
  `var(--border)` bottom line (`public/styles.css:205-206`). The console uses
  `var(--console-bg)`.
- **Borders**: 1px hairlines in `var(--border)`; hover and stronger edges move
  to `var(--border2)` or `var(--brand-line)`; cards use `--r3`, controls
  `--r2`, pills `--pill`. Never a border colour outside the token set (known
  gaps are listed below).
- **Text shades**: `--ink` for primary text and figures, `--ink2` for
  secondary copy, `--ink3` for captions, notes and the quietest text. The
  palette comments record the measured contrast: dark `--ink3` is 5.41:1 on
  `--surface`, 5.05:1 on `--surface2` and 5.84:1 on `--bg`; light `--ink3` is
  5.27:1 on `--surface`, 4.88:1 on `--surface2` and 4.75:1 on `--bg`
  (`public/styles.css:79-82`, `124-127`). Verdict chips use
  `--chip-*-fg` on `--chip-*-bg` because white on the 500-level green/red is
  1.9:1 and an 11px bold chip needs 4.5:1 (`public/styles.css:88-90`).
- **One accent for the main action**: `--brand` (with `--brand2`) marks links,
  hover and focus. The only solid primary fill is `.btn` with
  `background: var(--active-bg); color: var(--active-fg)` (`public/styles.css:334-339`).
  Selected tabs, nav links, chips and rows use the quiet selection wash
  `--sel-bg` / `--sel-fg`, never the button fill (pinned by
  `tests/deslop-design.test.mjs`). `--on-brand` is the text colour on a brand
  fill.
- **Theme switching**: only the two token blocks change; components and chart
  code consume the tokens (`--color-*` aliases plus the chart/peer/FNG tokens).
  `public/theme-init.js` resolves automatic/system or the stored choice before
  first paint; `public/app.js` cycles and repaints the charts in place.
- **Chart colours**: every chart colour is a token defined in both themes;
  `public/app.js` reads them through `CH_VARS` (`--pos-c`, `--neg-c`,
  `--chart-tick`, `--chart-grid`, `--chart-legend`, `--chart-gold`,
  `--chart-blue`, `--chart-violet`, `--chart-teal`, `--chart-amber`,
  `--chart-neutral`, `--chart-peer-*`, `--chart-fng-*`, `--chart-track`,
  `--chart-grid-strong`, `--chart-ridge-fill`, tooltip tokens and `--surface`)
  and repaints in place on a theme change. No colour literals remain in chart
  code; `tests/theme-tokens.test.mjs` enforces it and measures the contrast.
- **Focus rings**: one global `:focus-visible` rule gives a 2px solid
  `var(--brand)` outline with 2px offset (`public/styles.css:171`); component
  rules keep the same colour and 1px or 3px offsets where they sit in tighter
  boxes (e.g. `public/styles.css:358`, `1122`). `forced-colors` gets a
  system-colour `Highlight` outline (`public/styles.css:1148-1156`).
- **44 px touch targets**: interactive controls are 44px tall (`height: 44px`
  or `min-height: 44px` appears 27 times in `public/styles.css` and 5 times in
  `public/pages.css`): nav links, tabs, buttons, theme toggle, Menu summary,
  stepper/select controls, coarse-pointer links and disclosures.
- **Type scale**: body text is 14px; labels/captions use `--type-caption`,
  controls `--type-small`, leads `--type-lead`, titles `--type-title`,
  metrics `--type-metric`, displays `--type-display`. Headings use Inter at
  weights 500-800 with negative tracking; figures use DM Mono with
  `font-variant-numeric: tabular-nums`.
- **Elevation**: `--shadow-sm` for small controls, `--shadow` for cards and
  the scrolled header, `--shadow-lg` for large overlays; print sets
  `box-shadow: none`.
- **Embed**: one stylesheet (`public/embed/this-week.css`), no script, no
  shared tokens, and its own palette for dark and light. The deployed CSP for
  `/embed/*` in `public/_headers` allows only Cloudflare's injected analytics
  beacon; the markup itself carries no script.
- **Print**: `@page { size: auto; margin: 12mm }` and `@media print` in
  `public/styles.css:204-238` turn the dashboard into a plain report: chrome,
  buttons, logs and actions are hidden, charts print at 190px, cards avoid
  page breaks and lose their shadows, and links print black. Paper colours are
  fixed in both themes through the shared `--print-bg` / `--print-fg` /
  `--print-line` / `--print-muted` tokens (`#fff`, `#111`, `#ccc`, `#555`).
  `public/pages.css` and `public/404.css` carry their own print rules.
- **404**: standalone palette and system fonts, light and dark by
  `prefers-color-scheme` (`public/404.css`), and it loads `theme-init.js` so a
  saved light/dark choice also applies there.

## Rules to keep

1. **No raw values in new code.** Use a token from `public/styles.css`. If a
   value has no token, add a real token that keeps the same computed value, or
   leave it and list it in the Known gaps below (the guard requires both the
   gap entry and the DESIGN.md line).
2. **One accent for the main action.** `--brand` for links and focus, and
   `--active-bg` / `--active-fg` only for the primary button; selected states
   stay on `--sel-bg` / `--sel-fg`.
3. **Contrast on the real backgrounds.** Verify body-sized text on `--bg`,
   `--surface` and `--surface2` against WCAG AA 4.5:1, and small bold chips on
   their own `--chip-*-bg` at 4.5:1. Record the measured ratio in the token
   comment when a colour changes.
4. **44 px touch targets** for interactive controls, including coarse-pointer
   links and disclosures.
5. **Focus rings** keep the 2px `var(--brand)` `:focus-visible` outline.
6. **Use the real type scale** (`--type-*`) and the real spacing scale
   (`--space-*`) instead of new literals; do not add a one-off step.
7. **The embed and the 404 stay standalone.** They keep their own `:root`
   token blocks and load no site stylesheet.
8. **Run the guard** after any CSS change: `node --test tests/design-tokens.test.mjs`
   (also part of `npm test`).
9. **One icon set and one status voice.** Lucide icons use `--icon-size` (16px)
   and a 2px stroke; no tick, cross, warning or info glyphs in user text.
   Status messages use words (`OK -`, `Error -`, `Warning -`, `Note -`) and
   pair any signal colour with those words.
10. **Long names wrap.** `body` uses `overflow-wrap:anywhere`; a long unbroken
    economy or fund name must wrap inside its card, not spill past a phone.
11. **A failed weekly load stays labelled.** The vintage line keeps "Showing the
    last saved snapshot - the latest data could not be loaded." even after a
    later macro refresh rewrites the rest of the vintage text.

## Guard: `tests/design-tokens.test.mjs`

The test scans `public/styles.css`, `public/pages.css` and
`public/dashboard.css`. It skips custom-property declarations (the token
layer), ignores `var()` fallbacks and `calc()`/`clamp()`/`min()`/`max()` built
from tokens, and fails on any colour, `font-size`, `border-radius` or spacing
(`margin*`, `padding*`, `gap`, `row-gap`, `column-gap`) literal that is not in
its allowlist. The allowlist is exactly the Known gaps below, and the test
fails if an allowlist entry no longer appears in the CSS or is missing from
this file. A failure names `file:line property: value`.

`public/embed/this-week.css` and `public/404.css` are not scanned: they are
standalone token layers whose palettes are literal on purpose (see above).

## Known gaps

Raw values that have no matching token and keep their current computed value.
Each entry is `value` (line numbers) in the file named in the heading. They
are allowed by the guard; do not add new ones without a token.

### `public/styles.css`

- **font-size**: `.6em` (543); `1.45rem` (773); `12.5px` (235, 279, 348, 383, 591, 622, 638, 761, 803, 828, 972); `13.5px` (327, 330, 462, 479, 530, 710, 989); `14.5px` (225); `15px` (996); `17.5px` (440, 932); `17px` (518, 612, 982); `18px` (222); `21px` (1103)
- **radius**: `2px` (409, 667, 964, 968); `3px` (235, 1089); `4px` (501); `50%` (258, 385); `5px` (520); `6px` (149, 741, 833); `8px` (219, 709); `99px` (784, 785)
- **spacing**: `-1px` (143, 163); `.15rem` (681, 829); `.1rem` (520, 741, 913, 987); `.2rem` (735, 1104); `.35rem` (385, 437, 444, 455, 477, 520, 740, 753, 951); `.3rem` (179, 331, 382, 443, 507, 613, 741, 770, 895, 1086); `.42rem` (395); `.45rem` (157, 234, 317, 330, 335, 372, 435, 445, 533, 537, 684, 752, 781, 789, 907, 950, 971); `.4rem` (252, 329, 395, 518, 544, 622, 728, 806, 837, 850, 860, 959, 997, 1109); `.55rem` (227, 292, 364, 372, 628, 656, 693, 881, 963, 1099); `.62rem` (554); `.65rem` (217, 992); `.6rem` (300, 390, 476, 578, 620, 656, 707, 716, 772, 782, 818, 895, 953); `.7rem` (210, 277, 279, 319, 329, 687, 711, 780, 820, 895, 929, 963, 967, 972, 980, 985, 1101); `.85rem` (300, 346, 377, 420, 994, 1086); `.8rem` (211, 234, 312, 355, 377, 614, 618, 712, 820, 914, 994, 1109); `.95rem` (430, 803, 1101); `.9rem` (153, 279, 462, 554, 610, 627, 638, 913); `1.05rem` (336, 430, 1099); `1.15rem` (924, 1086); `1.1rem` (279, 327, 424, 524, 609, 614, 628, 800, 1056, 1099); `1.2rem` (290, 314, 360, 370, 760, 979); `1.35rem` (461); `1.3rem` (290, 314, 360, 370, 461, 473, 527, 609, 614, 906, 979); `1.75rem` (290, 314, 360, 370, 422, 426, 461, 470, 473, 615, 894, 905, 920, 979); `12px` (711); `14px` (696); `2.8rem` (521); `2px` (283, 326, 499, 596, 827, 833); `3.5rem` (517); `3px` (229, 230, 326, 499); `3rem` (626, 692); `4.5px` (661); `4px` (683, 959); `4rem` (265); `5px` (833)

### `public/pages.css`

- **font-size**: `0.76rem` (361); `0.78rem` (335); `0.82em` (265); `0.82rem` (399); `0.84rem` (319); `0.85rem` (354); `0.88rem` (303); `0.92rem` (235); `0.9rem` (205, 243); `1.02rem` (194); `1.55rem` (170); `12.5px` (93, 119, 413); `14.5px` (54); `1rem` (179); `2rem` (170)
- **radius**: `3px` (92); `4px` (268)
- **spacing**: `0.06em` (269); `0.22rem` (297); `0.2rem` (230); `0.32em` (269); `0.35rem` (125, 186, 234, 447); `0.3rem` (277); `0.42rem` (222); `0.45rem` (406); `0.4rem` (178, 348); `0.55rem` (276, 368); `0.65rem` (32, 286); `0.6rem` (193, 368); `0.7rem` (15, 286); `0.85rem` (241, 311); `0.8rem` (25, 91, 211); `0.95rem` (409); `0.9rem` (216, 325, 326, 444, 447); `1.15rem` (217, 277); `1.1rem` (348); `1.2rem` (118, 325); `1.35rem` (407); `1.3rem` (398); `2.2rem` (157, 200); `2.6rem` (193); `3.2rem` (439); `3px` (79, 83); `3rem` (165)

### `public/dashboard.css`

- **font-size**: `.6em` (1315); `1.12em` (1160); `12.5px` (766, 1447); `13.5px` (732); `1px` (79); `26px` (1446); `2px` (306)
- **radius**: `4px` (1156); `6px` (1197); `8px` (634, 708)
- **spacing**: `-1px` (91, 743, 902, 1072, 1328, 1342); `.4em` (1313); `0.6rem` (1563); `0.8rem` (1563); `10px` (110, 273, 811); `12px` (110); `18px` (765); `1px` (248, 706); `2px` (526, 1129, 1447); `3px` (1111, 1128, 1196); `4px` (209, 1110, 1142); `5px` (773, 1141); `6px` (76, 707, 756); `8px` (105, 270, 273, 773, 1354); `9px` (707)

## Changes in the token migration

- Values that matched an existing token were replaced with the token:
  `font-size` 12/13/14/16/19/22/24px → `--type-caption`/`--type-small`/
  `--type-body`/`--type-lead`/`--type-title`/`--type-metric`/`--type-display`;
  spacing `.25/.5/.75/1/1.25/1.5/2/2.5rem` → `--space-1`…`--space-10`;
  radius `999px` → `--pill` in `public/dashboard.css`. Computed values are
  unchanged.
- Added `--peer-ind`, `--peer-bra`, `--peer-chn`, `--peer-rus` to the shared
  `:root` block with the exact colours previously written in the four
  `[data-peer-dot]` rules; those rules now use the tokens.
- No colour, layout, copy, data, print or embed rule changed visually.
