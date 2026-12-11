// "Other" at Dispatch intake (shared/CATALOG.md, "Other"; LOBBY-CALL-INTAKE-SPEC).
describe('Other at intake', () => {
  let other

  beforeAll(async () => {
    other = await import('../frontend/dispatch/src/lib/intake-other.mjs')
  })

  it('sends "Other" with its name and price, blank price = $0', () => {
    expect(other.intakeAccessories('HZ322, Other', { name: ' Adapter ', price: '25' }))
      .toEqual(['HZ322', { itemName: 'Other', description: 'Adapter', price: 25 }])
    expect(other.intakeAccessories('Other', { name: 'Free adapter', price: '' }))
      .toEqual([{ itemName: 'Other', description: 'Free adapter', price: 0 }])
    expect(other.intakeAccessories('', {})).toEqual([])
  })

  it('needs a name only when "Other" is chosen', () => {
    expect(other.otherNameError('HZ322, Other', '  ')).toBe('Other needs a name')
    expect(other.otherNameError('HZ322, Other', 'Adapter')).toBeNull()
    expect(other.otherNameError('HZ322', '')).toBeNull()
    expect(other.hasOther('Other Fix')).toBe(false)
  })
})
