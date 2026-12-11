// Photo location (docs/shared/PHOTOS-GPS-INTEGRATIONS.md, Call location): the
// call location, else the phone's location when the photo is added, else none
// (a warning on the Report, never a block).

export const LOCATION_TIMEOUT_MS = 8_000

const valid = location => Number.isFinite(Number(location?.lat)) && Number.isFinite(Number(location?.lon)) &&
  location.lat !== null && location.lon !== null

// A fresh reading (up to a minute old), or null when there is none in time.
export function readPhonePosition ({ geolocation = globalThis.navigator?.geolocation, timeoutMs = LOCATION_TIMEOUT_MS } = {}) {
  if (!geolocation) return Promise.resolve(null)
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    const done = value => { clearTimeout(timer); resolve(value) }
    geolocation.getCurrentPosition(
      pos => done({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => done(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    )
  })
}

export async function photoLocation ({ callLocation, phonePosition }) {
  if (valid(callLocation)) {
    return { lat: Number(callLocation.lat), lon: Number(callLocation.lon), capturedAt: callLocation.capturedAt ?? null, source: 'call' }
  }
  try {
    const phone = await phonePosition()
    if (valid(phone)) return { lat: Number(phone.lat), lon: Number(phone.lon), source: 'phone' }
  } catch {}
  return null
}

const fixed5 = value => Number(value).toFixed(5)

export function mapsUrl ({ lat, lon }) {
  return `https://www.google.com/maps?q=${fixed5(lat)},${fixed5(lon)}`
}

// "9:14 am", in the phone's time zone unless one is given.
export function locationTime (iso, timeZone) {
  if (!iso || Number.isNaN(Date.parse(iso))) return ''
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
    .replace(/\s+/u, ' ').toLowerCase()
}

// The note under a photo: where its location came from.
export function photoLocationNote (location, timeZone) {
  if (location?.source === 'call') {
    return ['Location: from call', `${fixed5(location.lat)}, ${fixed5(location.lon)}`, locationTime(location.capturedAt, timeZone)]
      .filter(Boolean).join(' · ')
  }
  if (location?.source === 'phone') return 'Location: from phone — upload while at the job site'
  if (location?.source === 'missing') return 'Location: missing'
  return ''
}

// Choose file accepts any file; only images are kept.
export function isImageFile (file) {
  return typeof file?.type === 'string' && file.type.startsWith('image/')
}
