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
  let composeSystem, buildModel, computeLayout, guideAvailable, systemWithComponentIds;
  let profiles, rules, library, guide;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel } = await import('../frontend/guided/src/model.mjs'));
    ({ computeLayout } = await import('../frontend/guided/src/layout.mjs'));
    ({ guideAvailable } = await import('../frontend/guided/src/guide.mjs'));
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
    expect([...rules].sort((a, b) => a.order - b.order).map(rule => rule.id).filter(id => /zoned|zoning|dapc|bypass/.test(id) && !/hz322/.test(id))).toEqual([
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

  it('keeps profiles self-contained', () => {
    const keys = Object.keys(profiles);
    for (const key of keys) {
      const text = JSON.stringify(profiles[key]);
      expect(keys.filter(other => other !== key && text.includes(other))).toEqual([]);
    }
  });

  it('composes HZ322 + Goodman conventional (1-stage & 2-stage) with furnace jumpers, capped thermostat G, 2-wire M1/M6 dampers, and byFunction perZone templates', async () => {
    const { buildSteps, localized } = await import('../frontend/guided/src/guide.mjs');
    const base = {
      indoor: 'goodman.furnace.conventional.1',
      coil: 'goodman.coil.conventional',
      accessories: ['honeywell-hz322'],
      options: { dapc: false },
    };
    for (const outdoor of ['goodman.condenser.conventional.1', 'goodman.condenser.conventional.2']) {
      const twoStage = outdoor.endsWith('.2');
      for (const thermostat of ['honeywell-pro-wallplate', 'ecobee']) {
        for (const zones of [1, 2, 3]) {
          const result = compose({ ...base, outdoor, thermostat, zones });
          expect(result).toMatchObject({ supported: true });
          expect(result.system.board.component).toBe('honeywell-hz322');
          const model = buildModel(library, systemWithComponentIds(result.system), { zones, dapc: false });
          expect(() => computeLayout(model)).not.toThrow();

          // Zone thermostat G is connected at thermostat and capped (open), never landed on z{n}.G; equip.G is never landed on furnace.
          expect(model.wires.filter(w => w.to?.terminal === 'G' || w.from.node === 'equip' && w.from.terminal === 'G')).toEqual([]);
          expect(model.wires.find(w => w.id === 'tstat1.G>open')).toMatchObject({ type: 'open', color: 'green' });

          // Furnace jumpers: G-Y1-Y2 on 1-stage; G-Y1 only + direct equip.Y2 & outdoor.Y2 on 2-stage.
          const jumpers = model.wires.filter(w => w.type === 'jumper').map(w => `${w.id} ${w.color}`);
          if (twoStage) {
            expect(jumpers).toEqual(['furnace.lv.Y/Y1>furnace.lv.G green']);
            expect(model.wires.map(w => w.id)).toEqual(expect.arrayContaining([
              'equip.Y2>furnace.lv.Y2',
              'outdoor.Y2>furnace.lv.Y2',
            ]));
          } else {
            expect(jumpers).toEqual([
              'furnace.lv.Y/Y1>furnace.lv.G green',
              'furnace.lv.Y/Y1>furnace.lv.Y2 yellow',
            ]);
            expect(model.wires.filter(w => w.id === 'equip.Y2>furnace.lv.Y2' || w.id === 'outdoor.Y2>furnace.lv.Y2')).toEqual([]);
          }

          // byFunction in perZone resolves Honeywell R/W/Y vs ecobee Rc/W1/Y1.
          const hot = thermostat === 'ecobee' ? 'Rc' : 'R';
          const heat = thermostat === 'ecobee' ? 'W1' : 'W';
          const cool = thermostat === 'ecobee' ? 'Y1' : 'Y';
          const outdoorCool = twoStage ? 'Y1' : 'Y';
          expect(model.wires.map(w => w.id)).toEqual(expect.arrayContaining([
            `tstat1.${hot}>z1.R`,
            'tstat1.C>z1.C',
            `tstat1.${heat}>z1.W1`,
            `tstat1.${cool}>z1.Y1`,
            'tstat1.G>open',
            'damper1.M1>d1.M1',
            'damper1.M6>d1.M6',
            'equip.R>furnace.lv.R',
            'equip.C>furnace.lv.C',
            'equip.W1/E>furnace.lv.W',
            'equip.Y1>furnace.lv.Y/Y1',
            'coil.R-32 SENSOR>furnace.sensor.SENSOR',
            `outdoor.${outdoorCool}>furnace.lv.Y/Y1`,
            'outdoor.C>furnace.lv.C',
            'datsSensor.a>dats.DATS1',
            'datsSensor.b>dats.DATS2',
            'xfmr.R>power.R',
            'xfmr.C>power.C',
          ]));

          // 2-wire M1/M6 dampers only (no M4).
          expect(model.wires.filter(w => /M4/.test(w.id))).toEqual([]);

          // Every drawn wire belongs to a step and every step text/fact has Spanish.
          const steps = buildSteps(result.system.guide, model);
          expect(guideAvailable(result.system.guide, model)).toBe(true);
          const stepped = new Set(steps.flatMap(step => [...step.wires]));
          expect(model.wires.filter(w => !w.inactive).map(w => w.id).filter(id => !stepped.has(id))).toEqual([]);
          for (const step of steps) {
            expect(step.title).toEqual({ en: expect.any(String), es: expect.any(String) });
            for (const fact of step.facts) {
              expect(fact.label).toEqual({ en: expect.any(String), es: expect.any(String) });
              expect(localized(fact.value, 'es')).toBeTruthy();
            }
          }
        }
      }
    }
    // Phase 1 scope: HZ322 is Goodman-only (Lennox and Trane are not supported yet).
    expect(compose({ ...base, indoor: 'lennox.furnace.conventional.1.b', coil: 'lennox.coil.conventional', outdoor: 'lennox.condenser.conventional.1', thermostat: 'honeywell-pro-wallplate', zones: 2 }).supported).toBe(false);
    expect(compose({ ...base, indoor: 'trane.furnace.conventional.1', coil: 'trane.coil.conventional', outdoor: 'trane.condenser.conventional.1', thermostat: 'honeywell-pro-wallplate', zones: 2 }).supported).toBe(false);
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
