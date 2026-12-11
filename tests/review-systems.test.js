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

// Equipment not in the catalog (LOBBY-CALL-INTAKE-SPEC, 2026-12-10).
describe('notInCatalog', () => {
  let m
  beforeAll(async () => { m = await import('../frontend/dispatch/src/lib/review-systems.mjs') })
  const options = [{ value: 'ML17KC2-060', label: 'Lennox ML17KC2-060' }]

  it('flags a typed model that matches no catalog model', () => {
    expect(m.notInCatalog('XR13-036', options)).toBe(true)
  })

  it('does not flag a catalog model (any case) or an empty field', () => {
    expect(m.notInCatalog(' ml17kc2-060 ', options)).toBe(false)
    expect(m.notInCatalog('', options)).toBe(false)
    expect(m.notInCatalog(undefined, options)).toBe(false)
  })
})
