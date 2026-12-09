// SCALE/FAN photo location (docs/shared/PHOTOS-GPS-INTEGRATIONS.md): the
// original file's EXIF GPS, else the phone's location when the photo is added,
// else none (a warning on the Report, never a block).

// The EXIF reader is bundled and precached, so it works offline.
async function readExifGps (file) {
  const exifr = await import('../vendor/exifr-lite.mjs')
  return exifr.gps(file)
}

const coord = value => Number(value).toFixed(6)
const valid = value => value != null && Number.isFinite(Number(value))

export async function photoLocation (file, { readGps = readExifGps, phonePosition }) {
  try {
    const exif = await readGps(file)
    if (valid(exif?.latitude) && valid(exif?.longitude)) return { lat: coord(exif.latitude), lon: coord(exif.longitude), source: 'photo' }
  } catch {}
  try {
    const phone = await phonePosition()
    if (valid(phone?.lat) && valid(phone?.lon)) return { lat: coord(phone.lat), lon: coord(phone.lon), source: 'phone' }
  } catch {}
  return null
}

const NOTES = {
  photo: 'Location: from photo',
  phone: 'Location: from phone — upload while at the job site',
  missing: 'Location: missing',
}

export function photoLocationNote (source) {
  return NOTES[source] ?? ''
}

// Choose file accepts any file; only images are kept.
export function isImageFile (file) {
  return typeof file?.type === 'string' && file.type.startsWith('image/')
}
