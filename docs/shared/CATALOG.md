# Catalog

**Version:** 1.5
**Date:** 2026-12-21 (1.4: what Tech supplied and Multiplies drive; 1.5: Quick Charge Calc v3 charge rules)
**Status:** Live — seed data executed and verified against these rules

## Purpose

The catalog (equipment, accessories, fixes, services, thermostats, builders) lives on the server as the single source of truth, seeded via `scripts/seed-catalog.sql`. Both Dispatch and FieldOps consume it through the API — neither app duplicates it locally beyond offline caching. Table structure: `/docs/shared/DATA_MODEL.md` (`catalog_equipment`, `catalog_equipment_charges`, `catalog_manufacturers`, `catalog_items`, `catalog_item_relations`, `catalog_services`).

This document does not reproduce the full equipment/accessory/fix data — that lives in the seed file and the database, not here, to avoid a second copy going stale. It documents the rules that govern how catalog items combine and price.

## Intake selection and catalog administration

Dispatch Intake selects existing catalog entries; it does not create or upsert global catalog data. In particular, its Thermostat and Accessory fields must use valid `catalog_items` entries of the matching category, so the resulting `visit_items` rows retain their catalog references.

Dispatch → Catalog already provides administrative create/edit functionality for Equipment (with its charges), Items, Services, and Manufacturers. The historical Config-Equipment concept is absorbed by its Equipment subsection; no separate Config-Equipment surface is needed.

The remaining future gap is catalog lifecycle management. The catalog tables do not yet have an active/inactive, deactivate, archive, or equivalent behavior. That future work must support administrative deactivate/reactivate, exclude deactivated entries from new operational selectors, and preserve historical references. Hard delete is not the normal lifecycle action.

## Services

Base services: AC · Heat · AC & Heat · Prestart · Drive Run · Cancel. Finish is also a valid standalone Service-section selection.

- **Per system** — each system on the visit has its own service and is charged its own price (AC, Heat or AC & Heat $30; $20 with Finish; Prestart $20; Finish alone $0). Drive Run is call-wide and charged once. Temporarily has no price effect. See `/docs/fieldops/workspace/SERVICE-TSTAT-SPEC.md`.
- **Bundle** — AC & Heat is charged as one unit, not AC + Heat separately.
- **Standalone** — Prestart, Drive Run, and Cancel are mutually exclusive with refrigeration services (AC/Heat/AC & Heat).
- **Finish** has no service price of its own. It is persisted with `is_finish=true`: alongside AC, Heat, or AC & Heat it resolves that visit's service charge to a flat $20, replacing the normal AC/Heat charge rather than adding to it; alone it uses the zero-priced `Finish` catalog persistence entry. The Weigh-In-Data Finish addon remains a separate, independent charge.

## Accessories

Governed by five combination rules:
- **Multiplies** — a new line of this item starts at the visit's system count as its quantity (the real per-visit count, see `/docs/fieldops/workspace/SERVICE-MULTISYSTEM-SPEC.md`); the technician can raise or lower it. Every item is charged **unit price × quantity** (W2, 2026-11-19).
  - **Charged once per call unless it multiplies (Kristo, 2026-12-08, D10-01):** zone boards (HZ322, Harmony, UT3000), Bypass and eBypass, FIN180P, FIN6-MD, AprilAire, F/A and Dehum start at quantity 1 on every call, whatever its system count (Multiplies off). Every way a line is created follows the Multiplies flag: the Workspace, the Workspace companions and Dispatch intake (pre-identified accessories). **The Multiplies flag is the rule, not Tech supplied (decided 2026-12-08):** the two flags are independent, and an item can be tech supplied and charged once (e.g. HZ322) or not tech supplied and multiply (e.g. Weight-In-Data). Confirmed per item by Kristo (2026-12-08), no flag changed: DAPC, HZ322, Harmony, UT3000 and Other are charged once per call; EEV Wire, Trane Harness and Weight-In-Data are per system (Multiplies on).
- **Tech supplied** — the technician carries and charges the item from their own inventory. **Tech supplied drives restock; Multiplies drives billing (Kristo, 2026-12-11):** the Dispatch restock report (Reports → Accessories & thermostats) lists thermostats, tech-supplied accessories and "Other"; it ignores Multiplies. Billing (the starting quantity of a line) follows Multiplies and ignores Tech supplied.
- **Custom price** — no fixed price; entered per visit (e.g. "Out of town fee", "Other"). Selected at Dispatch intake, where no price is entered, a custom-price item with no catalog price other than "Other" is saved at $0; the technician sets its price in the Workspace (INV-02, Kristo, 2026-12-09).
- **"Other" and "Other Fix"** — "Other" is a wildcard and is never saved as plain "Other" (Kristo, 2026-12-10): choosing it shows two fields, **name** (required) and **price** ($0 is valid; blank = $0). Everywhere a line is created: accessories at Dispatch intake (Manual Entry and PDF review) and in the FieldOps Workspace; fixes in the Workspace and in Dispatch Corrections. The server refuses an "Other" without a name; its price may be 0.
- **Companion items** — auto-activate when their parent item is selected.
- **Zone board** — HZ322, Harmony, and UT3000 are mutually exclusive; selecting one deselects the others and their companions.

Combination rules with modifiers (Finish, etc.) are resolved by the pricing engine, not documented per-item here. The existing Weight-In-Data + Finish rule resolves that visit item's price from its $10 base plus its $10 addon to $20; `visit_items.price` persists that resolved price for the visit, and the Completion Report consumes it directly.

## Manufacturers

`catalog_manufacturers` (per `/docs/shared/DATA_MODEL.md`): name, **oz/ft** and **default factory length**. Both Quick Charge Calc v3 (`/docs/fieldops/CALC-SPEC.md`) and Weigh-In Step 2 (`/docs/fieldops/workspace/WEIGHIN-SPEC.md`) use Charge rules below for manufacturers that have a rule; `catalog_manufacturers.oz_per_ft` remains only as a fallback for manufacturers without a charge rule and for legacy rows.

**Formula:** `(actual lineset ft − factory length ft) × oz/ft`

| Manufacturer | oz/ft | Default length |
|---|---|---|
| Trane | 0.47 | 15 ft |
| Lennox | 0.6 | 30 ft |
| Goodman | 0.6 | 15 ft |
| Daikin | 0.6 | 15 ft |

Dispatch → Catalog → Manufacturers adds and edits them. The legacy `catalog_lineset_configs` table stays only for Weigh-In rows recorded before W3; it has no date windows and is no longer edited or used for new readings.

## Charge rules (Quick Charge Calc v3)

Approved and seeded 2026-12-06 (migration 040, `scripts/seed-catalog.sql`).

Both standalone Quick Charge Calc (`/docs/fieldops/CALC-SPEC.md` v3) and Weigh-In Step 2 (`/docs/fieldops/workspace/WEIGHIN-SPEC.md` v2.1) use a charge rule per manufacturer, by line diameter, via `chargeAdjust` (`frontend/pwa/src/lib/lineset.mjs`). Rules, their rates and the Daikin table are catalog data, seeded (`/docs/shared/DATA_MODEL.md`: `catalog_charge_rules`, `catalog_charge_rule_series`, `catalog_charge_rates`, `catalog_charge_table_rows`), never hardcoded. There is one rule per manufacturer for now; each rule lists the series it covers.

`L` = lineset ft. Rates are oz/ft. Line sizes are outside diameters in inches.

| Manufacturer | Series (refrigerant) | Method | Formula | Factory length | Long-line warning | Source |
|---|---|---|---|---|---|---|
| Lennox | ML14KC1, ML17KC2 (R-454B) | ABSOLUTE | `rate(liquid) × L − 0.60 × factory length` | default 30 ft, selectable | > 50 ft | ML14KC1 Service Literature, Corp. 100119, p. 39 |
| Trane | 5TTR5 (R-454B) | INCREMENTAL | `(L − factory length) × rate(liquid)` | default 15 ft, selectable | > 150 ft | 5TTR5 Installation and Operation Manual 18-AC129D1-1C-EN, Section 14 |
| Goodman | GLXS4B, GLXS5B, GLZS4B (R-32) | INCREMENTAL | `(L − 15) × rate(liquid × suction)` | 15 ft, fixed | > 79 ft | IOG-4048D, p. 8 |
| Daikin | DC6VS (R-32, AC only) | TABLE | `additional_oz` by tonnage × liquid × suction × length | 15 ft, fixed | beyond the table | 3P761829-1B, pp. 27–29 |

**Rates**

| Manufacturer | Liquid | Suction | oz/ft |
|---|---|---|---|
| Lennox | 5/16 | any | 0.40 |
| Lennox | 3/8 | any | 0.60 |
| Lennox | 1/2 | any | 1.00 |
| Trane | 5/16 | any | 0.30 |
| Trane | 3/8 | any | 0.47 |
| Goodman | 1/4 | 5/8 | 0.23 |
| Goodman | 3/8 | 5/8 | 0.53 |
| Goodman | 3/8 | 3/4 | 0.55 |
| Goodman | 3/8 | 7/8 | 0.58 |
| Goodman | 3/8 | 1-1/8 | 0.64 |

**Rules by method**

- **ABSOLUTE (Lennox).** The 0.60 oz/ft factory credit is part of the rule's data (the factory charge assumes a 3/8 line at the factory length). A negative result means refrigerant to remove.
- **INCREMENTAL (Trane, Goodman).** `L` at or below the factory length → 0: no removal rule is published.
- **TABLE (Daikin).** Seeded from `/docs/reference/daikin-dc6vs-charge-table.csv` (UTF-8 with BOM, CRLF; header `tonnage,liquid_od,suction_od,length_ft,total_oz,additional_oz,hp_only`). Rows with `hp_only = true` are not seeded (DC6VS is AC), and neither is `total_oz`. `L` ≤ 15 → 0. Above 15 ft: linear interpolation between the combination's AC rows, with 0 oz at 15 ft as the first point when the combination has no AC row at 15 ft (14 of the 24 combinations start at 20 or 25 ft; 1.5 ton 1/4 × 5/8 starts at 40 ft). A combination not in the table → no value, "Line size not in Daikin table". `L` past the combination's last AC row → no value, "Beyond manufacturer table". The AC rows reach 100 ft, except the 2–3 ton 5/16 combinations (70 ft).
- **+ New** (no rule): INCREMENTAL with one typed oz/ft and typed factory length, diameter-agnostic (unchanged).
- **No rate for the chosen line size** (any rule) → no value, "No manufacturer rate for this line size". Nothing blocks.

## Fixes

Custom-price only where noted (e.g. "Other Fix" — kept as a distinct catalog entry from the accessory "Other" so the two never collide).

## Thermostats

No catalog price of their own (`default_price = 0`) — their cost is derived from the combination of service + accessories + fixes on the visit, resolved by the pricing engine. All thermostats are tech supplied.

## Equipment (indoor/outdoor)

Full model list lives in `scripts/seed-catalog.sql`, not duplicated here.

- **Charges per manufacturer + length** (`catalog_equipment_charges`): an outdoor model has zero or more factory charges, each for one manufacturer + factory length (e.g. Lennox ML14KC1-018: 15 ft 78 oz, 30 ft 92 oz). Weigh-In prefills the charge for the selected manufacturer + length; a missing combination shows empty and the technician types it. Dispatch edits them in the Equipment form (add, edit or remove a length row).
- **Migration from Factory / Revised (W3, 2026-11-19):** old revised values became the charge of their length (Trane 25 ft, Lennox 30 ft); old factory values went to the brand's base length (Trane 15 ft, Daikin and Goodman 15 ft, Lennox 15 ft — the seed's Lennox revised values are the factory value + 15 ft × 0.6 oz/ft, so the factory column is the 15 ft charge). The manufacture-date rule for Revised Charge is removed.
- **R-410A** stays in the catalog as active legacy refrigerant, seeded alongside current equipment — not deprecated.

## Builders

Lennar · MHI · Highland · CastleRock · First America · Chesmar.
