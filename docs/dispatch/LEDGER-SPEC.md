# Ledger

**Version:** 1.2
**Date:** 2026-12-16 (1.2: Wednesday 18:00 America/Chicago auto-close cutoff; 1.1: week assignment by company-time completion date)
**Status:** Closed design — matches `ledger-mockup.html`. Verify against current implementation before treating as fully built (see Open Items).

## Purpose

Weekly compensation. Called "Pay Periods" in the data model (`pay_periods` / `pay_period_lines` / `pay_period_adjustments`) — "Ledger" is the product/UI name. Data model detail: `/docs/shared/DATA_MODEL.md`. Endpoints: `/docs/shared/API_CONTRACT.md` §11.

## Cycle

Monday–Sunday work week → auto-closes the following Wednesday (a scheduled job, not a dispatcher action) → The Company's check arrives Friday → technician distribution by Sunday.

States: `open` (accumulating) → `closed` (auto, totals locked) → `paid` (check received, dispatcher marks it).

**Auto-close cutoff (2026-12-16):** the scheduled job (polling every 15 minutes) closes an open week on its first run on or after **Wednesday 18:00 `America/Chicago`** (`(now() AT TIME ZONE $1) >= ((week_end::date + 3) + TIME '18:00')`). A run on Tuesday evening or Wednesday before 18:00 Chicago time does not close it.

### Week assignment

A visit belongs to the week whose dates contain its completion date in the company time zone (`COMPANY_TIME_ZONE`, America/Chicago). Both `week_start` and `week_end` are included: Monday 00:00 through Sunday 23:59:59 Chicago time, on either side of a DST change. The UTC date of `completed_at` is never used. The same rule applies wherever a visit is placed in a week: the close (manual and automatic), the open corrections it expires, the source week of a correction, and the week's price anomalies.

## Money In

One screen: the single check for the period, covering every technician in it — "the whole of what came in." A line for deductible expenses (gas · tools · vehicle) exists but its handling is **TBD**. Taxes are shown here for visibility only — they aren't paid from this screen; only technician compensation actually leaves the system from Ledger.

## Per-technician payout

- Each technician has an individually editable **commission %** — the percentage withheld as commission, not what they keep — defaulting to 20% when added, changeable at any time. There is no single global split.
- At week close, the rate in effect is snapshotted as `commission_rate_applied` on that week's line — editing a technician's rate later never rewrites historical weeks.
- **Payout = gross × (1 − commission_rate_applied), ± that technician's own Add/Deduct lines.** Nothing else touches it. (Default 20% commission → technician nets 80% of gross.)
- **Add/Deduct:** free-form lines per technician per week (e.g. "+$78 bonus", "−$40 tool advance") — as many as needed, added directly on their row.
- **Correction reconciliation:** a priced correction to a closed or paid source week never changes that week's historical payout line. The system calculates the signed difference using the source line's snapshotted commission rate and records one auditable adjustment for the first eligible later open period. If no such period exists, it remains pending and attaches automatically when one is created. Positive is additional compensation; negative is a deduction.
- **Exclude from this run:** a checkbox per technician. Unchecking removes them from this week's run without losing their data — checking it back in restores them with their numbers intact.

## Open Items

- Deductible expenses (gas/tools/vehicle) line: shown in the mockup as TBD, no defined behavior yet.
- Confirm the auto-close-Wednesday job and the `commission_rate_applied` snapshot are both actually implemented as designed — QA-TRACKER's most recent pass predates some of these specifics.
