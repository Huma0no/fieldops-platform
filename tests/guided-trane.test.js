// Phase 14: Trane conventional systems, S8X1 furnace + 5TXC coil with its Mitigation
// Control Board (MCB) + 5TTR5 / 5TTR6, and the company wiring of the MCB 24 V harness
// (docs/fieldops/GUIDED-SPEC.md, Trane).
const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const FURNACE = 'trane.furnace.conventional.1'; // S8X1
const COIL = 'trane.coil.conventional'; // 5TXC
const OUTDOOR = 'trane.condenser.conventional.1'; // 5TTR5, 5TTR6
const MCB = 'trane-mcb';
const HONEYWELL = 'honeywell-pro-wallplate';
const ECOBEE = 'ecobee';
const FLOAT = 'float-switch';
const DEHUM = 'honeywell-dh90';
const ACCESSORY_SETS = [[], [FLOAT], [DEHUM], ['fin180p'], [FLOAT, DEHUM], ['fin180p', FLOAT, DEHUM]];

describe('Guided Trane conventional systems', () => {
  let composeSystem, buildModel, computeLayout, pinKey, buildSteps, guideAvailable, systemWithComponentIds;
  let profiles, rules, library;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel } = await import('../frontend/guided/src/model.mjs'));
    ({ computeLayout, pinKey } = await import('../frontend/guided/src/layout.mjs'));
    ({ buildSteps, guideAvailable } = await import('../frontend/guided/src/guide.mjs'));
    const adapter = await import('../frontend/guided/src/profiles.mjs');
    systemWithComponentIds = adapter.systemWithComponentIds;
    const files = readJson('profiles/index.json');
    const byFile = Object.fromEntries(files.map(file => [file, readJson(`profiles/${file}`)]));
    profiles = Object.fromEntries(files.map(file => [file.replace(/\.json$/, ''), byFile[file]]));
    library = adapter.libraryFromProfiles(byFile);
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
  });

  const selectionOf = ({ thermostat = HONEYWELL, accessories = [], indoor = FURNACE, coil = COIL } = {}) =>
    ({ indoor, coil, outdoor: OUTDOOR, thermostat, accessories, zones: 1, options: { dapc: false } });
  const compose = options => composeSystem(selectionOf(options), profiles, rules);
  const modelOf = options => {
    const result = compose(options);
    expect(result).toMatchObject({ supported: true });
    return buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
  };
  const wiresOf = (model, re = /./) => model.wires.filter(w => re.test(w.id))
    .map(w => `${w.id} ${w.type === 'wire' ? '' : `${w.type} `}${w.color}`);
  const stepsOf = options => buildSteps(compose(options).system.guide, modelOf(options));

  const combos = [HONEYWELL, ECOBEE].flatMap(thermostat => ACCESSORY_SETS.map(accessories => ({ thermostat, accessories })));

  it.each(combos)('composes S8X1 + 5TXC + 5TTR with %o: valid steps, every wire stepped, no RDS', options => {
    const result = compose(options);
    expect(result).toMatchObject({ supported: true });
    const model = buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
    expect(() => computeLayout(model)).not.toThrow();
    const guide = result.system.guide;
    expect(guideAvailable(guide, model)).toBe(true);
    const steps = buildSteps(guide, model);
    const stepped = new Set(steps.flatMap(step => [...step.wires]));
    expect(model.wires.map(w => w.id).filter(id => !stepped.has(id))).toEqual([]);
    for (const step of steps) for (const fact of step.facts) expect(fact.value).toBeTruthy();
    for (const wire of model.wires) {
      for (const end of [wire.from, wire.to].filter(Boolean)) {
        const terminal = model.nodes.get(end.node).terminals.find(t => t.id === end.terminal);
        expect([end.node, end.terminal, terminal.fact.function ?? null]).toEqual([end.node, end.terminal, expect.any(String)]);
      }
    }
    expect([...model.nodes.values()].filter(n => n.component === 'rds-27a02')).toEqual([]);
    expect(JSON.stringify(result.system)).not.toContain('rds-27a02');
  });

  it('wires the harness by company practice: furnace strip, thermostat splices, Yo and C to the outdoor unit', () => {
    // The set of wires; their order is the steps' concern.
    expect(wiresOf(modelOf()).sort()).toEqual([
      // Furnace branch: the harness leads land on the S8X1 strip; BKi capped.
      'mcbFurnace.furnace.R>lv.R red',
      'mcbFurnace.furnace.B/C>lv.B/C blue',
      'mcbFurnace.furnace.Gi>lv.G green',
      'mcbFurnace.furnace.Yi>lv.Y/Y1 yellow',
      'mcbFurnace.furnace.BKi>open open white/black',
      // Thermostat branch: R and C spliced to the thermostat cable; harness G and Y with
      // thermostat Y in one three-wire splice; BK and thermostat G capped; W straight to the furnace.
      'tstat1.R>mcbTstat.tstat.R red',
      'tstat1.C>mcbTstat.tstat.B/C blue',
      'tstat1.W>lv.W white',
      'tstat1.Y>ySplice.splice.J yellow',
      'mcbTstat.tstat.G>ySplice.splice.J lead green',
      'mcbTstat.tstat.Y1>ySplice.splice.J lead yellow',
      'mcbTstat.tstat.BK>open open white/black',
      'tstat1.G>open open green',
      // Outdoor: Yo to the condenser Y (spliced), condenser C to the furnace B/C.
      'mcbTstat.tstat.Yo>outdoor.Y yellow/black',
      'outdoor.B>lv.B/C blue',
      // The coil's A2L sensor plugs into the MCB.
      'coil.SENSOR>mcbTstat.tstat.SENSOR cable black',
    ].sort());
  });

  it('steps the harness in order: furnace strip, thermostat splices, outdoor unit, then the sensor', () => {
    const ids = stepsOf({}).map(step => step.id);
    const order = ['mcbFurnace', 'tstatMcb', 'outdoorMcb', 'mcbSensor'].map(id => ids.indexOf(id));
    expect(order.every(i => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('puts the float switch on thermostat R before the harness R, never between the MCB and the furnace', () => {
    const wires = wiresOf(modelOf({ accessories: [FLOAT] }), /floatSwitch|R>|R red/);
    expect(wires).toEqual(expect.arrayContaining([
      'tstat1.R>floatSwitch.NC red',
      'floatSwitch.COM>mcbTstat.tstat.R red',
      'mcbFurnace.furnace.R>lv.R red',
    ]));
    expect(wires).not.toContain('tstat1.R>mcbTstat.tstat.R red');
  });

  it('keeps the dehumidifier on the thermostat contacts and fresh air on the furnace strip', () => {
    const dehum = wiresOf(modelOf({ accessories: [DEHUM] }), /dehum/);
    expect(dehum).toHaveLength(2);
    expect(dehum.every(w => /^tstat1\.[^>]+>dehum\./.test(w))).toBe(true);
    const fresh = wiresOf(modelOf({ accessories: ['fin180p'] }), /^freshAir/);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every(w => /^freshAir\.[^>]+>lv\./.test(w))).toBe(true);
  });

  it('implies the MCB only with a Trane 5TXC coil, and never an RDS', () => {
    const traneCoil = compose({});
    expect(JSON.stringify(traneCoil.system)).toContain(MCB);
    // Another maker's coil with the S8X1: no MCB rule applies.
    const other = compose({ coil: 'lennox.coil.conventional' });
    expect(JSON.stringify(other)).not.toContain(MCB);
    expect(JSON.stringify(other)).not.toContain('rds-27a02');
    // A Lennox furnace with the 5TXC coil: no MCB.
    const lennox = compose({ indoor: 'lennox.furnace.conventional.1.b' });
    expect(JSON.stringify(lennox)).not.toContain(MCB);
  });

  it('draws the three-wire splice as one node: both harness leads and the thermostat Y end at its wirenut', () => {
    const model = modelOf();
    const layout = computeLayout(model);
    const joint = layout.pins.get(pinKey('ySplice', 'splice.J'));
    expect(layout.splices).toContain(joint);
    const into = model.wires.filter(w => w.to?.node === 'ySplice').map(w => w.id).sort();
    expect(into).toEqual(['mcbTstat.tstat.G>ySplice.splice.J', 'mcbTstat.tstat.Y1>ySplice.splice.J', 'tstat1.Y>ySplice.splice.J']);
    for (const id of into) {
      const points = layout.wirePaths.get(id);
      const ends = [points[0], points[points.length - 1]];
      expect(ends.some(p => p.x === joint.x && p.y === joint.y)).toBe(true);
    }
    // The harness leads are short: from their MCB pin straight to the wirenut.
    for (const lead of ['G', 'Y1']) {
      const points = layout.wirePaths.get(`mcbTstat.tstat.${lead}>ySplice.splice.J`);
      const pin = layout.pins.get(pinKey('mcbTstat', `tstat.${lead}`));
      expect(points[0]).toMatchObject({ x: pin.x, y: pin.y });
      expect(Math.hypot(joint.x - pin.x, joint.y - pin.y)).toBeLessThan(30);
    }
    // The splice sits outside the MCB box, between its G and Y1 pins.
    const mcb = layout.rects.get('mcbTstat');
    expect(joint.x).toBeGreaterThan(mcb.x + mcb.w);
  });

  it('ends the capped harness BK and BKi, and the thermostat G, in a wirenut stub', () => {
    const model = modelOf();
    const layout = computeLayout(model);
    for (const [id, node, terminal] of [['mcbTstat.tstat.BK>open', 'mcbTstat', 'tstat.BK'], ['mcbFurnace.furnace.BKi>open', 'mcbFurnace', 'furnace.BKi'], ['tstat1.G>open', 'tstat1', 'G']]) {
      const stub = layout.wirePaths.get(id);
      const pin = layout.pins.get(pinKey(node, terminal));
      const rect = layout.rects.get(node);
      const end = stub[stub.length - 1];
      expect(Math.abs(end.x - pin.x)).toBe(12 + 7);
      // Away from the box: the stub never runs back over its own device.
      expect(end.x < rect.x || end.x > rect.x + rect.w).toBe(true);
    }
  });

  it('shows the MCB test and LED info on the MCB, and the horizontal sensor info on the coil, in both languages', () => {
    const model = modelOf();
    const layout = computeLayout(model);
    const items = Object.fromEntries(model.boardItems.map(item => [item.key, item]));
    expect(Object.keys(items)).toEqual(expect.arrayContaining(['part:mcbService', 'part:horizontalSensor']));
    for (const [key, node] of [['part:mcbService', 'mcbTstat'], ['part:horizontalSensor', 'coil']]) {
      const item = items[key];
      expect(item).toMatchObject({ at: node, data: { type: 'info' } });
      for (const field of ['title', 'setting', 'desc']) expect(Object.keys(item.data[field]).sort()).toEqual(['en', 'es']);
      expect(Object.keys(item.label).sort()).toEqual(['en', 'es']);
      // Drawn inside its device box, below the terminals.
      const r = layout.itemRects.get(key);
      const box = layout.rects.get(node);
      expect(r.x).toBeGreaterThanOrEqual(box.x);
      expect(r.x + r.w).toBeLessThanOrEqual(box.x + box.w);
      expect(r.y + r.h).toBeLessThanOrEqual(box.y + box.h);
      const lastPin = Math.max(...[...layout.pins.values()].filter(p => p.node === node).map(p => p.y));
      expect(r.y).toBeGreaterThan(lastPin);
    }
    expect(items['part:mcbService'].data.desc.en).toMatch(/2 min/);
    expect(items['part:horizontalSensor'].data.desc.en).toMatch(/secondary drain pan/);
  });

  it('labels each device with brand and model only; the MCB blocks name their side', () => {
    const model = modelOf();
    const titles = Object.fromEntries([...model.nodes.values()].filter(n => n.kind === 'device').map(n => [n.id, n.title]));
    expect(titles).toMatchObject({ coil: 'Trane 5TXC coil', outdoor: 'Trane 5TTR5 / 5TTR6 air conditioner', mcbTstat: 'Trane 5TXC MCB', mcbFurnace: 'Trane 5TXC MCB' });
    expect([model.nodes.get('mcbTstat').section, model.nodes.get('mcbFurnace').section]).toEqual(['mcbTstat', 'mcbFurnace']);
    expect(library.components[FURNACE].name).toBe('Trane S8X1 furnace');
  });

  it('gives Spanish to every terminal note of the Trane and MCB profiles', () => {
    for (const key of [FURNACE, COIL, OUTDOOR, MCB]) {
      const profile = profiles[key];
      const terminals = [
        ...Object.entries(profile.terminals ?? {}),
        ...Object.values(profile.blocks ?? {}).flatMap(block => Object.entries(block.terminals ?? {})),
      ];
      expect(terminals.length).toBeGreaterThan(0);
      for (const [id, fact] of terminals) expect([key, id, Object.keys(fact.desc ?? {}).sort()]).toEqual([key, id, ['en', 'es']]);
      for (const [name, value] of Object.entries(profile.spec ?? {})) expect([key, name, Object.keys(value).sort()]).toEqual([key, name, ['en', 'es']]);
    }
  });

  it('keeps the Lennox, Goodman and Daikin keys unchanged and the RDS rules Lennox only', () => {
    for (const rule of rules.filter(r => /rds/.test(r.id))) expect(rule.requires.indoor.maker).toBe('Lennox');
    for (const rule of rules.filter(r => /trane|mcb/.test(r.id))) expect(JSON.stringify(rule.requires)).toMatch(/trane/);
  });
});
