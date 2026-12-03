const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));

const DAIKIN = {
  indoor: 'daikin.furnace.communicating.2',
  coil: 'daikin.coil.communicating',
  outdoor: 'daikin.condenser.communicating.variable',
  thermostat: 'daikin-one',
};
const selectionFor = (zones, dapc) => ({
  ...DAIKIN, accessories: ['ewc-ut3000', ...(dapc ? ['ewc-dapc', 'ewc-sbd2'] : [])], zones, options: { dapc },
});

describe('Guided composer', () => {
  let composeSystem, buildModel, computeLayout, guideAvailable, selectionFromContext, systemWithComponentIds;
  let profiles, rules, library, guide;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel } = await import('../frontend/guided/src/model.mjs'));
    ({ computeLayout } = await import('../frontend/guided/src/layout.mjs'));
    ({ guideAvailable } = await import('../frontend/guided/src/guide.mjs'));
    ({ selectionFromContext } = await import('../frontend/guided/src/selection.mjs'));
    const adapter = await import('../frontend/guided/src/profiles.mjs');
    systemWithComponentIds = adapter.systemWithComponentIds;
    const files = readJson('profiles/index.json');
    profiles = Object.fromEntries(files.map(file => [file.replace(/\.json$/, ''), readJson(`profiles/${file}`)]));
    library = adapter.libraryFromProfiles(Object.fromEntries(files.map(file => [file, readJson(`profiles/${file}`)])));
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
    guide = readJson('legacy/ut3000-comm.guide.json');
  });

  const compose = (selection, { p = profiles, r = rules } = {}) => composeSystem(selection, p, r);

  const contexts = [];
  for (const zones of [1, 2, 3]) for (const dapc of [false, true]) contexts.push({ zones, dapc });

  it.each(contexts)('composes the same model as the legacy UT3000 system for %o', ctx => {
    const result = compose(selectionFor(ctx.zones, ctx.dapc));
    expect(result.supported).toBe(true);
    const legacy = buildModel(library, readJson('legacy/ut3000-comm.system.json'), ctx);
    const composed = buildModel(library, systemWithComponentIds(result.system), ctx);
    // Order is part of the parity: layout lanes and the drawing depend on it.
    expect([...composed.nodes]).toEqual([...legacy.nodes]);
    expect(composed.wires).toEqual(legacy.wires);
    expect(composed.boardItems).toEqual(legacy.boardItems);
    expect(computeLayout(composed)).toEqual(computeLayout(legacy));
    for (const key of ['title', 'setup', 'maxZones', 'colors']) expect(composed.system[key]).toEqual(legacy.system[key]);
  });

  it('splits the UT3000 into one connection type per rule, in step order', () => {
    expect([...rules].sort((a, b) => a.order - b.order).map(rule => rule.id).filter(id => /zoned|zoning|dapc|bypass/.test(id))).toEqual([
      'zoning.ewc-ut3000', 'bus.communicating.zoned', 'thermostat.communicating.zoned', 'zoning.ewc-damper',
      'dapc.ewc', 'bypass.ewc-sbd2', 'zoning.ewc-sas', 'zoning.xfmr-dedicated',
    ]);
  });

  it('outputs profile keys as components and leaves the rule data untouched', () => {
    const before = clone(rules);
    const { system } = compose(selectionFor(3, true));
    expect(system.board.component).toBe('ewc-ut3000');
    expect(system.devices.find(d => d.id === 'furnace').component).toBe(DAIKIN.indoor);
    expect(system.devices.every(d => profiles[d.component])).toBe(true);
    expect(rules).toEqual(before);
  });

  it('lists selected and implied profiles that do not exist', () => {
    expect(compose({ ...selectionFor(2, false), thermostat: 'Ecobee' }))
      .toEqual({ supported: false, missing: ['Ecobee'], conflicts: [], unmatched: [] });
    const { 'ewc-sas': _sas, ...withoutSas } = profiles;
    expect(compose(selectionFor(2, false), { p: withoutSas })).toMatchObject({ supported: false, missing: ['ewc-sas'] });
  });

  it('lists an accessory no rule connects', () => {
    const selection = selectionFor(2, false);
    selection.accessories.push('test-accessory');
    expect(compose(selection, { p: { ...profiles, 'test-accessory': { name: 'Test', kind: 'accessory' } } }))
      .toMatchObject({ supported: false, missing: [], unmatched: ['test-accessory'] });
  });

  it('does not support a DAPC option without its accessory, or the accessory without the option', () => {
    expect(compose({ ...selectionFor(2, false), options: { dapc: true } })).toMatchObject({ supported: false, unmatched: ['ewc-damper'] });
    expect(compose({ ...selectionFor(2, true), options: { dapc: false } }))
      .toMatchObject({ supported: false, unmatched: ['ewc-dapc', 'ewc-sbd2'] });
  });

  it('reports two rules writing the same node, or the same terminal pair differently', () => {
    const device = { id: 'xfmr', component: 'ewc-damper', side: 'left', column: 'outer', anchor: 'xf', in: [] };
    const extra = contributes => [...rules, { id: 'extra', order: 99, requires: {}, contributes }];
    expect(compose(selectionFor(1, false), { r: extra({ devices: [device] }) }).conflicts)
      .toEqual([{ type: 'node', id: 'xfmr', rules: ['zoning.xfmr-dedicated', 'extra'] }]);
    // Same pair written from the other end and inside a zone template.
    expect(compose(selectionFor(1, false), { r: extra({ wires: [{ from: 'z1c.C', to: 'tstat1.C', color: 'black' }] }) }).conflicts)
      .toEqual([{ type: 'wire', id: 'tstat1.C~z1c.C', rules: ['thermostat.communicating.zoned', 'extra'] }]);
  });

  it('skips the communicating bus for a conventional indoor unit', () => {
    const key = 'test.furnace.conventional.1';
    const result = compose({ ...selectionFor(1, false), indoor: key }, { p: { ...profiles, [key]: profiles[DAIKIN.indoor] } });
    expect(result).toMatchObject({ supported: false, missing: [], unmatched: [key, DAIKIN.coil, DAIKIN.outdoor] });
  });

  it('never throws for a selection, but throws for broken rule data', () => {
    const { indoor, coil, outdoor, thermostat } = DAIKIN;
    for (const selection of [{}, { thermostat }, { indoor, outdoor, thermostat }, { indoor, coil, outdoor, accessories: ['ewc-ut3000'] }, { accessories: ['ewc-sbd2'] }]) {
      expect(compose(selection).supported).toBe(false);
    }
    const broken = contributes => [...rules, { id: 'extra', order: 99, requires: {}, contributes }];
    expect(() => compose(selectionFor(1, false), { r: broken({ wires: [{ from: 'nope.R', to: 'xf.R' }] }) })).toThrow(/nope/);
    const stray = { id: 'x', component: 'ewc-dapc', side: 'left', column: 'outer', anchor: 'xf', in: [] };
    expect(() => compose(selectionFor(1, false), { r: broken({ devices: [stray] }) })).toThrow(/ewc-dapc/);
  });

  it('offers the guide only when everything it references is in the composed model', () => {
    const modelFor = ctx => buildModel(library, systemWithComponentIds(compose(selectionFor(ctx.zones, ctx.dapc)).system), ctx);
    for (const ctx of contexts) expect(guideAvailable(guide, modelFor(ctx))).toBe(true);
    const model = modelFor({ zones: 2, dapc: true });
    expect(guideAvailable(guide, { ...model, nodes: new Map([...model.nodes].filter(([id]) => id !== 'sbd2')) })).toBe(false);
    expect(guideAvailable(guide, { ...model, wires: model.wires.filter(w => w.from.node !== 'sensor') })).toBe(false);
    expect(guide.requires).toBeUndefined();
  });

  it('maps the v0.1 context to a selection (TEMP Phase 10)', () => {
    expect(selectionFromContext({ zones: 2, dapc: true })).toEqual(selectionFor(2, true));
    const call = { zones: 3, dapc: false, equipment: { board: 'UT3000', thermostat: 'Daikin One' } };
    expect(selectionFromContext(call)).toEqual(selectionFor(3, false));
    const other = equipment => compose(selectionFromContext({ zones: 1, dapc: false, equipment }));
    expect(other({ board: 'HZ322', thermostat: 'Ecobee' }).missing).toEqual(['Ecobee', 'HZ322']);
    expect(other({ board: null, thermostat: 'Daikin One' })).toMatchObject({ supported: true, system: { board: { component: DAIKIN.indoor } } });
    expect(other({ board: null, thermostat: null }).supported).toBe(false);
    expect(other({ board: 'UT3000', thermostat: null }).supported).toBe(false);
  });

  it('maps the picker choices to accessories; zoning off drops the board and the DAPC (TEMP Phase 10)', () => {
    const pick = draft => selectionFromContext({ zones: 2, dapc: true, ...draft });
    expect(pick({ zoning: false, freshAir: 'fin180p', floatSwitch: true }))
      .toEqual({ ...DAIKIN, accessories: ['fin180p', 'float-switch'], zones: 1, options: { dapc: false } });
    expect(pick({ zoning: true, freshAir: null, floatSwitch: true }).accessories)
      .toEqual(['ewc-ut3000', 'ewc-dapc', 'ewc-sbd2', 'float-switch']);
  });

  it('keeps profiles self-contained', () => {
    const keys = Object.keys(profiles);
    for (const key of keys) {
      const text = JSON.stringify(profiles[key]);
      expect(keys.filter(other => other !== key && text.includes(other))).toEqual([]);
    }
  });

  it('lists every rule file in rules/index.json and precaches them, but not the legacy fixture', async () => {
    const listed = readJson('rules/index.json');
    expect([...listed].sort()).toEqual(fs.readdirSync(path.join(dataDir, 'rules')).filter(file => file !== 'index.json').sort());
    const { shellAssets } = await import('../scripts/pwa-version.mjs');
    const assets = shellAssets(fs.readFileSync(path.join(__dirname, '../frontend/pwa/sw.js'), 'utf8'));
    for (const file of ['index.json', ...listed]) expect(assets).toContain(`/guided/data/rules/${file}`);
    expect(assets.filter(asset => asset.includes('system.json'))).toEqual([]);
  });
});
