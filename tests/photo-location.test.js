// Photo location order (docs/shared/PHOTOS-GPS-INTEGRATIONS.md, Call location):
// the call location, else the phone's location now, else missing.
describe('photo location', () => {
  let photo

  beforeAll(async () => {
    photo = await import('../frontend/pwa/src/lib/photo-location.mjs')
  })

  const CALL = { lat: 29.4795218, lon: -95.7642912, capturedAt: '2026-12-10T15:14:00.000Z' }

  it('uses the call location and does not ask the phone', async () => {
    const phonePosition = jest.fn(async () => ({ lat: 30, lon: -96 }))
    const result = await photo.photoLocation({ callLocation: CALL, phonePosition })
    expect(result).toEqual({ ...CALL, source: 'call' })
    expect(phonePosition).not.toHaveBeenCalled()
  })

  it('falls back to the phone’s location when the call has none', async () => {
    const result = await photo.photoLocation({ callLocation: null, phonePosition: async () => ({ lat: 30.1, lon: -95.4 }) })
    expect(result).toEqual({ lat: 30.1, lon: -95.4, source: 'phone' })
  })

  it('is missing when neither the call nor the phone has a location', async () => {
    expect(await photo.photoLocation({ callLocation: null, phonePosition: async () => null })).toBeNull()
    expect(await photo.photoLocation({ callLocation: null, phonePosition: async () => { throw new Error('denied') } })).toBeNull()
  })

  it('names the source in the note, with the point and time for the call', () => {
    expect(photo.photoLocationNote({ ...CALL, source: 'call' }, 'America/Chicago')).toBe('Location: from call · 29.47952, -95.76429 · 9:14 am')
    expect(photo.photoLocationNote({ lat: 30, lon: -96, source: 'phone' })).toBe('Location: from phone — upload while at the job site')
    expect(photo.photoLocationNote({ source: 'missing' })).toBe('Location: missing')
    expect(photo.photoLocationNote(null)).toBe('')
  })

  it('links a point to Google Maps with 5 decimals', () => {
    expect(photo.mapsUrl(CALL)).toBe('https://www.google.com/maps?q=29.47952,-95.76429')
  })

  it('gives up on the phone after the timeout', async () => {
    jest.useFakeTimers()
    try {
      const pending = photo.readPhonePosition({ geolocation: { getCurrentPosition () {} }, timeoutMs: 8000 })
      jest.advanceTimersByTime(8000)
      expect(await pending).toBeNull()
    } finally { jest.useRealTimers() }
  })

  it('accepts only images from Choose file', () => {
    expect(photo.isImageFile({ type: 'image/jpeg' })).toBe(true)
    expect(photo.isImageFile({ type: 'application/pdf' })).toBe(false)
    expect(photo.isImageFile({ type: '' })).toBe(false)
  })
})
