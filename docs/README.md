# FieldOps + Dispatch — Documentation Index

Compact map of the **live reference docs** for `fieldops-platform`.

> **Reference, not law:** Docs capture context and specs from active and prior iterations. Always verify against the current code and `status/QA-TRACKER.md` before treating any older spec or abandoned experiment (e.g. diagnostics, troubleshooting, live schematics) as binding.

---

## 1. Status & Tracking
| Doc | Purpose |
|---|---|
| [`status/QA-TRACKER.md`](./status/QA-TRACKER.md) | Open/resolved bugs (`D-*`), future features (`FF-13 Blower Data`, `FF-14 LV`), and backlog. |
| [`status/MASTER-FUNCTION-INDEX.md`](./status/MASTER-FUNCTION-INDEX.md) | Master index of functions and current system status. |

## 2. Core & Architecture
| Doc | Purpose |
|---|---|
| [`OVERVIEW.md`](./OVERVIEW.md) | High-level platform overview (FieldOps + Dispatch). |
| [`ARCHITECTURE-MAP.md`](./ARCHITECTURE-MAP.md) | Operational map of components, data, and routes. |
| [`DOMAIN-CONTRACT-INDEX.md`](./DOMAIN-CONTRACT-INDEX.md) | Index of domain contracts. |
| [`OFFLINE-FIRST-CONTRACT.md`](./OFFLINE-FIRST-CONTRACT.md) | Offline-first rules and sync behavior. |
| [`OUT-OF-SCOPE.md`](./OUT-OF-SCOPE.md) | Explicit boundaries outside current scope. |
| [`architecture/AUTHENTICATION-ARCHITECTURE.md`](./architecture/AUTHENTICATION-ARCHITECTURE.md) | Separate Dispatch/FieldOps sessions and auth architecture. |
| [`architecture/FIRST-LAUNCH-RUNBOOK.md`](./architecture/FIRST-LAUNCH-RUNBOOK.md) | Pilot launch and operations runbook. |
| [`architecture/REPORT-SNAPSHOT-CONTRACT.md`](./architecture/REPORT-SNAPSHOT-CONTRACT.md) | Canonical server report snapshot contract. |

## 3. Shared Contracts
| Doc | Purpose |
|---|---|
| [`shared/API_CONTRACT.md`](./shared/API_CONTRACT.md) | Backend API endpoints shared by FieldOps and Dispatch. |
| [`shared/DATA_MODEL.md`](./shared/DATA_MODEL.md) | PostgreSQL database schema. |
| [`shared/CATALOG.md`](./shared/CATALOG.md) | Equipment (`unit_type` canonical values) and items catalog. |
| [`shared/PHOTOS-GPS-INTEGRATIONS.md`](./shared/PHOTOS-GPS-INTEGRATIONS.md) | Photos, server-side GPS EXIF embedding, and integrations. |
| [`shared/CORRECTIONS.md`](./shared/CORRECTIONS.md) | Post-report corrections workflow. |
| [`shared/REPORT-TEXT.md`](./shared/REPORT-TEXT.md) | Generated report text format. |

## 4. FieldOps (Mobile PWA)
| Doc | Purpose |
|---|---|
| [`fieldops/DESIGN-SYSTEM.md`](./fieldops/DESIGN-SYSTEM.md) | Mobile visual tokens and layout conventions. |
| [`fieldops/NAVIGATION.md`](./fieldops/NAVIGATION.md) | Primary navigation and app shell. |
| [`fieldops/MY-CALLS-SPEC.md`](./fieldops/MY-CALLS-SPEC.md) | `My Calls` cards and list behavior. |
| [`fieldops/CALC-SPEC.md`](./fieldops/CALC-SPEC.md) | Quick Charge Calc v3. |
| [`fieldops/GUIDED-SPEC.md`](./fieldops/GUIDED-SPEC.md) | Guided mode (paused on pilot). |
| [`fieldops/REPORTS-SPEC.md`](./fieldops/REPORTS-SPEC.md) | Reports view and photo ZIP download. |
| [`fieldops/CANCEL-SPEC.md`](./fieldops/CANCEL-SPEC.md) | Visit cancellation and local drafts. |
| [`fieldops/SETTINGS-SPEC.md`](./fieldops/SETTINGS-SPEC.md) | FieldOps settings. |

**Workspace (`docs/fieldops/workspace/`):**  
[`WORKSPACE-SHELL.md`](./fieldops/workspace/WORKSPACE-SHELL.md) · [`SERVICE-TSTAT-SPEC.md`](./fieldops/workspace/SERVICE-TSTAT-SPEC.md) · [`SERVICE-MULTISYSTEM-SPEC.md`](./fieldops/workspace/SERVICE-MULTISYSTEM-SPEC.md) · [`WEIGHIN-SPEC.md`](./fieldops/workspace/WEIGHIN-SPEC.md) · [`ACC-SPEC.md`](./fieldops/workspace/ACC-SPEC.md) · [`FIX-SPEC.md`](./fieldops/workspace/FIX-SPEC.md) · [`CHECKLIST-NOTES-SPEC.md`](./fieldops/workspace/CHECKLIST-NOTES-SPEC.md)

## 5. Dispatch (Desktop Admin Panel)
| Doc | Purpose |
|---|---|
| [`dispatch/DESIGN-SYSTEM.md`](./dispatch/DESIGN-SYSTEM.md) | Desktop visual tokens and styling. |
| [`dispatch/HOME-SCREEN-SPEC.md`](./dispatch/HOME-SCREEN-SPEC.md) | Home screen and backup alerts. |
| [`dispatch/LOBBY-CALL-INTAKE-SPEC.md`](./dispatch/LOBBY-CALL-INTAKE-SPEC.md) | Lobby and Call Intake. |
| [`dispatch/F5-SPEC.md`](./dispatch/F5-SPEC.md) | PDF intake (`F5`). |
| [`dispatch/HISTORY-PROPERTIES-SPEC.md`](./dispatch/HISTORY-PROPERTIES-SPEC.md) | History and properties. |
| [`dispatch/LEDGER-SPEC.md`](./dispatch/LEDGER-SPEC.md) | Ledger and weekly close. |
| [`dispatch/REPORTS-SPEC.md`](./dispatch/REPORTS-SPEC.md) | Dispatch reports. |
| [`dispatch/RESTOCK-INVENTORY-SPEC.md`](./dispatch/RESTOCK-INVENTORY-SPEC.md) | Inventory and restock. |
| [`dispatch/TECHNICIANS-SPEC.md`](./dispatch/TECHNICIANS-SPEC.md) | Technician management. |
| [`dispatch/TRANSFER-SPEC.md`](./dispatch/TRANSFER-SPEC.md) | Call transfers between technicians. |
| [`dispatch/SETTINGS-SPEC.md`](./dispatch/SETTINGS-SPEC.md) | Dispatch settings. |

---

*Historical docs, closed audits, and superseded plans live in [`_archive/`](./_archive/).*
