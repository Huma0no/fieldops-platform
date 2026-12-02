// Start without a connection (docs/OFFLINE-FIRST-CONTRACT.md): the visit is
// marked started in its Local Visit Draft at once, and the Start itself is
// recorded and sent when the server is reachable again — Dispatch sees
// "in progress" then.
import { api } from '../../../shared/api.js'
import { getActiveTechnicianId, getLocalVisitDraft, saveLocalVisitDraft } from './db.js'

const keyFor = technicianId => `fo:pendingStarts:${technicianId}`

export function readPendingStarts (storage, technicianId) {
  try {
    const ids = JSON.parse(storage.getItem(keyFor(technicianId)) ?? '[]')
    return Array.isArray(ids) ? ids : []
  } catch (_) {
    return []
  }
}

function writePendingStarts (storage, technicianId, ids) {
  if (ids.length) storage.setItem(keyFor(technicianId), JSON.stringify(ids))
  else storage.removeItem(keyFor(technicianId))
}

export function recordPendingStart (storage, technicianId, visitId) {
  const ids = readPendingStarts(storage, technicianId)
  if (!ids.includes(visitId)) writePendingStarts(storage, technicianId, [...ids, visitId])
}

// D5-01: with a downloaded draft, wait this long for the server, then start on
// the phone. Without one the server is the only way, so it gets longer.
const START_WAIT_MS = 3_000
const DELIVERY_TIMEOUT_MS = 15_000

// A network failure (or no answer in time) has no HTTP status; any server answer does.
const isNetworkFailure = error => error?.status == null

export async function startVisitLocalFirst (visitId, {
  storage = localStorage,
  technicianId = getActiveTechnicianId(),
  startVisit = (id, timeoutMs) => api.post(`/visits/${id}/start`, null, { timeoutMs }),
  getDraft = getLocalVisitDraft,
  saveDraft = saveLocalVisitDraft,
} = {}) {
  const draft = await getDraft(visitId, technicianId)
  try {
    await startVisit(visitId, draft ? START_WAIT_MS : DELIVERY_TIMEOUT_MS)
  } catch (error) {
    // Without a downloaded draft there is nothing to work on offline.
    if (!isNetworkFailure(error) || !draft) throw error
    recordPendingStart(storage, technicianId, visitId)
  }
  if (draft) {
    draft.status = 'in_progress'
    await saveDraft(draft, technicianId)
  }
}

export async function flushPendingStarts ({
  storage = localStorage,
  technicianId = getActiveTechnicianId(),
  startVisit = id => api.post(`/visits/${id}/start`, null, { timeoutMs: DELIVERY_TIMEOUT_MS }),
} = {}) {
  if (!technicianId) return
  for (const visitId of readPendingStarts(storage, technicianId)) {
    try {
      await startVisit(visitId)
    } catch (error) {
      // Still offline or signed out: keep it for the next attempt. Any other
      // answer (already started, already finished) means nothing is left to send.
      if (isNetworkFailure(error) || error.status === 401) return
    }
    writePendingStarts(storage, technicianId, readPendingStarts(storage, technicianId).filter(id => id !== visitId))
  }
}

let retryStarted = false

export function startPendingStartRetry () {
  if (retryStarted || typeof window === 'undefined') return
  retryStarted = true
  const flush = () => { void flushPendingStarts().catch(error => console.error('Pending Start retry failed:', error)) }
  window.addEventListener('online', flush)
  // Behind a VPN 'online' may never fire; a successful sync proves the server answers.
  window.addEventListener('sync:update', flush)
  flush()
}
