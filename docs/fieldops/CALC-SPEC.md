# Quick Charge Calc

**Version:** 3.0
**Date:** 2026-12-06
**Status:** Closed design, implemented 2026-12-06 (automated verification) — Calc v2: charge rules per manufacturer + line diameters.

## Purpose

A standalone refrigerant-charge calculator, available from the bottom bar's **Calc** item (see `/docs/fieldops/NAVIGATION.md`) — not fused into Weigh-In, since a technician may need it at any moment, from anywhere in the app, outside any specific visit's context.

## Inputs (one screen, no mode switch)

- **FT1 / FT2** — the two lineset length marks printed on the 24 V cable between the outdoor and indoor unit, in either order (the difference is always positive).
- **Total lineset ft** — below a subtle "or" divider.
- **Mutually exclusive:** typing Total clears FT1/FT2; typing FT1/FT2 clears Total. With both marks entered, Total shows the computed length as a grey placeholder ("= 55 ft").
- **Manufacturer** — the manufacturers that have a charge rule, then **+ New**. With no visit context, the initial manufacturer is the first in the list.
- Then only the inputs the manufacturer's rule needs (`/docs/shared/CATALOG.md`, Charge rules):

| Manufacturer | Inputs |
|---|---|
| Lennox, Trane | Liquid OD (default 3/8) · Factory length (Standard lengths + **+ Custom**, as today; default from the rule: Lennox 30 ft, Trane 15 ft) |
| Goodman | Liquid OD (default 3/8) · Suction OD (no default) |
| Daikin | Tonnage (1.5, 2, 2.5, 3, 3.5, 4, 5; no default) · Liquid OD (default 3/8) · Suction OD (no default) |
| + New | oz/ft · Refrigerant · Factory length (unchanged from v2; no line sizes) |

Liquid OD options: 1/4, 5/16, 3/8, 1/2. Suction OD options: 5/8, 3/4, 7/8, 1-1/8. The options are the same for every manufacturer; the rule's data decides which combinations have a value.

## Formula

Per the manufacturer's rule (`/docs/shared/CATALOG.md`, Charge rules), with `L` = lineset ft:

- **ABSOLUTE** (Lennox): `rate(liquid) × L − 0.60 × factory length`. May be negative.
- **INCREMENTAL** (Trane, Goodman, + New): `(L − factory length) × rate`; `L` at or below the factory length → 0.
- **TABLE** (Daikin): `additional_oz` for tonnage × liquid × suction × length, linear interpolation between the 5 ft rows, starting from 0 oz at 15 ft when the combination has no 15 ft row. `L` ≤ 15 → 0.

## Result

Signed oz, one decimal (half away from zero, the existing rounding; a whole number shows without ".0"). Only an ABSOLUTE rule can produce a negative result: it shows as **Remove X oz**. A zero result shows **0 oz** with the note "Within factory length — no adjustment." (replaces v2's "Lineset shorter than factory baseline — no refrigerant to add."). The refrigerant badge shows the rule's refrigerant (Lennox, Trane: R-454B; Goodman, Daikin: R-32), or the refrigerant typed with + New.

## Breakdown

No manufacturer name. `|FT1 − FT2| = 55 ft` when using marks, then one line naming the rule applied:

- ABSOLUTE: `0.60 oz/ft × 40 ft − 0.60 oz/ft × 30 ft = 6 oz`
- INCREMENTAL: `40 ft − 15 ft = 25 ft extra` · `0.58 oz/ft × 25 ft = 14.5 oz`
- TABLE: `Daikin table 3 ton 3/8×7/8 @ 40 ft = 16 oz`

## No value and warnings

Nothing blocks; a warning shows below the result.

| Case | Result | Text |
|---|---|---|
| The rule has no rate for the chosen line size | no value | "No manufacturer rate for this line size." |
| Daikin: the combination is not in the table | no value | "Line size not in Daikin table." |
| Daikin: `L` past the combination's last AC row (100 ft for most; see CATALOG) | no value | "Beyond manufacturer table." |
| `L` above the rule's long-line limit (Lennox 50, Trane 150, Goodman 79 ft) | value shown | "Long line — check the manufacturer's long-line requirements." |

Until a required input is chosen (Suction OD, Tonnage), the result shows "—" as today.

**Charge rules not on the phone yet** (its cached catalog predates v3, e.g. it has been offline since the update): the Manufacturer list has only + New, and instead of a result the Calc shows "Charge rules not loaded — connect once to update." A + New calculation still shows its result. The next catalog refresh with a connection loads the rules.

## Worked examples

The code pass must reproduce these exactly.

| Manufacturer | Line | Factory length | L | Result |
|---|---|---|---|---|
| Lennox | 3/8 | 30 | 40 | +6.0 |
| Lennox | 3/8 | 30 | 25 | −3.0 (Remove 3 oz) |
| Trane | 3/8 | 15 | 40 | +11.8 |
| Trane | 3/8 | 15 | 10 | 0 |
| Goodman | 3/8 × 7/8 | 15 (fixed) | 40 | +14.5 |
| Goodman | 3/8 × 7/8 | 15 (fixed) | 12 | 0 |
| Daikin 2 ton | 3/8 × 3/4 | — | 50 | +24 |
| Daikin 2 ton | 3/8 × 3/4 | — | 52 | +24.8 (between 50 ft = 24 and 55 ft = 26) |
| Daikin 3 ton | 3/8 × 7/8 | — | 40 | +16 |

## Relationship to Weigh-In

Weigh-In (`/docs/fieldops/workspace/WEIGHIN-SPEC.md`, Step 2) shares the same `chargeAdjust` rules and fixed line-size lists (`frontend/pwa/src/lib/lineset.mjs`), reading `TABLE` tonnage from the system's saved outdoor model and persisting per-system `liquid_od` / `suction_od` on `weigh_in_data`. Calc remains the context-free tool, usable outside a visit; it stores nothing.

## Presentation

Small overlay anchored to the bottom-right of the screen (one-handed reach), dismissed by tapping the backdrop — not a full-width sheet, not a centered modal. Sized to fit its single screen.

## Hosting (standalone page)

Product decision 2026-12-10: Calc v3 is also published on its own, the same way as Guided (`/docs/fieldops/GUIDED-SPEC.md`, Hosting), so it can be used in the field without FieldOps.

- **Where:** a separate Netlify site, `fieldops-calc`. It hosts only the standalone Calc page; it never serves or calls the pilot or FieldOps.
- **Access:** open by link, no sign-in, not indexed: `X-Robots-Tag: noindex, nofollow` on every path and `<meta name="robots" content="noindex, nofollow">` in the page.
- **Presentation:** the same Calc screen as a full page (no backdrop, no Close). Inside FieldOps it stays the overlay above.
- **Charge rules:** a snapshot (`frontend/calc/data/charge-rules.snapshot.json`, `npm run calc:rules-snapshot`) of the same rows `GET /catalog/charge-rules` returns, taken from the worktree's dev database; never edited by hand. The page loads it into the same local cache FieldOps uses, so "Charge rules not loaded" never shows there.
- **Deploys:** manual, from the Calc worktree; no GitHub auto-deploy, no Netlify build (`--no-build`). `npm run deploy:calc` (draft URL to review) and `npm run deploy:calc:prod` (the public URL). The site link lives in the ignored `.netlify/state.json`.
- **Build output** (`npm run build:calc` → `dist/calc`, `scripts/build-calc.mjs`): only listed files — page, `standalone.js`, the Calc panel, `lineset.mjs`, the local cache module (`db.js`), `shared/tokens.css`, the snapshot, manifest ("Calc") and icons; plus a generated `sw.js` and `_headers`. Nothing else from the FieldOps app or API, no `.env`, secrets or prices (`tests/calc-build.test.js`).
- **Offline:** its own service worker, registered only over HTTPS: cache `calc-<hash of the shipped files>` precaches every file (cache first); Google fonts are cached after the first online load. A deploy with changed files changes the cache name; the page, `sw.js` and manifest are served `no-cache`.
- **Netlify badge:** as for Guided, the free plan's 64 px badge cannot be hidden; while it is on the page, the page ends 64 px above the bottom.
