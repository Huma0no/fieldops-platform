// "Other" always has a name; a nameless legacy line is named and priced in the
// Workspace (shared/CATALOG.md, "Other"; fieldops/workspace/ACC-SPEC.md).
describe('Other in the Workspace', () => {
  let drafts

  beforeAll(async () => {
    drafts = await import('../frontend/pwa/src/lib/workspace-visit.mjs')
  })

  const intakeOther = () => ({ id: 'srv-1', item_name: 'Other', category: 'accessory', description: null, quantity: 1, price: 0, tech_supplied: true })

  it('marks an Other with no name as nameless, whatever its price', () => {
    expect(drafts.isNamelessOther(intakeOther())).toBe(true)
    expect(drafts.isNamelessOther({ ...intakeOther(), price: 25 })).toBe(true)
    expect(drafts.isNamelessOther({ ...intakeOther(), description: 'Free adapter' })).toBe(false)
    expect(drafts.isNamelessOther({ ...intakeOther(), item_name: 'HZ322', price: 0 })).toBe(false)
  })

  it('reads the name + price form: name required, blank price = $0 for an Other', () => {
    expect(drafts.readCustomPriceForm({ itemName: 'Other', name: ' Adapter ', price: '' })).toEqual({ price: 0, description: 'Adapter' })
    expect(drafts.readCustomPriceForm({ itemName: 'Other Fix', name: 'Wire', price: '12.5' })).toEqual({ price: 12.5, description: 'Wire' })
    expect(drafts.readCustomPriceForm({ itemName: 'Other', name: '  ', price: '10' })).toBeNull()
    expect(drafts.readCustomPriceForm({ itemName: 'Other', name: 'x', price: '-1' })).toBeNull()
    // Other custom-price items keep a required price.
    expect(drafts.readCustomPriceForm({ itemName: 'Out of town fee', price: '' })).toBeNull()
    expect(drafts.readCustomPriceForm({ itemName: 'Out of town fee', price: '35' })).toEqual({ price: 35, description: undefined })
  })

  it('replaces only that line with the price and description entered, keeping its quantity', () => {
    const other = { ...intakeOther(), quantity: 2 }
    const draft = { _items: [other, { ...intakeOther(), id: 'srv-2', price: 15, description: 'Wire nut' }] }
    expect(drafts.setLocalVisitDraftItemPrice(draft, 'srv-1', { price: 40, description: 'Thermostat adapter' })).toBe(true)
    expect(draft._items).toEqual([
      { ...other, price: 40, description: 'Thermostat adapter' },
      expect.objectContaining({ id: 'srv-2', price: 15, description: 'Wire nut' }),
    ])
    expect(draft.dirty).toBe(true)
    expect(draft.pricingStatus).toBe('pending')
  })

  it('changes nothing for an unknown line', () => {
    const draft = { _items: [intakeOther()] }
    expect(drafts.setLocalVisitDraftItemPrice(draft, 'missing', { price: 40, description: 'x' })).toBe(false)
    expect(draft._items[0].price).toBe(0)
  })
})

// ACC-SPEC: × on an Other line removes that line only.
describe('Removing one Other line', () => {
  let drafts

  beforeAll(async () => {
    drafts = await import('../frontend/pwa/src/lib/workspace-visit.mjs')
  })

  it('keeps the other Other lines and the rest of the visit', () => {
    const draft = { _items: [
      { id: 'o-1', item_name: 'Other', category: 'accessory', description: null, quantity: 1, price: 0 },
      { id: 'o-2', item_name: 'Other', category: 'accessory', description: 'Wire nut', quantity: 1, price: 15 },
      { id: 'h-1', item_name: 'HZ322', category: 'accessory', quantity: 1, price: 250 },
    ] }
    drafts.removeLocalVisitDraftItem(draft, 'o-1')
    expect(draft._items.map(item => item.id)).toEqual(['o-2', 'h-1'])
    expect(draft.dirty).toBe(true)
  })

  it('still removes a non-repeatable item by name', () => {
    const draft = { _items: [
      { id: 'h-1', item_name: 'HZ322', category: 'accessory', quantity: 1, price: 250 },
      { id: 'h-2', item_name: 'HZ322', category: 'accessory', quantity: 1, price: 250 },
      { id: 'o-1', item_name: 'Other', category: 'accessory', description: 'Adapter', quantity: 1, price: 20 },
    ] }
    drafts.removeLocalVisitDraftItem(draft, 'h-1')
    expect(draft._items.map(item => item.id)).toEqual(['o-1'])
  })
})
