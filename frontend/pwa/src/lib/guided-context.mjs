/**
 * src/lib/guided-context.mjs
 * Keeps the active call for Guided (last expanded My Calls card or open
 * Workspace) on the device. The stored copy is the call as FieldOps has it
 * (systems and items); the Guided module computes its context from it and the
 * cached catalog each time it opens (docs/fieldops/GUIDED-SPEC.md, Context).
 */

export const GUIDED_CONTEXT_KEY = 'guided:activeCall'
export const GUIDED_RETURN_KEY = 'guided:return'

const TERMINAL_STATUSES = new Set(['completed', 'temporarily', 'cancelled'])

export function activeCallFromVisit (visit) {
  if (!visit?.id) return null
  return {
    visitId: visit.id,
    label: visit.address?.street ?? visit.orderNumber ?? visit.id,
    systems: (visit.systems ?? []).map(system => ({
      indoor: system.indoorModel ?? null,
      outdoor: system.outdoorModel ?? null,
      coil: system.coilModel ?? null,
    })),
    items: (visit._items ?? visit.items ?? []).map(item => ({
      name: item.item_name ?? item.itemName,
      category: item.category,
      quantity: Number(item.quantity ?? 1),
    })),
  }
}

// The call as it is now: the device draft (Workspace edits), else the server
// detail; the stored copy only when neither is reachable (offline open).
export async function resolveActiveCall (saved, { loadDraft, loadDetail }) {
  for (const load of [loadDraft, loadDetail]) {
    const visit = await load(saved.visitId).catch(() => null)
    const call = activeCallFromVisit(visit && { id: saved.visitId, ...visit })
    if (call) return call
  }
  return saved
}

export function pickableCalls (visits = []) {
  return visits
    .filter(visit => visit?.id && !TERMINAL_STATUSES.has(visit.status))
    .map(visit => ({ id: visit.id, label: visit.address?.street ?? visit.orderNumber ?? visit.id }))
}

// A copy stored by v0.1 (zones, equipment) reads as a call with no systems or items.
export function readGuidedContext (storage) {
  try {
    const stored = JSON.parse(storage.getItem(GUIDED_CONTEXT_KEY))
    if (!stored?.visitId) return null
    return { visitId: stored.visitId, label: stored.label, systems: stored.systems ?? [], items: stored.items ?? [] }
  } catch (_) {
    return null
  }
}

export function saveGuidedContext (storage, call) {
  try {
    if (call) storage.setItem(GUIDED_CONTEXT_KEY, JSON.stringify(call))
  } catch (_) {
    // Storage full or blocked: Guided falls back to the call picker.
  }
}
