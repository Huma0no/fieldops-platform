// Call location (docs/shared/PHOTOS-GPS-INTEGRATIONS.md, Call location): one
// per visit, captured on the phone at Start (only when the call has none) or
// with Mark location / Mark again (replaces). It is saved in the Local Visit
// Draft at once and sent when the server answers, like a pending Start
// (docs/OFFLINE-FIRST-CONTRACT.md).
import { api } from '../../../shared/api.js'
import { getActiveTechnicianId, getLocalVisitDraft, saveLocalVisitDraft } from './db.js'
import { readPhonePosition } from './photo-location.mjs'

const keyFor = technicianId => `fo:pendingLocations:${technicianId}`
const DELIVERY_TIMEOUT_MS = 15_000
const isNetworkFailure = error => error?.status == null

export function readPendingLocations (storage, technicianId) {
  try {
    const pending = JSON.parse(storage.getItem(keyFor(technicianId)) ?? '{}')
    return pending && typeof pending === 'object' && !Array.isArray(pending) ? pending : {}
  } catch (_) {
    return {}
  }
}

function writePendingLocations (storage, technicianId, pending) {
  if (Object.keys(pending).length) storage.setItem(keyFor(technicianId), JSON.stringify(pending))
  else storage.removeItem(keyFor(technicianId))
}

const defaultSend = (visitId, body) => api.post(`/visits/${visitId}/location`, body, { timeoutMs: DELIVERY_TIMEOUT_MS })

// Returns the call's location after the capture: the one it already had when
// a Start capture (replace false) finds one, the new one, or null when the
// phone gave no reading.
export async function markCallLocation (visitId, {
  replace = false,
  current = null,
  reading = null,
  storage = localStorage,
  technicianId = getActiveTechnicianId(),
  position = readPhonePosition,
  now = () => new Date().toISOString(),
  getDraft = getLocalVisitDraft,
  saveDraft = saveLocalVisitDraft,
  send = defaultSend,
} = {}) {
  const draft = await getDraft(visitId, technicianId)
  const known = draft?.location ?? current
  if (!replace && known) return known
  const phone = await (reading ?? position())
  if (!phone) return null
  const location = { lat: phone.lat, lon: phone.lon, capturedAt: now() }
  // Read again: the draft may have been saved during the reading.
  const latest = draft ? await getDraft(visitId, technicianId) : null
  if (latest) {
    latest.location = location
    await saveDraft(latest, technicianId)
  }
  const pending = readPendingLocations(storage, technicianId)
  pending[visitId] = { ...location, replace: replace || Boolean(pending[visitId]?.replace) }
  writePendingLocations(storage, technicianId, pending)
  void flushPendingLocations({ storage, technicianId, send }).catch(error => console.error('Location send failed:', error))
  return location
}

export async function flushPendingLocations ({
  storage = localStorage,
  technicianId = getActiveTechnicianId(),
  send = defaultSend,
} = {}) {
  if (!technicianId) return
  for (const [visitId, entry] of Object.entries(readPendingLocations(storage, technicianId))) {
    try {
      await send(visitId, entry)
    } catch (error) {
      // Still offline or signed out: keep it for the next attempt. Any other
      // answer (not this technician's call, invalid) leaves nothing to send.
      if (isNetworkFailure(error) || error.status === 401) return
    }
    const pending = readPendingLocations(storage, technicianId)
    // A newer capture made meanwhile stays for the next attempt.
    if (pending[visitId]?.capturedAt === entry.capturedAt) {
      delete pending[visitId]
      writePendingLocations(storage, technicianId, pending)
    }
  }
}

let retryStarted = false

export function startPendingLocationRetry () {
  if (retryStarted || typeof window === 'undefined') return
  retryStarted = true
  const flush = () => { void flushPendingLocations().catch(error => console.error('Pending location retry failed:', error)) }
  window.addEventListener('online', flush)
  // Behind a VPN 'online' may never fire; a successful sync proves the server answers.
  window.addEventListener('sync:update', flush)
  flush()
}
