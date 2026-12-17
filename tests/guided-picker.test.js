const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const call = {
  visitId: 'visit-1',
  label: '111326 TEST',
  systems: [{ indoor: 'DR96TC0603BN', outdoor: 'DC6VSS3610', coil: 'CHPEA3626C3' }],
  items: [
    { name: 'UT3000', category: 'accessory', quantity: 1 },
    { name: 'DAPC', category: 'accessory', quantity: 1 },
    { name: 'EEV Wire', category: 'accessory', quantity: 1 },
    { name: 'FIN180P', category: 'accessory', quantity: 1 },
    { name: 'Float Switch', category: 'accessory', quantity: 1 },
    { name: 'Daikin One', category: 'thermostat', quantity: 2 },
  ],
};

describe('Guided equipment picker', () => {
  let guidedCatalog, composerSelection, contextFromCall, composeSystem;
  let emptySelection, isSelected, toggleEntry, pickerLists, zonesRow;
  let profiles, rules, catalog;

  beforeAll(async () => {
    ({ guidedCatalog, composerSelection } = await import('../frontend/guided/src/catalog.mjs'));
    ({ contextFromCall } = await import('../frontend/guided/src/context.mjs'));
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ emptySelection, isSelected, toggleEntry, pickerLists, zonesRow } = await import('../frontend/guided/src/picker.mjs'));
    profiles = Object.fromEntries(readJson('profiles/index.json').map(file => [file.replace(/\.json$/, ''), readJson(`profiles/${file}`)]));
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
    catalog = guidedCatalog(readJson('catalog.snapshot.json'), profiles, rules);
  });

  const entry = name => catalog.byName.get(name);
  const names = rows => rows.map(row => row.entry.name);
  const sorted = list => [...list].sort();
  const pick = (selection, ...list) => list.reduce((next, name) => toggleEntry(next, entry(name), catalog), selection);
  const compose = selection => composeSystem(composerSelection(selection, catalog), profiles, rules);

  it('lists the call items first, preselected and tagged, then the compatible entries, then the rest', () => {
    const context = contextFromCall(call, catalog);
    const lists = pickerLists('accessories', context.selection, catalog, { fromCall: context.fromCall });
    expect(names(lists.call)).toEqual(['UT3000', 'DAPC', 'FIN180P', 'Float Switch', 'Daikin One']);
    expect(lists.call.every(row => row.fromCall && row.selected)).toBe(true);
    // Another fresh air unit replaces the FIN180P, so it is compatible too.
    expect(sorted(names(lists.compatible))).toEqual(['AprilAir', 'FIN6-MD', 'eBypass']);
    expect(names(lists.rest)).toEqual(expect.arrayContaining(['Ecobee', 'HZ322', 'Dehum', 'EEV Wire', 'RDS']));
    expect(names([...lists.call, ...lists.compatible, ...lists.rest]).filter(name => name === 'UT3000')).toHaveLength(1);

    // Equipment rows are families; a call row carries the call's exact model.
    const indoor = pickerLists('indoor', context.selection, catalog, { fromCall: context.fromCall, callModels: context.callModels });
    expect(indoor.call.map(row => [row.entry.name, row.entry.unitType, row.model])).toEqual([
      ['Daikin DR96TC/DD96TC', 'furnace', 'DR96TC0603BN'], ['Daikin CHPEA', 'coil', 'CHPEA3626C3'],
    ]);
    // With the call's equipment brand known (Daikin), equipment is compatible when it
    // has a diagram and is of that brand; other brands with a diagram move to Show all.
    expect(indoor.compatible).toEqual([]);
    expect(names(indoor.rest)).toEqual(expect.arrayContaining(['Goodman GR9S80', 'Goodman CHPTA', 'Lennox ML180UHV (DIP SWITCH)', 'Lennox CK40HT', 'Lennox CBA25UH', 'Trane S8X1/S8X2-S8B1']));
    expect(indoor.rest.filter(row => row.entry.profile).every(row => row.selectable && !row.reason && !row.model)).toBe(true);
    expect(indoor.rest.filter(row => !row.entry.profile).every(row => !row.selectable && row.reason === 'noDiagram' && !row.model)).toBe(true);
    const callOutdoor = pickerLists('outdoor', context.selection, catalog, { fromCall: context.fromCall, callModels: context.callModels });
    expect(names(callOutdoor.call)).toEqual(['Daikin DC6VSS']);
    expect(callOutdoor.compatible).toEqual([]);
    expect(names(callOutdoor.rest)).toEqual(expect.arrayContaining(['Goodman GLXS4BA', 'Goodman GLXS5BA', 'Goodman GLXS5BA 2-STAGE', 'Lennox ML14KC1']));
    // Without a call every family with a diagram is compatible (migrations 050-052: Goodman, Lennox, Trane).
    expect(names(pickerLists('indoor', emptySelection(), catalog).compatible)).toEqual(expect.arrayContaining(['Daikin DR96TC/DD96TC', 'Goodman GR9S80', 'Goodman CHPTA', 'Lennox ML180UHV (DIP SWITCH)', 'Lennox CK40HT', 'Trane S8X1/S8X2-S8B1', 'Trane 5TXC']));
    const outdoor = pickerLists('outdoor', emptySelection(), catalog);
    expect(names(outdoor.compatible)).toEqual(['Daikin DC6VSS', 'Goodman GLXS4BA', 'Goodman GLXS5BA', 'Goodman GLXS5BA 2-STAGE', 'Lennox ML14KC1', 'Trane 5TTR']);
    expect(names(outdoor.rest)).toEqual(expect.arrayContaining(['Lennox ML17XC1', 'Trane 4TTR', 'Goodman GLZS4BA']));
  });

  it('lists as compatible only equipment families of the call brand; unknown models leave the list unfiltered', () => {
    const lennox = { systems: [{ indoor: 'ML180UH045E36A', coil: 'CK40HT-36B', outdoor: 'ML14KC1-036' }], items: [] };
    const context = contextFromCall(lennox, catalog);
    const lists = tab => pickerLists(tab, context.selection, catalog, { fromCall: context.fromCall, callModels: context.callModels });
    expect(lists('indoor').compatible.length).toBeGreaterThan(0);
    expect(lists('indoor').compatible.every(row => row.entry.name.startsWith('Lennox ') && row.entry.profile)).toBe(true);
    expect(names(lists('indoor').rest)).toEqual(expect.arrayContaining(['Daikin DR96TC/DD96TC', 'Goodman GR9S80', 'Daikin CHPEA']));
    expect(names(lists('outdoor').rest)).toEqual(expect.arrayContaining(['Daikin DC6VSS', 'Goodman GLXS4BA']));
    // A call whose models are not in the catalog has no known brand: no filter.
    const unknown = contextFromCall({ systems: [{ indoor: 'XYZ-1', outdoor: 'XYZ-2' }], items: [] }, catalog);
    expect(names(pickerLists('outdoor', unknown.selection, catalog, { fromCall: unknown.fromCall, callModels: unknown.callModels }).compatible))
      .toEqual(['Daikin DC6VSS', 'Goodman GLXS4BA', 'Goodman GLXS5BA', 'Goodman GLXS5BA 2-STAGE', 'Lennox ML14KC1', 'Trane 5TTR']);
  });

  it('groups models into families by brand and series; every model of a family has the same profile', async () => {
    const { equipmentProfileKey } = await import('../frontend/guided/src/profile-key.mjs');
    const snapshot = readJson('catalog.snapshot.json');
    const families = catalog.entries.filter(entry => entry.slot !== 'accessory');
    expect(new Set(families.map(entry => entry.name)).size).toBe(families.length);
    for (const row of snapshot.equipment) {
      const family = catalog.byModel.get(row.model);
      expect(family).toBeDefined();
      expect(family.profile).toBe(equipmentProfileKey(row) && profiles[equipmentProfileKey(row)] ? equipmentProfileKey(row) : null);
    }
    expect(catalog.byModel.get('DD96TC0804CN')).toMatchObject({ name: 'Daikin DR96TC/DD96TC', tab: 'indoor', unitType: 'furnace' });
    expect(families.length).toBeLessThan(snapshot.equipment.length / 4);
  });

  it('lists as compatible only accessories that compose with the current selection', () => {
    const base = pick(emptySelection(), 'Daikin DR96TC/DD96TC', 'Daikin CHPEA', 'Daikin DC6VSS', 'Daikin One');
    const compatible = selection => sorted(names(pickerLists('accessories', selection, catalog).compatible));
    // No zone board: the DAPC and the bypass have no rule to connect them.
    // Selected entries that compose stay in the list, selected.
    expect(compatible(base)).toEqual(['AprilAir', 'Daikin One', 'FIN180P', 'FIN6-MD', 'Float Switch', 'UT3000']);
    const zoned = pick(base, 'UT3000');
    expect(compatible(zoned)).toEqual(['AprilAir', 'DAPC', 'Daikin One', 'FIN180P', 'FIN6-MD', 'Float Switch', 'UT3000']);
    const dapc = pick(zoned, 'DAPC');
    expect(compatible(dapc)).toEqual(['AprilAir', 'DAPC', 'Daikin One', 'FIN180P', 'FIN6-MD', 'Float Switch', 'UT3000', 'eBypass']);
    for (const name of compatible(dapc)) {
      const next = isSelected(dapc, entry(name)) ? dapc : pick(dapc, name);
      expect(compose(next).supported).toBe(true);
    }
  });

  it('greys entries without a diagram in Show all; they cannot be selected', () => {
    const rest = pickerLists('accessories', emptySelection(), catalog).rest;
    const byName = Object.fromEntries(rest.map(row => [row.entry.name, row]));
    expect(byName.Harmony).toMatchObject({ selectable: false, reason: 'noDiagram' });
    expect(byName.Bypass).toMatchObject({ selectable: false, reason: 'chargeOnly' });
    expect(byName.HZ322).toMatchObject({ selectable: true });
    expect(byName['EEV Wire']).toMatchObject({ selectable: false, reason: 'chargeOnly' });
    expect(byName.DAPC).toMatchObject({ selectable: true });
    expect(toggleEntry(emptySelection(), entry('Harmony'), catalog)).toEqual(emptySelection());
    expect(toggleEntry(emptySelection(), entry('Bypass'), catalog)).toEqual(emptySelection());
    // Outdoor Show all lists families: every condenser and heat pump series without a diagram.
    expect(pickerLists('outdoor', emptySelection(), catalog).rest).toHaveLength(6);
  });

  it('is single-select per indoor kind and for the outdoor unit, multi-select for accessories', () => {
    // A second Daikin furnace family, to show that picking one replaces the other.
    const snapshot = readJson('catalog.snapshot.json');
    const extra = { model: 'TEST-FURNACE-1', unit_type: 'furnace', brand: 'Daikin', series: 'TEST SERIES', btu: null, control: 'communicating', stages: '2' };
    const wider = guidedCatalog({ ...snapshot, equipment: [...snapshot.equipment, extra] }, profiles, rules);
    const pickIn = (selection, ...list) => list.reduce((next, name) => toggleEntry(next, wider.byName.get(name), wider), selection);
    let selection = pickIn(emptySelection(), 'Daikin DR96TC/DD96TC', 'Daikin CHPEA', 'Daikin TEST', 'Daikin DC6VSS');
    expect(selection).toMatchObject({ indoor: 'Daikin TEST', coil: 'Daikin CHPEA', outdoor: 'Daikin DC6VSS' });
    selection = pickIn(selection, 'Daikin TEST', 'Daikin DC6VSS');
    expect(selection).toMatchObject({ indoor: null, coil: 'Daikin CHPEA', outdoor: null });

    selection = pick(emptySelection(), 'DAPC', 'Float Switch', 'FIN180P', 'FIN6-MD', 'Daikin One', 'UT3000');
    expect(selection.accessories).toEqual(['DAPC', 'Float Switch', 'FIN6-MD', 'Daikin One', 'UT3000']);
    expect(isSelected(selection, entry('FIN180P'))).toBe(false);
    expect(pick(selection, 'Float Switch').accessories).toEqual(['DAPC', 'FIN6-MD', 'Daikin One', 'UT3000']);
  });

  it('shows the zones row only with a zone board; zones follow the call thermostats, capped at the limit', () => {
    const base = pick(emptySelection(), 'Daikin DR96TC/DD96TC', 'Daikin One');
    expect(zonesRow(base, catalog)).toBeNull();
    const zoned = toggleEntry(base, entry('UT3000'), catalog, { thermostats: 2 });
    expect(zoned.zones).toBe(2);
    expect(zonesRow(zoned, catalog, { thermostats: 2 })).toEqual({ limit: 3, value: 2, from: 2 });
    // By hand, with no call: every zone of the board.
    expect(zonesRow(pick(base, 'UT3000'), catalog)).toEqual({ limit: 3, value: 3, from: null });
    expect(toggleEntry(zoned, entry('UT3000'), catalog).zones).toBe(1);
  });

  it('draws the same diagram for the same selection from the call and from the manual picker', () => {
    const fromCall = contextFromCall(call, catalog).selection;
    // By hand, a family is enough: the profile is per family.
    const byHand = { ...pick(emptySelection(), 'Daikin One', 'Daikin DC6VSS', 'UT3000', 'Daikin CHPEA', 'Float Switch', 'DAPC', 'FIN180P', 'Daikin DR96TC/DD96TC'), zones: 2 };
    const a = compose(fromCall);
    expect(a.supported).toBe(true);
    expect(compose(byHand)).toEqual(a);
  });

  it('leaves no TEMP Phase 10 bridge in the module', () => {
    const root = path.join(__dirname, '../frontend');
    const files = ['guided/guided.js', ...fs.readdirSync(path.join(root, 'guided/src')).map(file => `guided/src/${file}`),
      'pwa/src/lib/guided-context.mjs', 'pwa/src/screens/guided.js'];
    for (const file of files) expect(fs.readFileSync(path.join(root, file), 'utf8')).not.toMatch(/TEMP Phase 10/);
    expect(fs.existsSync(path.join(root, 'guided/src/selection.mjs'))).toBe(false);
  });
});
