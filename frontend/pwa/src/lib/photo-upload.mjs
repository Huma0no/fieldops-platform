/**
 * Local-First Photo Evidence & Sequential Batch Upload Pipeline
 *
 * Role: Stores captured/picked photos immediately in IndexedDB, compresses
 * images sequentially (one-by-one, never `Promise.all`), builds `Address +
 * label` slugs, and uploads pending photos sequentially in the background so a
 * dropped connection only affects the failed photo.
 *
 * Guardrails: Shared by both `workspace.js` (Notes `+ Add photos`) and
 * `job-card.js` (`⋯` menu `Add photos`). Never deletes a failed/rejected photo
 * from IndexedDB unseen. Maintains a per-visit upload status `Map` and emits
 * `photo:upload-state` custom events so inline thumbnails and the job-card
 * menu stay accurate across open/close and background uploads. Flushes queued
 * offline photo deletions (`DELETE /visits/:id/photos/:photoId`) so server
 * `visit_photos` stays synced.
 */

import { api } from '../../../shared/api.js'
import { deleteUploadedPhotosBefore, getActiveTechnicianId, getPendingPhotos, markPhotoUploaded, savePendingPhoto } from './db.js'

// A sent photo stays on the phone this long, so its Report can be downloaded
// offline with its photos.
export const KEEP_SENT_PHOTOS_MS = 7 * 24 * 60 * 60 * 1000

const sanitizeSegment = value => String(value ?? '')
  .trim()
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '')

// Same file name the server builds: {ADDRESS}_{TAG}[_SYS{n}].
export function photoSlug (street, tag, systemNumber) {
  const base = `${street ?? ''}_${tag}`.toUpperCase().replace(/\s+/g, '_')
  return systemNumber ? `${base}_SYS${systemNumber}` : base
}

// File name for labeled batch photos: {ADDRESS}_{LABEL} when a label is set,
// otherwise {ADDRESS}_{INDEX}.
export function photoLabelSlug (street, label, fallbackIndex = 1) {
  const addr = sanitizeSegment(street) || 'PHOTO'
  const cleanLabel = sanitizeSegment(label)
  return cleanLabel ? `${addr}_${cleanLabel}` : `${addr}_${fallbackIndex}`
}

function newPhotoId () {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return `photo-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export async function compressImageFile (file, maxPx = 1600, quality = 0.8) {
  return new Promise(resolve => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(blob => resolve(blob ?? file), 'image/jpeg', quality)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(file)
    }
    img.src = url
  })
}

// Keeps the photo and returns the evidence reference for the draft.
export async function keepPhoto ({
  visitId, technicianId = getActiveTechnicianId(), blob, fileName = null,
  tag, category, systemNumber = null, label = null, street, lat = null, lon = null,
  slug: explicitSlug = null,
  save = savePendingPhoto,
}) {
  const photoId = newPhotoId()
  const slug = explicitSlug || photoSlug(street, tag, systemNumber)
  await save({ photoId, visitId, blob, fileName, tag, category, systemNumber, label, slug, lat, lon, capturedAt: new Date().toISOString() }, technicianId)
  return { id: photoId, slug, tag, label, category, systemNumber, storedAt: null }
}

// Compresses and persists a batch of selected files strictly sequentially.
export async function batchKeepPhotos ({
  files,
  visitId,
  street,
  technicianId = getActiveTechnicianId(),
  coords = null,
  startIndex = 1,
  tag = 'NOTE_PHOTO',
  category = 'site_evidence',
  compress = compressImageFile,
  onSaved = null,
}) {
  const savedRefs = []
  let idx = startIndex
  for (const file of files) {
    if (!file) continue
    const isImage = file.type?.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(file.name ?? '')
    if (!isImage) continue
    const blob = await compress(file)
    const slug = photoLabelSlug(street, '', idx++)
    const ref = await keepPhoto({
      visitId,
      technicianId,
      blob,
      fileName: file.name,
      tag,
      category,
      street,
      slug,
      lat: coords?.lat ?? null,
      lon: coords?.lon ?? null,
    })
    savedRefs.push({ ref, blob })
    if (onSaved) onSaved(ref, blob)
  }
  return savedRefs
}

const activeUploadIds = new Set()
const failedUploadIds = new Set()
const visitUploadProgress = new Map()

export function getPhotoUploadState (photoId) {
  if (activeUploadIds.has(photoId)) return 'uploading'
  if (failedUploadIds.has(photoId)) return 'error'
  return null
}

export function getVisitPhotoProgress (visitId) {
  if (!visitId) return null
  const entry = visitUploadProgress.get(visitId)
  return entry ? { ...entry } : null
}

export function seedVisitPhotoProgress (visitId, pendingCount) {
  if (!visitId) return null
  const existing = visitUploadProgress.get(visitId)
  if (pendingCount <= 0) return existing ? { ...existing } : null
  if (!existing || (!existing.active && existing.done >= existing.total)) {
    const next = { total: pendingCount, done: 0, failed: 0, active: false }
    visitUploadProgress.set(visitId, next)
    return { ...next }
  }
  const minTotal = existing.done + existing.failed + pendingCount
  if (minTotal > existing.total) existing.total = minTotal
  return { ...existing }
}

const queuedPhotoDeletes = new Map() // visitId -> Set(photoId)

export function queuePhotoDelete (visitId, photoId) {
  if (!visitId || !photoId) return
  if (!queuedPhotoDeletes.has(visitId)) queuedPhotoDeletes.set(visitId, new Set())
  queuedPhotoDeletes.get(visitId).add(photoId)
}

export async function flushPendingPhotoDeletes (visit = null, {
  remove = (visitId, photoId) => api.delete(`/visits/${visitId}/photos/${photoId}`),
} = {}) {
  const targetVisits = visit?.id
    ? [[visit.id, new Set([...(visit._pendingPhotoDeletes ?? []), ...(queuedPhotoDeletes.get(visit.id) ?? [])])]]
    : [...queuedPhotoDeletes.entries()].map(([id, set]) => [id, new Set(set)])

  for (const [visitId, ids] of targetVisits) {
    if (!ids.size) continue
    for (const photoId of ids) {
      try {
        await remove(visitId, photoId)
        queuedPhotoDeletes.get(visitId)?.delete(photoId)
        if (queuedPhotoDeletes.get(visitId)?.size === 0) queuedPhotoDeletes.delete(visitId)
        if (visit?.id === visitId && Array.isArray(visit._pendingPhotoDeletes)) {
          visit._pendingPhotoDeletes = visit._pendingPhotoDeletes.filter(id => id !== photoId)
        }
      } catch (err) {
        if (err?.status === 404) {
          queuedPhotoDeletes.get(visitId)?.delete(photoId)
          if (visit?.id === visitId && Array.isArray(visit._pendingPhotoDeletes)) {
            visit._pendingPhotoDeletes = visit._pendingPhotoDeletes.filter(id => id !== photoId)
          }
        }
      }
    }
  }
}

function emitUploadState (photoId, status, visitId = null) {
  if (typeof window === 'undefined') return
  const progress = visitId ? getVisitPhotoProgress(visitId) : null
  window.dispatchEvent(new CustomEvent('photo:upload-state', { detail: { photoId, visitId, status, progress } }))
}

let uploading = null
// The last run ended without a server answer (D5-01).
let unanswered = false
const UPLOAD_TIMEOUT_MS = 60_000

export function uploadPendingPhotos ({
  technicianId = getActiveTechnicianId(),
  load = getPendingPhotos,
  markUploaded = markPhotoUploaded,
  send = (visitId, form) => api.upload(`/visits/${visitId}/photos`, form, { timeoutMs: UPLOAD_TIMEOUT_MS }),
} = {}) {
  if (uploading) return uploading
  uploading = (async () => {
    unanswered = false
    if (!technicianId) return
    const pending = await load(technicianId)
    const pendingByVisit = new Map()
    for (const record of pending) {
      pendingByVisit.set(record.visitId, (pendingByVisit.get(record.visitId) ?? 0) + 1)
    }
    for (const [vId, count] of pendingByVisit.entries()) {
      const existing = visitUploadProgress.get(vId)
      if (!existing || (!existing.active && existing.done >= existing.total)) {
        visitUploadProgress.set(vId, { total: count, done: 0, failed: 0, active: true })
      } else {
        existing.active = true
        existing.total = Math.max(existing.total, existing.done + count)
        existing.failed = Math.max(0, existing.failed)
      }
    }

    for (const record of pending) {
      const form = new FormData()
      form.append('photo', record.blob, record.fileName ?? `${record.slug}.jpg`)
      form.append('photoId', record.photoId)
      form.append('tag', record.tag)
      form.append('category', record.category)
      form.append('slug', record.slug)
      if (record.systemNumber != null) form.append('systemNumber', String(record.systemNumber))
      if (record.label) form.append('label', record.label)
      if (record.lat != null && record.lon != null) {
        form.append('lat', String(record.lat))
        form.append('lon', String(record.lon))
      }
      activeUploadIds.add(record.photoId)
      failedUploadIds.delete(record.photoId)
      emitUploadState(record.photoId, 'uploading', record.visitId)
      try {
        await send(record.visitId, form)
        await markUploaded(record.id)
        activeUploadIds.delete(record.photoId)
        failedUploadIds.delete(record.photoId)
        const prog = visitUploadProgress.get(record.visitId)
        if (prog) {
          prog.done = Math.min(prog.total, prog.done + 1)
          if (prog.done + prog.failed >= prog.total) prog.active = false
        }
        emitUploadState(record.photoId, 'uploaded', record.visitId)
      } catch (error) {
        activeUploadIds.delete(record.photoId)
        failedUploadIds.add(record.photoId)
        const prog = visitUploadProgress.get(record.visitId)
        if (prog) {
          prog.failed += 1
          prog.active = false
        }
        emitUploadState(record.photoId, 'error', record.visitId)
        // Offline or signed out: stop and retry later. A rejected photo stays
        // on the phone (never deleted unseen) and is retried next time.
        unanswered = error?.status == null
        if (unanswered || error.status === 401) return
        console.error('Photo upload rejected:', record.photoId, error)
      }
    }
    for (const prog of visitUploadProgress.values()) {
      if (prog.active && prog.done + prog.failed >= prog.total) prog.active = false
    }
    if (queuedPhotoDeletes.size > 0) {
      await flushPendingPhotoDeletes().catch(() => {})
    }
  })().finally(() => { uploading = null })
  return uploading
}

let retryStarted = false
let retryTimer = null
const RETRY_MS = 60_000

// Uploads on start and on reconnect; while photos are still waiting and the
// device is online (e.g. after a server error), tries again every minute.
export function startPhotoUploadRetry () {
  if (retryStarted || typeof window === 'undefined') return
  retryStarted = true
  const upload = async () => {
    clearTimeout(retryTimer)
    try {
      await deleteUploadedPhotosBefore(Date.now() - KEEP_SENT_PHOTOS_MS)
      await uploadPendingPhotos()
      const waiting = await getPendingPhotos()
      if (waiting.length && navigator.onLine !== false) retryTimer = setTimeout(upload, RETRY_MS)
    } catch (error) {
      console.error('Photo upload retry failed:', error)
    }
  }
  window.addEventListener('online', upload)
  // Behind a VPN 'online' may never fire; a successful sync proves the server
  // answers. Rejected photos keep the slower retry above.
  window.addEventListener('sync:update', () => { if (unanswered) void upload() })
  void upload()
}
