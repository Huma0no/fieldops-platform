# Dispatch — Design System

**Version:** 2.0
**Date:** 2026-11-17
**Status:** Live — D1 (tokens, components, fonts, shell, navigation, toasts, Auth). Source mockup: `docs/mockups/fieldops-dispatch-mockups.html` (00 Shell). Other screens adopt the components in D2–D6.

## Purpose

Visual language for Dispatch only. FieldOps has its own, separate system: `/docs/fieldops/DESIGN-SYSTEM.md`. The two are deliberately different — Dispatch is desktop, dispatcher-only, and reads as an industrial paper-trail tool; FieldOps is mobile, technician-facing, and reads as a soft physical device.

## Concept

Vintage industrial radio-dispatch. Monochrome, hard edges, typewriter data — the visual grammar of a paper log, not a modern app.

## Color

Tokens `--vd-*` in `frontend/shared/tokens.css`. Dispatch's `<html data-app="dispatch">` also maps the shared legacy tokens (`--surface-*`, `--text-*`, `--border-*`, `--color-*`, radius 0) onto this palette, so screens not yet restyled read in the same tone.

| Token | Value | Use |
|---|---|---|
| `--vd-paper` | `#C6C4BC` | Outer frame only (no small text on it) |
| `--vd-panel` | `#E3E1D9` | Rack, screens, inputs |
| `--vd-plate` | `#F2F1EB` | Units, cards, function-key row |
| `--vd-ink` | `#101010` | Text and all structural borders (14.5:1 on panel) |
| `--vd-dim` | `#57554F` | Secondary text, labels (5.7:1 on panel). The mockup's `#6E6E68` fails AA. |
| `--vd-line` | `#A9A79F` | Hairlines only, never text |
| `--vd-heat` | `#8B1A1A` | Error text only — the one color besides the recommended-field amber (7.1:1 on panel) |
| Recommended-field accent | `#854F0B` label / `#BA7517` border | Recommended-field emphasis (Intake) |

## Typography

Bundled OFL fonts (woff2, latin, `frontend/dispatch/src/styles/fonts/`, no CDN):
- **Masthead/brand:** Gelasio (Georgia metrics), `--vd-font-brand`. Wordmark and page titles only.
- **Data, numbers, dates:** Courier Prime, `--vd-font-data`.
- **Stencil labels, nav keys, table heads:** Archivo Narrow uppercase with letter-spacing, `--vd-font-stencil`.
- **Body:** system sans, `--vd-font-body`.

## Structure

- **No rounded corners anywhere.** Every border is a hard edge.
- Borders carry the hierarchy: 3px ink for the rack and masthead divider, 2px ink for units, fields and keys, 1px `--vd-line` for row dividers.
- Components (`frontend/dispatch/src/styles/dispatch.css`): `vd-rack` with corner `vd-screw`s and `vd-knurl`; `vd-unit` (head/name/body); `vd-key` (variants `dark`, `sm`, `wide`, `off`) with a hard drop shadow that sinks on press; `vd-led`; `vd-fnrow`/`vd-fkey` function keys (active = inverted, LED filled); `vd-label`/`vd-input`; `vd-table`; `vd-alert` (hatched plate, also the toast); `vd-stencil`, `vd-data`, `vd-plaque`.
- D2 additions: `vd-unit-id`, `vd-unit-note`, `vd-sub` (section heading), `vd-hint`; grids `vd-cols` (250px + 1fr), `vd-cols-2`, `vd-cols-3` (one column under 820px); `vd-readout` (and `.inline`) counters; `vd-rocker` (two-way mode switch); `vd-placeholder` (drop zone); `vd-progress`; Lobby `vd-group-bar` and `vd-card` (`.prio` = left ink spine); `vd-menu` (dropdown of choices); `vd-select-*` typeahead and `vd-chip`s; `vd-option` (choice card with title and line; `.off` for the secondary choice); `vd-scrim` (modal backdrop, `--vd-scrim`); `vd-badge` (`.solid`, `.hatch`); recommended fields `vd-label.rec` / `vd-input.rec` (`--vd-rec-ink`, `--vd-rec-line`, `--vd-rec-bg`).
- D3 additions (History): `vd-kv` (key/value record rows, `dl`), `vd-section`, `vd-detail-cols` (record 3fr + log 2fr, one column under 820px), `vd-fold` / `vd-fold-body` (collapsible block; open = inverted) with `vd-wi-grid` (Weigh-In readings), `vd-photo` (framed thumbnail; `.pending` dashed). Checklist "No" is a solid badge, not red (red is for errors only).
- D4 additions (Reports): `vd-register` / `vd-reg-item` / `vd-reg-win` / `vd-reg-label` (counter windows for included totals), `vd-group-bar.out` (left-out group, hatched), `vd-letterhead` + `vd-print-only` and `@media print` rules (the shell chrome is hidden; units print flat on white).
- Global alert (2026-11-29): `vd-alert.global`, a compact hatched plate in the center slot of the masthead (`vd-masthead-center`, between the brand and OPERATOR/date), so every section shows it; used for the backup-age warning (`HOME-SCREEN-SPEC.md` §2.6). It renders only while the condition holds. The planned global search bar may share the slot.
- D5 additions (Ledger, Technicians): `vd-rail` (three cells joined by `.op` arrows; `.op.arrow` turns down when the rail stacks under 820px), `vd-step` (`.done`, `.now` = ringed, `.next` = hatched) for the pay-period cycle, `vd-status` (LED + label; `.off` = dim) and `vd-table tr.inact` (inactive row).
- D6 additions (Inventory, Restock, Corrections, Catalog, Chat): `vd-row` (list row with `.title` and `.line`; `.on` = selected, ink), `vd-msg` (chat message; `.mine` = solid ink; `.time`), `vd-form-grid` (bordered field grid with stencil labels, Corrections). Catalog tabs use `vd-rocker`.
- Secondary/discard action: `vd-key off` — dim text and a dotted border (the mockup's grey key fails contrast).
- **Focus:** every focusable element shows a 2px ink outline, 2px offset (`:focus-visible`).
- Shell: rack around the viewport; masthead (brand, operator, date plaque); function-key row with Sign out; the screen sits in a bordered well and keeps its own layout and scrolling. Navigation is the real app's (QA-TRACKER FF-04 keeps the mockup's navigation as a future decision).

## Icons

Tabler Icons (line style), sized to match surrounding text — never decorative or oversized.
