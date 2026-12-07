// D9-01: PDF review always shows the systems block (frontend/dispatch/src/lib/review-systems.mjs,
// dispatch/LOBBY-CALL-INTAKE-SPEC.md, PDF route sheets).
describe('PDF review systems', () => {
  let m

  beforeAll(async () => {
    m = await import('../frontend/dispatch/src/lib/review-systems.mjs')
  })

  const EMPTY = { indoorModel: '', outdoorModel: '', coilModel: '' }

  it('shows one empty system when no equipment line was read', () => {
    expect(m.reviewSystems([])).toEqual([EMPTY])
    expect(m.reviewSystems(undefined)).toEqual([EMPTY])
  })

  it('shows the extracted systems as editable copies', () => {
    const extracted = [{ indoorModel: 'ML180UH110V60C', outdoorModel: 'ML17KC2-060', coilModel: 'CK40HT-51/61' }]
    const systems = m.reviewSystems(extracted)
    expect(systems).toEqual(extracted)
    expect(systems[0]).not.toBe(extracted[0])
  })

  it('adds an empty system', () => {
    expect(m.emptySystem()).toEqual(EMPTY)
  })
})
