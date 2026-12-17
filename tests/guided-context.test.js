const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

// A real-shaped call: UT3000, 2 zones, DAPC, FIN180P, float switch, charge-only EEV Wire.
const detail = {
  id: 'visit-1',
  address: { street: '111326 TEST' },
  systems: [{ systemNumber: 1, indoorModel: 'DR96TC0603BN', outdoorModel: 'DC6VSS3610', coilModel: 'CHPEA3626C3' }],
  items: [
    { itemName: 'UT3000', category: 'accessory', quantity: 1 },
    { itemName: 'DAPC', category: 'accessory', quantity: 1 },
    { itemName: 'EEV Wire', category: 'accessory', quantity: 1 },
    { itemName: 'FIN180P', category: 'accessory', quantity: 1 },
    { itemName: 'Float Switch', category: 'accessory', quantity: 1 },
    { itemName: 'Daikin One', category: 'thermostat', quantity: 2 },
    { itemName: 'Pressure Test', category: 'fix', quantity: 1 },
  ],
};

describe('Guided active call on the FieldOps side', () => {
  let activeCallFromVisit, resolveActiveCall, pickableCalls, readGuidedContext, saveGuidedContext, GUIDED_CONTEXT_KEY;

  beforeAll(async () => {
    ({ activeCallFromVisit, resolveActiveCall, pickableCalls, readGuidedContext, saveGuidedContext, GUIDED_CONTEXT_KEY } =
      await import('../frontend/pwa/src/lib/guided-context.mjs'));
  });

  it('keeps every system and every item of the visit detail', () => {
    const two = { ...detail, systems: [...detail.systems, { systemNumber: 2, indoorModel: 'GR9S800603AU', outdoorModel: null, coilModel: null }] };
    expect(activeCallFromVisit(two)).toEqual({
      visitId: 'visit-1',
      label: '111326 TEST',
      systems: [
        { indoor: 'DR96TC0603BN', outdoor: 'DC6VSS3610', coil: 'CHPEA3626C3' },
        { indoor: 'GR9S800603AU', outdoor: null, coil: null },
      ],
      items: [
        { name: 'UT3000', category: 'accessory', quantity: 1 },
        { name: 'DAPC', category: 'accessory', quantity: 1 },
        { name: 'EEV Wire', category: 'accessory', quantity: 1 },
        { name: 'FIN180P', category: 'accessory', quantity: 1 },
        { name: 'Float Switch', category: 'accessory', quantity: 1 },
        { name: 'Daikin One', category: 'thermostat', quantity: 2 },
        { name: 'Pressure Test', category: 'fix', quantity: 1 },
      ],
    });
  });

  it('reads the Workspace draft item shape', () => {
    const draft = { id: 'visit-2', _items: [{ item_name: 'UT3000', category: 'accessory', quantity: 1 }] };
    expect(activeCallFromVisit(draft)).toMatchObject({ systems: [], items: [{ name: 'UT3000', category: 'accessory', quantity: 1 }] });
    expect(activeCallFromVisit(null)).toBeNull();
  });

  it('recomputes on open from the device draft or the server; the saved copy is only the offline fallback', async () => {
    const saved = activeCallFromVisit(detail);
    const changed = { ...detail, items: [{ itemName: 'Daikin One', category: 'thermostat', quantity: 3 }] };
    const fail = () => Promise.reject(new Error('offline'));
    const none = () => Promise.resolve(null);
    expect(await resolveActiveCall(saved, { loadDraft: () => Promise.resolve(changed), loadDetail: fail }))
      .toMatchObject({ items: [{ name: 'Daikin One', quantity: 3 }] });
    expect(await resolveActiveCall(saved, { loadDraft: none, loadDetail: () => Promise.resolve(changed) }))
      .toMatchObject({ items: [{ name: 'Daikin One', quantity: 3 }] });
    expect(await resolveActiveCall(saved, { loadDraft: fail, loadDetail: fail })).toEqual(saved);
  });

  it('lists only open calls in the picker', () => {
    expect(pickableCalls([
      { id: 'a', status: 'assigned', address: { street: 'A St' } },
      { id: 'b', status: 'in_progress', orderNumber: '42' },
      { id: 'c', status: 'completed', address: { street: 'C St' } },
    ])).toEqual([{ id: 'a', label: 'A St' }, { id: 'b', label: '42' }]);
  });

  it('stores and reads the active call, ignoring unreadable values; a v0.1 copy reads with no systems or items', () => {
    const values = new Map();
    const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    expect(readGuidedContext(storage)).toBeNull();
    saveGuidedContext(storage, activeCallFromVisit(detail));
    expect(readGuidedContext(storage)).toEqual(activeCallFromVisit(detail));
    values.set(GUIDED_CONTEXT_KEY, '{broken');
    expect(readGuidedContext(storage)).toBeNull();
    values.set(GUIDED_CONTEXT_KEY, JSON.stringify({ visitId: 'old', label: 'Old', zones: 3, dapc: true, equipment: { board: 'UT3000' } }));
    expect(readGuidedContext(storage)).toEqual({ visitId: 'old', label: 'Old', systems: [], items: [] });
  });
});

describe('Guided context from the call (module side)', () => {
  let activeCallFromVisit, guidedCatalog, contextFromCall, composerSelection, composeSystem;
  let profiles, rules, catalog;

  beforeAll(async () => {
    ({ activeCallFromVisit } = await import('../frontend/pwa/src/lib/guided-context.mjs'));
    ({ guidedCatalog, composerSelection } = await import('../frontend/guided/src/catalog.mjs'));
    ({ contextFromCall } = await import('../frontend/guided/src/context.mjs'));
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    profiles = Object.fromEntries(readJson('profiles/index.json').map(file => [file.replace(/\.json$/, ''), readJson(`profiles/${file}`)]));
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
    catalog = guidedCatalog(readJson('catalog.snapshot.json'), profiles, rules);
  });

  const contextOf = (visit, systemIndex) => contextFromCall(activeCallFromVisit(visit), catalog, systemIndex);
  const withItems = items => ({ ...detail, items });
  const thermostat = (itemName, quantity) => ({ itemName, category: 'thermostat', quantity });
  const board = { itemName: 'UT3000', category: 'accessory', quantity: 1 };

  it('selects the call equipment and the accessories that have a diagram; zones from the thermostats', () => {
    const context = contextOf(detail);
    // Equipment is selected by family; the call's exact model is kept for display.
    expect(context.selection).toEqual({
      indoor: 'Daikin DR96TC/DD96TC', coil: 'Daikin CHPEA', outdoor: 'Daikin DC6VSS',
      accessories: ['UT3000', 'DAPC', 'FIN180P', 'Float Switch', 'Daikin One'],
      zones: 2,
    });
    expect(context.callModels).toEqual({
      'Daikin DR96TC/DD96TC': 'DR96TC0603BN', 'Daikin CHPEA': 'CHPEA3626C3', 'Daikin DC6VSS': 'DC6VSS3610',
    });
    expect(context).toMatchObject({ systemIndex: 0, systemCount: 1, thermostats: 2 });
    expect(composeSystem(composerSelection(context.selection, catalog), profiles, rules)).toMatchObject({ supported: true });
  });

  it('keeps a charge-only item off the diagram and out of the missing list', () => {
    const context = contextOf(detail);
    expect(context.fromCall).not.toContain('EEV Wire');
    expect(context.notices).toEqual([{ type: 'chargeOnly', name: 'EEV Wire', tab: 'accessories' }]);
    const result = composeSystem(composerSelection({ ...context.selection, accessories: [...context.selection.accessories] }, catalog), profiles, rules);
    expect(JSON.stringify(result)).not.toMatch(/EEV/);
  });

  it('draws the selected system of a multi-system visit, with every visit accessory on it', () => {
    const two = { ...detail, systems: [...detail.systems, { systemNumber: 2, indoorModel: 'DD96TC0804CN', outdoorModel: 'DC6VSS4810', coilModel: 'CHPEA4830C3' }] };
    const second = contextOf(two, 1);
    expect(second).toMatchObject({ systemIndex: 1, systemCount: 2 });
    expect(second.selection).toMatchObject({ indoor: 'Daikin DR96TC/DD96TC', coil: 'Daikin CHPEA', outdoor: 'Daikin DC6VSS' });
    expect(second.callModels).toEqual({
      'Daikin DR96TC/DD96TC': 'DD96TC0804CN', 'Daikin CHPEA': 'CHPEA4830C3', 'Daikin DC6VSS': 'DC6VSS4810',
    });
    expect(second.selection.accessories).toEqual(contextOf(two, 0).selection.accessories);
  });

  it('sums the thermostat quantity across thermostat items, capped at the board limit', () => {
    const mixed = contextOf(withItems([board, thermostat('Daikin One', 1), thermostat('Ecobee', 1)]));
    expect(mixed).toMatchObject({ thermostats: 2, selection: { zones: 2 } });
    // One thermostat kind is drawn: the first with a diagram; the other stays on the call list.
    expect(mixed.selection.accessories).toEqual(['UT3000', 'Daikin One']);
    expect(mixed.fromCall).toEqual(expect.arrayContaining(['Daikin One', 'Ecobee']));
    expect(contextOf(withItems([board, thermostat('Daikin One', 3), thermostat('Daikin One', 2)])))
      .toMatchObject({ thermostats: 5, zoneLimit: 3, selection: { zones: 3 } });
  });

  it('draws one thermostat per system without a zone board', () => {
    expect(contextOf(withItems([thermostat('Daikin One', 3)]))).toMatchObject({ thermostats: 3, zoneLimit: 1, selection: { zones: 1 } });
  });

  it('names a model that is not in the catalog and an entry without a diagram', () => {
    const odd = {
      ...detail,
      systems: [{ systemNumber: 1, indoorModel: 'XYZ-123', outdoorModel: 'ML17XC1-036', coilModel: 'CHPEA3626C3' }],
      items: [thermostat('Daikin One', 1), { itemName: 'Harmony', category: 'accessory', quantity: 1 }, { itemName: 'Mystery Box', category: 'accessory', quantity: 1 }],
    };
    const context = contextOf(odd);
    expect(context.selection).toMatchObject({ indoor: null, outdoor: null, coil: 'Daikin CHPEA', accessories: ['Daikin One'] });
    expect(context.callModels).toMatchObject({ 'Lennox ML17XC1': 'ML17XC1-036' });
    expect(context.notices).toEqual([
      { type: 'notInCatalog', name: 'XYZ-123', tab: 'indoor' },
      { type: 'noDiagram', name: 'Lennox ML17XC1', tab: 'outdoor' },
      { type: 'noDiagram', name: 'Harmony', tab: 'accessories' },
      { type: 'notInCatalog', name: 'Mystery Box', tab: 'accessories' },
    ]);
  });

  // Phase 14: the RDS item has a diagram (rds-27a02); only a system with an RDS rule (Lennox non-K) draws it.
  it.each([
    ['Daikin', { indoorModel: 'DR96TC0603BN', coilModel: 'CHPEA3626C3', outdoorModel: 'DC6VSS3610' }, 'Daikin One', false],
    ['Goodman', { indoorModel: 'GR9S960804CN', coilModel: 'CHPTA3630C3', outdoorModel: 'GLXS5BA6010AA' }, 'S1200', false],
    ['Lennox K', { indoorModel: 'ML296UH070XV36BK', coilModel: 'CK40HT-36B', outdoorModel: 'ML14KC1-036' }, 'Ecobee', false],
    ['Lennox non-K', { indoorModel: 'ML180UH070E36B', coilModel: 'CK40HT-36B', outdoorModel: 'ML14KC1-036' }, 'T-6', true],
    ['Trane', { indoorModel: 'S8X1B060M4PSC', coilModel: '5TXCB003AS3', outdoorModel: '5TTR5036' }, 'S1200', false],
  ])('preselects the call RDS on a %s system only when the system draws it; it never blocks the drawing', (_, models, stat, selected) => {
    const rds = { itemName: 'RDS', category: 'accessory', quantity: 1 };
    const context = contextOf({ ...detail, systems: [{ systemNumber: 1, ...models }], items: [thermostat(stat, 1), rds] });
    expect(catalog.byName.get('RDS').profile).toBe('rds-27a02');
    expect(context.fromCall).toContain('RDS');
    expect(context.notices).toEqual([]);
    expect(context.selection.accessories.includes('RDS')).toBe(selected);
    expect(composeSystem(composerSelection(context.selection, catalog), profiles, rules)).toMatchObject({ supported: true });
  });

  it('labels each system by number and tonnage, with its models below', async () => {
    const { systemLabels } = await import('../frontend/guided/src/context.mjs');
    const call = activeCallFromVisit({ ...detail, systems: [
      { systemNumber: 1, indoorModel: 'DR96TC0603BN', outdoorModel: 'DC6VSS3610', coilModel: 'CHPEA3626C3' },
      { systemNumber: 2, indoorModel: 'DR96TC0403BN', outdoorModel: 'DC6VSS2410', coilModel: null },
      { systemNumber: 3, indoorModel: 'DR96TC0403BN', outdoorModel: 'XYZ-999', coilModel: null },
    ] });
    expect(systemLabels(call, catalog)).toEqual([
      { label: '1 · 3 ton', models: 'DC6VSS3610 · DR96TC0603BN · CHPEA3626C3' },
      { label: '2 · 2 ton', models: 'DC6VSS2410 · DR96TC0403BN' },
      { label: '3', models: 'XYZ-999 · DR96TC0403BN' },
    ]);
  });

  // Phase 13: with the real catalog rows (migrations 050, 051 and 052), each title names only the call's own model.
  it.each([
    ['Goodman', { indoorModel: 'GR9S960804CN', coilModel: 'CHPTA3630C3', outdoorModel: 'GLXS5BA6010AA' }, 'S1200', {
      'goodman.furnace.conventional.1': 'Goodman GR9S960804CN',
      'goodman.coil.conventional': 'Goodman CHPTA3630C3',
      'goodman.condenser.conventional.2': 'Goodman GLXS5BA6010AA',
    }],
    ['Lennox K', { indoorModel: 'ML296UH070XV36BK', coilModel: 'CK40HT-36B', outdoorModel: 'ML14KC1-036' }, 'Ecobee', {
      'lennox.furnace.conventional.2.d': 'Lennox ML296UH070XV36BK',
      'lennox.coil.conventional': 'Lennox CK40HT-36B',
      'lennox.condenser.conventional.1': 'Lennox ML14KC1-036',
    }],
    ['Lennox non-K', { indoorModel: 'ML180UH070E36B', coilModel: 'CK40HT-36B', outdoorModel: 'ML14KC1-036' }, 'T-6', {
      'lennox.furnace.conventional.1.a': 'Lennox ML180UH070E36B',
      'lennox.coil.conventional': 'Lennox CK40HT-36B',
      'lennox.condenser.conventional.1': 'Lennox ML14KC1-036',
    }],
    // Phase 14 (migration 052): S8X1 + 5TXC + 5TTR6 in the call's short form.
    ['Trane', { indoorModel: 'S8X1B060M3PSC', coilModel: '5TXCB003AS3', outdoorModel: '5TTR6036' }, 'Ecobee', {
      'trane.furnace.conventional.1': 'Trane S8X1B060M3PSC',
      'trane.coil.conventional': 'Trane 5TXCB003AS3',
      'trane.condenser.conventional.1': 'Trane 5TTR6036',
    }],
  ])('titles a %s call from the real catalog with its own models only', async (_, models, stat, expected) => {
    const { callTitles } = await import('../frontend/guided/src/context.mjs');
    const context = contextOf({ ...detail, systems: [{ systemNumber: 1, ...models }], items: [thermostat(stat, 1)] });
    expect(context.notices).toEqual([]);
    expect(callTitles(context.selection, context.callModels, catalog)).toEqual(expected);
    expect(composeSystem(composerSelection(context.selection, catalog), profiles, rules)).toMatchObject({ supported: true });
  });

  it('titles the call equipment with its brand and the call\'s model; without a call the family name stays', async () => {
    const { callTitles } = await import('../frontend/guided/src/context.mjs');
    const { libraryFromProfiles, libraryWithNames } = await import('../frontend/guided/src/profiles.mjs');
    const byFile = Object.fromEntries(readJson('profiles/index.json').map(file => [file, readJson(`profiles/${file}`)]));
    const library = libraryFromProfiles(byFile);
    const context = contextOf(detail);
    const names = callTitles(context.selection, context.callModels, catalog);
    expect(names).toEqual({
      'daikin.furnace.communicating.2': 'Daikin DR96TC0603BN',
      'daikin.coil.communicating': 'Daikin CHPEA3626C3',
      'daikin.condenser.communicating.variable': 'Daikin DC6VSS3610',
    });
    const titled = libraryWithNames(library, names);
    expect([titled.components.furnace.name, titled.components.coil.name, titled.components.outdoor.name])
      .toEqual(['Daikin DR96TC0603BN', 'Daikin CHPEA3626C3', 'Daikin DC6VSS3610']);
    expect(titled.components.ut3000).toBe(library.components.ut3000);
    expect(library.components.furnace.name).toBe('Daikin DR96TC furnace');
    // A family picked by hand, not on the call, keeps its family name.
    const byHand = callTitles({ ...context.selection, coil: 'Goodman CHPTA' }, context.callModels, catalog);
    expect(Object.keys(byHand)).toEqual(['daikin.furnace.communicating.2', 'daikin.condenser.communicating.variable']);
    // Explore without a call: no model is known.
    expect(callTitles(contextFromCall(null, catalog).selection, {}, catalog)).toEqual({});
    expect(libraryWithNames(library, {})).toEqual(library);
  });

  it('starts empty with no call', () => {
    expect(contextFromCall(null, catalog)).toMatchObject({
      systemCount: 0, thermostats: 0, fromCall: [], notices: [], callModels: {},
      selection: { indoor: null, coil: null, outdoor: null, accessories: [], zones: 1 },
    });
  });
});
