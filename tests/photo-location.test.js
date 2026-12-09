const fs = require('fs')
const path = require('path')
const piexif = require('piexifjs')

// SCALE/FAN location order (docs/shared/PHOTOS-GPS-INTEGRATIONS.md): the
// original file's EXIF GPS, else the phone's location now, else missing.
describe('photo location', () => {
  let photo

  beforeAll(async () => {
    photo = await import('../frontend/pwa/src/lib/photo-location.mjs')
  })

  const phoneAt = (lat, lon) => jest.fn(async () => ({ lat, lon }))

  it('uses the photo’s EXIF GPS first and does not ask the phone', async () => {
    const phonePosition = phoneAt(30, -96)
    const result = await photo.photoLocation('file', { readGps: async () => ({ latitude: 29.7604321, longitude: -95.3698765 }), phonePosition })
    expect(result).toEqual({ lat: '29.760432', lon: '-95.369877', source: 'photo' })
    expect(phonePosition).not.toHaveBeenCalled()
  })

  it('falls back to the phone’s location when the photo has no GPS or cannot be read', async () => {
    for (const readGps of [async () => undefined, async () => { throw new Error('not a JPEG') }]) {
      const result = await photo.photoLocation('file', { readGps, phonePosition: phoneAt(30.1, -95.4) })
      expect(result).toEqual({ lat: '30.100000', lon: '-95.400000', source: 'phone' })
    }
  })

  it('is missing when neither the photo nor the phone has a location', async () => {
    const none = await photo.photoLocation('file', { readGps: async () => null, phonePosition: async () => null })
    const failed = await photo.photoLocation('file', { readGps: async () => null, phonePosition: async () => { throw new Error('denied') } })
    expect(none).toBeNull()
    expect(failed).toBeNull()
  })

  it('names the source in the note shown on the photo', () => {
    expect(photo.photoLocationNote('photo')).toBe('Location: from photo')
    expect(photo.photoLocationNote('phone')).toBe('Location: from phone — upload while at the job site')
    expect(photo.photoLocationNote('missing')).toBe('Location: missing')
    expect(photo.photoLocationNote(undefined)).toBe('')
  })

  it('accepts only images from Choose file', () => {
    expect(photo.isImageFile({ type: 'image/jpeg' })).toBe(true)
    expect(photo.isImageFile({ type: 'application/pdf' })).toBe(false)
    expect(photo.isImageFile({ type: '' })).toBe(false)
  })

  it('reads EXIF GPS with the bundled reader, with no network', async () => {
    const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64').toString('binary')
    const gps = {
      [piexif.GPSIFD.GPSLatitudeRef]: 'N', [piexif.GPSIFD.GPSLatitude]: piexif.GPSHelper.degToDmsRational(29.76),
      [piexif.GPSIFD.GPSLongitudeRef]: 'W', [piexif.GPSIFD.GPSLongitude]: piexif.GPSHelper.degToDmsRational(95.37),
    }
    const withGps = new Uint8Array(Buffer.from(piexif.insert(piexif.dump({ GPS: gps }), jpeg), 'binary'))
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    try {
      const result = await photo.photoLocation(withGps, { phonePosition: async () => null })
      expect(result).toEqual({ lat: '29.760000', lon: '-95.370000', source: 'photo' })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally { fetchSpy.mockRestore() }

    // The reader is a local file the service worker precaches.
    const sw = fs.readFileSync(path.join(__dirname, '../frontend/pwa/sw.js'), 'utf8')
    expect(sw).toContain("'/src/vendor/exifr-lite.mjs'")
    expect(sw).toContain("'/src/lib/photo-location.mjs'")
  })
})
