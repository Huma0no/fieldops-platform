# Guided

**Version:** 0.2
**Date:** 2026-12-01
**Status:** v0.1 (Phases 1–4, one hand-built system: UT3000 · communicating) is on `main` and visible in the pilot as is (paused, out of pilot scope). Phase 5 (public hosting) pending. v0.2: Phases 6–9 done on `feat/guided-ut3000`; Phase 10 pending.
**Branch rule:** v0.2 is built only on `feat/guided-ut3000` (separate worktree), rebased on `main`; never merged to `main` or deployed to the pilot until the pilot ends.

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

### Equipment → Wiring Profile (the profile rule)

An indoor/outdoor/coil model's profile is derived from four catalog values, never stored separately:

**manufacturer + unit type + control + stages** (unit type implies position: furnace, air handler and coil are indoor; condenser and heat pump are outdoor)

- Unit type: Furnace, AirHandler, Coil, Condenser, Heat Pump.
- Control: `communicating` or `conventional` (24 V).
- Stages: `1`, `2` or `variable`.

Example: every Daikin DR96TC furnace → `daikin.furnace.communicating.2`. Two models with the same four values always wire the same way; if field reality ever contradicts that, the fix is a fifth value, not a per-model exception.

Accessories, thermostats and zone boards don't fit the four values; their catalog item carries an explicit profile key (one profile per item in practice).

**Implied profiles** — components that are drawn but are not sold or registered as catalog items (dedicated transformer, SAS sensor, zone dampers, pressure taps). A rule of a catalog profile brings them in (e.g. UT3000 implies transformer, SAS and one damper per zone; DAPC implies pressure taps). They are marked `implied: true` and never appear in the manual picker lists.

### Catalog changes (on the feature branch only)

- Equipment gains **control** and **stages**, filled per series in the seed.
- **Coils** become catalog entries (unit type `coil`, indoor). First entries: Daikin CHPEA (9 models). Call intake, Workspace systems and My Calls keep listing only furnaces and air handlers as indoor units. Coils are selectable in the existing Coil field of Corrections and visible in the Dispatch catalog editor.
- Accessory / thermostat / zone-board items gain an optional **wiring profile** key. An item without one (e.g. charge-only items) adds nothing to the diagram.
- Phase 8 sets the profile key of four existing items and adds none: `FIN180P` → `fin180p`, `FIN6-MD` → `fin6-md`, `AprilAir` → `aprilaire-8145` (always the 8145), `Float Switch` → `float-switch` (migration 039 and the seed). The FieldOps review of these items is parked until after the pilot.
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

### Rule format

One JSON file per rule in `frontend/guided/data/rules/`, one connection type per rule. Rule order is step order within a voltage class (see Guided steps).

| Field | Meaning |
|---|---|
| `id`, `order` | Identity; rules apply in ascending `order`. |
| `requires` | `{ role: { attribute: value } }`. Roles: `indoor`, `coil`, `outdoor`, `thermostat`, `zoneBoard` (the accessory of kind `zone-control`). Attributes: `key`, `kind`, `control`, `maker`. `null` instead of conditions means the role must be empty. `accessory` is a list: each entry must be met by one selected accessory. |
| `when` | Context condition (`zones`, `dapc`). Also allowed on one wire. |
| `implies` | Profile keys drawn without being selected. |
| `contributes` | Fragments of the composed system: `title`, `setup`, `maxZones`, `map` (the guide's step 0 warning), `colors`, `board`, `boardItems`, `blocks`, `devices`, `wireTemplates.perZone`, `wires`. |
| `voltage` | `"line"` for a 120 V rule; its steps come after every low-voltage step. A rule never mixes 120 V and low-voltage wires. |
| `step` / `steps` | The guide step(s) for the wires the rule draws: `id`, `title`, `cable`, `notes[]`, `facts[]`, optional `frame`, `wires`, `contextWires`, `when`, `phase`. See Guided steps. |

- `component` is a profile key, `{ "role": … }` or `{ "accessory": { attribute: value } }`.
- `order` on a device or wire is its drawing order across rules; it is independent of the rule order.
- **Hub.** `board.node` names the device the board stands for (`furnace`). Accessory rules write `furnace.<block>.<terminal>` and the composer resolves it to the board block when the furnace is the hub, or to the furnace device when a zone board is.
- **Terminals of a device.** Those listed in `in` / `out`, then every other terminal a rule wires, in profile order, plus profile terminals marked `shown` (drawn, never wired). A device without `side` takes the side of its anchor.
- **Conflicts.** Two rules writing the same node, setting, color or board item, or the same terminal pair with a different wire, make the selection unsupported and are listed.
- **Unmatched.** A selected or implied profile that no wire reaches makes the selection unsupported and is named.

### Guided steps

The guide is generated from the composed system; there is no guide file per system (the v0.1 file is kept in `data/legacy/` as a test fixture only).

- Each applied rule that draws at least one wire in the composition contributes its step(s). A rule with no wire gives no step.
- Defaults: `frame` = the nodes the rule's wires touch (including the hub block they land on); `wires` = every wire the rule drew, as node pairs. A step with its own `frame` / `wires` overrides them (needed when one rule has several steps, e.g. DAPC).
- An `id` containing `{n}` is one step per zone; zones 1..N of one step come consecutively (all thermostats, then all dampers). This replaces v0.1's per-zone interleaving.
- Order: low-voltage steps in rule order (by connection type: communicating bus → thermostats → dampers → DAPC chain → SBD2 / tubes → coil 24 V → fresh air → float switch → SAS → UT3000 transformer secondary); then every `voltage: "line"` step (CHPEA transformer primary, UT3000 transformer primary); then `phase: "power-on"` steps (DAPC commissioning, SBD2 Auto Setup), which have no wires.
- Step 0 (system map) shows the `map` warning: "Wire everything with power OFF. Connect the transformer last." — consistent with the 120 V steps coming last.
- Facts are `ref`s into profiles, never retyped; `@device.path` reads the profile of that device (e.g. the selected fresh air unit).
- Guided is offered when the composition is supported and gives at least one step.

## Accessory wiring

Field practice (Kristo, 2026-12-03) is authoritative for how the crews wire. Where a manual differs, the drawing follows the field and the terminal note shows the manual's version with its source. A connection that would contradict a manual's safety warning is not drawn until it is resolved.

| Connection | Drawn | Manual |
|---|---|---|
| Float switch, Daikin furnace | The two leads to the furnace's CONDENSATE IN and OUT, with or without UT3000 | DR96TC p36, p52: agrees. The manuals do not say which lead goes to IN or OUT. The UT3000 transformer R option (UT3000 p10) is not drawn. |
| Fresh air (FIN180P, FIN6-MD, Aprilaire 8145) | Y, W, R, C to the furnace's 24 V terminals | FIN180P p12 has this four-wire option. FIN6-MD p2 also wires G/GF and 8145 p6 also wires GS/GH, for fan control: shown on the device, not connected in field practice. |
| Furnace Y and W in communicating mode | Feed the fresh air unit | DR96TC p32 describes them as thermostat inputs; their output in communicating mode is **not in manual, not verified**. Kristo measures Y–C and W–C. |
| Bus without a zone board | Thermostat R, C, 1, 2 → coil board; coil four-wire harness → furnace; outdoor 1 and 2 → furnace | CHPEA p21 fig. 30: agrees. |
| Bus with UT3000 | v0.1 order: UT3000 → furnace → coil → outdoor | UT3000 manual. |
| Coil communications harness | 1 black, 2 gray, R red, C blue | CHPEA p19, p29: agrees. |
| CHPEA coil transformer | Primary red 120 V tap → furnace board LINE, black COM → NEUTRAL, on spare quick-connect spades; secondary purple → coil TR1, yellow → TH1; green to cabinet / field ground (not drawn as a wire) | CHPEA p17, p29: agrees. DR96TC p52: LINE is fed through the blower door switch. The manuals do not say how many spare spades the board has. |
| UT3000 dedicated transformer, primary | To the same furnace board LINE / NEUTRAL through piggyback (stacked) quick-connect adapters: no spare spades remain after the CHPEA transformer. Do not cut factory transformer leads. | UT3000 manual: line voltage with over-current protection; silent on the source. |

**Three transformers.** Furnace (factory), CHPEA coil (its own, in the coil kit) and, with zoning, the dedicated UT3000 one. The coil board is never fed from furnace R/C (CHPEA p19) and never takes 120 V (CHPEA p17).

**120 V sources (Kristo, 2026-12-03).** Transformer primaries take line voltage only from the furnace board's LINE / NEUTRAL quick-connects (field line voltage, after the door switch): the CHPEA transformer on the spare spades, the UT3000 transformer on piggyback adapters on the same terminals. Never from EAC: it is switched with the blower (DR96TC p38, 1.0 A max), so a transformer fed there loses power when the blower stops. EAC is drawn, dimmed, labeled "switched". 120 V runs are drawn with an orange outline and a dashed core; the terminal sheet of any 120 V connection warns "Line voltage — power off before connecting". Wire colors of the UT3000 transformer primary (black / white) are drawing convention.

**Float switch, non-Daikin (not built).** One lead to the thermostat's R wire, the other to furnace board R: in series on R.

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
- Guided: header setup chip, Guided | Explore selector; step 0 map; bottom bar with progress dots, step title, "Step N of M"; step details (cable, notes, facts) collapsed. Step fields: `id`, `title`, `frame`, `wires`, `contextWires`, `when`, `cable`, `notes[]`, `facts[]` (`ref` into a profile; values never retyped), `phase`. Steps come from the rules (Rule format → Guided steps); Guided works for every supported composition, including the base Daikin diagram.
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

Phase 10 manual picker and fichas order: call items first; below a subtle divider, accessories that have a rule connecting them to the selected equipment; then "Show all" (full catalog, items without a diagram greyed). Fichas follow the same order.

## Open items

- Closed (Kristo, 2026-12-03): **R-32 zoning kit 0230K00007** (SS-FCoil-R32 p19) — not used by the crews; omitted by decision. Not drawn, no catalog item; the CHPEA coil ficha names it.
- Closed (Kristo, 2026-12-03): **FIN6-MD** — Y, W, R, C only, confirmed; the manual-difference note on G/GF stays.
- DR96TC Y–C / W–C in communicating mode: still to be measured; facts stay "Not in manual · not verified".
- Until Phase 10, a call with Daikin One and no zone board draws the base Daikin diagram with assumed equipment.
- Field-installed bus cables (thermostat, outdoor unit) and the 24 V accessory wires use drawing-convention colors; only the coil harness colors come from a manual.

- Resolved (Kristo, 2026-12-03): not a failure — the v0.1 availability gate worked as designed; the call had no UT3000, and Change → None → Choose Setup opened the guide. v0.2 removes the fixed gate (Phases 7 and 10).
- Phase 10: v0.1 context uses only the first thermostat and is captured when the card opens; the v0.2 context must be recomputed each time Guided opens.

- EEV Wire item: confirm whether it adds any component to the diagram or is charge-only.
- Visit accessories are not assigned to a system; multi-system houses show all accessories on the selected system.
- Damper (Ultra-Zone actuator) manual missing → damper profile `pending`.
- SBD2 field check: installed units may never have run Auto Setup (yellow LED blinking).
- Coil manual lists BIAS 2.8 / 2.2 generically; the profile uses the UT3000 manual's 2.3 / 1.7 for CAPE + 2-stage.
- Multiple dampers per zone (up to 3) and their numbering.
- Dispatch editing of control / stages / profile keys — after the pilot.
- PDF intake still flags every coil as "not in catalog" (`routeParser`); matching coils against the new catalog entries is a behavior change — after the pilot.
