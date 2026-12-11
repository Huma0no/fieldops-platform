// Dispatch usage reports (docs/dispatch/REPORTS-SPEC.md): labels and totals.
let lib;
beforeAll(async () => {
  lib = await import('../frontend/dispatch/src/lib/usage-reports.mjs');
});

describe('lbOz', () => {
  it('shows pounds and ounces, ounces alone under a pound', () => {
    expect(lib.lbOz(23)).toBe('1 lb 7 oz');
    expect(lib.lbOz(32)).toBe('2 lb 0 oz');
    expect(lib.lbOz(10.5)).toBe('10.5 oz');
    expect(lib.lbOz(18.2)).toBe('1 lb 2.2 oz');
    expect(lib.lbOz(0)).toBe('0 oz');
  });

  it('rounds to one decimal before splitting and marks a negative amount', () => {
    expect(lib.lbOz(31.96)).toBe('2 lb 0 oz');
    expect(lib.lbOz(-3)).toBe('−3 oz');
  });

  it('shows a dash when there is no amount', () => {
    expect(lib.lbOz(null)).toBe('—');
    expect(lib.lbOz('abc')).toBe('—');
  });
});

describe('accessories & thermostats', () => {
  const rows = [
    { items: [{ itemName: 'T-6', category: 'thermostat', quantity: 2 }, { itemName: 'Float Switch', category: 'accessory', quantity: 1 }] },
    { items: [{ itemName: 'Float Switch', category: 'accessory', quantity: 2 }, { itemName: 'Other', category: 'accessory', description: 'Drain pan', quantity: 1 }] },
  ];

  it('lists a visit\'s restock with quantities, an "Other" by its name', () => {
    expect(lib.restockLabel(rows[0].items)).toBe('T-6 ×2, Float Switch ×1');
    expect(lib.restockLabel(rows[1].items)).toBe('Float Switch ×2, Other: Drain pan ×1');
  });

  it('sums each item over the rows, thermostats first', () => {
    expect(lib.itemSummary(rows)).toEqual([
      { label: 'T-6', category: 'thermostat', quantity: 2 },
      { label: 'Float Switch', category: 'accessory', quantity: 3 },
      { label: 'Other: Drain pan', category: 'accessory', quantity: 1 },
    ]);
    expect(lib.itemSummary([])).toEqual([]);
  });
});

describe('refrigerant', () => {
  const rows = [
    { refrigerant: 'R-454B', adjustedOz: 10.5 },
    { refrigerant: null, adjustedOz: 4 },
    { refrigerant: 'R-32', adjustedOz: 12 },
    { refrigerant: 'R-32', adjustedOz: 23 },
    { refrigerant: 'R-32', adjustedOz: null },
  ];

  it('lists the types found, Unknown last', () => {
    expect(lib.refrigerantTypes(rows)).toEqual(['R-32', 'R-454B', 'Unknown']);
  });

  it('totals the rows in lb oz and oz; a missing amount adds 0', () => {
    const r32 = rows.filter(row => lib.refrigerantTypeOf(row) === 'R-32');
    expect(lib.refrigerantTotal(r32)).toEqual({ oz: 35, label: '2 lb 3 oz · 35 oz' });
    expect(lib.refrigerantTotal([])).toEqual({ oz: 0, label: '0 oz · 0 oz' });
  });
});
