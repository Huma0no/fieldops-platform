# Guided

**Version:** 0.2
**Date:** 2026-12-09
**Status:** v0.1 (Phases 1–4, one hand-built system: UT3000 · communicating) is on `main` and visible in the pilot as is (paused, out of pilot scope). Phase 5 (public hosting) done: https://fieldops-diagrams.netlify.app, confirmed on Kristo's phone (2026-12-03). v0.2: Phases 6–10 done on `feat/guided-ut3000`.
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

The fifth value is **board** (Phase 12): a furnace row may carry a board identifier, appended to the key when present (`lennox.furnace.conventional.1.a`). Rows without it keep their four-value key (Daikin and Goodman unchanged). See Conventional systems → Lennox.

Accessories, thermostats and zone boards don't fit the four values; their catalog item carries an explicit profile key (one profile per item in practice).

**Implied profiles** — components that are drawn but are not sold or registered as catalog items (dedicated transformer, SAS sensor, zone dampers, pressure taps). A rule of a catalog profile brings them in (e.g. UT3000 implies transformer, SAS and one damper per zone; DAPC implies pressure taps). They are marked `implied: true` and never appear in the manual picker lists.

### Catalog changes (on the feature branch only)

- Equipment gains **control** and **stages**, filled per series in the seed (Daikin); Goodman rows per model (Phase 11, migration 050). Lennox furnaces also gain **board** (`a`–`f`, part of the profile key) and **refrigerant_sensor_input** (K boards only; equal to the board profile's `refrigerantSensorInput`, test) (Phase 12, migration 051). The Guided snapshot ships `board`; the sensor flag stays in the catalog (the profile carries it for the drawing).
- Migrations 050 and 051 add rows and split one series, all Guided-owned: GR9S96 upflow furnaces (7), CHPTA coils (11, Goodman), Lennox K furnaces ML180UHEK (11), ML180UHVK (8), ML296UHVK (4) in their own series, CK40HT coils (14; model `CK40HT-<size><cabinet>`, minor revision omitted as for ML14KC1), the S900B thermostat item; GLXS5BA6010AA moves to series `GLXS5BA 2-STAGE` so that every picker family has one profile. Call intake now finds these models in the catalog.
- **Coils** become catalog entries (unit type `coil`, indoor). First entries: Daikin CHPEA (9 models). Call intake, Workspace systems and My Calls keep listing only furnaces and air handlers as indoor units. Coils are selectable in the existing Coil field of Corrections and visible in the Dispatch catalog editor.
- Accessory / thermostat / zone-board items gain an optional **wiring profile** key. An item without one (e.g. charge-only items) adds nothing to the diagram.
- `wiring_profile = 'none'` marks a **charge-only** item: never drawn and never reported as missing. `none` items (Kristo, 2026-12-03; migration 039 and the seed): `EEV Wire` (the charge for the two CHPEA harnesses, which are already drawn), Weight-In-Data, Out of town fee, Other, the three LP kits and F/A (obsolete fresh-air damper). `NULL` means no diagram yet; Bypass (HZ322 barometric) stays `NULL`: a wired device for later. Trane Harness is `none` (Kristo, 2026-12-09; migration 052): the harness is drawn as part of the 5TXC MCB. RDS maps to `rds-27a02` (Kristo, 2026-12-09; migration 051): the RDS rules require a Lennox furnace without a sensor input, and a call's RDS is preselected only when the system draws it; otherwise it stays on the call list and never blocks the drawing.
- Phase 8 sets the profile key of four existing items and adds none: `FIN180P` → `fin180p`, `FIN6-MD` → `fin6-md`, `AprilAir` → `aprilaire-8145` (always the 8145), `Float Switch` → `float-switch` (migration 039 and the seed). The FieldOps review of these items is parked until after the pilot.
- Editing the new fields in Dispatch → Catalog is **parked until after the pilot**; until then they change only through the seed/migration.

FieldOps scope is frozen during the pilot: these changes live on the feature branch and ship with Guided after the pilot.

## Data (source of truth)

| Source | Content |
|---|---|
| FieldOps catalog (server; cached offline) | Models and items + the profile inputs above. |
| `frontend/guided/data/catalog.snapshot.json` | The standalone page's offline catalog: equipment (model, unit type, brand, series, btu, control, stages) and thermostat/accessory items (name, category, wiring profile); no prices. Generated by `npm run guided:catalog-snapshot` from the dev database, never hand-edited; a test keeps it equal to the seed. |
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
3. **Apply rules** — each rule declares `requires` (profiles/roles present), optional `when` (zones, options) and the wires it produces (`from`, `to`, `color` or `type: tube`). **Rules are written by function** (Kristo, 2026-12-04; all future rules): a wire end `device.@function` names the profile terminal whose `function` matches (`24v-hot`, `common`, `fan-call`, …), so one rule fits every model of a kind whatever its terminal letters; an unknown function is a data error. Rules for a connection type are ordered by precedence (e.g. with a zone board present, thermostats connect to the board instead of to the indoor unit).
4. **Expand zones** — per-zone rules repeat for zones 1..N; zones beyond the call's count are dimmed and not tappable.
5. **Layout** — the **hub** sits in the center column: the zone board when present, otherwise the indoor unit's control board. Other components go to mid/outer columns anchored to the hub terminal they connect to. Order comes from the rules' layout hints, never from JSON key order.
6. **Steps** — built from the rules that produced wires, in rule order; step 0 is the system map.

Unsupported combination (e.g. a conventional thermostat with a communicating-only setup) is detected in step 3 and shown as "This combination is not supported", with the conflicting items named.

### Rule format

One JSON file per rule in `frontend/guided/data/rules/`, one connection type per rule. Rule order is step order within a voltage class (see Guided steps).

| Field | Meaning |
|---|---|
| `id`, `order` | Identity; rules apply in ascending `order`. |
| `requires` | `{ role: { attribute: value } }`. Roles: `indoor`, `coil`, `outdoor`, `thermostat`, `zoneBoard` (the accessory of kind `zone-control`). Attributes: `key`, `kind`, `control`, `maker`, `stages`, `sensorInput` (the profile's `refrigerantSensorInput`), `function` (the profile has a terminal of that function). `null` instead of conditions means the role must be empty. `accessory` is a list: each entry must be met by one selected accessory; `noAccessory` likewise, each entry met by none. |
| `when` | Context condition (`zones`, `dapc`). Also allowed on one wire. |
| `implies` | Profile keys drawn without being selected. |
| `contributes` | Fragments of the composed system: `title`, `setup`, `maxZones`, `map` (the guide's step 0 warning), `colors`, `board`, `boardItems`, `blocks`, `devices`, `wireTemplates.perZone`, `wires` (`type`: `wire`, `line`, `tube`, `cable`, `jumper`, `open`; see Conventional systems → Wire types). |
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

- Each applied rule that draws at least one wire in the composition contributes its step(s). A rule with no wire gives no step. A rule whose wires belong to another rule's step (same node pairs, e.g. thermostat R without a float switch, Y2 on two-stage) names it in `stepWith` and has no step of its own.
- Defaults: `frame` = the nodes the rule's wires touch (including the hub block they land on); `wires` = every wire the rule drew, as node pairs. A step with its own `frame` / `wires` overrides them (needed when one rule has several steps, e.g. DAPC).
- An `id` containing `{n}` is one step per zone; zones 1..N of one step come consecutively (all thermostats, then all dampers). This replaces v0.1's per-zone interleaving.
- Order: low-voltage steps in rule order (by connection type: communicating bus → thermostats → dampers → DAPC chain → SBD2 / tubes → coil 24 V → fresh air → float switch → SAS → UT3000 transformer secondary); then every `voltage: "line"` step (CHPEA transformer primary, UT3000 transformer primary); then `phase: "power-on"` steps (DAPC commissioning, SBD2 Auto Setup), which have no wires.
- Step 0 (system map) shows the `map` warning: "Wire everything with power OFF. Connect the transformer last." — consistent with the 120 V steps coming last.
- **Step notes are wiring-only (Kristo, 2026-12-09).** A note says only what is needed to wire: which wire, where it runs and lands (including where it must never land, with the safety reason), and what to measure at the terminal. How the system works, device settings, sizing, mounting and differences from the manuals do not belong in step notes: settings go behind an info item on the board (see Lennox, two-stage heat), the rest in the device sheet or this spec. Applies to every new note; existing notes that break it are listed for review and not trimmed until Kristo decides.
- Facts are `ref`s into profiles, never retyped; `@device.path` reads the profile of that device (e.g. the selected fresh air unit); `@furnace` is the hub board's profile.
- Guided is offered when the composition is supported and gives at least one step.

## Accessory wiring

Field practice (Kristo, 2026-12-03) is authoritative for how the crews wire. Where a manual differs, the drawing follows the field and the terminal note shows the manual's version with its source. A connection that would contradict a manual's safety warning is not drawn until it is resolved.

| Connection | Drawn | Manual |
|---|---|---|
| Float switch, Daikin furnace | The two leads to the furnace's CONDENSATE IN and OUT, with or without UT3000 | DR96TC p36, p52: agrees. The manuals do not say which lead goes to IN or OUT. The UT3000 transformer R option (UT3000 p10) is not drawn. |
| Fresh air (FIN180P, FIN6-MD, Aprilaire 8145), communicating Daikin (Kristo, 2026-12-04; Broan and Daikin recommendation) | By function: 24 V hot → furnace R, common → furnace C, fan call → furnace G (FIN180P / FIN6-MD GF; 8145 GH). All three have screw terminals (Kristo, 2026-12-05): field wires, the fan call drawn green. Y and W not connected; FIN6-MD G and 8145 GS (thermostat fan inputs) empty: a communicating thermostat has no G | FIN180P p12 and FIN6-MD p2: R, C, GF → AHU G is the **mandatory** wiring; Y, W, G are optional thermostat sync; no jumper or setting needed. 8145 p6 fig. 10: GH = fan output → furnace G, GS = fan input from thermostat G (silent on communicating thermostats). |
| Furnace Y, W and G in communicating mode | Y and W not used; G takes the fresh air fan call | Y–C and W–C **measured 0 V during calls** (DR96TC + Daikin One, Kristo 2026-12-04): dead in communicating mode. DR96TC p36: G at the indoor unit runs the blower for an accessory (with a 24 VAC thermostat); the manual is silent on a communicating thermostat. |
| Bus without a zone board | Thermostat R, C, 1, 2 → coil board; coil four-wire harness → furnace; outdoor 1 and 2 → furnace | CHPEA p21 fig. 30: agrees. |
| Bus with UT3000 | v0.1 order: UT3000 → furnace → coil → outdoor | UT3000 manual. |
| Coil communications harness | 1 black, 2 gray, R red, C blue | CHPEA p19, p29: agrees. |
| Field communicating cable (Kristo's crews, 2026-12-03) | R red, C blue, 1 black, 2 white — drawn gray for legibility ("2 white wire, drawn gray"): thermostat → UT3000 / coil board, UT3000 → furnace, outdoor run (1 and 2) | Field practice, not a manual. The same colors as the CHPEA harness, so no match-by-terminal warning. |
| CHPEA coil transformer | Primary red 120 V tap → furnace board LINE, black COM → NEUTRAL, on spare quick-connect spades; secondary purple → coil TR1, yellow → TH1; green to cabinet / field ground (not drawn as a wire) | CHPEA p17, p29: agrees. DR96TC p52: LINE is fed through the blower door switch. The manuals do not say how many spare spades the board has. |
| UT3000 dedicated transformer, primary | To the same furnace board LINE / NEUTRAL through piggyback (stacked) quick-connect adapters: no spare spades remain after the CHPEA transformer. Do not cut factory transformer leads. | UT3000 manual: line voltage with over-current protection; silent on the source. |

**Three transformers.** Furnace (factory), CHPEA coil (its own, in the coil kit) and, with zoning, the dedicated UT3000 one. The coil board is never fed from furnace R/C (CHPEA p19) and never takes 120 V (CHPEA p17).

**120 V sources (Kristo, 2026-12-03).** Transformer primaries take line voltage only from the furnace board's LINE / NEUTRAL quick-connects (field line voltage, after the door switch): the CHPEA transformer on the spare spades, the UT3000 transformer on piggyback adapters on the same terminals. Never from EAC: it is switched with the blower (DR96TC p38, 1.0 A max), so a transformer fed there loses power when the blower stops. EAC is drawn, dimmed, labeled "switched". 120 V runs are drawn with an orange outline and a dashed core; the terminal sheet of any 120 V connection warns "Line voltage — power off before connecting". Wire colors of the UT3000 transformer primary (black / white) are drawing convention.

**Float switch, conventional (Phase 11).** In series on 24 V hot: thermostat R → float switch → furnace board R (see Conventional systems).

## Conventional systems

Phase 11 (Kristo, 2026-12-05). From now on new systems are **conventional (24 V)**; Daikin communicating is done and stays as built.

### Decisions

- Diagrams are **composed from the call's items** (profiles + rules); never one diagram per builder.
- **Rules are written by function**, never by terminal name. Each profile maps its printed labels to functions; thermostats are handled by terminal function, not by brand.
- Field practice: the outdoor unit's **Y and C land on the furnace board**. The coil's **R-32 sensor cable always plugs into the furnace board**. The Honeywell thermostats the crews use (S1200, S900B, T6) **share the same wall plate and terminals** (one profile, `honeywell-pro-wallplate`).
- **Company wiring requirement** (Kristo, 2026-12-05), Goodman conventional:
  - Thermostat cable carries R, C, W, Y and G. **G is connected at the thermostat but not landed at the furnace** (drawn as an open end, with a note); thermostat → furnace R, C, W, Y.
  - **Single-stage outdoor:** furnace jumpers **Y/Y1 → G** and **Y/Y1 → Y2**. **Two-stage outdoor:** jumper **Y/Y1 → G** only; thermostat Y2 and outdoor Y2 land on furnace Y2.
  - Outdoor Y (or Y1 / Y2) and C land on the furnace board.
  - Step note: the thermostat's "Fan On" does not run the blower (G is not landed).
  - With the Y/Y1 → Y2 jumper the blower runs at the Y2 cooling tap (F05 default): set the cooling speed on AC2 (GR9S80 p26 note 4; GR9S96 p50 note 4).
- **Phase 11 close-out** (Kristo, 2026-12-06): float switch functions `series-in` / `series-out` approved; Y2 black and yellow jumpers confirmed. **Dehumidifier:** the DR90A3000 and the DHM090R4000 both use R and DEHUM (DHUM on the DR90) only, so one profile, `honeywell-dh90`, serves the `Dehum` item, mapped by function; the DHM090's FLOAT terminals are used only when the call requires it: noted in the profile, not wired. Honeywell wall plate source accepted as is (R / C field practice, U / U from ISU 9000).
- **Fresh air on conventional furnaces:** Y, W, R, C by function (`cool-1`, `heat-1`, `24v-hot`, `common`); no G / GF / GS / GH. Profile terminal text stays neutral (it serves both setups); the setup-specific "differs from manual" notes are in each rule's step notes.

### Function vocabulary (24 V and sensors)

| Function | Printed labels (examples) |
|---|---|
| `24v-hot` | R, Rc, Rh |
| `common` | C |
| `heat-1` / `heat-2` | W, W1 / W2 |
| `cool-1` / `cool-2` | Y, Y1, Y/Y1 / Y2 |
| `fan-call` | G, GF, GH |
| `rev-valve` | O/B |
| `acc-contact` | dry pair: ACC+ / ACC−, U / U, R / DHUM |
| `refrigerant-sensor` | coil refrigerant sensor lead and the connector it plugs into (R-32 and R-454B; renamed from `r32-sensor` in Phase 12) |
| `line` / `neutral` | 120 V LINE / NEUTRAL |
| `series-in` / `series-out` | A series device's lead toward the thermostat / toward the unit: float switch NC (non-ribbed) / COM (ribbed) (AquaGuard p1; added in Phase 11) |

A profile terminal may also carry `direction: "out"`: it drives 24 V out (thermostat W, Y, G, Y2; fresh air fan call GF / GH). A rule wire end `device.@function` resolves to the first terminal of that function; `device.@function#2` to the second (a dry pair).

### Wire types

| Type | Drawn | Step |
|---|---|---|
| `wire` (default) | Field wire in its color | Cable line |
| `cable` | Factory sensor cable (R-32 sensor): thick dark cable | Cable line names the factory cable |
| `jumper` | Short link between two terminals of the same strip, hugging the pins | No cable line |
| `open` | `from` only: a short stub off the device terminal toward the board, ending in a wirenut cap (capped, not landed; the lanes keep clear of it) | Note explains why it is not landed |

**Back-feed check.** The composer rejects a selection (conflict `back-feed`, named in the picker by its message) when a wire from a terminal with `direction: "out"` lands on a terminal that a jumper joins to the furnace `cool-1` terminal: "would back-feed Y1 through the G jumper". With the company wiring the thermostat G is never landed, so the check guards future rules.

### Rules (hub = furnace board)

| Rule | Wires |
|---|---|
| `hub.goodman-furnace` | Board blocks: 120 V (LINE, NEUTRAL, EAC-H, HUM-H), R-32 SENSOR, 24 V accessories (24V HUM, VT IN, VT OUT, A2L ALARM), 24 V strip (R, C, W, G, Y/Y1, Y2) |
| `thermostat.conventional` (and `.r`, `.stage2`, `outdoor.conventional*`, `float-switch.conventional`: furnace `sensorInput: true`) | `24v-hot` (unless a float switch is in series), `common`, `heat-1`, `cool-1` → furnace; `fan-call` open at the furnace |
| `thermostat.conventional.stage2` | `cool-2` → furnace `cool-2`, only with a two-stage outdoor unit and a thermostat that has `cool-2` |
| `outdoor.conventional` | Outdoor `cool-1`, `common` → furnace; `cool-2` → furnace `cool-2` when two-stage |
| `jumper.goodman.single-stage` / `.two-stage` | Y/Y1 → G and Y/Y1 → Y2 / Y/Y1 → G |
| `coil.refrigerant-sensor` | Coil sensor cable → the furnace board sensor connector (`cable`), when the board has a sensor input (`sensorInput: true`); Goodman R-32 SENSOR, Lennox LGWP1 |
| `float-switch.conventional` | Thermostat R → float switch NC (non-ribbed); COM (ribbed) → furnace R |
| `dehum.thermostat-acc` | Thermostat `acc-contact` pair ↔ dehumidifier control pair (R / DHUM), spliced with wirenuts on the thermostat cable's brown and orange conductors |
| `freshair.conventional` | Fresh air `24v-hot`, `common`, `cool-1`, `heat-1` → furnace |

Field cable colors (Kristo's crews; 18 AWG thermostat cable): R red, C blue, W white, Y yellow, G green, **Y2 black** (the remaining conductor of an 8-conductor cable once brown and orange carry the dehumidifier), dehumidifier brown / orange. Outdoor run: Y yellow, C blue, Y2 black. Jumpers are drawn yellow (they carry the Y call), except the Goodman **Y/Y1 → G** jumper, drawn **green** for clarity (Kristo, 2026-12-09). Field cable colors do not change.

### Manual check

Field practice is authoritative; the drawing follows it unless a manual contradicts it on safety.

| Field practice | Verdict | Evidence |
|---|---|---|
| Thermostat → furnace R, C, W, Y | Agree | GR9S80 fig. 6–7 p17; GR9S96 fig. 34–35 p27 |
| Outdoor Y (Y1 / Y2) and C on the furnace board | Agree | Same figures (remote cooling unit C, Y → furnace); SS-GLXS4B-R32 p21–22 and SS-GLXS5B-R32 p20–21: low voltage "to indoor unit low voltage terminal block" |
| Two-stage: thermostat Y2 and outdoor Y2 on furnace Y2 | Agree | GR9S80 fig. 7 p17; GR9S96 fig. 35 p27 |
| Single-stage outdoor on furnace Y/Y1 | Agree (either allowed) | GR9S80 p26 and GR9S96 p50 note 4: Y/Y1 or Y2, the cooling speed follows the terminal used. The figures differ: GR9S80 fig. 6 draws single-stage Y on Y2, GR9S96 fig. 34 on Y/Y1 |
| G not landed at the furnace | Contradicts the figures (thermostat G → furnace G); not a safety issue | The board runs the blower on "Y/Y1 or Y/Y1 and G" (GR9S80 p20; GR9S96 p37) and on W after 30 s (GR9S80 p19; GR9S96 p36). Only Fan On and the circulation speed (G, F01) are lost |
| Jumper Y/Y1 → G | Silent | "Y/Y1 and G" is a documented cooling call. Landing thermostat G as well would tie it to Y1 (Fan On would start the compressor): the back-feed check |
| Jumper Y/Y1 → Y2, single-stage | Silent; not a safety issue | Both inputs energized: the blower runs at the Y2 cooling tap (F05 default) |
| R-32 sensor cable on the furnace board | Agree | GR9S80 p22; GR9S96 p32: route with the thermostat wires; green LED blinking = communicating, off = no signal. A2L function ON by default (menu A2E) |
| Float switch in series on R | Agree | AquaGuard AG-1100+ sheet p1: non-ribbed NC to the thermostat side of R, ribbed COM to the unit side |
| Dehumidifier on the thermostat dry pair | Agree | ecobee Premium manual p12, p140 (diagram 12, ACC+ / ACC−); Honeywell ElitePRO installer setup ISU 9000 (whole-house dehumidifier on the U contacts); DR90/DR120A3000 manual p8 (terminal description: dry contact R → DHUM); DHM090R4000 installer guide (DEHUM; same pair, Kristo 2026-12-06) |
| Fresh air Y, W, R, C | Differs from the fresh air manuals (they wire R, C and the fan call; Y and W are optional sync) | FIN-6MD p2; Aprilaire 8145 p6 fig. 10; FIN-180P p12 |
| GLXS5BA6010 two-stage | Agree with the wiring diagram | SS-GLXS5B-R32 p21: Y1, Y2, C at the junction box; compressor solenoid on Y2. The nomenclature (p2) reads position 4 "S" as single-stage for every model |

### Catalog

Migration **050** (with its seed; Phase 13, after the 050–059 reservation in FIRST-LAUNCH-RUNBOOK §1 on `main`) sets `control = 'conventional'` and `stages` **per model** (not per series) for the Goodman rows (GLXS5BA6010AA two-stage, in series `GLXS5BA 2-STAGE`), adds GR9S96 upflow furnaces and CHPTA coils (Goodman), the S900B thermostat item, and the thermostat / dehumidifier profile keys (S1200, S900B, T-6 → `honeywell-pro-wallplate`; Ecobee → `ecobee`; Dehum → `honeywell-dh90`).

### Lennox (Phase 12)

Kristo, 2026-12-06. R-454B systems: Lennox furnace + CK40HT coil + ML14KC1 condenser, thermostat and accessories by function.

**Decisions**
- Only indoor units with **K** have the refrigerant sensor connector on the board. A non-K furnace with K (R-454B) equipment gets the **RDS 27A02** between thermostat, furnace and outdoor unit, with the coil sensor on the RDS.
- The furnace profile states the input (`refrigerantSensorInput`); rules choose from the `sensorInput` attribute, never from the model name. The catalog (migration 051) gives each furnace model its board and a sensor-input flag; K models are their own series, so no picker family mixes boards.
- Field wiring: thermostat R, C, W, Y; thermostat G connected at the thermostat only (open stub); **no jumpers** (Lennox starts the blower on Y / W; the Goodman jumper rules require maker Goodman). Outdoor Y / C on the furnace board, or on the RDS TSTAT block with the RDS.
- Two-stage heat (boards D, F): thermostat W1 only; the board stages heat. The setting is one `parts` entry of type `info` in the profile (`setting`), shown behind an info icon on the board (D: SW1-1 ON; F: automatic heat staging jumper 10 min), not in the step text. Reusable: any profile part with `type: "info"` listed in the hub's `boardItems` draws as an info icon and opens its sheet (description, setting, source) from any view, the system map included.
- Coils and outdoor units without K (R-410A) are no longer installed: out of the Guided Lennox scope.

**Boards** (profile key `lennox.furnace.conventional.<stages>.<board>`)

| Board | Furnaces | 24 V strip | Sensor input | Heat | Evidence |
|---|---|---|---|---|---|
| a: non-K, 103217 / 107163 | ML180UHE, ML196UHE, EL196UHE | W, C, R, G, Y | no | 1 | ML180UHE p25 fig. 30; ML196UHE p52; EL196UHE install p40–43 |
| b: K, constant torque, 107792 | ML180UHEK, EL196UHEK | W, C, R, G, Y, O | LGWP1 / LGWP2 | 1 | ML180UHEK p10 table 2, p33–34; EL196UHEK p40 fig. 59, p43 tables 11–12 |
| c: K, variable speed, 107791 | ML180UHVK | W, C, R, G, Y1, Y2, O, DH/DS | LGWP1 / LGWP2 | 1 | ML180UHVK p24 fig. 30, p25 tables 8–9, p28 |
| d: K, two-stage variable speed, 107629 | ML296UHVK | W1, W2, G, Y1, Y2, C, R, O, DH/DS | LGWP1 / LGWP2 | 2 (SW1-1 ON) | ML296UHVK p40 fig. 59, p41, p43 tables 17–19 |
| e: non-K, variable speed | ML180UHV | W, C, R, G, Y1, Y2, O, DEHUM | no | 1 | ML180UHV install p24 fig. 30, p23, p27, p32 |
| f: non-K, two-stage variable speed | ML296UHV | W1, W2, C, R, G, Y, Y2, O, DEHUM | no | 2 (jumper 10 min) | ML296UHV install p45 fig. 62, p40 fig. 60, p41 fig. 61, p52 |

Factory links stay intact: Y1–Y2 (Y–Y2 on f) with the single-stage ML14KC1; R–O (no heat pump); R–DS / R–DEHUM (active dehumidification only when clipped; the dehumidifier runs from the thermostat contacts). Each is noted on its terminal.

**RDS 27A02** (implied; RDS 27A02 install 508426-01)

| Block | Terminals | Connects to |
|---|---|---|
| TSTAT · black block | W1, W2, G, R, O/B, DS, C, Y2, Y1 | Thermostat R, C, W1, Y1 (G not landed); outdoor Y1, C (p19–21; ML14KC1 p17 fig. 14) |
| INDOOR · blue block | W1, W2, G, R, O/B, DS, C, Y2, Y1 | Furnace R, C, W, G, Y by function. **INDOOR G → furnace G on every RDS system**: the leak-purge blower call |
| SENSOR 1 / 2 | 4-pin Molex | CK40HT sensor on 1; DIP 1 OFF, DIP 2 ON (p12) |
| ZONING / ALARM | dry contacts | not used |

Drawn as two nodes of the one component (INDOOR facing the furnace, TSTAT facing the thermostat). On a leak it cuts R to the thermostat and runs the blower on high (p13); start-up test with the TEST button (p18); keep it powered: nothing between the furnace transformer and the RDS (p8); adds 3 VA (CK40HT p1). Wire ends on the RDS name its terminals directly (one fixed model); every other end is by function.

| Rule | Wires |
|---|---|
| `hub.lennox-furnace.<board>` | Board blocks: 120 V, LOW GWP SENSORS (K boards only), 24 V strip |
| `rds.indoor` | RDS INDOOR R, C, W1, G, Y1 → furnace by function; implies `rds-27a02` (furnace `sensorInput: false`, coil with `refrigerant-sensor`) |
| `thermostat.rds` (+ `.r`) | Thermostat R (unless a float switch), C, W, Y → RDS TSTAT; G open |
| `outdoor.rds` | Outdoor Y1, C → RDS TSTAT |
| `coil.rds-sensor` | Coil sensor → RDS SENSOR 1 (`cable`) |
| `float-switch.rds` | Thermostat R → float switch NC; COM → RDS TSTAT R (RDS 27A02 p8: between thermostat and RDS) |

Accessories with the RDS: the dehumidifier stays on the thermostat dry contacts; fresh air stays on the furnace (indoor side): on a leak its Y / W calls drop with the thermostat's R, its R / C stay powered.

**Manual check**

| Field practice | Verdict | Evidence |
|---|---|---|
| Thermostat → furnace R, C, W, Y (K boards) | Agree | ML180UHEK p36; ML180UHVK p24; ML296UHVK p40; EL196UHEK p40 |
| G not landed | Contradicts the figures (thermostat G → furnace G); not a safety issue | Same figures; only Fan On is lost |
| No jumpers; blower on Y / W | Agree | Board sequence of operation (ML180UHE p25; ML180UHEK p36–39) |
| Outdoor Y / C on the furnace board (K) | Agree | ML180UHVK p24; ML296UHVK p40; EL196UHEK p40 ("outdoor unit" Y, C) |
| Sensor on the board LGWP1 (K) | Agree | ML180UHEK p33; CK40HT p7 |
| Non-K: RDS between thermostat, outdoor unit and furnace; INDOOR G landed | Agree | RDS 27A02 p19–21; ML14KC1 p17 fig. 14 |
| Float switch between thermostat and RDS | Agree | RDS 27A02 p8 |
| Two-stage heat from W1 | Agree (with the setting) | ML296UHVK p41; ML296UHV p40 |
| Dehumidifier on the thermostat contacts; DS / DEHUM jumper intact | Agree | ML180UHVK p28; ML180UHV p27; ML296UHV p41 |
| Fresh air Y, W, R, C on the furnace | Differs from the fresh air manuals (as Goodman); RDS manuals silent | FIN-6MD p2; Aprilaire 8145 p6; FIN-180P p12 |

Nothing contradicts a manual on safety.

**Out of scope:** ML17KC2, ML17XC1, ML18XC2, Harmony, air handlers, heat pumps, non-K coils and outdoor units; a secondary refrigerant sensor (required for non-direct-vent furnaces with exposed line-set joints in the same space: ML180UHVK p17, EL196UHEK p16), not drawn.

**Catalog:** migration **051** (Phase 13) adds per furnace model its board (a–f) and sensor-input flag, the K models as their own series (ML180UHEK, ML180UHVK, ML296UHVK; the catalog's EL196UH series holds only K models), CK40HT rows and `control` / `stages` on the ML14KC1 rows (no non-K coils or outdoor units; ML17KC2 stays out of scope).

## Context

The module never calls the FieldOps API or IndexedDB itself. FieldOps passes it the active call and the cached catalog:

```
mount(root, { call: { label, systems: [{ indoor, outdoor, coil }], items: [{ name, category, quantity }] } | null,
              catalog: { equipment, items } })
```

The module computes the context **every time Guided opens** (and on Change), never from a stale saved one: FieldOps reads the call from the device draft (Workspace edits), else the server detail; the copy stored on the device is used only to open the last call offline.

- **Catalog → profiles.** Equipment resolves through `equipmentProfileKey`; items through `wiring_profile`. A profile key with no profile file counts as no diagram.
- **Families.** Equipment is picked by **family** (brand + series; display name drops "SERIES" and keeps the catalog's variants, e.g. "Daikin DR96TC/DD96TC", "Daikin CHPEA", "Daikin DC6VSS"). Every model of a family has the same profile (test), so a family is enough to compose. A call's model selects its family and is kept for display: the drawing, its sheets and the fichas title that equipment with brand and the call's model ("Lennox ML180UHEK"). The family name appears only where no model is known (no call, or a family picked by hand).
- **From the call.** The families of the selected system's indoor, coil and outdoor models, and every thermostat / accessory item with a diagram, are preselected. The SBD2 is drawn only when eBypass is on the call (no assumed equipment). Of a single-select kind (thermostat, zone board, fresh air) the first one on the call is selected; the others stay listed as call items.
- **Zones.** With a zone board: the total thermostat quantity across all thermostat items, capped at the board's limit (the rule's `maxZones`), editable 1 · 2 · 3; above the limit the twinning note stays. Without a zone board: one thermostat per system.
- **Call items Guided cannot draw.** A model or item not in the catalog → "Not in catalog: X"; one without profile data → "No diagram yet for: X" (Dehum, Ecobee, Goodman GLXS4BA…); charge-only items → one muted line "On the call, not drawn: EEV Wire (charge only)". Fixes are ignored.
- **Multi-system visits.** A system selector, labelled "{n} · {tons} ton" (tons from the outdoor model's catalog btu, e.g. 36000 → 3; "{n}" alone if unknown), with one muted line below naming the system's models: outdoor · indoor · coil. The number is the identifier (calls carry no system location; tonnage is the only hint, and equal tonnage is fine). Visit accessories are not assigned to systems: all of them are shown on the selected system (open item). The selector keeps the call's exact models and tonnage; with no call there is no selector.

### Equipment picker

Header: the call chip (address · Change, from FieldOps) and, for a multi-system call, the system selector. Tabs: **Indoor** (furnaces, air handlers, coils) · **Outdoor** · **Accessories** (thermostats, zone boards, accessories). Each tab, top to bottom:

1. **Call items**, preselected, tagged "From call"; those not in the catalog or without a diagram are greyed with the reason. Equipment rows are families: family name, kind below (Furnace, Coil, Condenser…), and for call items the call's exact model in muted text. A model not in the catalog asks for a family.
2. Accessories tab only: the muted charge-only line.
3. Divider **"Compatible with this system"**: equipment tabs list every family of the tab with a profile, and with a call whose equipment has a known catalog brand only families of that brand (other brands with a profile move to Show all; Kristo, 2026-12-09); the Accessories tab lists the items that, added to the current selection, compose with a wire to them (another fresh air unit is compatible as a replacement).
4. **Show all**: the rest of the tab's catalog; entries without a diagram are greyed "No diagram yet" (charge-only ones "charge only") and cannot be selected.

Selection: one furnace / air handler family, one coil family, one outdoor family; accessories multi-select, one thermostat kind, one zone board and one fresh air unit at a time. The zones row ("Zones · from N thermostats", 1 · 2 · 3) appears only with a zone board. Footer: selection summary + **Show diagram**.

Flow: with an active call, Guided opens the composed diagram directly and the diagram's chip opens the picker. An unsupported selection opens the picker with the reasons named (missing, not connected, conflicts). No call ("None") or the standalone page: picker first, nothing preselected. The same selection gives the same diagram from the call and from the picker (test).

### Trane with the 5TXC MCB (Phase 14)

Kristo, 2026-12-09. R-454B systems: Trane S8X1 furnace + 5TXC coil + 5TTR5 / 5TTR6 outdoor unit. The 5TXC coil carries a Mitigation Control Board (MCB) and its A2L sensor; the MCB harness sits between the thermostat cable, the furnace strip and the outdoor unit.

**Profiles:** `trane.furnace.conventional.1` (S8X1 strip W, R, G, B/C, Y2, Y/Y1; `refrigerantSensorInput: false`), `trane.coil.conventional` (5TXC; A2L sensor), `trane.condenser.conventional.1` (5TTR5 / 5TTR6: Y yellow and B blue pigtails, spliced), and `trane-mcb` (implied): two blocks, "MCB · thermostat side" (R, B/C, G, Y1, BK, Yo, SENSOR) and "MCB · furnace side" (R, B/C, Gi, Yi, BKi). Yo sits in the thermostat-side block: it is in the black thermostat / outdoor connector (5TXC p13, p17).

**Harness colors:** R red, C blue, G green, Y1 / Yi yellow, BK / BKi white with a thin black stripe, Yo yellow with a black stripe. A striped color is written `base/stripe` (`white/black`) and drawn as the base color with a thin stripe.

**Company practice** (rules require `maker: Trane`, furnace `sensorInput: false`, the 5TXC coil, no zone board)

| Rule | Wires |
|---|---|
| `hub.trane-furnace` | S8X1 blocks: 120 V, accessories (EAC, HUM), 24 V strip; map warning: the MCB stays powered |
| `mcb.trane` | Implies `trane-mcb` (only with a Trane 5TXC coil). Furnace side: harness R, C, G, Y → S8X1 R, B/C, G, Y/Y1; BKi capped |
| `thermostat.trane` (+ `.r`) | Harness R → thermostat R (unless a float switch); harness C → thermostat C; harness G + harness Y + thermostat Y in one three-wire splice; harness BK capped; thermostat G capped; thermostat W straight to furnace W |
| `outdoor.trane` | Harness Yo → outdoor Y (splice); outdoor C → furnace B/C |
| `coil.trane-sensor` | A2L sensor → MCB SENSOR: factory plug-in (`cable`) |
| `float-switch.trane` | Thermostat R → float switch NC; COM → harness R (5TXC p16: never between the MCB and the furnace) |

Steps in order: furnace strip → thermostat cable splices → Yo and C to the outdoor unit → sensor. The dehumidifier stays on the thermostat contacts (`dehum.thermostat-acc`); fresh air stays on the furnace strip (`freshair.conventional`). MCB Acc1 / Acc2 and Alarm Out are not drawn. No RDS on any Trane system (the RDS rules require Lennox).

**Differs from the Trane figures:** Trane lands harness G on thermostat G. Company practice splices it with thermostat Y, which matches Trane's own R-Y1-G cooling call (S8X1 install p60); thermostat Fan On then does not run the blower. Not a safety issue.

**Info items on devices:** the MCB shows an info icon "Test pins · LEDs" (short the two TEST pins: 2-minute forced mitigation; clearing alarms; amber / green LED codes; 5TXC p17–18); the 5TXC coil shows the horizontal sensor relocation (5TXC p2, p7, p21). Any profile part of type `info` that a rule lists in `boardItems` with `at: <device node>` is drawn as a row inside that device's box.

**Open, not drawn or noted:** how the burners stop on a leak during a heat call. Kristo runs a forced test on his next Trane job.

**Catalog:** migration **052** sets S8X1 rows conventional, 1 stage, and adds S8X1A026M2PSC and S8X1B060M3PSC; sets the 5TTR rows conventional, 1 stage, and adds 5TTR6018…5TTR6060 in the call's short form (no charge rows yet); adds the 10 5TXC coils (the p1 list without the trailing `HCA`); Trane Harness → `none`. 4TTR (R-410A) keeps no profile.

## Drawing, Explore, Guided mode, Language

Unchanged from v0.1 except where composition replaces hand-written data:

- Data-driven SVG, portrait-first (360–390 px), landscape adapts, orientation never forced; dismissible "Better view in landscape" hint.
- **Wires never look joined (Kristo, 2026-12-09; safety rule).** Two different wires never share a run or touch, except at a terminal both land on (within 10 px of the pin: its fan), at a drawn splice, or as a clean crossing (away from the ends of both). Wires that share a terminal fan out from it, one per 7 px slot (those heading up above, down below, jumpers outermost); rows grow to fit the fans. Lanes are ordered so a wire never runs along or ends on another; two wires that swap rows cross as an X. A lead joined to the field wire with a wirenut (float switch, DH90 control leads, ML14KC1 contactor leads: terminal `splice: true`) carries a wirenut marker; an open wire ends in a wirenut cap, leaving away from the box edge its pin is on. A splice of three wires or more is a **splice node** (a device with `splice: [lead terminals]` and one pin): no box, one wirenut just outside the box its leads leave from; the leads (wire type `lead`) run straight into it and the field wire is routed to it (Trane: harness G + harness Y + thermostat Y). Test: a geometry check over every composition (Daikin communicating and UT3000, Goodman, Lennox K and non-K with the RDS, Trane with the MCB, with and without accessories) fails on a shared run, a touch or a wire over a foreign terminal (wire centerlines closer than 6 px).
- Real wire colors with dark outline; damper chain colored by function (COM white, PO red, PC blue); pressure tubes as thick gray tubes. Blocks unused by the composed setup are drawn dimmed, labeled "Not used in this setup".
- Dual-label terminals (a block with `silk` and `silkSetup`, e.g. UT3000 COMM HVAC OUTPUT "W · C"): in the `silkSetup` setup the board letter (W, Y, G) is dimmed and the silk label (C, 2, 1, R) is at full weight; the terminal sheet keeps both.
- Camera animates the `viewBox`; ⤢ or double tap returns to the full view; no pinch-zoom required.
- Explore: overview → tap a node or block to focus it: it plus the nodes with a wire directly attached to it (120 V included) and those wires; everything else dims. One hop only — device chains such as the communicating bus are not followed (thermostat → coil; coil → thermostat, furnace, coil transformer, and the outdoor unit when wired to the coil). One tap between groups; empty space → overview. Guided step frames are unaffected → tap terminal for its sheet → tap title for the ficha. Fichas list: the components in the diagram first (implied ones included), then Show all for every other profile; collapsed accordions with extras (SAS table, SBD2 Auto Setup — recommended, not required — DAPC commissioning).
- Guided: header setup chip, Guided | Explore selector; step 0 map; bottom bar with progress dots, step title, "Step N of M"; step details (cable, notes, facts) collapsed. Step fields: `id`, `title`, `frame`, `wires`, `contextWires`, `when`, `cable`, `notes[]`, `facts[]` (`ref` into a profile; values never retyped), `phase`. Steps come from the rules (Rule format → Guided steps); Guided works for every supported composition, including the base Daikin diagram.
- **Labels (Kristo, 2026-12-07).** A device is labeled with brand and model, as on its nameplate. Extra text appears only when the tech needs it to wire something in the field: the RDS 27A02 blocks keep their color ("INDOOR · blue block", "TSTAT · black block", also in step titles) because it tells the two identical strips apart; board type, staging and refrigerant are not in the label (the two-stage setting lives in the info icon). An info sheet keeps its source line. Labels from earlier phases that break the rule are second-round items (Open items).
- Language EN/ES via `frontend/shared/i18n.js`; inside FieldOps reads the global setting. Step text authored EN/ES. A data text may be a plain string (the same in both languages) or `{ en, es }`; the drawing, sheets and fichas pick the language. Every text a conventional system shows in its guide (step titles, cables, notes, fact labels and values, map warning, info items) has Spanish (test); so do the terminal notes of the Lennox, RDS, Trane and MCB profiles. Other profile text is EN in v0.2.

## FieldOps integration

Guided icon in the bottom bar and floating button in Workspace; active call = last expanded My Calls card or open Workspace, stored on the device (`localStorage['guided:activeCall']`: the call's systems and items), cleared on sign-out; no active call → picker of open calls + "None"; module files and data (catalog snapshot included) precached by the service worker (a test fails if any is missing). `guided-context.mjs` stores and refreshes the call; the module builds the context (see Context).

## Hosting (standalone page)

- **Where:** a separate Netlify site, `fieldops-diagrams` (renamed by Kristo, 2026-12-03) — https://fieldops-diagrams.netlify.app. It hosts only the standalone Guided page; it never serves or calls the pilot or FieldOps.
- **Access:** open by link, not indexed: `X-Robots-Tag: noindex, nofollow` on every path and `<meta name="robots" content="noindex, nofollow">` in the page.
- **Deploys:** manual, from the Guided worktree; no GitHub auto-deploy, no Netlify build (`--no-build`). One command each: `npm run deploy:guided` (draft URL to review) and `npm run deploy:guided:prod` (the public URL). Netlify CLI login is per machine; the site link lives in the ignored `.netlify/state.json`.
- **Build output** (`npm run build:guided` → `dist/guided`, `scripts/build-guided.mjs`): only listed files — page, `standalone.js`, module, `shared/i18n.js` + `tokens.css`, `src/*.mjs`, catalog snapshot, the profiles and rules named in their `index.json`, manifest ("Guided") and icons; plus a generated `sw.js` and `_headers`. Nothing from the FieldOps app or API, no `.env`, secrets, manuals, legacy fixtures or price fields (`tests/guided-build.test.js`).
- **Offline:** its own service worker, registered only over HTTPS: cache `guided-<hash of the shipped files>` precaches every file (cache first); Google fonts are cached after the first online load. A deploy with changed files changes the cache name; the page, `sw.js` and manifest are served `no-cache` so the new version is found on the next load. The manifest is served as `application/manifest+json`.
- **Netlify badge:** on the free plan Netlify injects a "Powered by Netlify" badge (fixed, bottom right, 64 px tall) into every page; the plan does not allow hiding it. While it is on the page, the standalone page ends 64 px above the bottom so no fixed UI sits under it (offline there is no badge and no gap). A paid plan would remove the badge.

## Build phases

| Phase | Content | Done when |
|---|---|---|
| 5 | Public page hosting + offline test over HTTPS (carried over) | Standalone page installable and works offline on a phone (done, 2026-12-03) |
| 6 | Catalog fields (control, stages, coil entries, item profile keys) + split library into per-profile files (UT3000, DAPC, SBD2, damper, Daikin One, DR96TC, CHPEA, DC6VSS, xfmr, SAS, taps) | Seed loads; every current component resolves from a catalog entry or is implied by one; the v0.1 UT3000 diagram renders unchanged |
| 7 | Composer (rules → composed system) | UT3000 + Daikin communicating composes to the same nodes and wires as the legacy fixture (test) |
| 8 | Hub layout without a zone board + base Daikin combo + FIN180P + float switch profiles and rules | Daikin One + DR96TC + CHPEA + DC6VSS + FIN180P + float switch draws, with and without UT3000/DAPC/SBD2 |
| 9 | Steps generated from rules | Step counts for the UT3000 cases match v0.1 (3 zones: 9 / 17 with DAPC) |
| 10 | Context from call (recomputed on open, system selector) + equipment picker + catalog snapshot for standalone | Both entry paths produce the same diagram for the same selection (done) |
| 11 | Conventional systems (Goodman GR9S80 / GR9S96, CHPTA, GLXS4B / GLXS5B, Honeywell wall plate, ecobee, DH90, float switch, fresh air) by function + company wiring (jumpers, G not landed, back-feed check) | Every supported conventional composition draws with valid steps; catalog migration 050 after the reservation (see Conventional systems) |
| 12 | Lennox conventional (six boards, CK40HT, ML14KC1, RDS 27A02 when the board has no sensor input) | Every Lennox board × thermostat × accessory draws with valid steps; no jumper on Lennox; RDS only without a sensor input; catalog migration 051 after the reservation |
| 14 | Trane conventional (S8X1, 5TXC with the MCB, 5TTR5 / 5TTR6) | Every Trane thermostat × accessory set draws with valid steps; MCB only with a Trane coil; no RDS; catalog migration 052 |

## Roadmap

- **Next:** the second-round items in Open items (SPECS button, per-terminal sheet → Learning, animated flow, Spanish equipment names, footer ellipsis).
- **After the pilot:** merge Guided to `main`; FieldOps second-round items 22–23; the 11 Trane outdoor models.
- **Growth:** dehumidifier; other zone boards (HZ322, Harmony); other brands; air handlers / heat pumps.
- **Future:** "The Perfect Start Up Process"; Simulation; LP conversion visual guide (orifices and gas-valve spring, natural gas → LP).

## Open items

- Closed (Kristo, 2026-12-03): **R-32 zoning kit 0230K00007** (SS-FCoil-R32 p19) — not used by the crews; omitted by decision. Not drawn, no catalog item; the CHPEA coil ficha names it.
- Closed (Kristo, 2026-12-03): **FIN6-MD** — Y, W, R, C only, confirmed; the manual-difference note on G/GF stays.
- Closed (Kristo, 2026-12-03): **EEV Wire** — charge only (`wiring_profile = 'none'`); the CHPEA harnesses it pays for are already drawn.
- Closed (Phase 10): assumed equipment — the diagram comes only from the call or the picker; the context is recomputed each time Guided opens and counts every thermostat item.
- Closed (Kristo, 2026-12-04): **DR96TC Y–C / W–C in communicating mode** — measured 0 V during calls; facts say "Measured 0 V in communicating mode (field, Kristo 2026-12-04)". Fresh air now uses R, C and the fan call to G.
- The 24 V accessory wires use drawing-convention colors; the coil harness colors come from a manual and the field communicating cable colors from Kristo's crews (see Accessory wiring).

- Resolved (Kristo, 2026-12-03): not a failure — the v0.1 availability gate worked as designed; the call had no UT3000, and Change → None → Choose Setup opened the guide. v0.2 removes the fixed gate (Phases 7 and 10).

- Visit accessories are not assigned to a system; multi-system houses show all accessories on the selected system.
- Closed (Kristo, 2026-12-03): charge items — `none` for Weight-In-Data, Out of town fee, Other, LP kits, F/A; RDS, Bypass and Trane Harness stay `NULL`. Accepted as built: one thermostat kind per system with mixed thermostats; SBD2 only with eBypass; device draft before server on open.
- Closed (Phase 5): blank `/guided/index.html` on the PWA dev server — Vite could not resolve the page's inline module script through the `frontend/pwa/guided` link (500 "No matching HTML proxy module found"). The script moved to `standalone.js`; the page renders on both dev servers and in the build.
- Second round: the picker footer summary ellipsizes ("+5 accessories") at 390 px.
- Second round (Kristo's phone test, 2026-12-03): a SPECS button while an element is focused (opens its ficha).
- Second round: remove the per-terminal info sheet in the field diagram (parked for Learning).
- Second round: animated connections showing flow direction — power and 24 V calls one-way; communicating bus 1/2 bidirectional.
- Second round: Spanish mode keeps equipment names as techs say them (Furnace, Coil).
- Second round (Kristo, 2026-12-07): labels from earlier phases that break the label rule — Goodman CHPTA coil (TXV) (brand corrected 2026-12-09: CHPTA is Goodman, CHPEA is Daikin), Daikin CHPEA coil (CAPE), Goodman GLXS condenser · single-stage, Goodman GLXS5BA6010 condenser · two-stage, Honeywell Pro wall plate (S1200, S900B, T6), Honeywell DH90 dehumidifier (DR90A3000 / DHM090R4000).
- Closed (Phase 13, 2026-12-09): the open G stub at the thermostat ends in a wirenut cap.
- Second round (Kristo, 2026-12-06): the picker header shows "No zoning" for conventional systems.
- Damper (Ultra-Zone actuator) manual missing → damper profile `pending`.
- SBD2 field check: installed units may never have run Auto Setup (yellow LED blinking).
- Coil manual lists BIAS 2.8 / 2.2 generically; the profile uses the UT3000 manual's 2.3 / 1.7 for CAPE + 2-stage.
- Multiple dampers per zone (up to 3) and their numbering.
- Dispatch editing of control / stages / profile keys — after the pilot.
- PDF intake still flags every coil as "not in catalog" (`routeParser`); matching coils against the new catalog entries is a behavior change — after the pilot.
