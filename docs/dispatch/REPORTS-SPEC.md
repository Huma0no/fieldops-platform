# Reports (Dispatch)

**Version:** 2.1
**Date:** 2026-12-11 (2.1: restock filter, one refrigerant row per address, compact summary)
**Status:** Describes the running screen (`frontend/dispatch/src/screens/Reports.jsx`, endpoints in `src/routes/reports.js`). The technician's Reports screen is a different surface: `/docs/fieldops/REPORTS-SPEC.md`.

## Purpose

Usage reports for The Company: which equipment, accessories and refrigerant were used, where, and by whom, over a date range. Owner and dispatcher only.

## Filters

- **From / To** (required): completion date range, inclusive, by the company date (America/Chicago) of the visit's completion.
- **Technician**: one technician or all.
- Visits count when their status is `completed` or `temporarily`.
- The filters are shared; each report has its own **Generate** button and loads only itself. Check marks reset on each Generate of that report and are not saved.

## Accessories & thermostats

- One row per visit, oldest first: **Date · Address · Restock**. Restock lists, with quantities (e.g. `T-6 ×2, Float Switch ×1`): thermostats, accessories whose line is **Tech supplied**, and "Other" accessories (shown by their name). Fixes and accessories not tech supplied (F/A, Dehum, Bypass…) are not listed (Kristo, 2026-12-11; `shared/CATALOG.md`, Tech supplied). Tech supplied is the flag the visit's line was recorded with. A visit with none of these has no row.
- A check box per row (on by default). Unchecked rows are struck through on screen and left out of the summary and the printout.
- **Summary** at the end, in a compact box (small type, about half the width): the total quantity per item over the checked rows, thermostats first, then accessories, by name.

## Refrigerant

- **Refrigerant type** select (R-410A, R-454B, R-32…), filled from the types found in the range; the first is chosen after Generate. Types are normalized (`32` → `R-32`, case and spaces ignored). A reading with no refrigerant is listed under **Unknown**.
- One row per address, from the latest Weigh-In stored for each of its systems: **Date · Address · Amount**. Amount lists each system's Adjusted oz (what the technician added) in oz, then the address total in lb oz: `Sys1 – 12 oz, Sys2 – 10.5 oz, total 1 lb 6.5 oz` (under a pound, `total 12 oz`). A system without Adjusted oz shows `Sys2 – —` and adds 0. When the systems of one address use different types, each type's report lists only its own systems (Kristo, 2026-12-11).
- A check box per row (on by default). **Checked total**, shown above the rows and updated on every check / uncheck, in lb oz and oz (`2 lb 3 oz · 35 oz`); the same total closes the report in a compact summary box, as in Accessories & thermostats.

## Print / Export

Each report has its own **Print** button; one report per print. The printout is clean: white, no screen chrome (masthead, navigation, controls, check boxes), only the checked rows, every page (no clipping to one page), with a letterhead (report title, refrigerant type when it applies, date range, technician). Save as PDF through the browser print dialog.

## Not included

The mockup's printable document layout (summary page first, document number, "generated", operator, page footers) is a future item: FF-08 in `docs/status/QA-TRACKER.md`.
