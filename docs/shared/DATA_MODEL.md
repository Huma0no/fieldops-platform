# Data Model
## Field Ops + Dispatch — HVAC Startup Platform
**Version:** 1.0
**Date:** 2026-06-15
**Authors:** Christian Huerta + Claude (planning session)
**Status:** Design baseline — pre-development

---

## Overview

27 tables covering all entities defined in SYSTEM_DESIGN.md, including the catalog tables (`catalog_equipment`, `catalog_equipment_charges`, `catalog_manufacturers`, `catalog_lineset_configs` (legacy), `catalog_items`, `catalog_item_relations`, `catalog_services`), a centralized `role_permissions` table for scalable, multi-tenant-ready authorization, per-technician `technician_settings` / `technician_price_overrides` / `restock_records`, `corrections` backing the post-submission correction request flow, and `pdf_batches` coordinating PDF intake review and Lobby release. Designed for PostgreSQL.

All primary keys are UUIDs. All timestamps are stored as ISO 8601 text.

---

## Tables

### catalog_equipment
Indoor and outdoor equipment models — the single source for refrigerant, factory charge, and reference specs used across visit_systems and weigh_in_data.

| Column | Type | Notes |
|---|---|---|
| model | text PK | Normalized (uppercase, trim, standard format) — same rationale as `addresses.street`, since model numbers also arrive via AI extraction from the PDF and exact-string catalog lookup would otherwise break silently on formatting variance (e.g. "5TTR5048" vs "5TTR-5048") |
| unit_type | text | "Furnace", "AirHandler", "Condenser", "Heat Pump" |
| brand | text | "Lennox", "Trane", "Goodman", "Daikin" |
| series | text | e.g. "ML180UH SERIES", "5TTR" |
| refrigerant | text | "R-454B", "R-32" — null for indoor-only models |
| is_a2l | boolean | Outdoor models only — drives the Lobby's "A2L" tag (SYSTEM_DESIGN §6). Cannot be derived from `refrigerant` text alone; must be explicit. |
| btu | integer | Outdoor models only |
| pesp | real | Possible ESP — Furnace/AirHandler models only (a blower characteristic, not a condenser one). Null when no data exists. Edited manually by dispatcher as real field readings come in via technician notes. |
| oem_subcooling_goal | real | Fixed at 10 for all models — informational only. New-construction work is verified via weigh-in by lineset length, not subcooling, so brand/model differentiation here is intentionally not implemented. |

**Rules:**
- This table is the catalog referenced by `visit_systems.refrigerant` and `weigh_in_data.oem_subcooling_goal` — those columns are populated from here at visit creation and then stored explicitly for immutable history.
- Seed data source: `src/data.js` (ACstartup repo) — `INDOOR_CATALOG` / `OUTDOOR_CATALOG`. `pESP` placeholder value `9.9` converts to `null`.
- Editing a value here never changes historical visit records — only future visits read the updated value.
- CFM min/max are deliberately NOT columns here — calculated server-side from `btu` (max = btu/12000 × 400, min = 85% of max) whenever needed, since this table is the live catalog, not a historical record.

---

### catalog_manufacturers
Lineset manufacturers for Weigh-In and Quick Charge Calc (W3, migration 034).

| Column | Type | Notes |
|---|---|---|
| name | text PK | "Daikin", "Goodman", "Lennox", "Trane". Renames cascade to `catalog_equipment_charges`. |
| oz_per_ft | real | Refrigerant adjustment per foot of lineset beyond the factory length (> 0) |
| default_length_ft | real | Factory length preselected for this manufacturer (> 0): Lennox 30, others 15 |

---

### catalog_equipment_charges
Factory charge of an outdoor model per manufacturer + factory length (W3, migration 034); replaces `catalog_equipment.factory_charge_oz` / `revised_charge_oz`.

| Column | Type | Notes |
|---|---|---|
| model | text FK | References `catalog_equipment.model` (cascade on update/delete) |
| manufacturer | text FK | References `catalog_manufacturers.name` (cascade on update) |
| length_ft | real | Factory length (> 0) |
| charge_oz | real | Factory charge in oz (≥ 0) |

**Rules:**
- Primary key (model, manufacturer, length_ft). A missing combination means no catalog value: Weigh-In shows it empty for the technician to type.
- Migration 034 moved old factory values to 15 ft and old revised values to Trane 25 ft / Lennox 30 ft (`/docs/shared/CATALOG.md`).

---

### catalog_charge_rules
Quick Charge Calc v3 charge rule (`/docs/shared/CATALOG.md`, Charge rules), used by standalone Quick Charge Calc and (Step 2) Weigh-In via `chargeAdjust` (`frontend/pwa/src/lib/lineset.mjs`), replacing `catalog_manufacturers.oz_per_ft` for catalog manufacturers. Seeded in migration `040_charge_rules.sql`; no Dispatch editing UI yet.

| Column | Type | Notes |
|---|---|---|
| rule_id | text PK | Stable key, e.g. "lennox", "daikin-dc6vs" |
| manufacturer | text FK | References `catalog_manufacturers.name` (cascade on update). Unique for now: one rule per manufacturer. |
| method | text | "absolute", "incremental" or "table" (CHECK) |
| refrigerant | text, nullable | Refrigerant of the covered series ("R-454B", "R-32") |
| default_factory_length_ft | real | Factory length preselected (> 0): Lennox 30, Trane 15, Goodman 15, Daikin 15 |
| factory_length_selectable | boolean | True: the Calc shows the Factory length selector (Lennox, Trane). False: fixed at the default (Goodman, Daikin). |
| factory_credit_oz_per_ft | real, nullable | ABSOLUTE only: the factory-length credit (Lennox 0.60). Null otherwise. |
| long_line_warning_ft | real, nullable | Warn above this length (Lennox 50, Trane 150, Goodman 79). Null: no long-line warning (Daikin: the table bounds it). |
| source | text, nullable | Manufacturer document and page |

**Rules:**
- The rule's own default factory length is kept apart from `catalog_manufacturers.default_length_ft`, so a Weigh-In catalog edit does not change the Calc.
- Dropping the unique constraint on `manufacturer` later allows several rules per manufacturer (one per series) without restructuring.

---

### catalog_charge_rule_series
The series a charge rule covers.

| Column | Type | Notes |
|---|---|---|
| series | text PK | Normalized like `catalog_equipment.model` (uppercase, trim): "ML14KC1", "ML17KC2", "5TTR5", "GLXS4B", "GLXS5B", "GLZS4B", "DC6VS" |
| rule_id | text FK | References `catalog_charge_rules.rule_id` (cascade on update/delete) |

**Rules:**
- A series belongs to exactly one rule (primary key), so a future lookup by series is a join with no restructuring. This step does not look rules up by series: the Calc selects by manufacturer.

---

### catalog_charge_rates
oz/ft by line size for ABSOLUTE and INCREMENTAL rules.

| Column | Type | Notes |
|---|---|---|
| rule_id | text FK | References `catalog_charge_rules.rule_id` (cascade on update/delete) |
| liquid_od | text | "1/4", "5/16", "3/8", "1/2" |
| suction_od | text, nullable | "5/8", "3/4", "7/8", "1-1/8". Null: the rate does not depend on suction (Lennox, Trane). |
| oz_per_ft | real | > 0 |

**Rules:**
- Unique per (rule_id, liquid_od, suction_od), with a null suction counted as one value.
- No row for the chosen line size means no value ("No manufacturer rate for this line size").

---

### catalog_charge_table_rows
Additional charge by tonnage × line size × length for TABLE rules. Seeded from `/docs/reference/daikin-dc6vs-charge-table.csv`: only rows with `hp_only = false`; `total_oz` is not stored.

| Column | Type | Notes |
|---|---|---|
| rule_id | text FK | References `catalog_charge_rules.rule_id` (cascade on update/delete) |
| tonnage | real | 1.5, 2, 2.5, 3, 3.5, 4, 5 |
| liquid_od | text | As in `catalog_charge_rates` |
| suction_od | text | As in `catalog_charge_rates` |
| length_ft | real | 15 to 100, in 5 ft steps |
| additional_oz | real | ≥ 0 |

**Rules:**
- Primary key (rule_id, tonnage, liquid_od, suction_od, length_ft).
- The Calc interpolates linearly between rows, with 0 oz at 15 ft as the first point when the combination has no 15 ft row. No row for the combination means "Line size not in Daikin table". A length past the combination's last row means "Beyond manufacturer table".

---

### catalog_lineset_configs
Legacy factory lineset presets, kept only for `weigh_in_data` rows recorded before W3 (`factory_line_config`). Not edited and not used for new readings; migration 034 dropped its date-window columns (`revised_available`, `valid_from`, `valid_before`).

| Column | Type | Notes |
|---|---|---|
| config_key | text PK | Matches `weigh_in_data.factory_line_config` on legacy rows |
| reference_length_ft | real | Factory reference lineset length |
| adjust_rate_oz_per_ft | real | Refrigerant adjustment per foot |
| brand | text | Brand of the preset |

---

### catalog_items
Accessories, fixes, and thermostats — the single source for default pricing, restock classification, and price-anomaly ranges used across visit_items.

| Column | Type | Notes |
|---|---|---|
| item_name | text PK | Canonical name, e.g. "FIN180P", "Pressure Test", "T-10" |
| category | text | "accessory", "fix", "thermostat" — fixed set, enforced via CHECK constraint, matching `visit_items.category` exactly |
| default_price | real | Catalog base price. For ordinary items, this normally becomes the visit item's resolved price; context modifiers are applied before the resolved visit price is persisted. |
| tech_supplied | boolean | True if the item impacts restock — see rules below |
| multiplies_by_system_count | boolean | True if a new line of this item starts with the visit's system count as its quantity (W2); the technician can change it. Items are charged unit price × quantity. |
| custom_price | boolean | True for free-form-price items (e.g. "Other", "Out of town fee") — no default_price applies |
| expected_price_min | real | Lower bound for anomaly detection — null if not applicable |
| expected_price_max | real | Upper bound for anomaly detection — null if not applicable |
| finish_addon_price | real | Extra amount added when this specific item is selected together with the Finish modifier on the same visit (e.g. Weigh-In-Data + Finish = +$10). It contributes to the item's resolved `visit_items.price`, rather than being a separate report-only amount. Lives here rather than on catalog_services because the addon is tied to which accessory is present, not to the service itself. |
| label | text, nullable | Workspace display label when it differs from `item_name` (e.g. "Open eCoil", "Weigh-in"). The key and report history keep `item_name` (W2). |
| group_label | text, nullable | Parent tile for a sub-option (e.g. "LP Kit", "Leaks", "Ext. Wire"). The tile itself is never a line; each chosen option is its own line at its own price (W2). |
| option_label | text, nullable | The sub-option's label inside its group tile (e.g. "Lennox 1Stg", "eCoil", "Furnace"). |
| template_rank | integer, nullable | Default Acc/Fix template for a technician with no history: 1 = first. A group tile takes the rank of its options (W2). |
| tile_wide | boolean | The tile spans two of the three grid columns (UT3000, Harmony); group tiles are always wide. |
| selectable | boolean | False retires the item from Workspace selection while keeping it for history (location-less `Extended Wire`). |

**Rules:**
- `category = "thermostat"` → `tech_supplied = true` always.
- `category = "fix"` → `tech_supplied = false` always.
- `category = "accessory"` → `tech_supplied` set per item per catalog definition.
- These three rules are enforced with a database CHECK constraint, not by seed-data convention alone — the schema should not permit a row that violates them.
- Seed data source: `src/data.js` (ACstartup repo) — `ACCESSORIES`, `FIXES`, `THERMOSTATS`, `DEFAULT_PRICES`. `PVC_WORK` and `Service Other` are excluded from migration.
- This table is the catalog referenced by `visit_items.tech_supplied` (resolved automatically at item creation) and by the pay-period anomaly detection endpoint (`expected_price_min`/`max`).

---

### catalog_item_relations
Companion auto-activation and mutual-exclusion groups between catalog items. Closes a gap found in review: these are row-to-row relationships, not scalar columns, and cannot be expressed as fields on `catalog_items` regardless of how that table is structured.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| item_name | text FK | References catalog_items.item_name — the trigger item |
| relation_type | text | "companion" or "exclusion_group" |
| related_item_name | text FK | References catalog_items.item_name — companion that gets auto-activated/deactivated, or fellow member of the same exclusion group |
| exclusion_group_id | text | Only populated when relation_type = "exclusion_group" — items sharing the same group id are mutually exclusive |

**Rules:**
- Companion relation (e.g. HZ322 → Bypass): selecting `item_name` auto-activates every row's `related_item_name`; deselecting `item_name` auto-deactivates them too.
- Exclusion relation (e.g. HZ322, Harmony, UT3000 as zone boards): selecting any item in an `exclusion_group_id` deselects every other item in that same group, including their companions.
- Seed data source: `src/data.js` (ACstartup repo) — companion and zone board groupings.

---

### catalog_services
Base services and their pricing/modifier rules — the single source for the server-side pricing engine.

| Column | Type | Notes |
|---|---|---|
| service_name | text PK | "AC", "Heat", "AC & Heat", "Prestart", "Drive Run", "Finish", "Cancel" |
| default_price | real | Base price before modifiers |
| is_bundle | boolean | True for "AC & Heat" — priced as one service, not the sum of AC + Heat |
| multiplies_by_system_count | boolean | True if this service is charged once per system on the visit (price × visit's system count) rather than once per visit. There is no fixed cap at two systems. |

**Rules:**
- Seed data source: `src/data.js` (ACstartup repo) — `SERVICES`, `DEFAULT_PRICES.SERVICE`.
- Finish and Temporarily use `visit_services.is_finish` / `is_temporarily`. The zero-priced `Finish` catalog entry exists only to persist Finish-only selection under the existing foreign key.
- In the current service model, Finish + AC, Heat, or AC & Heat resolves that visit's service charge to a flat $20, replacing the normal AC/Heat charge rather than adding to it. The separate Finish + accessory addon (e.g. Weigh-In-Data + Finish = +$10) lives on `catalog_items.finish_addon_price`, because that addon is tied to which accessory is present.
- This table backs the pricing engine described in `API_CONTRACT.md` §7 (bundle rule, system-count multiplier, Cancel rule) — built once, reused by both the technician Workspace and the dispatcher full-edit endpoint.

---

### role_permissions
Explicit permission grants per role per action. Centralizes authorization so adding a new role — or customizing roles per contractor when this platform is sold to others — never requires editing endpoint-by-endpoint logic.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| role | text | "owner", "dispatcher", "technician" — fixed set, same CHECK constraint as `technicians.role` |
| action | text | Canonical action key, e.g. "visits.claim", "pay_periods.close", "chat.broadcast" — one row per action this role is allowed to perform |

**Rules:**
- Every `auth:` line in `API_CONTRACT.md` maps to one `action` key here. The server checks this table at request time instead of having the allowed role(s) hardcoded per endpoint.
- A role with no row for a given action is denied by default — permissions are additive (allow-list), never subtractive.
- Adding a new role (e.g. "accountant") is a data operation — insert rows here — not a code change to existing endpoints. New actions a new role needs that don't exist yet for any role do still require new endpoint logic, same as today.
- When this platform serves multiple contractors, each contractor's `role_permissions` rows can differ — one company might grant collaborators access to `inventory.view`, another might not — without forking the codebase.

---

### pdf_batches
Tracks a PDF intake batch from parse through Lobby release. Not historical — exists only to coordinate the review-and-release flow and to confirm delivery before cleanup. Closes a gap where `batchId` appeared in five endpoints with no table backing it, which would silently break if two PDFs were ever reviewed concurrently.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID — this is the `batchId` referenced throughout API_CONTRACT.md §5 |
| total_calls | integer | Total calls extracted from the PDF by the AI |
| skipped_count | integer | Calls marked skipped during review — default 0 |
| status | text | "in_review", "released" |
| created_at | text | ISO 8601 |

**Rules:**
- Confirmed calls create `visits` rows with `status = "pending_review"` and a `batch_id` reference (see `visits` table) — that reference is how delivery gets verified at release time, not a separate counter on this table.
- `release-to-lobby` verifies delivery with a simple count check: the number of `visits` rows with this `batch_id` and `status = "pending_review"` must equal `total_calls − skipped_count`. This confirms nothing was lost in transit — it does not re-validate each visit's content, since that was already validated individually at each call's `confirm` step.
- If the count matches: all matching visits move to `status = "in_lobby"`, and this batch's `status → "released"`.
- If the count does not match: nothing is released, the batch stays visible with an alert for manual dispatcher intervention — it is never silently discarded on a mismatch.
- A released batch is not deleted immediately. The next call to `parse-pdf` deletes any existing batch with `status = "released"` that no visit references (a referenced batch stays; CC-12, 2026-11-18) before creating the new one — there is no time-based expiry, just displacement by the next batch. This keeps a released batch inspectable for a short while without growing into permanent history.

---

### addresses
The central and permanent entity. One record per physical property.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| street | text | Normalized, unique index — collision detection on insert |
| city | text | From PDF on first visit |
| state | text | From PDF on first visit |
| zip | text | From PDF on first visit |
| subdivision | text | From PDF on first visit |
| builder | text | From PDF on first visit |

**Rules:**
- `street` is normalized before insert (uppercase, trim, standard abbreviations).
- If an incoming address is similar but not identical to an existing one, the system presents a side-by-side comparison modal. Dispatcher chooses: create new, merge keeping new data, or merge keeping existing data.
- Visit history is never affected by address merges — only address fields change.

---
The central and permanent entity. One record per physical property.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| street | text | Normalized, unique index — collision detection on insert |
| city | text | From PDF on first visit |
| state | text | From PDF on first visit |
| zip | text | From PDF on first visit |
| subdivision | text | From PDF on first visit |
| builder | text | From PDF on first visit |

**Rules:**
- `street` is normalized before insert (uppercase, trim, standard abbreviations).
- If an incoming address is similar but not identical to an existing one, the system presents a side-by-side comparison modal. Dispatcher chooses: create new, merge keeping new data, or merge keeping existing data.
- Visit history is never affected by address merges — only address fields change.
- Weigh-in data for all systems at this address lives in `weigh_in_data` (address_id reference), not in visits. Visible to both technician and dispatcher when viewing the address.

---

### technicians
System users — owner, dispatcher, and technician (field collaborators), per the fixed role set below.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| name | text | Display name |
| role | text | "owner", "dispatcher", "technician" — fixed set, enforced via CHECK constraint. Adding a new role always requires new permission logic in code; it is never just a new string value. |
| commission_rate | real | Percentage of gross withheld as commission (the house's cut) — the technician nets the remainder. Defaults to 20 when a technician is added; editable at any time, independently per technician — not a global constant. Not applicable to `role = "owner"`. |
| is_active | boolean | Default true. A deactivated technician's row is never deleted — visit history, pay_period_lines, and edit_log all reference technician_id, so the row must persist for historical integrity. |
| created_at | text | ISO 8601 |
| username | text | Nullable until credentials are provisioned. Unique case-insensitively (`lower(username)` index). |
| password_hash | text | `scrypt` hash with a random salt. Never returned by the API. |
| must_change_password | boolean | Default false. True after an owner sets a temporary password; operational routes are blocked until it is changed. |

**Rules:**
- Authentication is one username/password account per person — see `API_CONTRACT.md` §1 and `docs/architecture/AUTHENTICATION-ARCHITECTURE.md`. Sessions live in `auth_sessions`, not on this table. The legacy `invite_codes` and `device_tokens` tables remain only for historical inspection and are not accepted for authentication.
- A technician sees only their own assigned visits.
- Financial data of other technicians is not visible between collaborators.
- `role = "owner"` keeps 100% of their own income, no commission withheld. `role = "technician"` (non-owner, described as "collaborator" in the business context) nets `gross × (1 − commission_rate)` — there is no single fixed split across all technicians. Full compensation model: `/docs/dispatch/LEDGER-SPEC.md`.
- Personal app configuration (theme, AI provider, API keys) and catalog price overrides live in `technician_settings` and `technician_price_overrides` respectively — not as columns here, since both are per-technician variable-length data, not scalar attributes of identity.
- Deactivating a technician (`is_active → false`) does not block on, move, or reassign their active visits (status `assigned` or `in_progress`) automatically. Those visits become orphaned — still pointing at the now-inactive `technician_id` — and the system creates a dispatcher notification listing them. The dispatcher resolves each one explicitly via `PATCH /api/dispatch/visits/:id/reassign` (to a specific technician) or by releasing it back to the Lobby. There is no automatic Lobby return and no automatic reassignment.

---

### auth_sessions
Server-managed login sessions (migrations `026_username_password_auth.sql`, `027_auth_session_expiry.sql`).

| Column | Type | Notes |
|---|---|---|
| token_hash | text PK | SHA-256 of the session token; the token itself is never stored |
| technician_id | text FK | References technicians.id, `ON DELETE CASCADE` |
| created_at | text | ISO 8601 |
| revoked_at | text | Nullable. Set on logout, password change (other sessions), owner reset or revocation, and deactivation |
| expires_at | text | ISO 8601, fixed at sign-in: 7 days, or the next 03:00 company time when "Keep me signed in" is unchecked |

**Rules:**
- A session is valid while not revoked, not past `expires_at`, and the account is active.

---

### technician_settings
Per-technician app configuration (SYSTEM_DESIGN.md §4.5 — "Personal configuration: theme, AI provider, API keys").

| Column | Type | Notes |
|---|---|---|
| technician_id | text PK, FK | References technicians.id — one row per technician |
| theme | text | "dark", "light", "terminal" |
| ai_provider | text | "anthropic", "openai", "google" |
| ai_api_key_anthropic | text | Stored encrypted — null if not set |
| ai_api_key_openai | text | Stored encrypted — null if not set |
| ai_api_key_google | text | Stored encrypted — null if not set |
| onboarding_completed | boolean | Default false |

**Rules:**
- One row per technician, created on first device-token redemption with defaults.
- A technician can only read/write their own row.

---

### technician_item_templates
A technician's pinned Acc/Fix template per category (W2, ★ in the +Add sheet). No row means the suggested template.

| Column | Type | Notes |
|---|---|---|
| technician_id | text FK | References technicians.id (PK with category) |
| category | text | `accessory` or `fix` |
| tile_keys | jsonb | Ordered tile keys: an `item_name`, or a `group_label` for a sub-option group |
| updated_at | text | ISO timestamp |

### technician_price_overrides
Per-technician customized prices on catalog defaults (SYSTEM_DESIGN.md §4.5 — "Customized prices: overrides on defaults").

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| technician_id | text FK | References technicians.id |
| item_name | text FK | References catalog_items.item_name or catalog_services.service_name |
| override_price | real | Replaces the catalog default_price for this technician only |

**Rules:**
- A row here takes precedence over `catalog_items.default_price` / `catalog_services.default_price` when this technician creates a visit_item or visit_service for that item.
- Does not affect `custom_price` items (e.g. "Other") — those are already free-form per visit and have no default to override.
- It is what the contractor charges the company: the Report line (`visit_items.price`) shows the override, the same price used for the visit total (CC-08, 2026-11-17).
- A technician can only read/write their own overrides.

---

### visits
A service call to an address on a specific date, executed by a specific technician. Unifies what the current system calls "job" (pre-completion) and "completion" (post-completion) into a single entity with a status field.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| address_id | text FK | References addresses.id |
| technician_id | text FK | References technicians.id |
| batch_id | text FK | References pdf_batches.id — null for visits not created via PDF intake. Used by `release-to-lobby` to verify delivery count for the batch (see pdf_batches rules). Retained after release for traceability, even though pdf_batches itself gets displaced/cleaned up. |
| order_number | text | From The Company's PDF |
| status | text | See states below |
| date | date | Scheduled date |
| scheduled_time | text | e.g. "8:00 AM" |
| work_type | text | As specified in PDF e.g. "AC Startup" |
| company_notes | text | Free-text IMPORTANT NOTES from PDF |
| has_multiple_systems | boolean | Renamed from "is_two_systems" — quick flag, avoids count query on visit_systems. The platform supports any number of systems, not just two, so the name no longer implies a binary cap. |
| is_deferred | boolean | Default false. Set to true by the system automatically when new visits are released to the Lobby for a technician who already has this visit in `assigned` status from a previous day. Never set manually. Allows the PWA to surface carry-over visits distinctly from fresh ones. |
| contact_name | text | Builder contact name |
| contact_phone | text | Builder contact phone |
| contact_channel | text | e.g. "EMAIL", "SUPPLY PRO" |
| total_price | real | Resolved server total for the visit once accepted/finalized. A Local Visit Draft carries its resolved working total before delivery; the server value becomes shared operational truth after ACK. See `OFFLINE-FIRST-CONTRACT.md`. |
| created_at | text | ISO 8601 |
| completed_at | text | ISO 8601 — null until completed |
| location_lat | double precision | Call location latitude, captured on the phone (Start Report or Mark location); null until captured (migration 041, 2026-12-10) |
| location_lon | double precision | Call location longitude |
| location_captured_at | text | ISO 8601 — when the phone captured the location |

**Status values:**
- `pending_review` — confirmed by dispatcher from PDF batch, not yet visible to technicians
- `in_lobby` — released to Lobby, published, unassigned
- `assigned` — technician claimed or was assigned
- `in_progress` — technician opened workspace
- `completed` — work done, report generated
- `temporarily` — system left on provisionally
- `cancelled` — no work performed, price = $0

A technician-to-technician transfer does not introduce a separate status value here — the visit keeps its current status (typically `assigned` or `in_progress`) throughout. Transfer progress is tracked entirely in the `transfers` table (pending/accepted/rejected/expired); see that table's rules.

**Rules:**
- `cancelled` status deletes all visit_items and visit_services rows for the visit, sets `total_price = 0`, and records the Cancel service representation. No accessories, fixes, or normal services are retained; notes and checklist answers remain as the recorded cancellation justification. Entering Cancel mode changes only the Local Visit Draft until Generate Report finalization.
- Generate Report creates a local immutable submission snapshot whose ACK moves an `assigned` or `in_progress` visit into one of these terminal states: `completed`, `temporarily`, or `cancelled`. There is no visit-level `closed` state. Post-completion technician corrections use `corrections`; the technician does not directly reopen source visit data.
- Any visit type can have child visits on future dates — lineage is tracked via address history.
- `has_multiple_systems` is a denormalized convenience flag kept in sync with `visit_systems` row count.

---

### completion_submissions
Server-side acknowledgement records for immutable FieldOps completion snapshots.

| Column | Type | Notes |
|---|---|---|
| submission_id | text PK | Client-generated stable idempotency identity. |
| visit_id | text FK | Visit finalized by this submission. |
| technician_id | text FK | Technician whose authenticated submission was accepted. |
| terminal_intent | text | `completed`, `temporarily`, or `cancelled`. |
| snapshot | jsonb | Immutable accepted structured source snapshot. |
| accepted_at | text | ISO 8601 acceptance time. |

**Rules:** A repeated `submission_id` returns the same logical ACK and cannot
repeat completion effects. The browser retains its own durable pending/delivered
record; this table is the server-side idempotency and audit anchor, not a queue.

### visit_systems
Equipment per system per visit. One row per system (system_number = 1, 2, 3...).

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| system_number | integer | 1-based index |
| indoor_model | text | Furnace or air handler model number |
| outdoor_model | text | Condenser or heat pump model number |
| refrigerant | text | Stored explicitly from catalog at visit time |
| added_by_technician | boolean | True for a system the technician added in the Workspace (W1b) |

**Rules:**
- `refrigerant` is read from the equipment catalog at visit creation and stored explicitly. If the catalog changes later, historical records are unaffected.
- W1b (2026-11-17): an accepted Report applies the technician's systems — new systems are inserted with `added_by_technician`, corrected equipment updates the row — and logs each change in `visit_system_changes`. Office systems are never removed by a Report.

### visit_system_changes
Technician changes to a call's systems (W1b), kept for Dispatch's "changed by tech".

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| system_number | integer | The system changed |
| change | text | `added` or `equipment_modified` |
| before | jsonb | Equipment before (indoorModel, outdoorModel, coilModel, refrigerant); null when added — the original order data |
| after | jsonb | Equipment after |
| technician_id | text FK | Who |
| changed_at | text | When (Report acceptance) |
- `system_number` increments sequentially per visit starting at 1.
- Corrections may update equipment fields on an existing system through catalog-backed selection; they do not add, remove, or renumber systems because system topology remains outside the current correction contract.

---

### visit_services
Services performed during a visit.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| service_name | text | "AC", "Heat", "AC & Heat", "Prestart", "Cancel", "Drive Run", or "Finish", matching `catalog_services.service_name`. "Finish" is the zero-priced persistence representation when Finish is selected without another base service. |
| is_finish | boolean | Finish state. It is true for Finish-only and when Finish modifies a base service. With AC, Heat, or AC & Heat, resolves this visit's service price to $20; see rules below. |
| is_temporarily | boolean | Temporarily modifier applied to service_name — label only, no pricing effect. Its only consequence is setting the visit's final status to "temporarily" instead of "completed". |
| price | real | Resolved service price for this visit after current service rules are applied; it is the price consumed by the Completion Report generator, not merely the catalog base price. |
| system_number | integer, nullable | Set: this row is that system's service, charged on its own (one row per system). Null: a visit-level service — Drive Run, Cancel, rows written before per-system services, and Dispatch corrections — which keeps the system-count multiplier rule. Migration 028. |

**Rules:**
- `is_finish` and `is_temporarily` are separate modifiers. "Finish/AC" = service_name "AC" + is_finish true; Finish-only = service_name "Finish" + is_finish true + price 0.
- Under the current service model, Finish + AC, Heat, or AC & Heat stores a resolved service price of $20. This replaces the normal AC/Heat service price; it is not an additional charge. The Weigh-In-Data Finish addon remains separate on the applicable visit item.
- `generateReportText()` consumes this resolved, persisted service price and does not recreate Finish pricing independently.
- Pricing rules (bundle, system-count multiplier, cancel) are applied by the server before storing price. Per-system rows (`system_number` set) are each charged their own resolved price; the system-count multiplier applies only to a visit-level row. With per-system rows, Weight-In-Data is charged per system: base price for each system plus the Finish addon for each system with Finish. See `/docs/fieldops/workspace/SERVICE-TSTAT-SPEC.md`.
- **Implementation alignment:** `src/routes/workspace.js` resolves and persists the $20 Finish service price, and `src/services/pricing.js` consumes that persisted service price while retaining the separate `catalog_items.finish_addon_price` rule.

---

### visit_items
Accessories, fixes, and thermostats installed during a visit. Unified into one table with a category field.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| category | text | "accessory", "fix", "thermostat" — fixed set, enforced via CHECK constraint, matching `catalog_items.category` exactly |
| description | text | Nullable technician-entered description. Normal catalog items do not require it; `Other` and `Other Fix` require a nonblank description. |
| quantity | integer | Default 1 |
| price | real | Nullable for `thermostat` (thermostats have no price contribution); NOT NULL for `accessory` and `fix`. For ordinary billable items, this equals the selected/custom price; for Weight-In-Data + Finish, it is $20 ($10 base + $10 addon). |
| tech_supplied | boolean | True if item impacts restock |

**Rules:**
- `description` is persisted with the visit item when required; it is used to identify `Other` and `Other Fix` in the Completion Report.
- The pricing engine and item persistence use the same resolved value for `price`. `generateReportText()` consumes this persisted item price and does not recreate the Finish addon.
- `tech_supplied` is assigned automatically by the server from the catalog — never set manually.
- Operationally, `tech_supplied` indicates whether the catalog item participates in the technician restock/supply mechanism.
- `Other` is an accessory with `tech_supplied = true`; `Other Fix` is a fix with `tech_supplied = false`.
- `category = "thermostat"` → `tech_supplied = true` always.
- `category = "fix"` → `tech_supplied = false` always.
- `category = "accessory"` → `tech_supplied` depends on catalog definition per item.
- If visit status is `cancelled`, no new items can be created — the server rejects the request. Existing items are deleted, not zeroed, when a visit transitions to `cancelled` (see `visits` status rules).
- **Implementation alignment:** `src/routes/workspace.js` resolves and synchronizes the Weight-In-Data price when the item is added or Finish changes. `src/services/pricing.js` consumes that persisted price without adding the Weight-In-Data addon a second time.

---

### weigh_in_data
Refrigerant charge data per system per address. Captured during a visit but belongs to the address permanently. A Report overwrites its systems' rows with the phone's values exactly; earlier values it replaced are kept in that Report (`weighInDiscrepancies`, 2026-11-18).

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| address_id | text FK | References addresses.id |
| system_number | integer | System this weigh-in belongs to (1, 2, 3...) |
| lineset_length | real | Feet |
| factory_charge_oz | real | Factory charge in oz used for the reading: the catalog charge for the chosen manufacturer + length, or the value the technician typed (see `factory_charge_source`) |
| factory_line_config | text | Legacy preset config key (rows before W3); null for new readings |
| manufacturer | text | Manufacturer chosen in Weigh-In (catalog name or typed with "+ New") |
| factory_length_ft | real | Factory length chosen (standard, custom, or rule-fixed 15 ft for Goodman/Daikin) |
| liquid_od | text, nullable | Liquid line OD chosen per system (`"1/4"`, `"5/16"`, `"3/8"`, `"1/2"`; default `"3/8"` when a catalog charge rule applies; null for `+ New` or legacy rows). Planned in migration `042` (Step 2). |
| suction_od | text, nullable | Suction line OD chosen per system (`"5/8"`, `"3/4"`, `"7/8"`, `"1-1/8"`; set only when the manufacturer's charge rule requires suction — Goodman, Daikin; null otherwise and on legacy rows). Planned in migration `042` (Step 2). |
| oz_per_ft | real | Rate typed with "+ New" (or legacy single rate from rows before Calc v3 Step 2) |
| refrigerant | text | Refrigerant of the outdoor unit (catalog) or typed when missing |
| factory_charge_source | text | `catalog` or `edited`; null when no factory charge |
| approx_adjust_oz | real | Calculated via `chargeAdjust` from the manufacturer's charge rule (`liquid_od`, `suction_od`, `lineset_length`, `factory_length_ft`, and outdoor model tonnage for `TABLE` rules; `+ New` uses typed `oz_per_ft` and `factory_length_ft`). Nullable when inputs are incomplete or the rule returns no value (e.g. beyond table / line size not in table). |
| adjusted_oz | real | Recorded by technician |
| fan_speed_cfm | real | Measured CFM |
| liquid_line_temp | real | °F |
| suction_line_temp | real | °F |
| condenser_sat_temp | real | °F |
| subcooling_value | real | Computed by the server: condenser_saturation_temp − liquid_line_temp. Not technician-entered. |
| oem_subcooling_goal | real | Fixed constant, 10°F for every system — not derived per-equipment from the catalog |
| subcooling_deviation | real | subcooling_value − oem_subcooling_goal |

**Rules:**
- One row per system per address. Created during the visit where the data is captured, but belongs to the address permanently.
- If data changes (edge case — equipment replacement, major repair): dispatcher updates the existing row. Change is recorded in edit_log.
- A system's weigh-in may be captured across different visits — system 1 on visit 1, system 2 on visit 2. This is normal operating behavior.
- If The Company never reassigns the address, some systems may remain without weigh-in data. This is acceptable — no row is created until data is actually captured.
- `oem_subcooling_goal` is read from the catalog at capture time and stored explicitly for immutable history.
- `approx_adjust_oz` is calculated via `chargeAdjust` from the manufacturer's Calc v3 charge rule (`lineset_length`, `factory_length_ft`, `liquid_od`, `suction_od`, and outdoor model tonnage for `TABLE` rules; `+ New` uses `oz_per_ft`; legacy rows used `oz_per_ft` or `factory_line_config`) and stored as evidence of what the technician saw in field.
- **Migration numbering (`feat/calc-v3` Step 2):** `040` belongs to `feat/calc-v3` (`040_charge_rules.sql`), `041` is used on `main`, and `038–039` and `050–059` are reserved for Guided — therefore Step 2 schema changes adding `liquid_od` and `suction_od` to `weigh_in_data` use migration `042` on `feat/calc-v3`.
- `subcooling_deviation` is calculated by the server: positive = overcharged, negative = undercharged.
- Corrections may change recorded raw measurement inputs through the existing address/system row. `approx_adjust_oz`, `subcooling_value`, and `subcooling_deviation` remain server-derived rather than direct inputs.

---

### visit_photos
Photos taken during a visit. **Google Drive upload (below) is designed but not yet built** — see `/docs/shared/PHOTOS-GPS-INTEGRATIONS.md` for current status.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| system_number | integer | null for non-system-specific photos |
| slug | text | Unique storage key |
| tag | text | The checklist item key that triggered the photo (e.g. "electric_meter", "gas_meter", "pdrain_ecoil" — see `/docs/fieldops/workspace/CHECKLIST-NOTES-SPEC.md`'s item table) for checklist-driven photos, or "SCALE"/"FAN" for Weigh-In's per-system photos — used to build filename. No freeform tag; there is no generic/"+Other" photo slot in this version. |
| label | text | Not used in the current design — reserved, may be removed. |
| category | text | "weigh_in_scale", "fan_speed", "site_evidence" |
| stored_at | text | Storage key of the stored file (`{visitId}/{photoId}.jpg` under `PHOTO_STORAGE_DIR`); null while the photo is still on the phone |
| detached_reason | text | `removed_system` (W1c): a photo of a system the technician removed — hidden in Dispatch and left out of the Report; the file stays on disk. Set when a version 2 Report does not list a system photo, or when such a photo arrives after that Report |

**Rules:**
- Photos are compressed client-side before upload (already done today in the current PWA, typically 1.3-1.5MB down to 500KB-1MB) — this behavior carries over unchanged.
- Current storage (2026-11-17): server local disk, see `/docs/shared/PHOTOS-GPS-INTEGRATIONS.md` (Server storage). A Report creates a row for each photo it lists (`stored_at` null); the upload fills `stored_at`. The ZIP/Drive design below is superseded for now.
- Earlier designed target for storage (not built): the completion ZIP (photos + report) uploads to a Google Drive folder belonging to the company, via a Google service account configured for this purpose. Photos captured during the visit (API_CONTRACT.md §7 `POST /visits/:id/photos`) stay local on the device as the technician works — they are bundled into one ZIP per visit only at completion time (§8), never uploaded individually. The server will store the resulting Drive file URL in `stored_at` once that upload succeeds — `stored_at` is null until then.
- Once built, upload happens in the background as part of the completion send flow (API_CONTRACT.md §8) — same offline-queue-and-retry behavior as the rest of completion, no separate technician action required.
- Retention is not automatic: files are kept in Drive for roughly 60-90 days and cleaned up manually (or via a future Cowork-assisted routine) rather than through an automatic expiration policy on the storage provider itself.
- Checklist items answered "No" reveal their own inline photo upload — `tag` is that item's key, `category` is "site_evidence". Scale/Fan photos are captured per-system inside Weigh-In only — `tag` is "SCALE" or "FAN", `category` is "weigh_in_scale"/"fan_speed", `system_number` is set.
- `system_number` is null for `site_evidence` photos (checklist items aren't per-system).
- Filename convention: `{address}_{tag}` or `{address}_{tag}_SYS{system_number}` when system-specific, e.g. `5523_SILK_PETAL_ELECTRIC_METER`, `7746_TRIBUTE_CIR_SCALE_SYS2`.
- Multiple site_evidence photos per visit are allowed — each documented condition is an independent photo.
- Photos are sent to The Company as evidence with the completion report.

---

### transfers
Technician-to-technician visit reassignment. No dispatcher approval required.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| from_tech_id | text FK | References technicians.id |
| to_tech_id | text FK | References technicians.id |
| reason | text | Brief reason documented by Tech1 |
| status | text | "pending", "accepted", "rejected", "expired" |
| created_at | text | ISO 8601 |
| accepted_at | text | ISO 8601 — null until accepted |
| resolved_at | text | ISO 8601 — accepted_at or rejected_at |

**Flow:**
1. Tech1 initiates transfer in PWA — selects Tech2, writes reason.
2. Visit remains assigned to Tech1 while status = pending.
3. Tech2 accepts → status = accepted → visit moves to Tech2 → Dispatch notified automatically.
4. Tech2 rejects or ignores → status = rejected or remains pending → visit stays with Tech1.

**Rules:**
- Visit never returns to Lobby during a transfer.
- Dispatcher is informed, not an approver.
- Transfer reason is permanently recorded in visit history.
- If Tech2 never responds and the visit is completed by Tech1 through normal workflow, the pending transfer is marked "expired" and Tech2's notification is cleared automatically.

---

### inventory_assignments
Stock assigned to each technician per period.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| technician_id | text FK | References technicians.id |
| item_name | text | Canonical name from catalog |
| quantity_assigned | integer | Units assigned at period start |
| period_start | date | Monday of the period |
| created_at | text | ISO 8601 |

**Rules:**
- Current balance is calculated dynamically: quantity_assigned − SUM(visit_items where tech_supplied = true) for the period. Never stored as a column.
- All technicians handle the same accessory catalog.
- The Company provides all material — the system tracks consumption, not purchases.
- Technicians can view their own current balance only. Dispatcher sees all.

---

### restock_records
Per-item restock status per period, tracking what The Company still needs to replenish. Distinct from `inventory_assignments` — that table tracks what a technician currently holds, this one tracks the replenishment request itself, matching SYSTEM_DESIGN.md §4.8's "Restock Report" entity.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| period_start | date | Monday of the period this restock report covers |
| period_end | date | Sunday of the period |
| item_name | text FK | References catalog_items.item_name |
| total_consumed | integer | Sum across all technicians for this item, this period |
| status | text | "pending", "restocked" |
| restocked_at | text | ISO 8601 — null until marked restocked |

**Rules:**
- One row per item per period — not per technician. Per-technician breakdown is derived on demand from `visit_items` (tech_supplied = true) for the report view, not stored here.
- `POST /api/dispatch/restock-report/mark-restocked` (API_CONTRACT.md §10) writes `status = "restocked"` and sets `restocked_at` here — this is the actual persistence target that endpoint was missing.
- Does not deduct or adjust `inventory_assignments` — The Company provides material, so this is an audit/tracking record, not an inventory transaction.

---

### pay_periods
Weekly settlement header — called "Ledger" in the product/UI. One record per Monday–Sunday week. Full model: `/docs/dispatch/LEDGER-SPEC.md`.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| week_start | date | Monday |
| week_end | date | Sunday |
| status | text | "open", "closed", "paid" |
| gross_total | real | Sum of all completed visit totals in period |
| tax_amount | real | Informational — pending accounting confirmation |
| closed_at | text | ISO 8601 — set automatically the Wednesday following week_end, not a manual dispatcher action |
| paid_at | text | ISO 8601 — null until paid |

**Status values / cycle:**
- `open` — current week (Mon–Sun), accumulating visits.
- `closed` — auto-closes the Wednesday following week_end. Totals are locked; this is also the deadline for `corrections` on any visit in this week (see `/docs/shared/CORRECTIONS.md`) — closing this row expires any still-open correction on a visit within it.
- `paid` — Company check received (Friday), distribution to technicians follows (by Sunday).

---

### pay_period_lines
Per-technician breakdown within a Ledger week.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| period_id | text FK | References pay_periods.id |
| technician_id | text FK | References technicians.id |
| gross_amount | real | Total generated by technician in period |
| commission_rate_applied | real | Snapshot of the technician's `commission_rate` at close time — historical rows stay accurate even if the technician's rate is edited later |
| commission_retained | real | Dollar amount withheld — `gross_amount × commission_rate_applied/100`, stored alongside the rate as a convenience so the API doesn't recompute it on every read |
| net_amount | real | Amount technician receives — gross_amount × (1 − commission_rate_applied), ± this technician's own adjustment lines below |
| excluded | boolean | Default false. Dispatcher can exclude a technician from a given run without losing their underlying data — flips back in when unmarked. **Not yet built** — no `excluded` column or exclude action exists in code as of 2026-07-30. |

**Rules:**
- `role = "owner"` has no `pay_period_lines` row — the owner isn't paid out of their own Ledger, they keep whatever remains after all technician payouts. **Known gap:** as of 2026-07-30 the running code gives the owner their own line — confirm and reconcile before treating this rule as built.
- `net_amount` = `gross_amount × (1 − commission_rate_applied)` plus the sum of that technician's own adjustment lines (see `pay_period_adjustments`).
- Tax is informational at the `pay_periods` level, not deducted per line.

---

### pay_period_adjustments
Signed Add/Deduct lines within a Ledger week. They may be manual open-period adjustments or immutable financial reconciliation for an applied correction.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| correction_id | text FK, unique nullable | Applied correction; unique for idempotency |
| visit_id | text FK nullable | Corrected visit |
| original_pay_period_id | text FK nullable | Closed/paid source period whose historic lines remain unchanged |
| destination_pay_period_id | text FK nullable | Eligible open period receiving the delta; null while pending |
| technician_id | text FK | References technicians.id |
| reason | text | Correction reason or manual explanation |
| actor_id | text FK nullable | Dispatcher applying a correction |
| original_amount | real nullable | Historically recognized compensation |
| corrected_amount | real nullable | Corrected compensation using that historical rate |
| delta_amount | real | Positive Add / negative Deduct |
| status | text | `pending` or `applied` |

Correction adjustments never rewrite closed/paid pay-period lines. A pending adjustment automatically attaches to the next eligible open period.

---

### chat_messages
Direct and broadcast messages between system users.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| sender_id | text FK | References technicians.id |
| recipient_id | text FK | References technicians.id — null if broadcast |
| body | text | Message content |
| type | text | "direct", "broadcast" |
| created_at | text | ISO 8601 |

**Rules:**
- `type = "direct"` → one sender, one recipient.
- `type = "broadcast"` → recipient_id is null, visible to all technicians.
- Only owner and dispatcher roles can send broadcasts.
- Read receipts for broadcasts are tracked in chat_reads.

---

### chat_reads
Read receipts per message per technician.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| message_id | text FK | References chat_messages.id |
| technician_id | text FK | References technicians.id |
| read_at | text | ISO 8601 |

**Rules:**
- One row per technician per broadcast message when read.
- Direct messages have one row for the recipient.
- Only owner and dispatcher can see read receipts.

---

### notifications
System-generated alerts per user.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| recipient_id | text FK | References technicians.id |
| type | text | See types below |
| body | text | Human-readable notification text |
| link_to | text | Direct path to relevant system area |
| payload | text | JSON metadata — file paths, visit IDs, etc. |
| read | boolean | Default false |
| created_at | text | ISO 8601 |

**Notification types (as of 2026-07-30, matching running code):**
- `visit_assigned` — visit assigned to technician
- `correction_requested` — dispatcher: technician flagged a correction (see `corrections`)
- `correction_applied` — technician: their flagged correction was applied
- `correction_needs_period_adjustment` — dispatcher: an applied correction affects a Ledger week's totals
- `transfer_expired` — a transfer request went unanswered past its window
- `technician_deactivated`

Earlier drafts of this list (assignment/transfer_request/transfer_accepted/transfer_rejected/message/broadcast/completion_received/day_report_ready/restock_ready) don't match what's actually implemented — replaced above with the real values. Transfer accept/reject and chat notifications may still exist under different type names; not yet re-verified against code.

**Rules:**
- Notifications are system-generated — never created manually.
- `link_to` navigates directly to the relevant area on tap.
- End-of-day report notification includes file paths in `payload`.
- The notification list shows a truncated preview of `body` — long enough to understand the notification without opening it.
- An X button marks a notification as read without navigating anywhere.
- Notifications are never deleted — they persist as a permanent log, marked read or unread.

---

### company_form_events
Tracks external Company Form submission confirmations per visit and system (`src/db/migrations/043_company_form_events.sql`).

| Column | Type | Notes |
|---|---|---|
| id | text PK | `DEFAULT gen_random_uuid()::text` |
| visit_id | text FK NOT NULL | References `visits(id)` |
| system_number | integer NOT NULL | `CHECK (system_number >= 1)` |
| event_type | text NOT NULL | `CHECK (event_type IN ('company_form_opened', 'company_form_confirmed'))` |
| actor_id | text FK | Nullable; references `technicians(id)` |
| app | text NOT NULL | `CHECK (app IN ('fieldops', 'dispatch'))` |
| created_at | timestamptz NOT NULL | `DEFAULT now()` |

**Index:** `idx_company_form_events_visit` on `(visit_id, system_number, created_at DESC)`.

**Note:** The app currently logs and displays only `company_form_confirmed` events in Dispatch (`Property · Edit log`) with `actor_name` left-joined from `technicians`.

---

### corrections
A one-way message from a technician to the Dispatcher flagging a possible error on a visit already submitted — not a formal approve/reject ticket. Full design: `/docs/shared/CORRECTIONS.md`. Distinct from `edit_log`: this table is just the flagged message; `edit_log` is the permanent record that a change actually occurred, regardless of whether it came from here or from a direct dispatcher edit.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| initiator_id | text FK | References technicians.id — the technician or dispatcher initiating the correction |
| origin | text | `technician_requested` or `dispatcher_initiated` |
| request_message | text nullable | Original technician Request Correction message; Dispatcher-created corrections have none |
| note | text nullable | Optional administrative correction context |
| status | text | "open" (unread/unapplied), "applied" (dispatcher made the change), "expired" (that visit's Ledger week auto-closed with no action taken) |
| requested_at | text | ISO 8601 |
| applied_at | text | ISO 8601 — null until the dispatcher applies it |
| applied_by | text FK | Dispatcher/owner who applied it |
| affected_domains | jsonb | Applied structured domains |
| before_state / after_state | jsonb | Structured correction audit snapshots |

**Rules:**
- Only the technician who was originally assigned to the visit can create a `technician_requested` correction; Dispatch may create a `dispatcher_initiated` correction.
- A visit must already be submitted (status completed/temporarily/cancelled) for a correction to apply. Technician source-data edits occur in Workspace before Generate Report; post-completion corrections never directly reopen the visit for the technician.
- Applying a correction is a manual dispatcher action, at their discretion. It changes permitted structured source data transactionally, preserves terminal status, stores before/after state and affected domains, and writes a linked `edit_log` entry.
- A row's window closes automatically when the visit's Ledger week auto-closes (the following Wednesday) — status flips to "expired" and no further action is expected. No reopening of an already-closed Ledger week.

---

### edit_log
Change history for visits — what changed and when, not who requested it.

| Column | Type | Notes |
|---|---|---|
| id | text PK | UUID |
| visit_id | text FK | References visits.id |
| changed_at | text | ISO 8601 |
| summary | text | Human-readable description of what changed |
| source | text | "dispatch_direct" — every dispatcher edit to a visit via `PATCH /api/dispatch/visits/:id`, unconditionally. This includes edits made because of a technician's correction message (see `corrections`) — applying a correction and editing the visit are two separate, independent dispatcher actions (see `/docs/shared/CORRECTIONS.md`), so there is no distinct source value for correction-driven edits. |
| actor_id | text FK | Null only for legacy rows; actor applying an administrative correction/edit |
| correction_id | text FK | Linked correction when source is `correction_approved` |

**Rules:**
- One row per edit action — not per field.
- Displayed in History as an expandable mini-log per visit (e.g. "06-15 20:15 — edited from Dispatch").
- Does not track which user made the change — only when and what. There is only one `source` value in practice; it exists as a column mainly for future extensibility, not to distinguish today's edits.

---

## Relationships Summary

| Table | Relates to | Via |
|---|---|---|
| visits | addresses | address_id |
| visits | technicians | technician_id |
| visit_systems | visits | visit_id |
| visit_systems | catalog_equipment | indoor_model, outdoor_model |
| visit_services | visits | visit_id |
| visit_services | catalog_services | service_name |
| visit_items | visits | visit_id |
| visit_items | catalog_items | item_name |
| weigh_in_data | addresses | address_id |
| weigh_in_data | catalog_lineset_configs | factory_line_config (legacy) |
| catalog_equipment_charges | catalog_equipment | model |
| catalog_equipment_charges | catalog_manufacturers | manufacturer |
| visit_photos | visits | visit_id |
| transfers | visits | visit_id |
| transfers | technicians | from_tech_id, to_tech_id |
| inventory_assignments | technicians | technician_id |
| inventory_assignments | catalog_items | item_name |
| catalog_item_relations | catalog_items | item_name, related_item_name |
| role_permissions | technicians | role |
| pay_period_lines | pay_periods | period_id |
| pay_period_lines | technicians | technician_id |
| chat_messages | technicians | sender_id, recipient_id |
| chat_reads | chat_messages | message_id |
| chat_reads | technicians | technician_id |
| notifications | technicians | recipient_id |
| edit_log | visits | visit_id |

---

*Document generated in planning session — 2026-06-15*
*Version 1.0 — first formal data model*
*Next step: API contract definition and development plan*
