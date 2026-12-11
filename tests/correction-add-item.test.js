// Corrections "Add item" (shared/CORRECTIONS.md): the new line for a catalog
// accessory or fix; "Other" / "Other Fix" need a name, blank price = $0.
let correctionItemToAdd;
beforeAll(async () => {
  ({ correctionItemToAdd } = await import('../frontend/dispatch/src/lib/corrections.mjs'));
});

const bypass = { item_name: 'Bypass', category: 'accessory', default_price: 5, custom_price: false };
const other = { item_name: 'Other', category: 'accessory', default_price: null, custom_price: true };
const otherFix = { item_name: 'Other Fix', category: 'fix', default_price: null, custom_price: true };
const townFee = { item_name: 'Out of town fee', category: 'accessory', default_price: null, custom_price: true };

describe('correctionItemToAdd', () => {
  it('adds a catalog item at its catalog price', () => {
    expect(correctionItemToAdd(bypass)).toEqual({ itemName: 'Bypass', category: 'accessory', quantity: 1, price: 5, description: '' });
  });

  it('refuses "Other" and "Other Fix" without a name', () => {
    expect(correctionItemToAdd(other, { name: '  ', price: '10' })).toBeNull();
    expect(correctionItemToAdd(otherFix, {})).toBeNull();
  });

  it('keeps the name and price of a named "Other"; blank price is $0', () => {
    expect(correctionItemToAdd(other, { name: ' Drain pan ', price: '12.5' })).toEqual({ itemName: 'Other', category: 'accessory', quantity: 1, price: 12.5, description: 'Drain pan' });
    expect(correctionItemToAdd(otherFix, { name: 'Reroute', price: '' })).toMatchObject({ category: 'fix', price: 0, description: 'Reroute' });
    expect(correctionItemToAdd(otherFix, { name: 'Reroute', price: '0' })).toMatchObject({ price: 0 });
  });

  it('refuses a negative or non-numeric price', () => {
    expect(correctionItemToAdd(other, { name: 'X', price: '-1' })).toBeNull();
    expect(correctionItemToAdd(townFee, { price: 'abc' })).toBeNull();
  });

  it('returns null with no catalog entry', () => {
    expect(correctionItemToAdd(undefined)).toBeNull();
  });
});
