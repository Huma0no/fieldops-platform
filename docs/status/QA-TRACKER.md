# FieldOps — QA Tracker de Control

**Propósito:** única fuente de verdad del estado del QA walkthrough. Todo hallazgo se registra acá, venga del chat que venga — incluyendo los que no corresponden a ninguna sección específica (categoría Cross-cutting).

**Regla (actualizada 2026-11-19):** los chats de implementación lo actualizan solo con autorización del planner; el Chat de Dirección sigue siendo el dueño.

**Nota de reconciliación (2026-07-08):** esta versión corrige un desfase — la primera versión del tracker se armó como plantilla y no importó todos los hallazgos reales de la sesión "QA walkthrough fieldops-platform HVAC". Se reconcilió comparando contra las notas originales de esa sesión. D-01 subió de Media a Alta por decisión explícita (History es inútil si no se puede abrir el detalle).

**Nota de sesión (2026-07-24):** sesión de desarrollo completa — Intake, Lobby, Workspace (PWA técnico), y en Dispatch: History, Restock, Pay Periods, Corrections, Reports; más el screen de Transfers en FieldOps/PWA. Detalle de fixes/builds en "Estado general" y en los hallazgos actualizados abajo. Verificado con 2 simulaciones E2E completas (todos los critical paths pasan) y 359/359 tests pasando. Deferred de esta sesión listado en "Backlog / pendiente de decisión".

---

## Estado general

| Superficie | Sección | Estado QA | Notas |
|---|---|---|---|
| Dispatch | PDF Intake | 🟡 OCR + parser CP3000 construidos (CC-13); fallback de IA para otros formatos = FF-07 | `tokens.css` resuelto; sesión 2026-07-24: near-match dropeaba thermostat/accessories (fix), mismatch de campos del form PDF (fix), 404 en PDF near-match (fix), `PdfIntake.jsx` muerto eliminado. Pendiente: API de extracción real sin configurar (falta config de IA en Settings) |
| Dispatch | Lobby | 🟢 Completo | Implementado y verificado E2E; sesión 2026-07-24: mismatches de campo en la card de Lobby y sync refresh corregidos |
| Dispatch | History | 🟢 Completo | Sesión 2026-07-24: full visit detail (services, items, weigh-in, photos) y property history agregados al detail; field-name mismatches corregidos. D-01 probablemente resuelto por el nuevo detail — confirmar en QA manual. D-05 sigue abierto (cosmético, baja prioridad). Falta en el list: nombre de técnico y workType (ver Backlog) |
| Dispatch | Inventory | 🟡 Construido, QA pendiente | Restyle D6; Assign stock con dropdown de técnicos activos (2026-11-19). Extras del mockup: FF-10 |
| Dispatch | Restock | 🟢 Completo | Sesión 2026-07-24: alerta de low-stock implementada, verificado E2E |
| Dispatch | Ledger (antes Pay Periods) | 🟢 Completo | Sesión 2026-07-24: adjustments y auto-close. Reconstruido en D5 (2026-11-19, ledger + cycle rail); el list devuelve `grossAmount`. Ghost deduction eliminado |
| Dispatch | Corrections | 🟢 Completo | Sesión 2026-07-24: two-tier review con evidence photos, endpoint de detail, y field-name mismatches implementados/corregidos |
| Dispatch | Chat | 🟡 Fix aplicado, falta verificación manual | D-03 y D-06 resueltos en commit `84c54c4` (tests pasan); idea Broadcast sigue en backlog |
| Dispatch | Catalog | 🟢 Completo | Edit inline + persistencia confirmados, sin bugs |
| Dispatch | Technicians | ⬜ Pendiente QA manual | Invite codes reemplazados por usuario/contraseña (2026-11-15): crear cuenta con contraseña temporal, provisionar filas antiguas, reset de contraseña y revocar sesiones. Tests automáticos pasan. |
| Ambas | Autenticación (usuario/contraseña) | ⬜ Pendiente QA manual | Login, cambio obligatorio de contraseña temporal, logout, "Keep me signed in" (7 días / hasta las 3:00 AM de Chicago), sesión vencida sin red: la app sigue funcionando y al reconectar pide login sin perder borradores ni envíos pendientes. Ver `docs/architecture/AUTHENTICATION-ARCHITECTURE.md`. |
| FieldOps | Snapshot canónico del reporte | ⬜ Pendiente QA manual | Un envío aceptado por visita (migración 025); el reporte se sirve desde el snapshot. |
| FieldOps | Datos offline por técnico | ⬜ Pendiente QA manual | Borradores, cola y fotos separados por técnico; cambiar de cuenta en el mismo dispositivo no mezcla datos. |
| Dispatch | Home | 🟡 En curso | D-02 (falta indicador de usuario logueado), D-04 (alerta de refrigerante — backlog). Sesión 2026-07-24: toast de notificación de completado corregido (`n.body`) |
| Dispatch | Reports | 🟢 Completo | Sesión 2026-07-24: reportes de equipment y refrigerant usage implementados |
| PWA técnico | (todas las pantallas) | 🟡 En curso | bug conocido: P-01 (labels "undefined"), P-02 (show/hide errático), P-03 (botones "Siguiente" redundantes) — pendiente reverificar tras fixes de sesión 2026-07-24. Esa sesión: Workspace — service name/photo category/item ID/price reads corregidos; Quick Charge Calc, botón Navigate, Startup Checklist y GPS+EXIF en fotos SCALE/FAN construidos. **Workspace pass (2026-11-17/19):** W1 Service + T-stat por sistema, W2 Acc + Fix con plantillas, W3 Weigh-In por fabricante + largo y nueva Calc (reemplazan el selector de lineset config y factory/revised). P-01/P-02/P-03 por reverificar en el QA de dispositivo |
| PWA técnico | Transfers | 🟢 Completo | Sesión 2026-07-24: screen de transfer incoming (accept/reject) + fix de ruteo de notificaciones (`transfer_request` → `/transfers/incoming`) |

Leyenda: ⬜ no iniciado · 🟡 en curso / bloqueado · 🟢 completo

---

## Current plan

- **Done:** P5-1, W-LF + PP-01, Photos, W1a, W1b, W1c, W4/W4.1, D1–D6, OCR intake, W2, W3, pilot audit fixes (CC-17, CC-18, CC-20, S1200).
- **Next (pilot order, `MASTER-FUNCTION-INDEX.md` §17):** hosting (PP-02) → Company Google Form (PP-03) → catalog review (prices, route-sheet models, missing charges) → device QA → simulated workday → pilot (Kristo, real jobs, in parallel with the legacy app) → second round (see Backlog). Watch: CC-09/CC-11/CC-19.
- **Pilot mode (decided 2026-11-29):** only field failures are fixed; the second-round list is not started. Exit: **5 consecutive field days with no new severe failure**. Each field day is recorded under Field test findings, with its new failures or "no new failures" (`MASTER-FUNCTION-INDEX.md` §16).
- **Failure severity (2026-12-10):** only a **severe** failure restarts the count: it blocks field work; loses or corrupts data; gives wrong billing or payout; sends wrong data to the Company (e.g. GPS); or fails silently. A **minor** issue (visual, a workaround exists, no data or money impact) is logged and fixed without restarting the count. Days recorded before this rule keep their counts.
- **Offline rule (2026-12-10):** FieldOps field work must work offline. Features whose purpose is communicating (day share, Company form, server downloads) may require a connection and must say so clearly.
- **Rule:** before each phase, the planner reviews the owning spec; outdated specs are corrected or discarded before building.
- **Open decision (W2, 2026-11-19):** Leaks options keep their own catalog prices (Wall $50, eCoil/Cunit $20) until Kristo decides.

---

## Hallazgos — Cross-cutting / Global

| ID | Descripción | Prioridad | Estado | Chat dedicado |
|---|---|---|---|---|
| CC-01 | `tokens.css` 404 en Dispatch (dev server root) | Alta | 🟢 Resuelto | Contraste visual crítico en panel de revisión PDF |
| CC-02 | Login en Dispatch falla, código `DISP0002` — causa raíz real: dos pools de conexión (`tests/helpers/db.js` y `src/db/pool.js`) leían variables de entorno distintas, limpiando bases de datos distintas. No fue causado por el build de Lobby. **Resuelto (2026-07-09):** ambos pools unificados, `.env.test` + `jest.setup.js` cargan `TEST_DATABASE_URL` antes de inicializar pools, DB de test separada (`fieldops_test`) confirmada aislada — 321/321 tests verdes, no toca dev. Invite code nuevo: `3ZRK-1BAV`, válido 30 días. Artefacto residual sin importancia: técnico "Tech-technician" en dev DB de las corridas rotas anteriores — limpieza opcional, no bloquea nada. | Crítica | 🟢 Resuelto | Chat de Dirección (2026-07-09) | — |
| CC-03 | Bug secundario, menor: `auth.js:68` regresa HTTP 401 para invite code inválido/faltante, y el frontend interpreta todo 401 como expiración de sesión → muestra "Connection error" en vez del mensaje correcto. Pre-existente, no bloqueante, solo confunde el diagnóstico. | Baja | Abierto — diferible | Chat de Dirección (2026-07-09) | — **Superado (2026-11-15):** los invite codes fueron reemplazados por usuario/contraseña. |
| CC-04 | PWA deslogueó sesión — confirmado: los tests rotos (antes del fix de aislamiento) borraron `device_tokens` junto con 22 tablas más. "Tech-technician" era un artefacto sembrado por una corrida rota, no una cuenta real. **Resuelto:** el fix de aislamiento de DB ya cierra la fuga por completo — sin leak restante, confirmado. Nada que reparar. | Alta | 🟢 Resuelto — sin acción necesaria | Chat de Dirección (2026-07-11) | — |
| CC-05 | Mismatch de invite code — **causa raíz real (revisada 2026-07-11):** el formato de 8 caracteres con guión (`XXXX-XXXX`) fue la decisión original y deliberada del build de F0 (Auth Shell, 2026-07-05) — confirmado en el código original de `Auth.jsx`. El generador del backend (`generateCode()`, 6 caracteres sin guión) fue el que se desvió del diseño original, no al revés — la primera conclusión de CC (citando un "plan doc" sin identificar) fue incorrecta. **Resuelto y confirmado E2E (2026-07-11):** `Auth.jsx` revertido a 8 caracteres con guión; `generateCode()` corregido para generar ese mismo formato; PWA no se tocó (nunca estuvo mal) — código generado desde Dispatch, usado exitosamente en PWA, confirmado por el usuario en dispositivo real. | Alta | 🟢 Resuelto | Chat de Dirección (2026-07-11) | — **Superado (2026-11-15):** los invite codes fueron reemplazados por usuario/contraseña. |

| CC-06 | Corrección de documentación (2026-07-11): `API_CONTRACT.md` nunca especificaba el formato del invite code — causa raíz de que backend y frontend divergieran sin que nadie lo notara. Agregadas 2 líneas después de `generate-invite` fijando el formato canónico (8 caracteres, `XXXX-XXXX`). Además, se identificó la fuente del dato incorrecto que citó CC ("plan doc line 334"): `docs/superpowers/plans/2026-06-19-phase1-auth-technicians-notifications-sync.md`, líneas 323 y 334, decían 6 caracteres — corregidas a 8. Documento conservado (no superado, solo tenía ese detalle mal). | — | 🟢 Resuelto | Chat de Dirección (2026-07-11) | — **Superado (2026-11-15):** los invite codes fueron reemplazados por usuario/contraseña. |
| CC-07 | Test flaky (2026-11-17): `tests/autoClose.test.js` › "a backfilled old week gets closed…" fallaba de lunes a miércoles. El test asumía que la semana anterior ya estaba vencida, pero la regla cierra solo semanas que terminaron hace más de 3 días (`week_end < CURRENT_DATE − 3`). **Resuelto:** solo el test cambia — fija "hoy" en un jueves (`2026-11-19`) reescribiendo `CURRENT_DATE` en las consultas del servicio; la regla de auto-cierre no se tocó. | Media | 🟢 Resuelto | — | — |
| CC-08 | Pre-existing (found 2026-11-17, W-LF): a technician price override changes the visit total but not the line price stored and printed in the Report (`visit_items.price` keeps the catalog price). Kept as is in W-LF; the shared pricing module reproduces it. **Resolved 2026-11-17:** Kristo decided the line shows the price used for the total (the override when one exists); the server prices each Report line with the shared pricing module. | Media | 🟢 Resuelto | — | — |
| CC-09 | Flaky test (2026-11-17, W4.1): one run of `npm test -- tests/report tests/completion` reported "1 failed, 193 passed"; the rerun of the same command and `tests/completion.test.js` alone passed. The failing test's name and error were not captured (the output was filtered to the counts). Not reproduced since (754/754 several times). Next occurrence: keep the full log. | Baja | Abierto — vigilar | — | — |
| CC-11 | Flaky test (2026-11-17, D2 full run): `tests/chat.test.js` › "GET /api/chat/broadcast/:messageId/read-receipts › returns who has read the broadcast" — `expect(res.status).toBe(200)`, received **400** (the route's only 400 is "Message is not a broadcast", although the test inserts a `broadcast` row). The suite passed 3/3 when rerun alone; D2 changed no server code. Possibly the same family as CC-09. **Investigation 2026-11-18 (time-boxed):** not reproduced in 3 full runs (760/760 each) or 3 isolated chat runs. Ruled out: background jobs (startup jobs run only under `require.main`), work that outlives a request (none in `src/`), leaked transactions and connection pressure (≤14 connections, none idle in a transaction during a full run), route shadowing by routers mounted on `/api`, and the port collision already fixed in `jest.setup.js`. Open hypothesis: a second Jest process writing to the same test DB (a stopped run whose child kept going); not verifiable after the fact. Guard built 2026-11-18 (`tests/global/setup.js`): a session advisory lock on the test DB; a second concurrent Jest run now fails fast with "Another test run is using the test database". | Baja | Abierto — vigilar | — | — |
| CC-12 | Dispatch bug (found 2026-11-17, D2): `POST` PDF upload (`src/routes/dispatch.js`) starts with `DELETE FROM pdf_batches WHERE status = 'released'`, but visits still reference released batches (`visits_batch_id_fkey`), so the upload fails with 500 and Intake shows "Extraction failed" as soon as one released batch has visits (the dev data has 27). Not fixed in D2 (behavior). **Resolved 2026-11-18:** the cleanup deletes only released batches no visit references; referenced batches are kept. | Alta | 🟢 Resuelto | — | — |
| CC-13 | PDF Intake (2026-11-18): Review Extraction showed invented calls ("123 MAPLE ST", "ORD-001"…). Cause: `src/services/ai.js` was a placeholder stub (commit `3f7ffc5`) that returned two hard-coded calls for any PDF; the real route PDFs have no text layer. Also found: Confirm dropped the reviewed systems/models, company notes and contact (and manual entry dropped the contact). **Resolved 2026-11-18:** stub removed; offline OCR + CP3000 parser; confirm and manual entry store systems, company notes and contact. | Alta | 🟢 Resuelto | — | — |
| CC-14 | Dependencies (2026-11-18, `npm audit --omit=dev`): 5 known vulnerabilities in the existing Express/multer chain (body-parser, multer, proxy-addr, qs, ip-address; 1 critical, 3 high, 1 moderate). None from the OCR packages. Review before the pilot. **Resolved 2026-11-18 (production):** express 4.22.3, multer 2.5.0 and `npm audit fix` (body-parser 1.20.9, proxy-addr 2.0.8, qs 6.16.2, ip-address 10.7.6); `npm audit --omit=dev` reports 0. Still open (dev tooling only, never shipped): vite 5 and its esbuild need a major upgrade (vite 8); brace-expansion, browserslist, js-yaml, nanoid, postcss, source-map-js have non-breaking fixes. | Alta | 🟢 Resuelto (prod) | — | — |
| CC-15 | Reports rejected with "the office's copy differs in: Weigh-In" (Kristo, 2026-11-18). Causes (reproduced): (1) the Report's Weigh-In was read back from every row stored for the address, so a draft downloaded before another Report at the same address changed those rows never matched; (2) the server kept old factory charge / approx adjust / SC deviation when the phone sent none. "Correct report" could not fix either. **Resolved 2026-11-18:** Weigh-In never rejects; stored as the phone sent it; earlier values kept as `weighInDiscrepancies` and shown in Dispatch. | Alta | 🟢 Resuelto | — | — |
| CC-16 | Corrections Finder → Open Correction failed for a report that already had an open correction (2026-11-19, found in D6 screenshots): the Finder always created a new correction and the server refuses a second open one per visit. **Resolved 2026-11-19:** the Finder and the direct-open path share one open-or-create step (`frontend/dispatch/src/lib/corrections.mjs`) that reuses the open correction; `tests/correction-open-reuse.test.js`. | `shared/CORRECTIONS.md` |
| CC-17 | Pilot audit (2026-11-19): SCALE/FAN photos downloaded from PWA Reports had no GPS — for 7 days after upload the ZIP used the phone's canvas-compressed copy (no EXIF) instead of the server copy (GPS embedded). **Resolved 2026-11-19:** SCALE/FAN always come from the server copy; offline → "needs connection", before upload → "still uploading". | Alta | 🟢 Resuelto | `shared/PHOTOS-GPS-INTEGRATIONS.md` |
| CC-18 | Pilot audit (2026-11-19): a global per-IP cap (100 requests / 15 min) applied to every `/api` route except `/api/sync`; Dispatch Lobby polls every 10 s (90 / 15 min), so Dispatch — and a phone on the same IP — would soon get 429. **Resolved 2026-11-19:** only sign-in is rate limited (10 / 15 min); authenticated routes have no per-IP cap; Lobby polling unchanged. | Alta | 🟢 Resuelto | `shared/API_CONTRACT.md` |
| CC-19 | Flaky full-suite failures (2026-11-19, W3): run 1 `completion.test.js` › "returns 403 if technician is not the assignee" — expected 403, received **200**; run 2 `dispatch.test.js` › parse-pdf CC-12, confirm comparisonRequired, release-to-lobby mismatch — 400 ("pdf file is required": the multipart file did not arrive) then cascading 404s. Each passes alone and in its file; 3 runs in run 1's exact file order passed (178/178). **Not an authorization race:** the only path to 200 needs the request's session to resolve to the visit's assignee inside the locked transaction (`completion.js` ownership check), and the test has no concurrent writer. Same family as CC-09/CC-11; root cause undetermined. Next occurrence: capture the response body. | Media | Abierto — vigilar | — |
| CC-20 | Pilot audit (2026-11-19): `src/db/schema.sql` created `auth_sessions` and `visit_system_changes` without DROPs, so `db:setup` failed on an existing (empty) database. **Resolved 2026-11-19:** DROPs added; setup verified twice on the same throwaway DB. | Media | 🟢 Resuelto | `architecture/FIRST-LAUNCH-RUNBOOK.md` |
| CC-10 | PWA (2026-11-17, W4.1): after a rejected Report is corrected and resent, the superseded `correction_required` submission record stays in IndexedDB. Reports hides it (the visit is delivered), so it is invisible, but it is never cleaned up. | Baja | Abierto | — | — |

---

## Hallazgos — Dispatch

| ID | Sección | Descripción | Tipo | Prioridad | Estado | Chat de origen | Chat dedicado |
|---|---|---|---|---|---|---|---|
| D-01 | History | Botón "Open" no funcional | bug | **Alta** | 🟡 Probablemente resuelto (sesión 2026-07-24) — confirmar | QA walkthrough | — |
| D-02 | Home | Falta indicador de usuario logueado (sesión global, detectado en flujo de Chat) | missing | Media | Abierto | QA walkthrough | — |
| D-03 | Chat | Mensajes aparecen idénticos entre distintos threads de usuario (scoping). **Resuelto (commit `84c54c4`).** Nota importante (2026-07-11): la verificación manual de PWA → Dispatcher pasó, pero por un mecanismo de recarga (cambiar de hilo dispara fetch nuevo), no por sync en tiempo real — Dispatch no tiene sync pasivo, solo fetch on-open. No es necesariamente un bug, pero es una decisión de diseño pendiente (ver CC-07). | bug | Alta | 🟢 Resuelto | Commit sin reportar (fuera de protocolo) | — |
| D-06 | Chat | Envío de mensaje falla silenciosamente en hilo "Christian/owner". **Causa raíz encontrada y fix aplicado (2026-07-11):** mismatch de campo `newMessages`/`chatMessages` en `onSyncUpdate` (PWA). Verificado a nivel API por CC (send + sync + filtro, los 3 pasos confirman que el mensaje llega). **Pendiente confirmar en navegador real con prueba controlada** (dejar hilo abierto, sin tocar, cronometrar ~20-25s) — intento anterior no fue concluyente (usuario no cronometró el momento exacto). | bug | Alta | 🟡 Fix aplicado, esperando confirmación controlada | Chat de Dirección (2026-07-11) | — |
| D-08 | Chat | Bug secundario confirmado visualmente (captura PWA, 2026-07-11): mensajes que llegan vía sync (no vía carga inicial de hilo) se renderizan sin hora visible y siempre con estilo "recibido" (aunque sean mensajes propios), porque el backend entrega `snake_case` (`sender_id`, `created_at`) en sync pero el frontend espera `camelCase` (`sentByMe`, `createdAt`) como en la carga inicial. No afecta la entrega del mensaje, solo su presentación. | UX / cosmético | Media | Abierto | Chat de Dirección (2026-07-11) | — |
| D-04 | Home | Alerta de bajo refrigerante depende de cálculo que no existe (agregado por sistema/dirección + evento de reemplazo de tanque) | missing / spec pendiente | Media | Backlog — anotado, no bloquea (ship como placeholder) | Protocolo de triage | Pendiente `REFRIGERANT-ALERT-SPEC.md` |
| D-05 | History | ~~Status inválido/truncado~~ Diagnosticado por CC (2026-07-09): `temporarily` es un status legítimo e intencional (reparación temporal, definido en schema). Dato limpio, cero riesgo para Lobby. Solo falta mapa de label en `History.jsx:149` (muestra el valor crudo sin formatear) | UX / cosmético | Baja | Abierto — trivial, diferible, sin urgencia | QA walkthrough | — |
| D-09 | Catalog / Call Intake | **Bug — Dispatch (`Catalog → Equipment` → New Service / Call Intake):** New or modified equipment saved in `Catalog → Equipment` persists to the database, but does not appear immediately when registering a new service. Expected behavior: all Catalog additions/modifications must be available immediately without requiring a manual reload. **2026-12-29 — Fixed:** `unit_type` dropdown in `CatalogEditor.jsx`, normalization in `catalog.js` and `CallIntake.jsx`, plus window focus refetch (commit `efd7bef`). | bug | Alta | 🟢 Resuelto | Chat de Dirección (2026-12-29) | — |
---

## Hallazgos — PWA técnico

| ID | Sección | Descripción | Tipo | Prioridad | Estado | Chat de origen | Chat dedicado |
|---|---|---|---|---|---|---|---|
| P-01 | Varias secciones | Labels de botones muestran "undefined" | bug | Alta | Abierto | QA walkthrough | — |
| P-02 | Varias secciones | Comportamiento show/hide errático | bug | Media | Abierto | QA walkthrough | — |
| P-03 | Varias secciones | Botones "Siguiente" redundantes | UX | Media | Abierto | QA walkthrough | — |
| P-04 | Photos | No UI to view or discard photos the server rejected: they stay on the phone and are retried forever. Logged by Kristo (2026-11-17), no code yet. | UX | Media | Abierto | Photos phase | — |

---

## WIP test findings (2026-11-15) — Workspace pass

Recorded from manual testing of `wip/auth-reports-offline-2026-11`. Not implemented; scheduled for a separate Workspace pass after Guided Phase 4. Owning specs carry a matching "Pending changes" note.

| ID | Area | Finding | Owning spec |
|---|---|---|---|
| WS-01 | Service | AC, Heat, Temporarily and Finish combine freely. Prestart is exclusive and cannot combine with anything. **Resolved in W1a (2026-11-17).** | `workspace/SERVICE-TSTAT-SPEC.md` |
| WS-02 | Service | AC and Heat reveal hidden options: Finish, Temporarily, and the per-system override when the visit has multiple systems. **Resolved in W1a (2026-11-17).** | `workspace/SERVICE-TSTAT-SPEC.md`, `workspace/SERVICE-MULTISYSTEM-SPEC.md` |
| WS-03 | Tstat | Implementation opens a quantity modal; the closed spec requires a single-line control with no modal. New direction: quantity hidden until a tstat is selected, then shown directly below the list with quick picks 1–4 plus open entry for higher counts. **Resolved in W1a (2026-11-17).** | `workspace/SERVICE-TSTAT-SPEC.md` |
| WS-04 | Accessories | Label change only: "Ecoil Wire" is renamed "EEV Wire" (catalog, specs, report text, tests). It stays in the UT3000 accessory group (UT3000 · DAPC · EEV Wire · eBypass); update the Guided UT3000-group reference too. Unrelated to the Fix items in WS-05/WS-06. **Resolved in W2 (2026-11-19).** | `workspace/ACC-SPEC.md` |
| WS-05 | Fix | Fixed Leaks: hidden sub-options eCoil · Cunit · Wall, revealed on tap. Exact casing "eCoil", consistent with the checklist "P-drain [eCoil]" (catalog and spec currently say "Leaks Ecoil"). **Resolved in W2 (2026-11-19).** | `workspace/FIX-SPEC.md` |
| WS-06 | Fix | Extended Wire: tile label becomes "Ext. Wire". Hidden sub-options Furnace · Cunit, revealed on tap. One location is required: it cannot be charged without a location. The location-less `Extended Wire` catalog item is retired from selection. **Resolved in W2 (2026-11-19).** | `workspace/FIX-SPEC.md` |
| WS-07 | Accessories | LP Kit sub-options confirmed: Lennox 1Stg · Lennox 2Stg · Goodman (no change). **Resolved in W2 (2026-11-19).** | `workspace/ACC-SPEC.md` |
| WS-08 | Weigh-In | Bug against spec: Subcooling is not calculated. Spec: computed field = Condenser Sat − Liquid Temp. **Resolved in W3 (2026-11-19):** computed, read-only. | `workspace/WEIGHIN-SPEC.md` |
| WS-09 | Weigh-In | Lineset dropdown is too long to use. Propose numeric entry (keypad or stepper) in the Workspace pass. **Resolved in W3 (2026-11-19):** Lineset ft is a numeric field; the config dropdown is replaced by Manufacturer + Factory length. | `workspace/WEIGHIN-SPEC.md` |
| WS-10 | Report | Before submitting, a review screen summarizing services, tstat, accessories, fixes with amounts and total, weigh-in, notes and checklist, with explicit confirmation. (Current modal shows only service, item count, total and photos.) **Resolved in W4 (2026-11-17).** | `workspace/CHECKLIST-NOTES-SPEC.md` |
| WS-11 | Fix / Accessories | Sub-options of Fixed Leaks, Extended Wire and LP Kit are always visible. They must stay hidden until the parent tile is selected. LP Kit: bug against spec (`ACC-SPEC.md` already requires hidden sub-options). Fixed Leaks and Extended Wire: new direction (`FIX-SPEC.md` describes flat tiles). **Resolved in W2 (2026-11-19).** | `workspace/FIX-SPEC.md`, `workspace/ACC-SPEC.md` |
| WS-12 | Report | Report rejection messages must say what differs and what to do. No generic "Correction required". **Resolved in W4 (2026-11-17).** | `architecture/REPORT-SNAPSHOT-CONTRACT.md` |

Verified OK in the same session: Lobby claim flow, GPS permission prompt on the first service, amount calculations.

Blocker found in the same session and fixed on the WIP branch (`272e27e`): a thermostat chosen in the Workspace was sent with `techSupplied=false` while the catalog says `true`, and the strict Report comparison rejected the first submission with "Correction required".

## History findings (2026-11-15) — later History pass

Recorded from WIP testing. Not a bug in the reported case: the completed visit was visible after re-entering History. Not implemented; History is CLOSED and these wait for a dedicated History pass.

| ID | Finding | Owning spec |
|---|---|---|
| HI-01 | The list includes `in_progress` visits, and they sort first (null completion date). Spec: finished visits only. | `dispatch/HISTORY-PROPERTIES-SPEC.md` |
| HI-02 | The list loads every visit. Spec: the most recent 30, then "Load 30 more". | `dispatch/HISTORY-PROPERTIES-SPEC.md` |
| HI-03 | The list has a Total column. Spec: no Total column. Kristo decides in that pass whether to keep it. | `dispatch/HISTORY-PROPERTIES-SPEC.md` |
| HI-04 | The list does not refresh while open; it loads only when the screen mounts. It should refresh at least on screen focus or re-entry. | `dispatch/HISTORY-PROPERTIES-SPEC.md` |

## UI findings (2026-11-15) — later UI pass

Recorded during Phase 4.1 (style homologation). Not implemented.

| ID | Finding | Area |
|---|---|---|
| UI-01 | The Settings Dark/Light theme selector is hidden: FieldOps has a single theme (Porcelain). Reinstate it only if a dark theme is built. | PWA Settings |
| UI-02 | Settings, Chat and Transfers inherit the uppercase mono header title from the Home screens. Each screen injects its own global `.screen-header` / `.screen-title` rules, and the last one injected wins. | PWA shared header classes |
| UI-03 | Settings section cards run edge to edge, with no side margin. | PWA Settings |

## Pre-production requirements

Must be implemented after the WIP merge and before launch.

| ID | Requirement | Reference |
|---|---|---|
| PP-01 | **Implemented 2026-11-17 (W-LF): Report view flag.** Report price snapshot, non-blocking. Each Report stores the prices it was built with; later price changes never alter past Reports. If submitted catalog-derived values (price, tech_supplied) differ from the server catalog, the server accepts the Report, stores both values and flags the discrepancy — never "Correction required" for this reason. Dispatch shows the discrepancy on the Report view and in the Ledger week review (owner-configurable threshold). Dispatch edits a technician's Report only with prior agreement and notice, via the existing corrections channel. Automatic catalog/shell versioning (Guided Phase 4) stays as a secondary safeguard. Authorized to change the CLOSED Reports and Ledger sections for PP-01 only; update `REPORT-SNAPSHOT-CONTRACT.md` as part of the work. | `MASTER-FUNCTION-INDEX.md` R-09 |
| PP-01b | Ledger weekly review of PP-01 price discrepancies, with an owner-configurable threshold. Deferred by Kristo (2026-11-17); the Report view flag is implemented. | `MASTER-FUNCTION-INDEX.md` R-09 |
| PP-02 | **Installed 2026-11-23** on Kristo's Mac (macOS 12; last Monterey-compatible Tailscale and Drive, see runbook §5); HTTPS health check, manual backup to Google Drive and test restore passed. Pilot hosting (decided 2026-11-19): server on Kristo's PC, private access via Tailscale (no public exposure), HTTPS for the phone, both apps served, nightly backup of the database + photos to a cloud-synced folder, one restore test. | `architecture/FIRST-LAUNCH-RUNBOOK.md` §5, `MASTER-FUNCTION-INDEX.md` §16 |
| PP-03 | **Implemented 2026-11-20 (automated verification; device QA pending).** Company Google Form link per system, in FieldOps Reports on delivered cards (Company form → System N, new tab). Field map and rules (Kristo): `shared/PHOTOS-GPS-INTEGRATIONS.md`. Since FT-05 (2026-11-23) the link always opens, prefilling what exists; the earlier gate (all 11 required numbers) is removed. The "edited after capture" rule is deferred to the second round. | `MASTER-FUNCTION-INDEX.md` §10 |
| PP-04 | **Fixed 2026-11-29 (promoted from pre-production after Day 3): one session per app** (`dispatch_session` / `fieldops_session`, `X-FieldOps-App`; `architecture/AUTHENTICATION-ARCHITECTURE.md`). Device QA pending. Found 2026-11-23, pilot: Dispatch and FieldOps share one session in the same browser: both are served from one origin, the server sets one session cookie (`Path=/api`) and both apps keep the signed-in user under the same `localStorage` key (`technician`). Signing in to one app signs the other in or out as that user. Fix: a separate session per app. | `src/routes/auth.js` (`sessionCookie`), `frontend/dispatch/src/lib/auth.jsx`, `frontend/pwa/src/screens/auth.js` |

## Field test findings — Day 1 (2026-11-23)

First real jobs on the pilot: 3 visits (2 Prestart, 1 AC & Heat + Temporarily), 1 Weigh-In row, no photos taken.

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| FT-01 | Intake PDF review: the systems block sat above the fields and only the fields scrolled, so with several systems or flags the fields shrank to a sliver or vanished (calls confirmed unseen). | High | 🟢 Fixed 2026-11-23 (`4e50f2b`): one scroll area; systems below the call fields, before Thermostat/Accessories. Device check pending. | `dispatch/LOBBY-CALL-INTAKE-SPEC.md` (Review order) |
| FT-02 | A submitted Temporarily visit stayed in My Calls as an empty card: the server active list and the PWA active sets treated `temporarily` (a terminal status) as active. | High | 🟢 Fixed 2026-11-23 (`df6fd1d`). | `shared/DATA_MODEL.md` (terminal states) |
| FT-03 | My Calls card: tapping does not show the specified details (only the header expands; work type, item chips and per-system briefing missing; details need a connection). Same gap as audit A15. Root cause: the card read snake_case fields (`indoor_model`, `order_number`) while the API sends camelCase, only the header was tappable, and the details needed the server. **Fixed 2026-11-23:** whole card taps; built from the Local Visit Draft offline, refreshed online; fields without a data source listed in MY-CALLS-SPEC. | Medium | 🟢 Fixed, device QA pending | `fieldops/MY-CALLS-SPEC.md` (Expanded card) |
| FT-04 | Photos: offer Take photo and Choose from gallery (today camera only). | Medium | ⏸ Day 2 photo test passed (camera, GPS OK); the gallery option awaits a decision | `shared/PHOTOS-GPS-INTEGRATIONS.md` |
| FT-05 | Company form unusable in the field: the link stayed disabled until all 11 required numbers existed (Prestart visits have none). | High | 🟢 Pilot part fixed 2026-11-23 (`4c68b4d`): always opens, prefilling what exists. Deferred to the second round: "Was the form sent?" prompt, sent flag + date (never locks), usage record, Dispatch entry point. | `shared/PHOTOS-GPS-INTEGRATIONS.md`, `fieldops/REPORTS-SPEC.md` |
| FT-06 | Reports: Download and Company form looked pressed (inset well style) and kept a focus ring after a tap. | Low | 🟢 Fixed 2026-11-23 (`8d70ac7`): raised neutral style; focus ring only for keyboard focus. Device check pending. | `fieldops/DESIGN-SYSTEM.md` |
| FT-07 | Missing accessory EEV Wire ($10). Added on the pilot by Kristo through the Dispatch Catalog editor (editor test passed): accessory, $10, tech supplied no, per system yes. **Root cause (2026-11-23):** EEV Wire already exists as `Ecoil Wire` (label "EEV Wire"), a UT3000 companion; companions are hidden until their board is on and never listed in the +Add sheet, even by search, so it cannot be added without UT3000. The pilot now has both rows. Seed line not added (it would duplicate the item). **Fixed 2026-11-25 (Kristo's decision):** renamed "EEV Wire" everywhere (migration 036 removes the unused duplicate and moves every reference; report text unchanged); EEV Wire, only, can also be added on its own from +Add. | Low | 🟢 Fixed, device QA pending | `workspace/ACC-SPEC.md`, `frontend/pwa/src/lib/acc-fix.mjs` (`sheetTiles`) |

Also from Day 1: Weigh-In typed readings keep at most one decimal (`5e41e5b`, `fieldops/workspace/WEIGHIN-SPEC.md`).

## Field test findings — Day 2 (2026-11-24)

Pilot jobs: 2 completed, 1 cancelled, all Reports accepted by the server at once.

**Passed:** photos with GPS (SCALE and FAN carry location); Company form opens and prefills (FT-05); multi-system accessories.

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| D2-01 | Completed calls stayed in My Calls after Generate Report. Pilot data: the Reports reached the server at once (accepted, status completed), so the card came from the phone: the local recovery step merged into the previous list and never removed a card, and a server answer arriving before the local read was merged with the previous local state. | High | 🟢 Fixed 2026-11-25: the list is rebuilt from its sources; a call with a queued Report leaves at once. Device QA pending | `fieldops/MY-CALLS-SPEC.md` |
| D2-02 | An open My Calls card collapsed by itself after 10–15 s: every 20 s sync poll re-rendered the list even with no change. | Medium | 🟢 Fixed 2026-11-25: a poll without visit changes leaves the screen; refreshes keep open cards and the scroll. Device QA pending | `fieldops/MY-CALLS-SPEC.md` |
| D2-03 | Collapsed card: the line under the address read "— · —" (it read field names the server never sends); the sort compared nothing. Kristo: no work type on the collapsed card. | Medium | 🟢 Fixed 2026-11-25: Subdivision · Builder; sort by scheduled time. Device QA pending | `fieldops/MY-CALLS-SPEC.md` (Collapsed card) |
| D2-04 | Load Sheet Summary ignored quantities changed in FieldOps (it counted only items loaded by expanding a card). | Low | 🟢 Fixed 2026-11-25: reads each call's Local Visit Draft. Device QA pending | `fieldops/MY-CALLS-SPEC.md` (Load Sheet Summary) |

## Field test findings — Day 3 (2026-11-25)

Pilot jobs: 3 completed. **Passed:** PDF → Lobby → claim → Report → History.

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| D3-01 | Two `pending_review` calls in History (5531 Dovish Brook, 6806 Sleepy Orange) with no date, technician or total. Trace: a PDF review left half-done (2 of 3 confirmed) when signing in to FieldOps on the same browser signed Dispatch out (PP-04); the PDF was uploaded again and released. Not from FieldOps: Start only updates, and no row was written after 2026-11-25 19:20 UTC. | High | 🟢 Fixed 2026-11-29: per-app sessions (PP-04); Unfinished review banner to Resume or Discard; History lists released calls only. Pilot rows: cleanup pending Kristo's approval | `dispatch/LOBBY-CALL-INTAKE-SPEC.md`, `dispatch/HISTORY-PROPERTIES-SPEC.md` |
| D3-02 | Mac browser FieldOps listed old calls and Start did nothing: drafts of calls reported from the phone never left that browser's list, and a refused Start was silent. | Medium | 🟢 Fixed 2026-11-29: while the server answers, its list wins; a refused Start says why and refreshes. The server already rejected Start and Workspace writes on finished visits (tests added). | `fieldops/MY-CALLS-SPEC.md` |
| D3-03 | Dispatch Intake: thermostat quantity could not be set (manual reset to 1 on each keystroke; PDF review had no input). | Medium | 🟢 Fixed 2026-11-25 | `dispatch/LOBBY-CALL-INTAKE-SPEC.md` |
| D3-04 | EEV Wire missing from +Add on the phone: the app kept the catalog and app files loaded at start until fully reopened. | Medium | 🟢 Fixed 2026-11-25: catalog and update check on resume. Device QA pending | `OFFLINE-FIRST-CONTRACT.md` |
| D3-05 | Full test suite failed intermittently (a different test each run). Root cause: supertest's server listened on every interface while requests went to 127.0.0.1:<port>, which another local process could own. | Medium | 🟢 Fixed 2026-11-29 (test isolation) | `jest.setup.js` |

## Field test findings — Day 4 (2026-12-01)

**No new failures** (Kristo's field report). **Pilot count: 1 of 5.** D4-01 was reported as a failure and reclassified the same day as data entry.

**Passed:** totals, photo upload with GPS, Company form, PDF and manual Intake, assignment, History and Corrections.

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| D4-01 | Reported: the Manual Intake typeahead filled "STILL CREEK..." for a follow-up call at 5518 Dovish Brook Ln. **Reclassified 2026-12-01 (Kristo): not a field failure.** The route sheet prints the name truncated; the 2026-11-24 review confirmed it as shown (flagged "truncated in the source"). Kristo corrected the address through Dispatch Corrections. **Found by investigation (latent defects, not field failures):** (1) PDF Confirm and manual Intake ignored the confirmed subdivision, builder, city, state and ZIP when the address already existed (exact match), so a later review could never correct an address; (2) the manual comparison modal did not send subdivision and builder, so "Use PDF version" cleared them and "Create new address" created the address without them. Systems prefill on a follow-up call: second-round item 1. Truncation confirm prompt: second-round item 2. | Medium (latent) | ⚪ Not a field failure. Latent defects 🟢 fixed 2026-12-01 (`610af73`): confirmed non-empty values update an existing address (blanks never clear; "Use existing" untouched); the modal sends subdivision and builder | `dispatch/F5-SPEC.md` (Address Matching), `dispatch/LOBBY-CALL-INTAKE-SPEC.md` (Matching de dirección) |

## Field test findings — Day 5 (2026-12-02)

**New field failure: the count restarts. Pilot count: 0 of 5.**

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| D5-01 | Airplane mode with Tailscale on: Start stayed on "Starting…" and Generate Report on "Saving report…". **Root cause:** no request had a time limit, and both buttons waited for the server; a connection that looks up but never answers held them. Reproduced in Chrome with a proxy that accepts and never answers (`navigator.onLine` true): both hung over 30 s; true browser offline worked. That Tailscale keeps the phone looking online in airplane mode is the likely trigger, not verified on the phone. **Also found:** pending work was resent only on the browser's "online" event or app start (photos also by a timer only if some were waiting at start); the service worker kept dead requests open, so nothing loaded after reconnect; My Calls offered Start again after an offline Start. **Pilot data:** every call assigned that day is closed with its Report accepted, and all photos listed in those Reports are stored; 8918 Colonnade's two photos arrived 45 min after its Report. Anything held only on the phone cannot be seen from the server. | High | ✅ Closed 2026-12-03. Fixed 2026-12-02 (`682e118`: time limits, local fallback, retry after a successful sync). Device QA passed 2026-12-03 (Kristo's phone): airplane mode before opening the call, Report generated offline, sent on its own on reconnect, correct in Dispatch | `OFFLINE-FIRST-CONTRACT.md` (No answer counts as offline), `tests/no-answer.test.js` |

## Field test findings — Day 6 (2026-12-03)

**No new failures** (Kristo's field report). **Pilot count: 1 of 5.**

**Passed:** D5-01 phone retest (see Day 5).

**Migrations:** 038 and 039 are reserved for Guided (`feat/guided-ut3000`); new migrations on `main` start at 040 (`FIRST-LAUNCH-RUNBOOK.md` §1).

**Catalog data gap (Kristo adds through Dispatch Catalog when ready):** 11 Trane outdoor models are not in the catalog: 4TTR5042, 4TTR5048, 4TTR5060, 4TTR6024, 5TTR6018, 5TTR6024, 5TTR6030, 5TTR6036, 5TTR6042, 5TTR6048, 5TTR6060.

## Field test findings — Day 7 (2026-12-04)

**No new failures** (Kristo's field report). **Pilot count: 2 of 5.**

## Field test findings — Day 8 (2026-12-05)

**No new failures** (Kristo's field report). **Pilot count: 3 of 5.** R-SH-01 and R-SH-02 are design changes, not failures.

**Passed:** R-SH-02 Report day share on the phone.

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| R-SH-01 | Reports gave no way to get the Report's text line (the server already generates it). Kristo runs the legacy app in parallel and pastes its line. **Compared** 4910 Little Metalmark (Dec 3) with the legacy line: same order, prices, total and punctuation; differs in the street suffix ("DRIVE" vs "DR"), the checklist finding "Disconnect box missing" (FieldOps only) and the case of the Other Fix text ("Missing" vs "missing"). **Decided (planner, 2026-12-05):** street and Other Fix text unchanged; checklist findings stay, separated by ", " like notes (" | " was the legacy CSV's; fixed `a29ac22`). The per-card Share (`dcc89ce`) is superseded by R-SH-02. | Medium | ✅ Closed 2026-12-05 (superseded by R-SH-02) | `shared/REPORT-TEXT.md` (Full sentence format) |
| R-SH-02 | Design change (Kristo shares the whole day, not single Reports). Reports grouped by day (generation date, company time zone); each day header has the date, the count and one share icon. Day share: every Sent line of the day, one per line in generation order, cancelled calls included, then "Day total $X" (one request). Pending and correction-required Reports are not included and counted in the header. Per-card Share removed. | Medium | ✅ Closed 2026-12-05. Implemented `38cff12`; device QA passed 2026-12-05 | `fieldops/REPORTS-SPEC.md` (Days, Day share), `shared/REPORT-TEXT.md` (Day text) |

## Field test findings — Day 9 (2026-12-07)

**New field failure: the count restarts. Pilot count: 0 of 5.** No field activity on 2026-12-06.

**Branch rule (planner, 2026-12-07):** during the pilot, `main` carries field-failure fixes only, because it is what the pilot deploys. Quick Charge Calc v3 (Weigh-In session) had landed on `main` on 2026-12-06; it was taken off `main` before this deploy and waits on `feat/calc-v3` for pilot exit and phone QA. The Weigh-In session works in its own worktree and branch (`~/Documents/fieldops-calc`, DB `fieldops_calc`), like Guided. Migration 040 belongs to `feat/calc-v3`; `main` continues at 041 (`FIRST-LAUNCH-RUNBOOK.md` §1). The shared dev DB `fieldops` no longer has 040's tables or ledger row; the 4 manufacturer rows 040 inserts already existed from migration 034, so none were removed.

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| D9-01 | Dispatch PDF review, 1015 Providence Landing (Trinity Signature, "Convert to propane"): "Check: no equipment line read" and no system selectors at all, so the equipment could not be entered by hand. The models were in the notes: "ML180UH110V60C// CK40HT-51/61// ML17KC2-060". **Root cause:** the review copied the extracted systems as they were (none) and drew the systems block only when there was at least one; PDF review had no "+ Add system". The server was not involved (Confirm already saves any systems sent). **Principle recorded:** extraction only suggests; the review form is always complete and editable. **Fixed:** the systems block is always shown; with none read, one empty system (indoor, outdoor, coil) plus "+ Add system", as in Manual Entry; systems added in review can be removed. Reading models inside the notes: second round item 25. | High | 🟢 Fixed 2026-12-07, deployed to the pilot; device QA pending | `dispatch/LOBBY-CALL-INTAKE-SPEC.md` (PDF route sheets), `dispatch/F5-SPEC.md` (Batch review), `tests/review-systems.test.js` |

## Field test findings — Day 10 (2026-12-08)

**New field failure (billing): the count restarts. Pilot count: 0 of 5.**

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| D10-01 | 5522 Dovish Brook Ln, 2 systems: HZ322 charged ×2 ($60), total $180; correct per Kristo: HZ322 ×1 $30, Float Switch ×2 $10, Weigh-in ×2 $20, total $150. The text line printed unit prices ("2 HZ322 zone board $30", "2 Float Switch $5", "2 weigh-in data $10"), so its lines summed to $135. **Root cause (a):** not the catalog (pilot HZ322 has Multiplies off) but Dispatch intake: pre-identified accessories were created at quantity = system count, ignoring the Multiplies flag (HZ322 and Float Switch on this call came from intake). **Root cause (b):** the report text printed each item's unit price, not unit × quantity. **Fixed:** intake follows the Multiplies flag; the text line prints line amounts, so the lines add up to the total (`CATALOG.md` Accessories, `REPORT-TEXT.md` Item amounts). **Catalog review (pilot, read-only):** 8 accessories have Tech supplied ≠ Multiplies: DAPC, HZ322, Harmony, UT3000, Other (tech, once) and EEV Wire, Trane Harness, Weight-In-Data (not tech, multiply). Read literally, "only Tech-Supplied multiply" would charge Weigh-in once, against Kristo's correct ticket; no flag changed, waiting for Kristo. **Pilot data (read-only):** of 5 calls with 2+ systems, only 5522 Dovish Brook changes ($180 → $150); proposed as a Dispatch Correction (HZ322 quantity 2 → 1), not applied. | High | 🟢 Fixed 2026-12-08 (`1853fa3`, `20b7173`), deployed to the pilot at `ff4b1e7`; device QA pending. Catalog: the Multiplies flag is the rule; Kristo confirmed the 8 items as flagged (no change). 5522 Dovish Brook corrected in Dispatch Corrections (HZ322 2 → 1; visit total $150). **Open:** its Report text still reads $180, because Apply does not rewrite the accepted snapshot (`REPORT-SNAPSHOT-CONTRACT.md`), while `CORRECTIONS.md` says the Report is regenerated; conflict reported to the planner | `shared/CATALOG.md`, `shared/REPORT-TEXT.md`, `tests/report.test.js`, `tests/dispatch.test.js` |

## Field test findings — Day 11 (2026-12-09)

**No new failures** (Kristo's field report). **Pilot count: 1 of 5.**

## Field test findings — Day 12 (2026-12-10)

**No severe failures** (severity rule, 2026-12-10): D12-01 is a platform limitation; D12-02..04 are minor and fixed. **Pilot count: 2 of 5.** The pilot ran `0bf7e02` from 2026-12-10 08:15 (Camera / Choose file, location note).

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| D12-01 | Workspace SCALE, Choose file, a photo taken at the job with the phone's own camera (power-button): the note read "Location: from phone — upload while at the job site", so no EXIF GPS was found. The same kind of photo through Kristo's probe page (file picker, `accept="*/*"`, own JPEG reader) returned GPS. Same result in a Chrome tab, so not an installed-PWA picker difference. **Checked (2026-12-10):** (1) deployed build: Choose file is `accept="*/*"` with no `capture`; the reader gets the original `File`, before compression. (2) The bundled exifr (lite, GPS block on, Blob/File read in chunks): returns GPS for a Samsung camera JPEG with GPS (Dec 8 file), and for a 2.8 MB camera layout with a 44 KB Exif segment, as bytes and as a Blob; in desktop Chrome on the pilot, through the service worker, the deployed reader gave "from photo". Not reproduced. (3) A Dec 7 camera photo in Drive has its GPS tags present with every value zero, refs included, which looks like Android's location redaction rather than a camera without a fix. **Cause (accepted 2026-12-10): platform limitation.** Android removes the GPS from camera photos handed to Chrome (location redaction); FieldOps cannot read a photo's own location. **Redesign (Kristo, 2026-12-10):** each call stores one location, captured at Start Report (only when it has none) or with Mark location / Mark again on the My Calls card; photos use it, else the phone's location, else missing; the server embeds the visit's location in a SCALE/FAN photo uploaded without one; the EXIF reader is removed (`a4456b5`, `3a5ec93`, `1cd48ec`). Native Android wrapper: second round item 30. | High | 🟡 Platform limitation; redesign built 2026-12-10, device QA pending | `shared/PHOTOS-GPS-INTEGRATIONS.md`, `fieldops/workspace/WEIGHIN-SPEC.md` |
| D12-02 | Dispatch Corrections, device QA (Kristo, 2026-12-10): no way to add an item. Choosing an item or "Other" worked with the existing lines as they were, so a new item could only take a line's place. **Clarified (Kristo, 2026-12-11):** replacing and removing lines always worked correctly. Correction `4430fd2d` (Dec 9, "Removed Weight-In-Data. Added EEV Wire.") was intentional. The only gap was the missing "Add item". **Fixed:** an explicit **Add item** (catalog item, or "Other" / "Other Fix" with name + price); choosing alone adds nothing (`98207c9`). "Cancel correction" added next to Apply (`fbd9dff`). Count unchanged. | High | 🟢 Fixed 2026-12-11; device QA passed (Corrections "Other") | `shared/CORRECTIONS.md`, `tests/correction-add-item.test.js` |
| D12-03 | Dispatch Reports printed only one page. **Cause:** the shell's screen rules (fixed height, clipped well) came after the print block in `dispatch.css` and won. **Fixed with the redesign:** two on-demand reports (Accessories & thermostats with a summary; Refrigerant by type with a live checked total), each printed alone, clean and on every page (`3dc1288`). | Medium | 🟢 Fixed 2026-12-11; device QA passed (redesign); 2.1 changes (`5438f60`, `56b78c8`) pending | `dispatch/REPORTS-SPEC.md` 2.1, `tests/reports.test.js`, `tests/usage-reports.test.js` |
| D12-04 | Offline messages (offline rule): day share and server downloads already say "Needs connection". The Company form opened the browser's offline page. **Fixed:** with no connection it says "Needs connection — the Company form is online." (`824b384`). FieldOps Download is the photo ZIP only since 2026-12-11 (`92f7e81`). | Low | 🟢 Fixed 2026-12-11; device QA passed (Company form offline) | `fieldops/REPORTS-SPEC.md` |

## Field test findings — Day 13 (2026-12-11)

**No new failures** (Kristo's field report). **Pilot count: 3 of 5.**

## Field test findings — Day 14 (2026-12-12, Saturday)

**No new failures** (Kristo's field report). **Pilot count: 4 of 5.**

## Field test findings — Day 15 (2026-12-13, Sunday)

**No new failures** (Kristo's field report). **Pilot count: 5 of 5 (Dec 9–13): the pilot exit criterion is met.**

**Pilot mode ends (2026-12-13).** The working rule from now on is one change at a time: each change is verified in the field before the next one starts. `main` still equals what the pilot Mac runs.

**Watch (Wed 2026-12-16):** the auto-close of Dec 7–13 must include the Sunday Dec 13 calls. This is the first closed week with Sunday work, and the first field check of the Chicago-day Week assignment rule (INV-01). The period closes on the first run after `week_end < company date − 2`, which is Wed Dec 16.

## Investigation findings (2026-12-09)

**Found by code reading, not in the field. Pilot count unchanged.**

| ID | Finding | Priority | Status | Reference |
|---|---|---|---|---|
| INV-01 | The Ledger close (manual and automatic), the open corrections it expires, and the source week of a correction compared `completed_at` (UTC text) with the bare dates `week_start` / `week_end`. Effects: (1) a call on the week's last day, or on Saturday evening Chicago time (already Sunday UTC), fell outside every week and was never paid; (2) days were cut in UTC, so a Sunday-night call before the week counted in it. **Fixed:** a visit belongs to the week whose dates contain its completion date in Chicago time, Monday 00:00 to Sunday 23:59:59 inclusive (`LEDGER-SPEC.md` 1.1, Week assignment). **Pilot (read-only, 2026-12-09):** in the 2 closed and 2 open periods, the old and new rules count the same 30 visits with the same totals; no visit moves or was dropped (Kristo has worked no Sundays or Saturday evenings). Auto-close had not yet closed Nov 30–Dec 6 (next run Dec 10); it will use the fixed rule. **Same pattern elsewhere:** fixed 2026-12-09 in Ledger anomalies (`17d2a01`), the Restock report range (`64f34e7`) and Release carry-over (`752d6be`); Reports, History, the Corrections Finder and Inventory consumption are second round item 27. | High | 🟢 Fixed 2026-12-09 (`c86517a`), deployed to the pilot | `dispatch/LEDGER-SPEC.md`, `tests/payperiods.test.js`, `tests/autoClose.test.js`, `tests/corrections.test.js` |
| INV-02 | Dispatch intake (PDF review and Manual Entry) cannot confirm a call with the pre-identified accessory "Other". It has no catalog price (custom price), so the line is inserted without one, `visit_item_price_required` rejects it, and the server returns 500. Dispatch shows nothing (the error goes to the browser console only); the call stays in review and Confirm seems to do nothing. On the pilot: 2 such failures on 2026-12-03 around 20:27 Chicago (PDF batch `53770dc9`). Kristo checked the Dec 3 PDF: every call reached the Lobby, so a later attempt without "Other" succeeded. **Design (Kristo, 2026-12-09):** an "Other" with no price is saved at $0 and the technician sets the real price in the field; PDF and Manual Confirm show the server's error. The Workspace could not edit the price of an "Other" from intake (remove button only), so the design adds **$ — set price** on that line (Kristo, 2026-12-09). **Fixed:** Confirm errors shown (`a8c0e20`); intake saves an unpriced "Other" at $0 (`de8e928`); the Workspace line shows "$ — set price" and replaces that line (`03f159f`). Generate Report prompts for each unpriced "Other" with only Set price or Remove line, since the server rejects an "Other" without a description (decision 2026-12-09, `4cbd268`). Also fixed: × on one "Other" removed every "Other" line (`efa4236`). | Medium | 🟢 Fixed 2026-12-09, deployed to the pilot 2026-12-10 (`0bf7e02`); device QA pending | `dispatch/LOBBY-CALL-INTAKE-SPEC.md`, `shared/CATALOG.md` |

## Future features (out of current scope)

| ID | Feature | Reference |
|---|---|---|
| FF-01 | Technician-defined price panel, as in the legacy app (hvacstartup-dev.netlify.app); needed if FieldOps is commercialized. Options to evaluate then: preset agreed prices, zero prices filled on first use, or a price panel filled before the first job. | `MASTER-FUNCTION-INDEX.md` R-10 |
| FF-02 | System identifier in report text (2026-11-17). Per-system report lines name systems "System 1/2/3", which another technician cannot match on site. Replace with an unambiguous real-world identifier: preferably a location label captured in Dispatch (e.g. DS/US), falling back to capacity (e.g. 4 ton) when no label exists; capacity alone can repeat. **WITHDRAWN (Kristo, 2026-11-17):** systems stay "System 1..N"; the location goes in Notes. | `shared/REPORT-TEXT.md` (per-system services) |
| FF-03 | Company-level setting "contractors may set their own prices" (2026-11-17). On: a contractor edits a price catalog inside FieldOps (their overrides). Off: company catalog prices only. | `MASTER-FUNCTION-INDEX.md` R-10 (related: FF-01) |
| FF-04 | Dispatch navigation from the mockups (2026-11-17, future UX decision): Home overview, a Dispatch Transfer screen, Properties as its own screen, and Inventory merged with Restock. Not adopted in the restyle; the real navigation stays. | `mockups/fieldops-dispatch-mockups.html` (00, 03, 06), `history-properties-mockup.html` (09) |
| FF-05 | Ledger Money In/Out, Ledger compensation report, and Technicians compensation history (2026-11-17). Shown in the mockups; not built and out of the restyle scope. The mockup's Technicians invite code is dropped: accounts use username and password. | `mockups/ledger-mockup.html` (11a, 11b), `technicians-mockup.html` (10b) |
| FF-06 | Dispatch mockup extras left out of D2 (Kristo, 2026-11-18), for a later round: CATALOG / FREE TEXT tags on Intake fields, Lobby waiting time per call, "Return a visit to lobby" action, and priority calls ordered first within their subdivision. | `docs/mockups/fieldops-dispatch-mockups.html` (01 Intake, 02 Lobby) |
| FF-07 | PDF Intake AI fallback for route PDFs that are not CP3000 (other formats). Out of scope (2026-11-18); Intake reads CP3000 sheets with OCR + a deterministic parser and offers Manual Entry otherwise. | `dispatch/LOBBY-CALL-INTAKE-SPEC.md` (PDF route sheets) |
| FF-08 | Dispatch Reports printable document from the mockup (2026-11-18, later round): summary page first, document number, "generated" timestamp, operator, and page footers. Today Print / Export prints the screen with a letterhead. | `dispatch/REPORTS-SPEC.md` |
| FF-09 | Commission label (2026-11-19, later round). The stored rate is what the office keeps (e.g. 20%); the Technicians mockup shows the technician's share (80%). Meaning stays as stored; a clearer label showing both share and kept is for a later round. | `dispatch/TECHNICIANS-SPEC.md`, `mockups/technicians-mockup.html` (10a, 10b) |
| FF-10 | Inventory mockup extras (2026-11-19, later round): restock alert banner (items at or below the line, negatives), refrigerant stock by type (remaining and used), and the "what came back" received sheet that updates stock. Not built in D6. | `mockups/fieldops-dispatch-mockups.html` (06) |
| FF-11 | Technicians roster at 768 px scrolls sideways by a few pixels (2026-11-19, later round): eight columns slightly exceed the width. | `dispatch/TECHNICIANS-SPEC.md` |
| FF-12 | First-run quick guide for the Acc + Fix template (2026-11-19, later round): optional in the W2 pass, not built. | `fieldops/workspace/ACC-SPEC.md` |
| FF-13 | **Pending Feature — `Blower Data` button (FieldOps, 2026-12-29):** Displays applicable blower adjustment settings (speed taps / airflow) based on the recorded ESP reading and the selected equipment specs. | — |
| FF-14 | **Pending Feature — `LV` (Low Voltage) button (FieldOps, 2026-12-29):** Displays a low-voltage wiring/connection diagram dynamically generated from the equipment + accessories registered on the visit. | — |

## Backlog / pendiente de decisión

**Second round** (built and working; changes deferred):

**Order after the pilot exit (Kristo, 2026-12-13).** This order takes precedence over any "Top priority" or "High" label in the items below. **Rule:** A → B → C, with a cleanup between blocks; D before the first additional technician, even if C is unfinished; E last. One change at a time, each verified in the field before the next. Numbers in brackets are the items below.

*Fixed start*
1. Report text line order, after Thu 2026-12-17 [37].
2. Retire the legacy app: Dispatch day text [38] and the Company Form on each History record [39].
3. Photo upload redesign, spec first [31].

*Block A: daily time savers*

4. Follow-up visit carry-over [1]. It covers equipment, Weigh-In, checklist and options, and priced items are not re-billed. It also adds the address's visit history in PDF and manual intake [40] and on the My Calls card [16].
5. Quick call to the contact from the card [14].
6. Small items: "Other" last in the lists [32], "Other" for thermostats [33], and "Not in catalog" shown while typing [34]. On the FieldOps My Calls card: Company notes collapsed [15] and sibling cards recede [41].

*Block B: Dispatch*

7. Global search bar [21].
8. Expandable History records [17].
9. PDF review: auto-resume [18] and resume after a server restart [20], Discard inside the review [19], a confirmation prompt on truncated-in-source fields [2], and the parser reading models in the notes [25].
10. Delete calls and services, evaluated first [29].
11. Technicians table at 768 px [11].

*Block C: data and rules*

12. Refrigerant auto-restock R-07 (tank 19.5–20 lb), spec first [36].
13. Catalog add by series [42].
14. Company-time dates in the History filters, the Corrections Finder and Inventory [27].
15. Company Form "was it sent?" and its usage record [43].

*Block D: before the first additional technician or a sale*

16. A dedicated DB role, npm audit triage, and the final host decision (newer Mac or cloud) [44].
17. Lobby: waiting time, Return to lobby, priority order [6].
18. Clearer commission share/kept label [9].
19. First-run quick guide [12].

*Block E: large integrations, one at a time*

20. Calc v3 merge [45].
21. Guided merge [46], with control type, stages and wiring [22] and CHPEA coil matching [23].
22. Native Android wrapper [30].
23. LV/Blower on the card [47]; AI-suggested accessories [48] and the AI fallback for other PDF formats [7].
24. Acc/Fix tiles and technician-editable prices (contractor pricing) [13]: a product decision that needs a UI change. Not a priority.

*Cleanup between blocks:* remove the FieldOps day share once the Dispatch day text is verified [49]; remove the Dispatch "in progress" view if it is still unused [50]; remove the unused `correctionPeriodStatus` [28]; move the vendor manuals outside the repos [24].

*Closed or merged (planner + Kristo, 2026-12-13):* 3 was merged into 31; 4, 5, 8, 10 and 26 are closed (see each item).

1. **Top priority (planner, 2026-12-01): follow-up visit carry-over.** A follow-up visit at the same address/system prefills in FieldOps everything from the previous visit there (systems, Weigh-In, checklist answers, selected options), editable, with a subtle "from previous visit" label. Merges the D4-01 systems prefill and Kristo's Day 3 request. Design note: priced accessories/fixes must not be re-billed by default; decide per type which carry over active and which as unpriced reminders. Not specified yet; not built in pilot mode.
2. **High (planner, 2026-12-01; D4-01):** Intake review: confirming a call while a field still has the "truncated in the source" flag asks for confirmation first. Not specified yet.
3. ~~Per-photo upload status~~ **Merged into item 31 (2026-12-13)**, shown in the thumbnail panel. Original: **High (planner, 2026-12-01; Day 4):** Photos: a visible per-photo upload status (uploaded / pending / failed). Related: P-04 (no UI for photos the server rejected). Not specified yet.
4. ~~Quick fix + notes when the server rejects a report for stale data.~~ **Closed 2026-12-13** (Kristo): it never happened in the field, and the price snapshot no longer blocks a report.
5. ~~Intake: CATALOG / FREE TEXT field tags (FF-06).~~ **Closed 2026-12-13**: superseded by item 34 ("Not in catalog" while typing).
6. Lobby: waiting time, Return to lobby, priority order (FF-06).
7. AI fallback for other PDF formats (FF-07).
8. ~~Printable Reports document (FF-08).~~ **Closed 2026-12-13**: built 2026-12-10/11 (Dispatch Reports redesign, D12-03).
9. Clearer commission share/kept label (FF-09).
10. ~~Inventory mockup extras (FF-10).~~ **Closed 2026-12-13**: Inventory is not used yet; reopen when it is needed.
11. Technicians table sideways scroll at 768 (FF-11).
12. First-run quick guide (FF-12).
13. Acc/Fix: tiles show the name only (no price); selected items listed below as chips with quantity and price. Open decision: if the price is editable, does the technician's price or the catalog win? (relates to FF-03 contractor pricing)
14. My Calls card (Kristo, Day 2): a quick call button to the contact.
15. My Calls card (Kristo, Day 2): Company notes collapsed at the bottom of the card.
16. My Calls card (Kristo, Day 2): the address's visit history, collapsed in the card.
17. History (CLOSED section; Kristo, 2026-11-29): tap/click anywhere on a record's address expands it, pushing the records below down; tapping its header or outside collapses it; opening another record collapses the current one.
18. Call Intake: an unfinished review resumes on its own, without pressing Resume.
19. Call Intake: a Discard button inside the PDF review.
20. Call Intake: re-read the stored PDF to allow Resume after a server restart (today Discard only).
21. Dispatch global search bar — decided pattern: a header search in the masthead row, separate from each screen's local filters.
22. Dispatch (Guided handoff, 2026-12-03): edit an equipment's control type, stages and wiring profile. Not specified yet.
23. PDF Intake (Guided handoff, 2026-12-03): match coils against the CHPEA catalog rows. After Guided merges into `main`. Not specified yet.
24. Vendor manuals (planner, 2026-12-05): move `docs/Manuals/` to a folder outside both repos, and have Guided read it through a configurable path. Coordinate with the Guided session when Guided merges into `main`.
25. PDF Intake (D9-01, 2026-12-07): the parser recognizes model lines inside the notes (e.g. "ML180UH110V60C// CK40HT-51/61// ML17KC2-060", "//"-separated) and suggests them as a system, flagged. Not specified yet.
26. ~~Reports downloads: name the JSON and ZIP files by address instead of `report-<id>`.~~ **Closed 2026-12-13**: covered by item 31 (address-based photo file names; the JSON download was removed in `92f7e81`).
27. Dates in company time (INV-01, 2026-12-09): Dispatch Reports (equipment, refrigerant), History filters and the Corrections Finder cut days by the UTC date of `completed_at`; Inventory consumption starts the week at a server-local Monday compared as UTC text. Apply the Chicago-day rule (`src/helpers/payPeriod.js`). Not fixed during the pilot. **Dispatch Reports done 2026-12-11** (`3dc1288`, with the Reports redesign); History, the Corrections Finder and Inventory remain.
28. `correctionPeriodStatus` (`src/routes/corrections.js`) has no callers and still uses the old UTC/bare-date comparison. Remove or reuse it with the Week assignment rule.
29. Dispatch: delete calls and services (Kristo, 2026-12-09). To evaluate later; not specified.
30. Native Android wrapper (D12-01, 2026-12-10): an app with media-location access could read a camera photo's own GPS, which Android removes for Chrome. Not specified.
31. **Top priority: photo upload redesign (Kristo, 2026-12-11).** Replaces the 2026-12-10 multi-photo picker. Recorded here now; the spec and the build come after the pilot exit.
    - **One upload path per call**, in the expanded My Calls card. Its buttons are "Cancel", "Start" ("Continue" once started) and an image icon with the photo count "(n)". There is no global upload. The My Calls card is a CLOSED section: Kristo granted authorization in principle, and it must be confirmed before the build.
    - **Picker.** It allows multiple selection, and every pick adds photos (it never replaces them). The same file picked twice is not duplicated. Tapping the icon opens a panel with thumbnails, where × removes a photo and tags are shown.
    - **Tags.** Only when the call has 2 or more systems: a dropdown per photo, limited to Scale1, Fan1, Scale2, Fan2 and so on. Every other photo is untagged. With 1 system there are no tags at all, because the photos explain themselves and the Company form does not need tags.
    - **Location.** Every photo takes the call's location, whatever its source: camera, DCIM, Downloads, Google Photos or any gallery. The server embeds GPS in all photos, not only SCALE/FAN.
    - **Report rule.** The call has a saved location and at least one photo. This replaces the SCALE/FAN-with-GPS check.
    - **File names.** Address + number (`5522-DOVISH-BROOK-LN_1.jpg`). On multi-system calls, tagged photos add the tag (`…_FAN2.jpg`).
    - **Upload status** (merged from item 3, 2026-12-13): each photo's status (uploaded / pending / failed) is shown in the thumbnail panel.
    - **Removed.** The per-button photo inputs (SCALE, FAN and the checklist "No").
    - **Out of scope.** No time-based call suggestion; it was dropped to avoid complexity.
32. "Other" last in the accessory lists (Kristo, 2026-12-11): at intake and in Corrections, "Other" is listed after the catalog items. Not specified.
33. "Other" for thermostats (Kristo, 2026-12-11): a thermostat not in the catalog, with a name, at intake, in the Workspace and in Corrections. Not specified.
34. "Not in catalog" while typing (Kristo, 2026-12-11): the intake equipment hint shows as the model is typed, not only after leaving the field. Not specified.
35. ~~Accessory report scope~~ **Built 2026-12-11** (`5438f60`, Kristo moved it forward): restock lists thermostats, tech-supplied accessories and "Other" (`dispatch/REPORTS-SPEC.md` 2.1, `shared/CATALOG.md` 1.4).
36. Refrigerant auto-restock R-07 (Kristo, 2026-12-11): a technician's refrigerant tank (19.5–20 lb) restocks automatically from the Adjusted oz used. Spec pending.
37. **Open, scheduled (planner, 2026-12-11): report text line order.** The report text reads a visit's lines without a fixed order (`src/services/report.js`, the `visit_items` query near line 236), so thermostat order can vary; this makes `tests/service-per-system.test.js` ("two thermostat models") flaky. Decided: order by category, then name. Own commit **after Thu 2026-12-17**.
38. Dispatch day text (Kristo, 2026-12-13): a text of the day's calls for all technicians, chosen by date. It is generated on demand from the corrected data and has a Copy button. Together with item 39, it retires the legacy app. Not specified.
39. Company Form on each History record (Kristo, 2026-12-13): the Dispatch entry point deferred from FT-05. Not specified.
40. Address visit history in PDF and manual intake (Kristo, 2026-12-13): goes with item 1. Item 16 is the same history on the My Calls card. Not specified.
41. Sibling cards recede (Kristo, 2026-12-13): on the FieldOps My Calls card, together with item 15. Not specified.
42. Catalog add by series (Kristo, 2026-12-13). Not specified.
43. Company Form "was it sent?" and its usage record (deferred from FT-05): a prompt, plus a sent flag and date that never locks. Not specified.
44. Before the first additional technician or a sale (planner, 2026-12-13):
    - a dedicated DB role;
    - npm audit triage, covering the dev-tooling remainder of CC-14;
    - the final host decision: a newer Mac or the cloud.
45. Calc v3 merge (planner, 2026-12-13): `feat/calc-v3` into `main`, with migration 040 (Day 9 branch rule). Phone QA comes first.
46. Guided merge (planner, 2026-12-13): `feat/guided-ut3000` into `main`. Items 22 and 23 follow it.
47. LV/Blower tools on the My Calls card (Kristo, 2026-12-13). Not specified.
48. AI-suggested accessories (Kristo, 2026-12-13). Not specified.
49. Cleanup: remove the FieldOps day share (R-SH-02) once the Dispatch day text (item 38) is verified in the field.
50. Cleanup: remove the Dispatch "in progress" view if it is still unused.

- `SERVICE-MULTISYSTEM-SPEC.md` — rediseño de sección Service multisistema. Especificado, no implementado.
- `TROUBLESHOOTING-ENGINE-SPEC.md` (F11) — motor de troubleshooting. Especificado, spec a medias (pendiente decisión de schema para umbrales numéricos).
- D-04 — alerta de refrigerante, pendiente `REFRIGERANT-ALERT-SPEC.md` dedicado.
- Branch `docs/weighin-editable-sc-goal` (listed 2026-12-01): 12 commits not on `main`, never merged. Review later; untouched until then.
- Broadcast (Chat) — propuesta de rediseño: renombrar + botón "Acknowledge". Idea guardada, no especificada.
- CC-07 (confirmado 2026-07-11) — Dispatch Chat **no tiene ningún mecanismo de sync pasivo**, solo `loadContacts()` al montar y `openThread()` al hacer clic o después de enviar. PWA sí tiene `startSync()` cada 20s. CC lo marca como "gap no intencional" — el diseño original parece haber previsto tiempo real para ambos, pero Dispatch nunca lo recibió. Decisión pendiente: ¿agregar polling a Dispatch (espejo de PWA) o dejarlo para un pase de diseño separado?
- ~~**Captura manual de llamadas + Lobby**~~ **Resuelto:** Manual Call Intake construido; Create → Release → Assign → My Calls con QA manual (MASTER-FUNCTION-INDEX R-08). Las ideas abiertas (renombrar PDF Intake, acceso directo a Nueva llamada) siguen sin decidir. Texto original (2026-07-09):  (unificados, actualizado 2026-07-09)** — decisión final: la captura manual **reutiliza el mecanismo de batch existente**, no requiere un release individual nuevo. Un batch manual puede contener 1, 3, o N llamadas — se libera con el mismo `release-to-lobby(batchId)` que ya usa PDF Intake. Esto elimina la necesidad del "Gap 1" (release de visita suelta) por completo. **Decidido:** el batch manual se abre al presionar "+ New Call" desde Home (deja de ser placeholder deshabilitado). Pendiente de diseño real en chat dedicado: (1) `create-manual` debe aceptar `batchId` como parámetro, (2) reusar el mismo flujo de revisión Confirm/Skip/Release que ya existe para PDF, (3) frontend del formulario de captura. **Ideas abiertas, no decididas — llevar a discovery:** renombrar "PDF Intake" a "Captura de Llamadas" o similar (ahora cubre ambos orígenes); acceso directo a "Nueva llamada" tipo botón/chip visible desde cualquier sección, no solo Home. El Gap 2 (reassign directo) sigue sin aplicar a este flujo — bug latente aparte, solo relevante para reasignación de visitas huérfanas. Este tema se diseña junto con Lobby, no por separado.

**Pendientes documentados — sesión 2026-07-24** (no planeados para esa sesión, quedan en backlog):
- Unassign / return-to-lobby — sin endpoint ni UI.
- Priority sort dentro de subdivision — solo badge, falta el sort real.
- Transfer: la lista de peers incluye dispatchers — falta filtro por rol.
- ~~N5 — highlights de thermostat/accessories pre-especificados en Workspace.~~ **Resuelto en W2:** los tiles pre-especificados en Intake siempre se muestran.
- History list: ~~falta nombre de técnico~~ (resuelto: `technicianName`); sigue faltando `workType` en la respuesta del backend (el detail sí los tiene, ver fila History en "Estado general").
- ~~Pay Periods list: falta `totalGross`~~ **Resuelto:** el Ledger (D5) devuelve `grossAmount` por línea.
- Integración con Google Drive — decidida, no construida.
- ~~Extracción de PDF — sigue en stub~~ **Resuelto:** OCR + parser CP3000 (CC-13); otros formatos = FF-07.
- ~~Catalog: falta seed data~~ **Resuelto (2026-07-24):** la nota original (misma fecha) reportaba `catalog_items`/`catalog_equipment` con más filas que `scripts/seed-catalog.sql` (288/286 vs. 40/144) — investigado y confirmado que el exceso era contaminación de datos fabricados, no catálogo real. Limpieza completa realizada:
  - `catalog_equipment`: eliminadas 142 filas fabricadas (`Carrier` ×16, `TEST` ×10, `TestBrand` ×116, alguna con `unit_type = 'hacked'`) — quedan 144, igual al seed.
  - `catalog_items`: eliminadas 248 filas fabricadas (`ITEM-<hex>` ×226, `TEST-*`, y nombres sueltos tipo `acc1`/`ACC2`/`T10`/`TSTATMODEL`) — quedan 40, igual al seed. 14 filas de `visit_items` y 4 de `visit_systems` referenciaban parte de esos nombres, todas sobre 4 visitas fabricadas (técnico `Tech-technician`, direcciones tipo "TEST ADDRESS") — esas 4 visitas y su `catalog_item_relations` asociada (`TEST-PARENT`/`TEST-COMPANION`) se borraron también.
  - **Causa raíz corregida (commit `e28bc89`):** `src/helpers/visit.js` (`createVisitWithSystems`) hacía upsert de cualquier thermostat/accessory de texto libre ingresado en Intake directamente a `catalog_items` (`ON CONFLICT DO NOTHING`) — cada nombre no catalogado se volvía una fila de catálogo permanente. Eliminado el upsert; el lookup de precio ahora usa fallback (`price 0`, `tech_supplied true`) sin escribir en `catalog_items`. Texto libre vive solo en `visit_items`, nunca en el catálogo. 359/359 tests pasando tras el fix.
  - `scripts/seed-catalog.sql` ahora sí refleja el estado real de la DB — ambas tablas exactas al seed.
  - **Actualización (2026-07-24, misma sesión):** la contaminación también apareció en `catalog_services` (49 filas vs. 6 esperadas — `SVC-<hex>` ×39, `AC-EXTRA`, `PT-SVC`, `PT-SVC-MULTI`). Sin referencias en `visit_services`, eliminadas las 43 filas fabricadas — quedan exactamente 6 (`AC`, `Heat`, `AC & Heat`, `Prestart`, `Drive Run`, `Cancel`), igual al seed. Las tres tablas de catálogo (`catalog_equipment`, `catalog_items`, `catalog_services`) están ahora limpias.
  - **Bug relacionado corregido (commit `1624fdc`):** al reabrir un workspace, `visit._service` (Service section del PWA) se reseteaba siempre a todo-`false`, sin importar el `service_name` ya guardado en `visit_services` — la selección de servicio existente se perdía visualmente (aunque el dato en DB seguía correcto). `frontend/pwa/src/screens/workspace.js` ahora hidrata `visit._service` desde `visit.services[0]` y `visit.hasMultipleSystems` (respuesta de `GET /api/visits/:id`) en vez de resetear. Verificado en vivo contra la visita `b635d53a…` (servicio guardado `AC & Heat`) — ahora carga con AC y Heat activos. 359/359 tests pasando.
  - **Nota aparte, sin acción:** durante este diagnóstico se investigó un reporte de labels "undefined" en el Service section — no se pudo reproducir. El código de `buildServiceSection` usa labels hardcodeados (nunca puede mostrar "undefined") y se confirmó en vivo contra la visita fabricada mencionada en el reporte. Probablemente un estado de navegador desactualizado, ya que el mismatch de nombres de servicio ya había sido corregido en una sesión anterior.

**Low-Priority Backlog (2026-12-29):**
- Maintain history of generated reports.
- Equipment and refrigerant reports.

---

## Protocolo del Chat de Dirección

1. Reportás: `[Superficie] > [Sección]: encontré [X]`
2. El Chat de Dirección responde con UNA de estas cuatro acciones:
   - **Seguí en el chat actual** — menor, no bloquea el walkthrough de la sección
   - **Abrí un chat dedicado** — bloqueante, necesita diagnóstico/fix vía CC
   - **Anotalo y seguí** — no bloquea nada, va a backlog o a la tabla de hallazgos
   - **Parar el QA global** — sospecha de problema de raíz que afecta todo (como pasó con `tokens.css`)
3. El Chat de Dirección actualiza este documento (vos pegás el diff o lo actualizás vos mismo).
4. El Chat de Dirección **nunca implementa ni diagnostica a fondo** — esa es tarea del chat dedicado con CC.

**Función proactiva:** cuando preguntes "¿qué sigue?", el Chat de Dirección decide en base a la tabla "Estado general", en este orden de criterio:
1. Secciones 🟡 antes que ⬜ (cerrar lo empezado antes que abrir nuevo).
2. Entre las ⬜, prioridad por riesgo/superficie.
3. Hallazgos Alta sin chat dedicado abierto van primero, aunque interrumpan el orden.
