# Report Text

**Version:** 1.3
**Date:** 2026-12-08
**Status:** Approved design (originally approved April 2026 for the legacy ACstartup app; carried forward and cross-checked against fieldops-platform's current catalog seed). Implemented by the canonical report generator. This document remains the target behavior for report-text composition.

## Purpose

How a technician's selections (Service, Accessories, Fixes) turn into the prose that appears in the Completion Report — as opposed to the short label shown on the button/tile itself. Item pricing and combination rules live in `/docs/shared/CATALOG.md`; this document owns only the text.

**Where the line is used:** the server generates it from the canonical Report (`generateReportText`). The technician shares a whole day from FieldOps Reports (`/docs/fieldops/REPORTS-SPEC.md`, Day share), to paste it where the legacy lines were pasted.

**Day text:** every Sent Report of the technician's day (by generation date, company time zone), one line each, in the order they were generated (cancelled calls included, with their $0 line), then a last line with the sum of the lines' totals:

```
4910 LITTLE METALMARK DRIVE, Finish/ AC & Heat started $20, weigh-in data $20, Pressure Test $10, total $50
8007 …, service canceled $0, total $0
Day total $50
```

## The label / report distinction

Every catalog item (Service, Accessory, Fix) has two separate strings, for two separate audiences:

| Field | Audience | Context | Characteristics |
|---|---|---|---|
| `label` | Technician, in the field | Chip/tile in the UI | Short, recognizable, technical shorthand |
| `report` | Dispatcher / Company / anyone reading the report | Completion report text | Descriptive, complete, plain language |

**Rule: never use the same string for both.** If a `label` and `report` are identical, that's technical debt to flag and correct, not a default to build toward.

## Services

| Service | Report text | Notes |
|---|---|---|
| AC | "AC started" | With Temporarily → "AC (Temporarily) started" |
| Heat | "Heat started" | With Temporarily → "Heat (Temporarily) started" |
| AC & Heat | "AC & Heat started" | Generated internally when AC + Heat are both active (catalog's `is_bundle` service) |
| Prestart | "System Prestarted" | Catalog `service_name`: "Prestart" (not "Prestart System" — see the naming bug fix in DATA_MODEL.md/API_CONTRACT.md) |
| Drive Run | "Drive Run" | System-count multiplier never applies |
| Cancel | "service canceled" | Voids all charge |
| Finish | "Finish/ " always prints when active | Modifier, not its own catalog service — see Finish rules below |

Multi-system visits append the actual system count to the report (e.g. "3 Systems") — driven by the visit's real system count, not a fixed label.

**Per-system services** (`/docs/fieldops/workspace/SERVICE-TSTAT-SPEC.md`): systems with the same service (same service, Finish and Temporarily) print one line whose price is the sum of those systems. When every system shares it, the line keeps the format above ("Finish/ AC started (2 Systems) $40"). When systems differ, each line names its systems: "Finish/ AC started (Systems 1, 3) $40, System Prestarted (System 2) $20"; a Finish-only system prints "Finish/ (System 2)". Thermostats are placed before the first service price. Drive Run prints one "Drive Run $10" line for the call.

### Finish rules

- Finish is a visual flag for the dispatcher — it signals that this visit is a return to an address that had a prior, incomplete visit, not a full first-time startup. It is not a description of the work performed.
- **"Finish/ " (the word, a slash, a space) always prints when Finish is active — never skipped.** When AC and/or Heat are active, it immediately prefixes that service: "Finish/ AC started". Without AC/Heat, "Finish/ " prints as its own comma-separated marker before the remaining report content — see the 4th worked example below.
- Finish has no price of its own. Finish-only is a valid $0 Service-section selection and prints only its marker. When AC and/or Heat are active alongside it, Finish sets the service's price to a flat $20 (replacing, not adding to, AC/Heat's normal $30). Weigh-In's own $10 Finish addon (see `/docs/shared/CATALOG.md`) is a separate, independent rule — it fires whenever Finish + Weigh-In-Data are both active, regardless of whether AC/Heat is active.
- Finish may be the first and only Service-section selection; it is not an invented AC/Heat/Prestart/Drive Run charge.
- Temporarily is a valid, non-conflicting companion of Finish.

**Service companion** — AC and/or Heat is the only service companion for the Finish prefix:

| Companion | Finish's report string | Price |
|---|---|---|
| AC and/or Heat | "Finish/ AC started", "Finish/ Heat started", "Finish/ AC & Heat started" | $20 |
| No AC/Heat | "Finish/ " prints as its own marker | — |

Notes, checklist findings, accessories, and fixes always remain independent report content; none becomes a Finish companion.

## Accessories

Catalog item names below match `scripts/seed-catalog.sql` exactly (cross-checked 2026-07-30 — all match the originally-approved April names/prices).

| Item | Report text | Price | Notes |
|---|---|---|---|
| UT3000 | "UT3000 zone board" | $30 | Companion group: DAPC, eBypass, EEV Wire |
| HZ322 | "HZ322 zone board" | $30 | Companion: Bypass |
| Harmony | "Harmony zone board" | $40 | Same exclusion group as HZ322/UT3000 |
| DAPC | "DAPC" | $10 | — |
| eBypass | "Electronic Bypass Damper wired" | $10 | — |
| Bypass | "Bypass damper controller" | $5 | — |
| FIN180P | "FIN180P wired and set" | $10 | — |
| Dehum | "Dehum Box wired" | $10 | — |
| Float Switch | "Float Switch" | $5 | ×2 with 2 systems |
| Weight-In-Data | "weigh-in data" | $10 | +$10 addon when Finish is active |
| EEV Wire (named "Ecoil Wire" before 2026-11-25; Reports accepted earlier keep that name and the same text) | "EEV Wire" | $10 | Starts at quantity 2 with 2 systems |
| AprilAir | "AprilAire" | $10 | — |
| F/A | "Fresh Air damper wired" | $10 | — |
| FIN6-MD | "FIN6-MD wired" | $10 | — |
| Trane Harness | "Trane Harness wired" | $10 | ×2 with 2 systems |
| RDS | "RDS" | $10 | ×2 with 2 systems |
| LP Kit Lennox 1stg | "Lennox LP Kit 1 Stage" | $20 | Sub-option of LP Kit |
| LP Kit Lennox 2stg | "Lennox LP Kit 2 Stage" | $20 | Sub-option of LP Kit |
| LP Kit Goodman | "Goodman LP Kit" | $20 | Sub-option of LP Kit |
| Out of town fee | "Out of town fee" | custom | Free-entry price |
| Other | [technician's own text] | custom | Free-entry price |

**Grouping tiles** — reveal sub-options on tap; the grouping tile itself never produces its own report line, only its sub-options do:

| Grouping tile | Sub-options |
|---|---|
| LP Kit | Lennox 1Stg, Lennox 2Stg, Goodman |

## Fixes

| Item (catalog `item_name`) | Report text | Price | Notes |
|---|---|---|---|
| Pressure Test | "Pressure Test" | $10 | — |
| Open Ecoil | "I had to open the ecoil to pull out the sensor wire" | $30 | — |
| Leaks Ecoil | "Fixed Leaks at Ecoil" | $20 | Sub-option of Leaks |
| Leaks Cunit | "Fixed Leaks at Cunit" | $20 | Sub-option of Leaks |
| Leaks Wall | "Fixed Leaks Inside the Wall" | $50 | Sub-option of Leaks |
| Wires Jammed | "Compressor wires jammed, fixed them to prevent electrical short" | $5 | — |
| Stuck Blower | "Fixed Stuck/Out of balance Blower" | $20 | — |
| Cut Sheetrock | "I had to cut sheetrock to locate tstat wire" | $15 | — |
| Extended Wire(Furnace) | "extended wire to furnace" | $5 | Sub-option of Ext. Wire (catalog category `fix`) |
| Extended Wire(Cunit) | "extended wire to cunit" | $5 | Sub-option of Ext. Wire (catalog category `fix`) |
| Other Fix | [technician's own text] | custom | Named "Other Fix" (not "Other") to avoid colliding with the Accessories "Other" item |

**Grouping tiles** — same pattern as Accessories (tile labels per `/docs/fieldops/workspace/FIX-SPEC.md`; report text unchanged):

| Grouping tile | Sub-options |
|---|---|
| Leaks | eCoil, Cunit, Wall |
| Ext. Wire | Furnace, Cunit (a location is required; the location-less `Extended Wire` item is retired from selection) |

## The one price-modifier exception

The only case where context changes an item's price is **Weight-In-Data + Finish active → $10 base + $10 addon = $20**. With per-system services it applies per system: $20 for each system with Finish, $10 for each system without. Every other non-standard price case is handled via the "Other"/"Other Fix" free-entry item — there are no other context-based price modifiers.

## Full sentence format

The report line for a visit joins address, notes, checklist findings, service, and every priced item into one sentence:

```
[Address], [Notes if any], [Finding 1], [Finding 2], [Service] [equipment details] $[price], [Accessory 1] $[price], [Accessory 2] $[price], [Fix 1] $[price], total $[total]
```

**Item amounts (2026-12-08, D10-01):** each accessory and fix prints its line amount, what it adds to the total: unit price × quantity, preceded by the quantity when it is more than 1 ("2 Float Switch $10", not "$5"). The lines therefore add up to the total. The one item whose amount is not unit × quantity is Weight-In-Data on a per-system visit with Finish on some systems only ($20 for each system with Finish, $10 for the others, see The one price-modifier exception); it prints that amount. The line is rendered when read, so Reports accepted earlier also print line amounts.

Checklist findings are the `reportText` of each checklist item answered "No" (items without a report text print nothing), in checklist order, after the notes. Notes and findings are separated like every other part, by ", " (2026-12-05, Kristo: as in the legacy line; " | " belonged to the legacy CSV only). Example: "8007 …, house is ready, cond breakers missing, AC started $30, total $30". The line is rendered when read, so Reports accepted earlier also print ", ".

**Examples:**

```
32122 Waterlily View Court, AC & Heat started 2 Ecobee tstats $60, fin180p $10, float switch $5, opened ecoil to pull out sensor wire $30, weigh-in data $20, total $125
```

```
22022 Matera Vista Lane, Finish/ AC & Heat started 1 T-6 tstat $30, fin180p $10, float switch $5, pressure test $10, weigh-in data $20, total $75
```

```
5011 Wild Bergamot, No P-Drain, AC (Temporarily) started 1 T-6 tstat $30, fin180p $10, pressure test $10, total $50
```

**Example with Finish and no AC/Heat service companion** (only Weigh-In and Pressure Test active — Finish still prints as its own marker):

```
1207 Cedar Bend, Finish/, weigh-in data $20, Pressure Test $10, total $30
```

Multi-system visits append the actual system count, not a fixed "2 Systems" label — e.g. a 3-system Prestart visit reads "System Prestarted (3 Systems) $60", never a hardcoded "(2 Systems)". Not appended at all for a single-system visit.
