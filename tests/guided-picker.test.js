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
    expect(names(lists.rest)).toEqual(expect.arrayContaining(['Ecobee', 'HZ322', 'Dehum', 'EEV Wire']));
    expect(names([...lists.call, ...lists.compatible, ...lists.rest]).filter(name => name === 'UT3000')).toHaveLength(1);

    const indoor = pickerLists('indoor', context.selection, catalog, { fromCall: context.fromCall });
    expect(names(indoor.call)).toEqual(['DR96TC0603BN', 'CHPEA3626C3']);
    expect(indoor.compatible).toHaveLength(12 - 1 + 9 - 1);
    expect(indoor.compatible.every(row => row.entry.profile)).toBe(true);
    expect(indoor.rest.every(row => !row.entry.profile && !row.selectable)).toBe(true);
  });

  it('lists as compatible only accessories that compose with the current selection', () => {
    const base = pick(emptySelection(), 'DR96TC0603BN', 'CHPEA3626C3', 'DC6VSS3610', 'Daikin One');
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
    expect(byName.Ecobee).toMatchObject({ selectable: false, reason: 'noDiagram' });
    expect(byName.HZ322).toMatchObject({ selectable: false, reason: 'noDiagram' });
    expect(byName['EEV Wire']).toMatchObject({ selectable: false, reason: 'chargeOnly' });
    expect(byName.DAPC).toMatchObject({ selectable: true });
    expect(toggleEntry(emptySelection(), entry('Ecobee'), catalog)).toEqual(emptySelection());
    expect(names(pickerLists('outdoor', emptySelection(), catalog).rest).length).toBeGreaterThan(50);
  });

  it('is single-select per indoor kind and for the outdoor unit, multi-select for accessories', () => {
    let selection = pick(emptySelection(), 'DR96TC0603BN', 'CHPEA3626C3', 'DD96TC0804CN', 'DC6VSS3610', 'DC6VSS4810');
    expect(selection).toMatchObject({ indoor: 'DD96TC0804CN', coil: 'CHPEA3626C3', outdoor: 'DC6VSS4810' });
    selection = pick(selection, 'DD96TC0804CN');
    expect(selection.indoor).toBeNull();

    selection = pick(emptySelection(), 'DAPC', 'Float Switch', 'FIN180P', 'FIN6-MD', 'Daikin One', 'UT3000');
    expect(selection.accessories).toEqual(['DAPC', 'Float Switch', 'FIN6-MD', 'Daikin One', 'UT3000']);
    expect(isSelected(selection, entry('FIN180P'))).toBe(false);
    expect(pick(selection, 'Float Switch').accessories).toEqual(['DAPC', 'FIN6-MD', 'Daikin One', 'UT3000']);
  });

  it('shows the zones row only with a zone board; zones follow the call thermostats, capped at the limit', () => {
    const base = pick(emptySelection(), 'DR96TC0603BN', 'Daikin One');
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
    const byHand = { ...pick(emptySelection(), 'Daikin One', 'DC6VSS3610', 'UT3000', 'CHPEA3626C3', 'Float Switch', 'DAPC', 'FIN180P', 'DR96TC0603BN'), zones: 2 };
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
