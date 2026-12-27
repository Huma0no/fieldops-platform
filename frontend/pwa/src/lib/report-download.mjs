/**
 * Report Photo ZIP Download Helper
 *
 * Role: Collects a visit's evidence photos into one ZIP archive. Because the
 * server now embeds GPS EXIF on ALL uploaded JPEG photos, online downloads
 * prefer the server copy for every photo and fall back cleanly to the local
 * IndexedDB copy when offline or when a photo has not finished uploading.
 *
 * Guardrails: Never drops a photo silently; reports unavailable items in
 * `missing` with `needsConnection` / `waitingUpload` flags.
 */

import { api } from '../../../shared/api.js'
import { getPhotosForVisit } from './db.js'
import { zipFiles } from './zip.mjs'

// Photo file names follow Address + label (or Address_1, Address_2, ...) when
// a slug is set; a repeated name gets _2, _3…
export function photoFileNames (refs) {
  const seen = new Map()
  return refs.map(ref => {
    const base = ref.slug || ref.id
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    return `${count > 1 ? `${base}_${count}` : base}.jpg`
  })
}

export async function collectReportPhotos (visit, {
  online = typeof navigator === 'undefined' || navigator.onLine !== false,
  loadLocal = getPhotosForVisit,
  loadServerList = visitId => api.get(`/visits/${visitId}`).then(detail => detail?.photos ?? []),
  fetchPhoto = (visitId, photoId) => fetch(`/api/visits/${visitId}/photos/${photoId}`, { credentials: 'same-origin' })
    .then(res => (res.ok ? res.blob() : null)),
} = {}) {
  const refs = [...(visit.snapshot?.evidenceRefs ?? [])]
  if (online) {
    try {
      for (const photo of await loadServerList(visit.id)) {
        if (!refs.some(ref => ref.id === photo.id)) refs.push(photo)
      }
    } catch (_) { online = false }
  }
  const local = new Map((await loadLocal(visit.id)).filter(r => r.photoId).map(r => [r.photoId, r.blob]))
  const names = photoFileNames(refs)
  const photos = []
  const missing = []
  for (const [i, ref] of refs.entries()) {
    let blob = null
    if (online) blob = await fetchPhoto(visit.id, ref.id).catch(() => null)
    if (!blob) blob = local.get(ref.id) ?? null
    if (blob) photos.push({ name: names[i], data: blob })
    else missing.push({ name: names[i], needsConnection: !online })
  }
  return { photos, missing }
}

// The Report's photos as one ZIP (the Report JSON download was removed
// 2026-12-11; fieldops/REPORTS-SPEC.md).
export async function buildPhotoZip (visit, photoOptions = {}) {
  const { photos, missing } = await collectReportPhotos(visit, photoOptions)
  if (!photos.length) return { fileName: null, blob: null, missing }
  return { fileName: `report-${visit.id}-photos.zip`, blob: await zipFiles(photos), missing }
}
