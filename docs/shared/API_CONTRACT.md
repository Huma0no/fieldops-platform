# API Contract
## Field Ops + Dispatch — HVAC Startup Platform
**Version:** 1.0
**Date:** 2026-06-15
**Authors:** Christian Huerta + Claude (planning session)
**Status:** Design baseline — pre-development

---

## Overview

This document defines every API endpoint required by the system described in `SYSTEM_DESIGN.md` and `DATA_MODEL.md`. It is organized by domain in the same order the data model was reviewed.

All endpoints are prefixed `/api`. All authenticated endpoints require a valid bearer token unless noted otherwise. Role-restricted endpoints are marked explicitly.

**URL prefix convention:**
- `/api/dispatch/` — dispatcher/owner access only.
- `/api/visits/` — technician access (some endpoints also accessible to dispatcher).
- The URL prefix indicates who has access, not which file owns the route. Visit lifecycle endpoints — including dispatcher-only ones like `reassign` — live in `visits.js`. `dispatch.js` owns dispatcher administrative routes only (technician management, PDF intake, inventory, restock, pay periods).

This contract defines behavior and shape, not implementation. Authentication and session rules are specified in §1.

---

## 1. Authentication

Dispatch and FieldOps use one username/password account per person (one `technicians` row). The full model is `docs/architecture/AUTHENTICATION-ARCHITECTURE.md`; the first owner account is created as described in `docs/architecture/AUTHENTICATION-BOOTSTRAP.md`.

**Flow:**
1. The Dispatch Owner creates an account with a username and a temporary password, or provisions credentials on an existing technician row (see Technician lifecycle).
2. The person signs in. The server creates a session and sets an HttpOnly cookie; only the token's SHA-256 hash is stored.
3. A temporary password must be changed before any operational route is available (`403 PASSWORD_CHANGE_REQUIRED`).
4. Each session has a fixed end chosen at sign-in: **Keep me signed in on this device** (checked by default) → 7 days from sign-in; unchecked → the next 03:00 company time (`COMPANY_TIME_ZONE`, America/Chicago), or the following 03:00 when less than an hour remains. There is no inactivity timeout (NIST SP 800-63B-4 AAL1: reauthentication at most every 30 days; inactivity timeout optional).
5. A session also ends on logout, on a password change (every other session of the account), on an owner password reset or revocation, and on deactivation.
6. FieldOps offline: an ended session does not lock the app while offline. On reconnect the first request returns 401 and the technician signs in again; local drafts and pending submissions are kept and delivered after sign-in.

Browser clients send the cookie; unsafe cookie-authenticated requests must include `X-FieldOps-Request: 1`. Non-browser clients may send the same token as `Authorization: Bearer {token}`.

```
POST /api/auth/login
  body: { username, password, keepSignedIn? }   username is case-insensitive; keepSignedIn defaults to true
  returns: { user: { id, name, username, role, mustChangePassword }, expiresAt }
           role: DISPATCH_OWNER | DISPATCHER | TECHNICIAN
  effect: sets the app's session cookie — fieldops_session, or dispatch_session when the request carries X-FieldOps-App: dispatch (PP-04) — (HttpOnly, SameSite=Strict, Path=/api, Expires=expiresAt; Secure in production)
  fails: 401 with the same body for an unknown username, a wrong password, or an inactive account
  rate limit: 10 attempts per 15 minutes per client IP — the only rate-limited
              route; authenticated routes have no per-IP cap (CC-18, 2026-11-19)

GET /api/auth/me
  auth: any session
  returns: { user, mustChangePassword }

POST /api/auth/change-password
  auth: any session (allowed while the password is temporary)
  body: { currentPassword, newPassword }    newPassword: 12–256 characters
  effect: replaces the password, clears the temporary flag, revokes every other session of the account
  fails: 400 invalid new password · 403 wrong current password

POST /api/auth/logout
  auth: any session
  effect: revokes the current session and clears the cookie
```

---

## 2. Sync

"Real-time" elsewhere in these documents does not mean instant push — for genuinely urgent communication, a phone call is the right tool, and the platform doesn't need to compete with that. This polling endpoint keeps each client reasonably current with **server-shared** visits, notifications, chat, and corrections without a manual refresh or full re-download. It does not mirror individual active Workspace edits to Dispatch.

The mechanism is polling, not WebSockets or Server-Sent Events — the complexity of a persistent push connection isn't justified when a few seconds of delay is acceptable, and polling degrades more gracefully on flaky connections: each attempt is independent, so a failed poll just gets retried, with no connection state to recover.

```
GET /api/sync/changes
  auth: technician or dispatcher
  query: { since: <ISO 8601 timestamp of last successful sync> }
  returns: { visits: [] of changed visits since `since`, notifications: [] of
            new notifications since `since`, chatMessages: [] of new messages
            since `since`, corrections: [] of new/updated corrections since
            `since` (dispatcher sees pending requests, technician sees
            resolution of their own), serverTime: <ISO 8601, to use as next `since`> }
  note: returns deltas only — never re-sends the full catalog or full visit
        list. Catalog data is fetched separately and far less frequently
        (§6) since it changes rarely compared to visits.
```

`/api/sync/changes` is server → client polling/delta behavior only. It is not a bidirectional Workspace mutation-sync engine and does not imply delivery of offline writes. The future Local Visit Draft/submission outbox model is defined in `/docs/OFFLINE-FIRST-CONTRACT.md`.

**Polling interval:** suggested 15-30 seconds while the app is in the foreground, paused when backgrounded. The exact number is an implementation detail, not a design constraint — adjust based on real battery/data usage once built.

---

### Technician lifecycle

```
POST /api/dispatch/technicians
  auth: owner only
  body: { name, role, username, temporaryPassword }
        username: 3–64 characters, letters/numbers/dot/underscore/hyphen
        temporaryPassword: 12–256 characters
  effect: creates the technicians row with its account, is_active = true,
          must_change_password = true
  returns: 201 { id, name, role, commissionRate, isActive, createdAt, username, mustChangePassword }
  fails: 409 if the username is already in use
  note: this is the only way a technician row comes into existence

POST /api/dispatch/technicians/:id/provision-account
  auth: owner only
  body: { username, temporaryPassword }
  effect: adds credentials to an existing technician row that has none
          (rows created before username/password authentication)
  returns: 201 { id, name, role, username, mustChangePassword: true }

PATCH /api/dispatch/technicians/:id/password
  auth: owner only
  body: { temporaryPassword }
  effect: sets a new temporary password and revokes every session of the account
  returns: { id, passwordReset: true, mustChangePassword: true }

POST /api/dispatch/technicians/:id/revoke-sessions
  auth: owner only
  effect: revokes every session of the account (e.g. a lost device)
  returns: { id, revokedSessions }

GET /api/dispatch/technicians
  auth: dispatcher/owner only
  query: ?includeInactive?
  returns: [] of technicians, active only by default

PATCH /api/dispatch/technicians/:id/deactivate
  auth: owner only
  effect: is_active → false and every session revoked in the same transaction. Does not delete the row, does not touch their
          active visits automatically (see DATA_MODEL.md technicians rules).
          If the technician has any visits with status "assigned" or
          "in_progress", creates a dispatcher notification listing them as
          orphaned, to be resolved via PATCH /api/dispatch/visits/:id/reassign
          or by releasing them back to the Lobby.
  returns: updated technician + list of any orphaned visit ids

PATCH /api/dispatch/technicians/:id/reactivate
  auth: owner only
  effect: is_active → true. Same technician_id, same historical visits,
          pay_period_lines, and edit_log entries — reactivation preserves
          continuity rather than starting a new identity, since the same
          person returning should not appear as a second, disconnected record.
  note: does not restore sessions; the person signs in again with their
        existing credentials.
  returns: updated technician
```

---

## 3. Technician Settings & Price Overrides

```
GET /api/technicians/me/settings
  auth: technician
  returns: technician_settings row for caller (created with defaults on first
           device-token redemption if it doesn't exist yet)

PATCH /api/technicians/me/settings
  auth: technician
  body: any of { theme, aiProvider, aiApiKeyAnthropic, aiApiKeyOpenai, aiApiKeyGoogle, onboardingCompleted }
  effect: updates technician_settings row for caller — a technician can only
          read/write their own row, never another technician's

GET /api/technicians/me/price-overrides
  auth: technician
  returns: [] of technician_price_overrides rows for caller

POST /api/technicians/me/price-overrides
  auth: technician
  body: { itemName, overridePrice }
  effect: creates or updates a technician_price_overrides row for caller —
          takes precedence over catalog default_price for this technician's
          future visit_items/visit_services using this itemName

DELETE /api/technicians/me/price-overrides/:itemName
  auth: technician
  effect: removes the override — caller's visits fall back to catalog default_price
```

---

## 4. Lobby & Visit Assignment

```
GET /api/visits/lobby
  auth: technician
  returns: [] of visits where status = "in_lobby"
  fields: id, address, subdivision, builder, scheduledTime, workType,
          hasMultipleSystems, tags (urgent, a2l, multiSystem, builder)

POST /api/visits/:id/claim
  auth: technician
  effect: status → "assigned", technician_id → caller
  fails if: visit no longer in_lobby (race condition — another tech claimed it first)
  error: "This visit was just claimed by another technician" — first come, first served

GET /api/visits/mine
  auth: technician
  returns: [] of visits where technician_id = caller, status in (assigned, in_progress, temporarily)

POST /api/visits/:id/start
  auth: technician (must be assigned)
  effect: status → "in_progress"

GET /api/visits/:id
  auth: technician (must be assigned) or dispatcher
  returns: full visit object — context fields, systems, pre-selected accessories/thermostat
           systems[].addedByTechnician and systemChanges[] ({ systemNumber,
           change, before, after, technicianName, changedAt }) — W1b

PATCH /api/dispatch/visits/:id/reassign
  auth: dispatcher/owner only
  body: { technicianId }
  effect: visit.technician_id → technicianId. If visit.status was "in_lobby",
          it also becomes "assigned". Otherwise status is left untouched.
  note: this is the dispatcher's direct-control path — distinct from a
        technician claiming from the Lobby and from a technician-to-technician
        transfer (§14). No acceptance from the receiving technician is
        required; the dispatcher's decision is final. This is the typical
        day-to-day operating mode (see SYSTEM_DESIGN.md §6, step 4) — the
        Lobby is the alternative, used when the dispatcher has no preference.
        The same endpoint resolves orphaned visits after a technician
        deactivation (see §1 Technician lifecycle).
```

---

## 5. Dispatch — PDF Intake & Visit Creation

Calls are reviewed one at a time against the original PDF, confirmed individually, but held in a pre-lobby state (`pending_review`) until the entire batch is reviewed. Confirmed calls are released to the Lobby together once the batch is complete.

```
POST /api/dispatch/parse-pdf
  auth: dispatcher
  body: PDF file (multipart)
  effect: deletes any existing pdf_batches row with status = "released"
          that no visit references (displacement cleanup — see pdf_batches
          rules; a referenced batch is kept, CC-12)
          reads the CP3000 route sheet: each page rendered at 300 dpi and OCR'd
            on the server, offline (pdf.js + tesseract.js, bundled English
            model), then parsed deterministically (no AI) — 2026-11-18
          creates a pdf_batches row: total_calls = N, skipped_count = 0,
            status = "in_review"
  returns: { batchId, totalCalls, route: { technician, date },
             calls: [] of draft visits with index (1 of N, 2 of N...) }
           each call: Intake fields (scheduledTime, address, city, state, zip,
             subdivision, orderNumber, builder, builderContactName,
             builderContactPhone, workType, companyNotes,
             preIdentifiedAccessories, systems[{indoorModel, coilModel,
             outdoorModel}]), flags { field: reason } to check before Confirm,
             ocr { field: raw OCR text } behind a confident catalog match
  422: { code: "PDF_UNREADABLE", error: "Couldn't read this PDF" } when no call
       can be read — nothing is invented; Intake offers Manual Entry

GET /api/dispatch/batch/:batchId/call/:index
  auth: dispatcher
  returns: single draft visit pre-filled, plus reference to original PDF page/section
           for side-by-side comparison

POST /api/dispatch/batch/:batchId/call/:index/confirm
  auth: dispatcher
  body: edited draft visit fields (systems with models, companyNotes,
        builderContactName/Phone are stored: company_notes, contact_name,
        contact_phone — 2026-11-18)
  effect: creates address (or triggers comparison modal if near-match found)
          creates visit with status "pending_review", batch_id = batchId —
            NOT visible to technicians yet
          Thermostat and Accessory values must reference existing
            catalog_items rows of their matching category. Unknown or
            wrong-category values are rejected with a controlled 4xx client
            error; Intake never creates or upserts catalog rows and must not
            surface a visit_items foreign-key 500.
  returns: { created: true, visitId } or { comparisonRequired: true, addressId }

POST /api/dispatch/batch/:batchId/call/:index/skip
  auth: dispatcher
  effect: increments pdf_batches.skipped_count for this batch — marks this
          call as skipped, won't be created, doesn't block other calls in batch

POST /api/dispatch/batch/:batchId/release-to-lobby
  auth: dispatcher
  requires: all calls in batch confirmed or skipped
  effect: verifies delivery — count of visits where batch_id = batchId and
            status = "pending_review" must equal total_calls − skipped_count
          if count matches: moves all matching visits → "in_lobby"
            simultaneously, sets pdf_batches.status → "released"
            for each technician who already has visits in "assigned" status
            from a previous day, sets is_deferred = true on those existing
            assigned visits — signals to the PWA that carry-over work exists
          if count does not match: nothing is released, batch stays
            "in_review" with an alert for manual dispatcher intervention
  returns: { releasedCount, visitIds: [...] } or { mismatch: true, expected, actual }

POST /api/addresses/:id/resolve-comparison
  auth: dispatcher
  body: { action: "create_new" | "merge_keep_new" | "merge_keep_existing", incomingData }
  effect: resolves the address conflict per the chosen action — visit history is
          never affected by the resolution, only address fields change

POST /api/dispatch/visits/create-manual
  auth: dispatcher
  body: { address, orderNumber, scheduledTime, workType, systems?, thermostat?,
          thermostatQty?, accessories?, notes?, batchId? }
  effect: creates address (or triggers comparison modal if near-match found)
          creates visit with status "pending_review" — same starting state as
          PDF-confirmed visits, so the dispatcher can review before releasing.
          Creates a manual in-review batch when batchId is absent; later calls
          in that session reuse it and release through the normal batch flow.
          Thermostat and Accessory values must reference existing
          catalog_items rows of their matching category. Unknown or
          wrong-category values are rejected with a controlled 4xx client
          error; this endpoint does not create or upsert catalog rows and must
          not expose a visit_items foreign-key 500.
  note: this is the manual-entry path alongside the PDF extraction path.
        Both produce visits in pending_review with the same downstream flow:
        review → release → Lobby → assign. The origin (PDF vs manual) does
        not affect any subsequent behavior.
  returns: { visitId } or { comparisonRequired: true, addressId }
```

---

## 6. Catalog

FieldOps is offline-first (`/docs/OFFLINE-FIRST-CONTRACT.md`) and must be able to download and cache catalog data needed for assigned local work. These endpoints are the only way catalog data reaches the client — server-side resolution (refrigerant, tech_supplied, pricing) consumes the same tables internally, but the client never gets this data any other way.

```
GET /api/catalog/version
  auth: technician or dispatcher
  returns: { version } — md5 of the items, equipment, equipment charges,
    manufacturers, item-relations and services rows. The PWA refetches its offline catalog copy when it
    changes (requests carry ?v=<version> so the service worker's catalog
    cache keys the new copy).

GET /api/catalog/equipment
  auth: technician or dispatcher
  returns: [] of catalog_equipment rows, each with
    charges: [{ manufacturer, length_ft, charge_oz }] (W3)

GET /api/catalog/manufacturers
  auth: technician or dispatcher
  returns: [] of catalog_manufacturers rows { name, oz_per_ft, default_length_ft }

GET /api/catalog/lineset-configs
  auth: technician or dispatcher
  returns: [] of catalog_lineset_configs rows (legacy; kept for readings
    recorded before W3 and earlier app versions)

GET /api/catalog/items
  auth: technician or dispatcher
  returns: [] of catalog_items rows

GET /api/catalog/item-relations
  auth: technician or dispatcher
  returns: [] of catalog_item_relations rows

GET /api/catalog/services
  auth: technician or dispatcher
  returns: [] of catalog_services rows

PATCH /api/dispatch/catalog/:table/:id
  auth: dispatcher
  body: any editable column for the given catalog row
  editable columns per table:
    catalog_equipment:      unit_type, brand, series, refrigerant, is_a2l, btu,
                            pesp, oem_subcooling_goal
    catalog_items:          category, default_price, tech_supplied,
                            multiplies_by_system_count, custom_price,
                            expected_price_min, expected_price_max, finish_addon_price
    catalog_services:       default_price, multiplies_by_system_count
    catalog_manufacturers:  name, oz_per_ft, default_length_ft
                            (a rename cascades to the equipment charges; 409 if taken)
  effect: updates the catalog row — e.g. dispatcher manually updating pesp
          from a technician's field-reading note
  note: editing a catalog value never changes historical visit records —
        only future visits read the updated value (see catalog_equipment rules)

POST /api/dispatch/catalog/equipment
  auth: dispatcher
  body (required): { model, unit_type, brand }
  body (optional): { series, refrigerant, is_a2l, btu, pesp, oem_subcooling_goal,
                     charges: [{ manufacturer, length_ft, charge_oz }] }
  returns: 201 + created catalog_equipment row with its charges
  errors: 400 if model/unit_type/brand missing or a charge is invalid,
          409 if model already exists

PUT /api/dispatch/catalog/equipment/:model/charges
  auth: dispatcher
  body: { charges: [{ manufacturer, length_ft, charge_oz }] } — the model's whole
        list (add, edit or remove a length row by sending the new list)
  returns: { model, charges } ordered by manufacturer, length
  errors: 400 for a missing/unknown manufacturer, length ≤ 0, charge < 0 or a
          duplicate manufacturer + length; 404 unknown model

POST /api/dispatch/catalog/manufacturers
  auth: dispatcher
  body: { name, oz_per_ft, default_length_ft } (both numbers > 0)
  returns: 201 + created catalog_manufacturers row
  errors: 400 invalid, 409 name already exists

POST /api/dispatch/catalog/items
  auth: dispatcher
  body (required): { item_name, category, tech_supplied }
    category must be one of: accessory | fix | thermostat
    DB enforces: thermostat → tech_supplied must be true; fix → must be false
  body (optional): { default_price, multiplies_by_system_count, custom_price,
                     expected_price_min, expected_price_max, finish_addon_price }
  returns: 201 + created catalog_items row
  errors: 400 if required fields missing or category invalid, 409 if item_name already exists

Note: POST /api/dispatch/catalog/services does not exist — the service list is fixed.
      Lineset configs are legacy and no longer edited (W3).
```

---

## 7. Workspace — Field Execution

The endpoints in this section document the current server API behavior when called; their per-edit effects do not make immediate backend persistence a FieldOps correctness requirement. Under the offline-first contract, active Workspace state belongs to the durable Local Visit Draft and Generate Report delivers a complete submission snapshot.

Active-work mutation endpoints remain transitional. Since W-LF (2026-11-17) the Workspace no longer calls them (services, items, Weigh-In, notes): it works on the Local Visit Draft and delivers everything in the completion snapshot. They stay for earlier app versions. Completion delivery is defined by the immutable submission payload and explicit ACK below; `/api/sync/changes` is not a bidirectional Workspace mutation protocol.

```
PATCH /api/visits/:id/services
  auth: technician (must be assigned)
  body (per system, current Workspace):
        { services: [{ systemNumber, serviceName, isFinish, isTemporarily }] }
        or { services: [{ serviceName: "Drive Run" }] } for the call-wide
        Drive Run (alone). One row per system; systemNumber must be one of the
        visit's systems; serviceName is AC, Heat, AC & Heat, Prestart or Finish.
        An empty list clears the selection. Replaces every service row.
  returns: { id, services: [{ systemNumber, serviceName, isFinish,
             isTemporarily, price }], totalPrice }
  400: invalid service or system number, a repeated system, or Drive Run
       beside another service.

  body (single service, kept for earlier app versions): { serviceName, isFinish, isTemporarily }
  note: serviceName carries the selected base value, including "Prestart".
        Finish-only uses serviceName: "Finish" and is persisted
        with isFinish: true and price 0; Finish + AC/Heat remains the same
        isFinish modifier on that serviceName. isTemporarily remains a modifier.
        hasMultipleSystems is NOT part of this payload — it lives on
        visits, not visit_services, since it describes the visit as a whole.
  effect: creates/updates visit_services row and server recalculates price
          (bundle rule and system-count multiplier)
  
  Cancel is not an active-work mutation through this endpoint. The PWA keeps
  confirmed Cancel mode in its Local Visit Draft; Generate Report submits
  `cancel: true`, which is the server finalization boundary that clears the
  persisted work and records the Cancel service representation.
  
  returns: updated visit with new total_price

POST /api/visits/:id/items
  auth: technician (must be assigned)
  body: { category, itemName, quantity, price?, description? }
  note: price is required when itemName references a catalog_items row with
        custom_price = true (e.g. "Other") — there is no default_price to fall
        back on for those items. For all other items, price is ignored if sent
        and the server uses catalog default_price instead.
        description is required and must be nonblank for "Other" and "Other Fix";
        it identifies the item in the Completion Report. Other catalog items do
        not require a description.
  effect: creates visit_items row — server resolves tech_supplied from catalog
          server checks catalog_item_relations for itemName:
            companion rows → auto-creates visit_items rows for each related_item_name
            exclusion_group rows → auto-removes any existing visit_items row for
              other items sharing the same exclusion_group_id
  fails if: visit status = cancelled — server rejects the request, no item is created
  returns: updated visit with new total_price (reflecting any cascaded items)

DELETE /api/visits/:id/items/:itemId
  auth: technician (must be assigned)
  effect: removes item, recalculates total_price
          if the removed item has companion rows in catalog_item_relations,
          those auto-created companion visit_items rows are removed too

PATCH /api/visits/:id/systems/:systemNumber
  auth: technician (must be assigned)
  body: { indoorModel, outdoorModel }
  effect: updates models, re-resolves refrigerant from catalog

PUT /api/visits/:id/weigh-in/:systemNumber
  auth: technician (must be assigned)
  body: { linesetLength, manufacturer, factoryLengthFt, ozPerFt?, refrigerant?,
          factoryChargeOz?, adjustedOz, fanSpeedCfm, liquidLineTemp, suctionLineTemp,
          condenserSatTemp, oemSubcoolingGoal? }   (W3)
  effect: oz/ft from the manufacturer unless sent; approxAdjustOz =
          (linesetLength − factoryLengthFt) × oz/ft (null when one is missing);
          a sent factoryChargeOz is stored as "edited", otherwise the catalog charge
          for the system's outdoor model + manufacturer + length ("catalog", or null);
          subcoolingValue = condenserSatTemp − liquidLineTemp; subcoolingDeviation =
          subcooling − oemSubcoolingGoal (default 10)
  returns: full weigh-in record with calculated fields, including manufacturer,
           factoryLengthFt, ozPerFt, refrigerant and factoryChargeSource

POST /api/visits/:id/photos
  auth: technician (must be assigned; any visit status — photos may arrive
        after their Report). After a transfer, the technician who submitted
        the visit's Report may still upload the photos that Report lists;
        any other photo is 403.
  body: image file (multipart) + { category, tag, systemNumber?, label?,
        photoId?, slug?, lat?, lon? }
  current behavior (2026-11-17): the phone uploads each kept photo with its own
        photoId (idempotent: a retry stores it once; 409 if the id belongs to
        another visit). The server stores the file (PHOTO_STORAGE_DIR) and
        returns { photoId, slug, storedAt } with storedAt = storage key. The
        historical note below (ZIP at completion) is superseded.
  note: tag identifies which fixed button was pressed (SCALE, FAN, NO_GAS_METER,
        NO_ELECTRIC_METER, NO_PDRAIN, BREAKERS_MISSING) or carries free text when
        the technician uses +Other. category alone cannot disambiguate this —
        multiple fixed buttons share category = "site_evidence". label is only
        populated when tag comes from +Other.
  effect: stores the photo locally on the device (compressed, per
          DATA_MODEL.md visit_photos rules) — does NOT upload to Google Drive
          at this point. Photos for a visit accumulate locally as the
          technician works and are only bundled into the visit's ZIP and
          uploaded together when that visit is completed (§8) — one ZIP per
          completed visit, never one upload per photo.
  returns: { photoId, storedAt: null until the visit's ZIP uploads at completion }

PATCH /api/visits/:id/notes
  auth: technician (must be assigned)
  body: { notes }
```

**Acc + Fix templates (W2):**

```
GET /api/workspace/acc-fix
  auth: technician
  returns: { usage: { [item_name]: reports using it among the technician's
             last 30 completed Reports },
             templates: { accessory: tileKeys[] | null, fix: tileKeys[] | null } }
  The PWA caches it for offline use and builds the template: pinned tiles
  ("yours"), else the most-used tiles (6 Acc / 4 Fix, companions excluded),
  else catalog template_rank (default template).

PUT /api/workspace/acc-fix/templates/:category      (accessory | fix)
  auth: technician
  body: { keys: tileKeys[] | null }   (null resets to the suggested template)
  A tile key is an item_name, or a group_label for a sub-option group.
```

---

## 8. Current Completion Endpoint & Offline-First Target

```
POST /api/visits/:id/complete
  auth: technician (must be assigned)
  body: { submissionId, snapshot }
  snapshot: immutable Local Visit Draft finalization record including terminal
            intent, service/modifiers, items, Weigh-In data, notes, checklist
            answers, evidence references, resolved total, and createdAt
  idempotency: submissionId is stable across retries. The server stores the
               accepted identity and returns the same ACK for a retry; a retry
               cannot create duplicate completion effects.
  requires: at least one visit_service exists (unless service = Cancel)
  systems (W1b, snapshot version 2+): the snapshot's systems are applied first —
          a new system (next number, outdoor model required) is inserted as
          added by the technician; changed equipment updates the row; each
          change is logged (visit_system_changes). Omitting an office system or
          skipping a number is 409 REPORT_CONTENT_MISMATCH with fields ["systems"].
  effect: status set to final outcome per selected service (see visits.status in DATA_MODEL.md)
          completed_at timestamp set
          inventory_assignments consumption reflects tech_supplied items (skipped if cancelled)
          notification created for dispatcher: "completion_received"
          if any pending transfers exist for this visit → marked "expired",
          recipient's notification cleared automatically
  returns: full completion record plus { acknowledged: true, submissionId,
           priceDiscrepancies } — priceDiscrepancies lists catalog-derived values
           (prices, tech_supplied, total) where the device differed from the
           server catalog; the Report keeps the server values (PP-01).
  409: { code: "REPORT_CONTENT_MISMATCH", fields } — a structural difference
       between the snapshot and the Report the server derived from it; fields
       names each differing field. See REPORT-SNAPSHOT-CONTRACT.md.

GET /api/visits/:id/photos/:photoId
  auth: technician (must be assigned) or dispatcher
  returns: the stored JPEG; 404 while the photo is still on the phone

GET /api/visits/:id/report-preview
  auth: technician (must be assigned) or dispatcher
  returns: { reportText } — comma-separated string matching current PWA format

GET /api/visits/:id/download
  auth: technician (must be assigned) or dispatcher
  returns: JSON file matching current completion JSON format; the accepted
        Report (server prices, priceDiscrepancies) once one exists. Includes
        notes and checklistAnswers (2026-11-17, for the PWA receipt).
  note: must be generable entirely from local device data — no server round-trip
        required when offline

GET /api/visits/:visitId/company-form-events
  auth: owner, dispatcher, or technician (must be assigned)
  returns: { events, statusBySystem } — company_form_confirmed events only,
        ordered newest-first, with actor_name left-joined from technicians

POST /api/visits/:visitId/company-form-events
  auth: owner, dispatcher, or technician (must be assigned)
  body: { system_number, event_type, app }
        event_type: "company_form_opened" | "company_form_confirmed"
        app: "fieldops" | "dispatch"
        actor_id is derived from the authenticated session
  returns: 201 with the created company_form_events row
```

**Technician finalization boundary:**

Generate Report validates and finalizes the Local Visit Draft, durably creates a complete immutable submission snapshot, then attempts delivery. The visit is `delivered` only after explicit backend ACK accepting and persisting its intended terminal outcome (`completed`, `temporarily`, or `cancelled`). The canonical Completion Report is generated from accepted authoritative visit data; it is not an editable text snapshot. After delivery, the technician cannot directly reopen or edit source visit data. Any post-completion correction uses §9.

FieldOps stores the immutable snapshot locally as `pending` before any request.
It changes the local record to `delivered` only when this endpoint returns the
explicit matching ACK. Startup and connectivity restoration retry pending
records using the same `submissionId`; a transport failure remains pending.

---

## 9. Corrections (Post-Completion)

Full design: `/docs/shared/CORRECTIONS.md`. Technicians edit source visit data only in Workspace before Generate Report. After terminal completion, a technician flags a possible error through Request Correction; this is a one-way message to the dispatcher, not a formal approve/reject ticket.

```
POST /api/visits/:id/request-correction
  auth: technician (must be original assignee)
  requires: visit status = completed/temporarily/cancelled (already submitted)
            terminal visit ownership and a nonblank technician request message
  body: { message } (legacy { reason } is accepted during transition)
  effect: creates a corrections row, status "open"
  returns: { correctionId, status: "open" }

PATCH /api/dispatch/corrections/:id/apply
  auth: dispatcher
  body: { changes, note? } — domain-oriented, validated structured changes;
        note is optional administrative context
  changes: jobContext (including scheduled date/time), propertyContext, systems (existing system equipment
           only), services, items, weighIn, checklistAnswers, notes
  derived/read-only: totalPrice, generated report text, terminal status,
                     assignment, audit fields, and system count/topology
  effect: applies permitted source changes transactionally, preserves terminal
          visit status, records before/after audit and marks correction applied
  returns: updated correction

GET /api/dispatch/corrections
  auth: dispatcher
  query: ?status?
  returns: [] of corrections, open first by default

POST /api/dispatch/corrections
  auth: dispatcher
  body: { visitId, note? }
  effect: creates a dispatcher-initiated open correction for a terminal visit

GET /api/dispatch/corrections/finder
  auth: dispatcher
  query: one or more of ?orderNumber? ?address? ?technician? ?date? ?dateFrom? ?dateTo?
  date semantics: terminal completion date in the server's canonical ISO date;
                  dateFrom/dateTo are inclusive
  returns: terminal visits matching the supplied read-only Finder criteria
```

**Ledger reconciliation:** a priced change in an open source period uses normal recalculation. A closed or paid source period remains immutable: Apply records at most one signed correction adjustment, destined for the first eligible later open period or pending until one exists. Retrying Apply cannot duplicate the adjustment.

**Derived artifacts (JSON to Dispatch, CSV, report to The Company) are never edited directly.** They are always regenerated on demand from current `visits` data, so a correction automatically propagates to all three the next time they're generated — no manual file sync required.

---

## 10. Dispatch — History, Edit Log, Inventory, Restock

```
GET /api/dispatch/history
  auth: dispatcher
  query: ?addressId? ?technicianId? ?dateFrom? ?dateTo? ?status?
  returns: [] of visits matching filters, grouped by address by default

GET /api/dispatch/history/address/:addressId
  auth: dispatcher
  returns: full visit history for one address, chronological

PATCH /api/dispatch/visits/:id
  auth: dispatcher
  body: supported direct fields for nonterminal visits: orderNumber,
        scheduledTime, notes, technicianId
  effect: updates supported source fields and creates edit_log entry automatically
  note: terminal visits must use Corrections; this route cannot change status

GET /api/dispatch/visits/:id/edit-log
  auth: dispatcher
  returns: [] of edit_log entries for this visit, chronological — what changed
           and when, not who (displayed as expandable mini-log, e.g.
           "06-15 20:15 — edited from Dispatch")
```

```
GET /api/inventory/mine
  auth: technician
  returns: [] of { itemName, quantityAssigned, quantityConsumed, balance }
           for caller, current period

GET /api/dispatch/inventory
  auth: dispatcher
  returns: [] of same shape, all technicians

POST /api/dispatch/inventory/assign
  auth: dispatcher
  body: { technicianId, itemName, quantityAssigned, periodStart }
  effect: creates inventory_assignments row
```

```
GET /api/dispatch/restock-report
  auth: dispatcher
  query: ?dateFrom? ?dateTo?
  returns: { items: [{ itemName, totalConsumed, byTechnician: [...] }] }
  note: pulls from visit_items where tech_supplied = true, grouped by item

POST /api/dispatch/restock-report/mark-restocked
  auth: dispatcher
  body: { periodStart, periodEnd, itemNames: [...] }
  effect: creates or updates restock_records rows for each item — status →
          "restocked", restocked_at set (audit trail only — The Company
          provides material, this does not deduct inventory)

GET /api/addresses/:id/weigh-in
  auth: technician or dispatcher
  returns: [] of weigh_in_data rows for this address, ordered by system_number
  note: collapsed by default in UI — reference data, not active input.
        Technician sees this when viewing an address to avoid re-capturing
        data already collected in a prior visit.

PATCH /api/dispatch/addresses/:id/weigh-in/:systemNumber
  auth: dispatcher
  body: any editable weigh-in field
  effect: updates existing weigh_in_data row for this address+system,
          creates edit_log entry automatically
  note: edge case only — use when equipment was replaced or major repair
        changed the system's charge characteristics
```

---

## 11. Ledger (Pay Periods)

Called "Ledger" in the product/UI; `pay_periods`/`pay_period_lines` remain the table names. Full model: `/docs/dispatch/LEDGER-SPEC.md`.

```
GET /api/dispatch/pay-periods
  auth: dispatcher
  returns: [] of pay_periods, most recent first

GET /api/dispatch/pay-periods/:id
  auth: dispatcher
  returns: full period with pay_period_lines per technician, each including
           its pay_period_adjustments

PATCH /api/dispatch/pay-periods/:id/mark-paid
  auth: dispatcher
  requires: period status = "closed"
  effect: status → "paid", paid_at timestamp set

POST /api/dispatch/pay-periods/:periodLineId/adjustments
  auth: dispatcher
  body: { description, amount }
  effect: creates a pay_period_adjustments row (Add/Deduct) against that
          technician's line, recalculates net_amount
  returns: updated line

GET /api/pay/mine
  auth: technician
  query: ?periodId?
  returns: own pay_period_lines only (including own adjustments) — never
           other technicians' data
```

**Cycle — automatic, not a dispatcher action:** each week (Mon–Sun) auto-closes the following Wednesday via a scheduled job, not a manual "close" endpoint. On close: `gross_amount` is calculated per technician from completed visits in range, `commission_rate_applied` is snapshotted from each technician's current `commission_rate`, `net_amount` is derived, and any still-"open" `corrections` on visits within the week flip to "expired". The Company check follows Friday; technician distribution follows by Sunday.

**Price anomaly detection:** manually reviewing every service report line by line is tedious. The catalog can define an expected min/max range per item, particularly relevant for free-form "Other" entries. Visits with any price outside the expected range for its item are flagged visually during the daily audit — this does not block anything, it only draws the dispatcher's attention before approval.

```
GET /api/dispatch/pay-periods/:id/anomalies
  auth: dispatcher
  returns: [] of { visitId, itemName, price, expectedRange } for any line item
           outside its catalog-defined expected range, within this period
```

---

## 12. Chat

```
GET /api/chat/direct/:technicianId
  auth: technician
  returns: [] of chat_messages between caller and :technicianId, chronological

POST /api/chat/direct/:technicianId
  auth: technician
  body: { body }
  effect: creates chat_messages row, type "direct"
          creates notification for recipient: "message"

GET /api/chat/broadcast
  auth: technician
  returns: [] of chat_messages where type = "broadcast", chronological

POST /api/chat/broadcast
  auth: dispatcher or owner only
  body: { body }
  effect: creates chat_messages row, type "broadcast", recipient_id null
          creates notification for ALL technicians: "broadcast"

POST /api/chat/:messageId/mark-read
  auth: technician
  effect: creates chat_reads row for caller + this message

GET /api/chat/broadcast/:messageId/read-receipts
  auth: dispatcher or owner only
  returns: [] of { technicianId, readAt } — who has confirmed reading
```

---

## 13. Notifications

```
GET /api/notifications/mine
  auth: technician
  query: ?unreadOnly?
  returns: [] of notifications for caller, most recent first

PATCH /api/notifications/:id/mark-read
  auth: technician
  effect: read → true
```

---

## 14. Transfers

Technician-to-technician reassignment, no dispatcher approval required.

```
POST /api/visits/:id/transfer/initiate
  auth: technician (must be current assignee)
  body: { toTechnicianId, reason }
  effect: creates transfers row, status "pending"
          visit stays assigned to caller — no change to visit.technician_id yet
          creates notification for toTechnicianId: "transfer_request"
  returns: { transferId, status: "pending" }

POST /api/transfers/:id/accept
  auth: technician (must be the toTechnicianId on this transfer)
  effect: transfers.status → "accepted", resolved_at set
          visit.technician_id → toTechnicianId
          visit.status is left untouched — it keeps whatever status it already
          had (typically "assigned" or "in_progress"); this endpoint never
          writes to visit.status (see SYSTEM_DESIGN.md §4.2 and DATA_MODEL.md's
          visits status rules)
          creates notification for dispatcher: "transfer_accepted" (informational)
  returns: updated visit now assigned to caller

POST /api/transfers/:id/reject
  auth: technician (must be the toTechnicianId on this transfer)
  effect: transfers.status → "rejected", resolved_at set
          visit remains with original technician, unchanged
          creates notification for fromTechnicianId: "transfer_rejected"

GET /api/transfers/pending/mine
  auth: technician
  returns: [] of pending transfer requests where caller is toTechnicianId
```

**Behavior on no response:** if Tech2 never accepts or rejects, the transfer remains "pending" indefinitely — no expiration logic, no scheduled job. If Tech1 completes the visit through normal workflow before Tech2 responds, the transfer is automatically marked "expired" and Tech2's pending notification is cleared silently — no action required from either technician (see §8 for the completion-triggered effect).

---

## Cross-cutting Rules

- All monetary calculations (pricing, commissions, totals) are performed server-side. Clients never calculate or trust client-side totals as authoritative.
- All catalog lookups (refrigerant, subcooling goal, tech_supplied flag) happen server-side at the moment of data creation, then are stored explicitly for immutable history.
- All derived report artifacts (JSON, CSV, TXT) are generated on demand from current data — never stored as the source of truth, never manually synced.
- All endpoints validate that the caller's role and assignment match the action being requested before applying any effect.

---

*Document generated in planning session — 2026-06-15*
*Version 1.0 — first formal API contract*
*Next step: development plan with phases, dependencies, and acceptance criteria*
