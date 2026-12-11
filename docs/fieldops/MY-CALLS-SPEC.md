# My Calls

**Version:** 1.2
**Date:** 2026-12-10 (1.2: location row, Start captures the call location)
**Status:** Closed — built, neomorphic style applied

## Purpose

The technician's list of assigned visits — the entry point into a job.

A call leaves the list as soon as its Report is generated, including while the Report is still queued on the phone (Day 2, 2026-11-25). The list is rebuilt on every refresh: when the server answers, its active calls are the list (a call only this device holds was finished or moved elsewhere and is hidden; its local draft, queued Report and photos are kept and the queue still sends — Day 3, 2026-11-26); when it does not, the downloaded calls show. A refresh (pull, or a sync that brings a visit change) keeps open cards open and the scroll position; a sync with no visit change leaves the screen untouched.

## Collapsed card

Minimal: address, subdivision, builder, and a Navigate button only. No delete/edit. No explicit expand control — tapping anywhere except Navigate expands the card. Navigate opens maps (`https://maps.google.com/maps?q={encoded_address}`) in a new tab.

**Location row (Kristo, 2026-12-10; authorized change to this closed section, limited to this row):** under **Subdivision · Builder**, one row, the whole row a 44 px tap target, with a ⌖ crosshair icon (not a pin or arrow). Navigate is unchanged. Strings in English and Spanish (shared i18n). The Workspace header shows the same row (`workspace/WORKSPACE-SHELL.md`, Header).
- No location: **⌖ Mark location**, in the warning color. One tap captures the phone's location for the call.
- Saved: **⌖ Location 9:14 am · map**. A tap opens a choice: **View in Maps** (`https://www.google.com/maps?q={lat},{lon}`, 5 decimals), **Mark again** (captures and replaces), **Cancel**.
- While capturing the row reads "Locating…"; with no reading within ~8 s it says so and nothing is saved. Offline, the location is saved in the Local Visit Draft and sent when the server answers (`/docs/shared/PHOTOS-GPS-INTEGRATIONS.md`, Call location).

The line under the address reads **Subdivision · Builder**. The work type is not on the collapsed card; it opens the expanded card (Kristo, 2026-11-25). Cards are ordered deferred first, then by scheduled time; a call without a time goes last.

## Expanded card

Reveals, in order: work type label (single free-text field, no phase/scope split) → equipment/accessory chips (pre-specified thermostat + accessories + system count, already inserted as real visit items at visit creation) → intake notes line → per-system briefing → **Start Report**, alongside a **Cancel (✕)** entry point. Cancel first uses the shared confirmation dialog; dismissing keeps the technician on the card, while confirmation opens Workspace in durable Cancel mode. A card with a confirmed local Cancel draft, before backend acknowledgement, shows **Cancel Pending** and **Continue Cancel** instead of another Cancel entry point; it resumes the existing Notes/Checklist Cancel mode without another confirmation. Full mechanism: `/docs/fieldops/CANCEL-SPEC.md`.

**Per-system briefing** shows: indoor model + outdoor model, indoor/outdoor type, tonnage, refrigerant, factory charge (oz + lb) for the outdoor model's manufacturer at its default factory length (`catalog_equipment_charges`, W3; empty when the catalog has none), over-charge threshold, subcooling, ESP, CFM max/min. Each system block carries its own LV and Blower Data buttons, scoped to that system's equipment.

_Implementation note (FT-03, 2026-11-23; replaces the A15 audit note):_ the expanded card shows the work type, the chips (pre-specified thermostats and accessories with their quantity, plus the system count), the intake notes and, per system, the indoor and outdoor models with their catalog type, tonnage (the outdoor unit's catalog BTU ÷ 12,000), refrigerant, factory charge and ESP (the indoor unit's catalog `pesp`). A value the catalog lacks for a model is left out. It opens from the downloaded Local Visit Draft and the cached catalog, so it works offline, and refreshes from the server when reachable. The order number and builder contact follow the briefing. **Not built (no data source yet):** over-charge threshold, subcooling, CFM max/min, and the LV and Blower Data buttons.

When one card is expanded, sibling cards visually recede. The active job's address stays fixed in the header context.

## Load Sheet Summary

Collapsed by default, at the foot of the card list. Aggregates thermostats + accessories (not refrigerant) across all visible jobs, with quantities, from each call's current items (its Local Visit Draft when downloaded, so a quantity changed in FieldOps shows here; Day 2, 2026-11-25); collapsed header shows a total piece count. Shows a hint to expand cards if not all visits have been fetched yet.

## Start Report

When the server refuses Start (for example the call is already finished), the card shows the server's reason and the list refreshes, so a stale card leaves it (Day 3). An offline Start still works from the downloaded draft.

Start captures the call location when the call has none, and never replaces one; it waits at most ~8 s for it and proceeds without one (2026-12-10).

Launches Workspace for that visit (navigates away from My Calls — see `/docs/fieldops/NAVIGATION.md`). Assignment and Lobby claim remain shared online lifecycle actions. Once an assigned visit has been downloaded locally, the technician can open and work it offline; FieldOps must not imply that an offline technician can claim a new Lobby call. See `/docs/OFFLINE-FIRST-CONTRACT.md`.
