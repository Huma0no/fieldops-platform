# Guided

**Version:** 0.2
**Date:** 2026-12-01
**Status:** Phases 1–4 done on `feat/guided-ut3000` (one hand-built system: UT3000 · communicating). Phase 5 (public hosting) pending. v0.2 redesign (Phases 6–10) not started.
**Branch rule:** built on `feat/guided-ut3000`, rebased on `main`; never deployed to the pilot until the pilot ends.

## Purpose

Guided produces an **interconnection diagram for the exact equipment and accessories of a service**: the indoor unit, outdoor unit, coil, thermostat(s) and accessories registered on the call (or picked by hand) are drawn together with every wire between them. The same static drawing is navigated in two modes:

- **Explore** — tap any component, block or terminal for function, expected value and source.
- **Guided** — step-by-step walk through the connections, one group of wires per step.

The name "Guided" is kept for the module; the product is the per-service diagram, not a fixed set of guides.

Builders specify different combinations (e.g. Daikin One + DR96TC + CHPEA + DC6VSS + FIN180P + float switch; some also add UT3000 + DAPC + SBD2). Guided must compose any supported combination from reusable parts instead of one drawing per combination.

## Core concepts

| Concept | Meaning |
|---|---|
| **Catalog entry** | A model (indoor, outdoor, coil) or item (accessory, thermostat, zone board) in the FieldOps catalog. Says *what it is*. Single source; Guided keeps no model list. |
| **Wiring Profile** | How one kind of component connects: terminals, parts, LEDs, spec, source. Many catalog entries share one profile. Lives in the Guided library. |
| **Connection rule** | Data that says which terminals of which profiles are wired together, under which condition (which other profiles are present, zones, options). |
| **Composed system** | The result of resolving the selected profiles through the rules: nodes, wires, layout and steps. The renderer, Explore and Guided consume only this. |

### Equipment → Wiring Profile (the 5-data rule)

An indoor/outdoor/coil model's profile is derived from five catalog values, never stored separately:

**manufacturer + position (indoor / outdoor) + unit type + control + stages**

- Unit type: Furnace, AirHandler, Coil, Condenser, Heat Pump.
- Control: `communicating` or `conventional` (24 V).
- Stages: `1`, `2` or `variable`.

Example: every Daikin DR96TC furnace → `daikin.indoor.furnace.communicating.2`. Two models with the same five values always wire the same way; if field reality ever contradicts that, the fix is a sixth value, not a per-model exception.

Accessories, thermostats and zone boards don't fit the five values; their catalog item carries an explicit profile key (one profile per item in practice).

**Implied profiles** — components that are drawn but are not sold or registered as catalog items (dedicated transformer, SAS sensor, zone dampers, pressure taps). A rule of a catalog profile brings them in (e.g. UT3000 implies transformer, SAS and one damper per zone; DAPC implies pressure taps). They are marked `implied: true` and never appear in the manual picker lists.

### Catalog changes (on the feature branch only)

- Equipment gains **control** and **stages**, filled per series in the seed.
- **Coils** become catalog entries (unit type Coil, indoor). First entry: Daikin CHPEA. Every existing screen that lists or matches indoor units (call intake, corrections, catalog editor, Workspace systems, My Calls) keeps showing only furnaces and air handlers; coils appear only in Guided.
- Accessory / thermostat / zone-board items gain an optional **wiring profile** key. An item without one (e.g. charge-only items) adds nothing to the diagram.
- Editing the new fields in Dispatch → Catalog is **parked until after the pilot**; until then they change only through the seed/migration.

FieldOps scope is frozen during the pilot: these changes live on the feature branch and ship with Guided after the pilot.

## Data (source of truth)

| Source | Content |
|---|---|
| FieldOps catalog (server; cached offline) | Models and items + the profile inputs above. |
| `frontend/guided/data/profiles/*.json` | One Wiring Profile per file: terminals (`fn`, `desc`, `exp`, `alt?`, `src`), blocks (boards), parts, LEDs, spec, status, extras. Replaces `guided-component-library.v0.1.json`, split per profile. |
| `frontend/guided/data/rules/*.json` | Connection rules, grouped by connection type (communicating bus, 24 V calls, zoning, damper chain, pressure tubes, per-accessory). Each rule also carries its Guided step text. |
| `frontend/guided/data/legacy/ut3000-comm.system.json` | Kept only as a regression fixture (see Phase 7). |

Rules:
- Every fact shown comes from a profile and is shown with its `src`; "Not in manual" sources render with a warning style.
- A profile with `status: "pending"` is tagged pending wherever it appears.
- Profiles are **self-contained**: a profile never references another profile's terminals. Only rules connect profiles. This keeps each profile usable later on a free canvas (Simulation) without rework — but only what diagrams need is built now (no behavior, no failure states).
- Only parts and LEDs a technician manipulates or reads are drawn.
- UT3000 dip switch #3 (termination) is drawn neutral.

## Composition

1. **Collect profiles** — from the call or the manual picker (see Context).
2. **Check support** — every selected entry must resolve to an existing profile. Missing profiles are listed by name ("No diagram yet for: …"); available fichas stay open.
3. **Apply rules** — each rule declares `requires` (profiles/roles present), optional `when` (zones, options) and the wires it produces (`from`, `to`, `color` or `type: tube`). Rules for a connection type are ordered by precedence (e.g. with a zone board present, thermostats connect to the board instead of to the indoor unit).
4. **Expand zones** — per-zone rules repeat for zones 1..N; zones beyond the call's count are dimmed and not tappable.
5. **Layout** — the **hub** sits in the center column: the zone board when present, otherwise the indoor unit's control board. Other components go to mid/outer columns anchored to the hub terminal they connect to. Order comes from the rules' layout hints, never from JSON key order.
6. **Steps** — built from the rules that produced wires, in rule order; step 0 is the system map.

Unsupported combination (e.g. a conventional thermostat with a communicating-only setup) is detected in step 3 and shown as "This combination is not supported", with the conflicting items named.

## Context

The module still receives a plain context object and never calls the FieldOps API or IndexedDB itself:

```
{ systemIndex, zones: 1–3, options: { dapc }, entries: { indoor, coil, outdoor, thermostat, accessories[] } }
```

- **From the call** — FieldOps derives `entries` from the visit: indoor/outdoor/coil from the selected system, thermostat and accessories from the visit items, zones from thermostat quantity (capped at the board's limit; above it, a note that 4–5 zones/twinning is not covered). Each entry is a catalog key; the module resolves profiles from the cached catalog.
- **Multi-system visits** — a system chip selects which system is drawn. Visit accessories are not assigned to a system today, so all of them are shown on the selected system (open item).
- **Manual (standalone or "None")** — three lists from the catalog: **Indoor Units** (furnaces, air handlers, coils), **Outdoor Units**, **Accessories** (thermostats, zone boards, accessories, grouped). Pick one indoor, optional coil, one outdoor and any accessories → diagram. Only entries with a profile are selectable; others show greyed with "No diagram yet".
- **Standalone page** — has no FieldOps backend; its build ships a **generated catalog snapshot** (export script, never hand-edited) as its offline cache.

## Drawing, Explore, Guided mode, Language

Unchanged from v0.1 except where composition replaces hand-written data:

- Data-driven SVG, portrait-first (360–390 px), landscape adapts, orientation never forced; dismissible "Better view in landscape" hint.
- Real wire colors with dark outline; damper chain colored by function (COM white, PO red, PC blue); pressure tubes as thick gray tubes. Blocks unused by the composed setup are drawn dimmed, labeled "Not used in this setup".
- Camera animates the `viewBox`; ⤢ or double tap returns to the full view; no pinch-zoom required.
- Explore: overview → tap group to focus (one tap between groups) → tap terminal for its sheet → tap title for the ficha. Fichas list shows every profile as collapsed accordions with extras (SAS table, SBD2 Auto Setup — recommended, not required — DAPC commissioning).
- Guided: header setup chip, Guided | Explore selector; step 0 map; bottom bar with progress dots, step title, "Step N of M"; step details (cable, notes, facts) collapsed. Step fields: `id`, `title`, `frame`, `wires`, `contextWires`, `when`, `cable`, `notes[]`, `facts[]` (`ref` into a profile; values never retyped).
- Language EN/ES via `frontend/shared/i18n.js`; inside FieldOps reads the global setting. Step text authored EN/ES; profile text EN in v0.2.

## FieldOps integration

Unchanged: Guided icon in the bottom bar and floating button in Workspace; active call = last expanded My Calls card or open Workspace, stored on the device (`localStorage['guided:activeCall']`), cleared on sign-out; no active call → picker of open calls + "None"; module files and data precached by the service worker (a test fails if any is missing). `guided-context.mjs` changes to build the v0.2 context above.

## Build phases

| Phase | Content | Done when |
|---|---|---|
| 5 | Public page hosting + offline test over HTTPS (carried over) | Standalone page installable and works offline on a phone |
| 6 | Catalog fields (control, stages, coil entries, item profile keys) + split library into per-profile files (UT3000, DAPC, SBD2, damper, Daikin One, DR96TC, CHPEA, DC6VSS, xfmr, SAS, taps) | Seed loads; every current component resolves from a catalog entry or is implied by one; the v0.1 UT3000 diagram renders unchanged |
| 7 | Composer (rules → composed system) | UT3000 + Daikin communicating composes to the same nodes and wires as the legacy fixture (test) |
| 8 | Hub layout without a zone board + base Daikin combo + FIN180P + float switch profiles and rules | Daikin One + DR96TC + CHPEA + DC6VSS + FIN180P + float switch draws, with and without UT3000/DAPC/SBD2 |
| 9 | Steps generated from rules | Step counts for the UT3000 cases match v0.1 (3 zones: 9 / 17 with DAPC) |
| 10 | Context from call (entries, system chip) + manual 3-list picker + catalog snapshot for standalone | Both entry paths produce the same diagram for the same selection |

Next accessories after Phase 10: dehumidifier, then other zone boards.

## Open items

- **Guided mode does not work on the pilot; Explore works** (Kristo, 2026-12-01). v0.1 is on `main` and therefore visible in the pilot as is; paused and out of pilot scope. CC diagnosis (2026-12-02): most likely the v0.1 availability gate working as designed (the only guide requires UT3000 + Daikin One; only 1 of 24 pilot visits qualified). Pending Kristo's confirmation of the call and the message shown. v0.2 composition replaces the fixed `requires` check (Phase 7). Secondary risk: v0.1 context uses only the first thermostat and is captured when the card opens — Phase 10 context must recompute on open.

- FIN180P and float switch: wiring source (manual or field practice) needed before Phase 8; field-practice facts are marked "Not in manual".
- EEV Wire item: confirm whether it adds any component to the diagram or is charge-only.
- Visit accessories are not assigned to a system; multi-system houses show all accessories on the selected system.
- Damper (Ultra-Zone actuator) manual missing → damper profile `pending`.
- SBD2 field check: installed units may never have run Auto Setup (yellow LED blinking).
- Coil manual lists BIAS 2.8 / 2.2 generically; the profile uses the UT3000 manual's 2.3 / 1.7 for CAPE + 2-stage.
- Multiple dampers per zone (up to 3) and their numbering.
- Dispatch editing of control / stages / profile keys — after the pilot.
- PDF intake still flags every coil as "not in catalog" (`routeParser`); matching coils against the new catalog entries is a behavior change — after the pilot.
