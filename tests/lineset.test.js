// W3 Weigh-In + Calc lineset math (frontend/pwa/src/lib/lineset.mjs).
describe('Weigh-In + Calc lineset', () => {
  let m
  let visit

  beforeAll(async () => {
    m = await import('../frontend/pwa/src/lib/lineset.mjs')
    visit = await import('../frontend/pwa/src/lib/workspace-visit.mjs')
  })

  const manufacturers = [
    { name: 'Lennox', oz_per_ft: 0.6, default_length_ft: 30 },
    { name: 'Trane', oz_per_ft: 0.47, default_length_ft: 15 },
  ]
  const equipment = [
    { model: 'ML14KC1-018', brand: 'Lennox', refrigerant: 'R-454B', charges: [{ manufacturer: 'Lennox', length_ft: 15, charge_oz: 78 }, { manufacturer: 'Lennox', length_ft: 30, charge_oz: 92 }] },
    { model: 'NOREF-1', brand: 'Acme', refrigerant: null, charges: [] },
  ]

  it('defaults to the outdoor brand, its default length and oz/ft, and the catalog refrigerant', () => {
    expect(m.linesetDefaults({ manufacturers, equipment, outdoorModel: 'ML14KC1-018' }))
      .toEqual({ manufacturer: 'Lennox', factoryLengthFt: 30, ozPerFt: 0.6, refrigerant: 'R-454B' })
    // Brand not a manufacturer, no catalog refrigerant: nothing preselected, the system's refrigerant if any.
    expect(m.linesetDefaults({ manufacturers, equipment, outdoorModel: 'NOREF-1', refrigerant: 'R-32' }))
      .toEqual({ manufacturer: null, factoryLengthFt: null, ozPerFt: null, refrigerant: 'R-32' })
    expect(m.linesetDefaults({ manufacturers, equipment, outdoorModel: 'Typed model' }).refrigerant).toBeNull()
  })

  it('finds the catalog charge for manufacturer + length, else nothing', () => {
    expect(m.catalogCharge(equipment, 'ML14KC1-018', 'Lennox', 30)).toBe(92)
    expect(m.catalogCharge(equipment, 'ML14KC1-018', 'Lennox', '15')).toBe(78)
    expect(m.catalogCharge(equipment, 'ML14KC1-018', 'Lennox', 25)).toBeNull()
    expect(m.catalogCharge(equipment, 'ML14KC1-018', 'Trane', 15)).toBeNull()
    expect(m.catalogCharge(equipment, 'Typed model', 'Lennox', 30)).toBeNull()
  })

  it('offers the standard lengths plus the manufacturer default and saved values', () => {
    expect(m.lengthOptions()).toEqual([10, 15, 25, 30])
    expect(m.lengthOptions(20, null, '30')).toEqual([10, 15, 20, 25, 30])
  })

  it('computes chargeAdjust, subcooling, deviation and the new total', () => {
    expect(m.chargeAdjust({ rule: null, totalFt: 55, factoryLengthFt: 30, ozPerFt: 0.6 }).oz).toBe(15)
    expect(m.chargeAdjust({ rule: null, totalFt: 12, factoryLengthFt: 15, ozPerFt: 0.47 }).oz).toBe(0)
    expect(m.chargeAdjust({ rule: null, totalFt: '', factoryLengthFt: 30, ozPerFt: 0.6 }).status).toBe('pending')
    expect(m.chargeAdjust({ rule: null, totalFt: 55, factoryLengthFt: 30, ozPerFt: null }).status).toBe('pending')
    expect(m.approxAdjust).toBeUndefined()
    expect(m.subcooling(105, 95)).toBe(10)
    expect(m.subcooling(105, null)).toBeNull()
    expect(m.scDeviation(12, 10)).toBe(2)
    expect(m.newTotalOz(133, 15)).toBe(148)
    expect(m.newTotalOz(null, 15)).toBeNull()
    expect(m.formatLbOz(148)).toBe('9 lb 4 oz')
    expect(m.signed(-2.4)).toBe('−2.4')
    expect(m.signed(15)).toBe('+15')
  })

  it('rounds to one decimal, half away from zero (shared with the Company form)', () => {
    expect([2.35, -2.35, 1.45, -1.45, 0.05, -0.04, 12].map(m.round1)).toEqual([2.4, -2.4, 1.5, -1.5, 0.1, 0, 12])
    // A screen value: (lineset − baseline) × oz/ft = (20 − 15) × 0.47 = 2.35 → 2.4.
    expect(m.chargeAdjust({ rule: null, totalFt: 20, factoryLengthFt: 15, ozPerFt: 0.47 }).oz).toBe(2.4)
    expect(m.subcooling(107.25, 95)).toBe(12.3)
  })

  it('keeps at most one decimal in a typed reading, dropping a second one', () => {
    expect(['12.34', '-2.35', '.25', '107.999'].map(m.oneDecimal)).toEqual(['12.3', '-2.3', '.2', '107.9'])
    expect(['12.3', '12.', '12', '', '-', '-0.5', '1e3'].map(m.oneDecimal)).toEqual(['12.3', '12.', '12', '', '-', '-0.5', '1e3'])
  })

  it('Calc uses the FT1/FT2 marks or the typed total', () => {
    expect(m.calcLength({ ft1: 80, ft2: 25, total: '' })).toEqual({ totalFt: 55, fromMarks: true, marksFt: 55 })
    expect(m.calcLength({ ft1: 25, ft2: 80, total: 20 })).toEqual({ totalFt: 20, fromMarks: false, marksFt: 55 })
    expect(m.calcLength({ ft1: 80, ft2: '', total: '' })).toEqual({ totalFt: null, fromMarks: false, marksFt: null })
  })

  it('marks a system in the Weigh-In switcher once its essentials are filled', () => {
    const draft = { _weighInData: [
      { systemNumber: 1, linesetLength: 40, adjustedOz: 6, liquidLineTemp: 95, condenserSatTemp: 105 },
      { systemNumber: 2, linesetLength: 40, adjustedOz: null, liquidLineTemp: 95, condenserSatTemp: 105 },
    ] }
    expect(visit.weighInEssentialsFilled(draft, 1)).toBe(true)
    expect(visit.weighInEssentialsFilled(draft, 2)).toBe(false)
    expect(visit.weighInEssentialsFilled(draft, 3)).toBe(false)
  })
})
