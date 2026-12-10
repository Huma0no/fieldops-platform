// Phase 11: conventional (24 V) systems composed by function (docs/fieldops/GUIDED-SPEC.md,
// Conventional systems).
const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const FURNACE = 'goodman.furnace.conventional.1'; // GR9S80 and GR9S96 share the board
const COIL = 'goodman.coil.conventional'; // CHPTA (Goodman; CHPEA is Daikin)
const SINGLE = 'goodman.condenser.conventional.1'; // GLXS4BA, GLXS5BA1810–4810
const TWO = 'goodman.condenser.conventional.2'; // GLXS5BA6010
const HONEYWELL = 'honeywell-pro-wallplate'; // S1200, S900B, T-6
const ECOBEE = 'ecobee';
const FLOAT = 'float-switch';
const DEHUM = 'honeywell-dh90';

describe('Guided conventional systems', () => {
  let composeSystem, buildModel, computeLayout, buildSteps, guideAvailable, systemWithComponentIds;
  let profiles, rules, library;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel } = await import('../frontend/guided/src/model.mjs'));
    ({ computeLayout } = await import('../frontend/guided/src/layout.mjs'));
    ({ buildSteps, guideAvailable } = await import('../frontend/guided/src/guide.mjs'));
    const adapter = await import('../frontend/guided/src/profiles.mjs');
    systemWithComponentIds = adapter.systemWithComponentIds;
    const files = readJson('profiles/index.json');
    const byFile = Object.fromEntries(files.map(file => [file, readJson(`profiles/${file}`)]));
    profiles = Object.fromEntries(files.map(file => [file.replace(/\.json$/, ''), byFile[file]]));
    library = adapter.libraryFromProfiles(byFile);
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
  });

  // Kristo (2026-12-09): CHPTA is Goodman, CHPEA is Daikin.
  it('names CHPTA a Goodman coil and keeps CHPEA Daikin', () => {
    expect(profiles[COIL]).toMatchObject({ maker: 'Goodman', name: 'Goodman CHPTA coil (TXV)' });
    expect(profiles['daikin.coil.communicating']).toMatchObject({ maker: 'Daikin', name: 'Daikin CHPEA coil (CAPE)' });
    expect(Object.keys(profiles).filter(key => /chpta/i.test(JSON.stringify(profiles[key])))).toEqual([COIL]);
  });

  const selectionOf = ({ outdoor = SINGLE, thermostat = HONEYWELL, accessories = [] } = {}) =>
    ({ indoor: FURNACE, coil: COIL, outdoor, thermostat, accessories, zones: 1, options: { dapc: false } });
  const compose = (options, r = rules) => composeSystem(selectionOf(options), profiles, r);
  const modelOf = options => {
    const result = compose(options);
    expect(result).toMatchObject({ supported: true });
    return buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
  };
  const wiresOf = (model, re = /./) => model.wires.filter(w => re.test(w.id))
    .map(w => `${w.id} ${w.type === 'wire' ? '' : `${w.type} `}${w.color}`);

  const combos = [];
  for (const outdoor of [SINGLE, TWO]) {
    for (const thermostat of [HONEYWELL, ECOBEE]) {
      for (const accessories of [[], [FLOAT], [DEHUM], [FLOAT, DEHUM], ['fin180p', FLOAT, DEHUM]]) combos.push({ outdoor, thermostat, accessories });
    }
  }

  it.each(combos)('composes %o with valid steps: low voltage first, 120 V last', options => {
    const result = compose(options);
    expect(result).toMatchObject({ supported: true });
    const model = buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
    expect(() => computeLayout(model)).not.toThrow();
    const guide = result.system.guide;
    expect(guideAvailable(guide, model)).toBe(true);
    const steps = buildSteps(guide, model);
    expect(steps.length).toBeGreaterThan(0);
    const firstLine = steps.findIndex(step => step.voltage === 'line');
    if (firstLine !== -1) expect(steps.slice(firstLine).every(step => step.voltage === 'line' || step.phase === 'power-on')).toBe(true);
    // Every wire drawn belongs to at least one step.
    const stepped = new Set(steps.flatMap(step => [...step.wires]));
    expect(model.wires.map(w => w.id).filter(id => !stepped.has(id))).toEqual([]);
    for (const step of steps) for (const fact of step.facts) expect(fact.value).toBeTruthy();
  });

  it('draws the Goodman board as the hub: 120 V, R-32 sensor and 24 V accessories dimmed when unwired', () => {
    const model = modelOf();
    expect(model.system.board.component).toBe(FURNACE);
    expect([...model.nodes.values()].filter(n => n.kind === 'block').map(n => [n.id, n.idle])).toEqual([
      ['line', true], ['sensor', false], ['acc', true], ['lv', false],
    ]);
    expect(model.boardItems.map(item => item.key)).toEqual(['led:r32led', 'led:seg', 'part:btn']);
  });

  it('wires a single-stage system by function, with the company jumpers and G not landed', () => {
    expect(wiresOf(modelOf())).toEqual([
      'tstat1.R>lv.R red',
      'tstat1.C>lv.C blue',
      'tstat1.W>lv.W white',
      'tstat1.Y>lv.Y/Y1 yellow',
      'tstat1.G>open open green',
      'outdoor.Y>lv.Y/Y1 yellow',
      'outdoor.C>lv.C blue',
      'lv.Y/Y1>lv.G jumper yellow',
      'lv.Y/Y1>lv.Y2 jumper yellow',
      'coil.R-32 SENSOR>sensor.SENSOR cable black',
    ]);
  });

  it('adds Y2 from the thermostat and the outdoor unit only with a two-stage outdoor unit, and only the G jumper', () => {
    expect(wiresOf(modelOf({ outdoor: TWO }), /Y2|jumper/)).toEqual(['tstat1.Y2>lv.Y2 black', 'outdoor.Y2>lv.Y2 black']);
    expect(wiresOf(modelOf({ outdoor: TWO }), /^lv/)).toEqual(['lv.Y/Y1>lv.G jumper yellow']);
    expect(wiresOf(modelOf({ outdoor: TWO }), /^outdoor/)).toEqual(['outdoor.Y1>lv.Y/Y1 yellow', 'outdoor.C>lv.C blue', 'outdoor.Y2>lv.Y2 black']);
    expect(wiresOf(modelOf(), /^(tstat1|outdoor)\.Y2/)).toEqual([]);
  });

  it('maps the ecobee labels to the same functions', () => {
    expect(wiresOf(modelOf({ thermostat: ECOBEE, outdoor: TWO }), /^tstat1/)).toEqual([
      'tstat1.Rc>lv.R red',
      'tstat1.C>lv.C blue',
      'tstat1.W1>lv.W white',
      'tstat1.Y1>lv.Y/Y1 yellow',
      'tstat1.G>open open green',
      'tstat1.Y2>lv.Y2 black',
    ]);
  });

  it('puts the float switch in series on R: NC to the thermostat side, COM to furnace R (AquaGuard p1)', () => {
    const model = modelOf({ accessories: [FLOAT] });
    expect(wiresOf(model, /\.R>|>lv\.R|floatSwitch/)).toEqual([
      'tstat1.R>floatSwitch.NC red',
      'floatSwitch.COM>lv.R red',
    ]);
  });

  it('wires the dehumidifier to the thermostat dry pair on brown and orange', () => {
    expect(wiresOf(modelOf({ accessories: [DEHUM] }), /dehum/)).toEqual([
      'tstat1.U (1)>dehum.R brown',
      'tstat1.U (2)>dehum.DHUM orange',
    ]);
    expect(wiresOf(modelOf({ thermostat: ECOBEE, accessories: [DEHUM] }), /dehum/)).toEqual([
      'tstat1.ACC+>dehum.R brown',
      'tstat1.ACC−>dehum.DHUM orange',
    ]);
  });

  it('writes every conventional rule by function: each wired terminal has a function', () => {
    for (const options of combos) {
      const model = modelOf(options);
      for (const wire of model.wires) {
        for (const end of [wire.from, wire.to].filter(Boolean)) {
          const terminal = model.nodes.get(end.node).terminals.find(t => t.id === end.terminal);
          expect([end.node, end.terminal, terminal.fact.function ?? null]).toEqual([end.node, end.terminal, expect.any(String)]);
        }
      }
    }
    // Ends by function, except on an implied device (one fixed model, e.g. the Lennox RDS).
    const implied = new Set(rules.flatMap(rule => rule.implies ?? []));
    const fixed = new Set(rules.flatMap(rule => rule.contributes.devices ?? []).filter(d => implied.has(d.component)).map(d => d.id));
    const conventional = rules.filter(rule => JSON.stringify(rule.requires).includes('conventional'));
    for (const rule of conventional) {
      for (const wire of rule.contributes.wires ?? []) {
        expect([wire.from, wire.to].filter(end => end && !end.includes('.@') && !fixed.has(end.split('.')[0]))).toEqual([]);
      }
    }
  });

  it('notes the open G and Fan On in the thermostat step, and the jumpers in their own step without a cable', () => {
    const model = modelOf();
    const steps = buildSteps(compose().system.guide, model);
    const tstat = steps.find(step => step.id === 'tstat');
    expect(tstat.wires.has('tstat1.G>open')).toBe(true);
    expect(tstat.notes.map(note => note.en).join(' ')).toMatch(/not landed at the furnace.*Fan On/s);
    const jumpers = steps.find(step => step.id === 'jumpersSingle');
    expect([...jumpers.nodes]).toEqual(['lv']);
    expect([...jumpers.wires]).toEqual(['lv.Y/Y1>lv.G', 'lv.Y/Y1>lv.Y2']);
    expect(jumpers.cable).toBeNull();
    expect(jumpers.notes.map(note => note.en)).toContain(
      'With the Y1→Y2 jumper the blower runs at the Y2 cooling tap (F05 default): set the cooling speed on AC2 (GR9S80 p26 note 4; GR9S96 p50 note 4).');
    expect(steps.map(step => step.id)).toEqual(['tstat', 'outdoor', 'jumpersSingle', 'refrigerantSensor']);
  });

  it('draws a jumper beside its strip and an open G as a short stub off the thermostat, capped with a wirenut', () => {
    const model = modelOf();
    const layout = computeLayout(model);
    const pin = (node, id) => layout.pins.get(`${node}.${id}`);
    const at = (node, id) => ({ x: pin(node, id).x, y: pin(node, id).y });
    const jumper = layout.wirePaths.get('lv.Y/Y1>lv.G');
    expect([jumper[0], jumper[jumper.length - 1]]).toEqual([at('lv', 'Y/Y1'), at('lv', 'G')]);
    // Beside the strip: never further out than the jumper offset.
    for (const p of jumper) expect(p.x - pin('lv', 'G').x).toBeGreaterThanOrEqual(0);
    for (const p of jumper) expect(p.x - pin('lv', 'G').x).toBeLessThanOrEqual(7);
    const open = layout.wirePaths.get('tstat1.G>open');
    expect(open).toEqual([at('tstat1', 'G'), { x: pin('tstat1', 'G').x - 12 - 7, y: pin('tstat1', 'G').y }]);
    // Clear of the jumpers beside the strip.
    expect(open[1].x).toBeGreaterThan(pin('lv', 'G').x + 7 + 10);
  });

  it('rejects an output landed on a terminal jumpered to Y/Y1 (back-feed)', () => {
    const landG = { id: 'test.land-g', order: 99, requires: {}, contributes: { wires: [{ from: 'tstat1.@fan-call', to: 'furnace.@fan-call', color: 'green' }] } };
    for (const outdoor of [SINGLE, TWO]) {
      expect(compose({ outdoor }, [...rules, landG])).toEqual({
        supported: false, missing: [], unmatched: [],
        conflicts: [{ type: 'back-feed', id: 'lv.G', rules: [outdoor === SINGLE ? 'jumper.goodman.single-stage' : 'jumper.goodman.two-stage', 'test.land-g'], message: 'G would back-feed Y/Y1 through the G jumper' }],
      });
    }
    // An input on a jumpered terminal (outdoor Y on Y/Y1) and an output on Y/Y1 itself are fine.
    expect(compose().supported).toBe(true);
    const landY2 = { ...landG, contributes: { wires: [{ from: 'tstat1.@cool-2', to: 'furnace.@cool-2', color: 'black' }] } };
    expect(compose({}, [...rules, landY2]).conflicts).toEqual([expect.objectContaining({ id: 'lv.Y2', message: 'Y2 would back-feed Y/Y1 through the Y2 jumper' })]);
  });

  const FRESH_AIR = ['fin180p', 'fin6-md', 'aprilaire-8145'];

  it.each(FRESH_AIR)('wires fresh air %s by function to furnace R, C, Y/Y1, W, with no fan call', key => {
    for (const outdoor of [SINGLE, TWO]) {
      const model = modelOf({ outdoor, accessories: [key, FLOAT, DEHUM] });
      const wires = wiresOf(model, /^freshAir/);
      expect(wires.map(w => w.replace(/^freshAir\.[^>]+>/, ''))).toEqual(['lv.R red', 'lv.C blue', 'lv.Y/Y1 yellow', 'lv.W white']);
      const { from } = model.wires.find(w => w.id.startsWith('freshAir.') && w.to.terminal === 'Y/Y1');
      expect(profiles[key].terminals[from.terminal].function).toBe('cool-1');
      for (const id of ['Y', 'W']) expect(model.nodes.get('freshAir').terminals.find(t => t.id === id).unused).toBe(false);
      expect(model.nodes.get('freshAir').terminals.map(t => t.id)).not.toEqual(expect.arrayContaining(['GF']));
    }
    const notes = compose({ accessories: [key] }).system.guide.steps.find(step => step.id === 'freshAir').notes.map(note => note.en).join(' ');
    expect(notes).toMatch(/No G, GF, GS or GH/);
    expect(notes).toMatch(/Differs from the manuals.*FIN-6MD p2; Aprilaire 8145 p6/);
  });

  it('marks the fresh air fan call as an output', () => {
    expect([profiles['fin180p'].terminals.GF.direction, profiles['fin6-md'].terminals.GF.direction, profiles['aprilaire-8145'].terminals.GH.direction]).toEqual(['out', 'out', 'out']);
  });

  it('throws when a rule names a function the device does not have', () => {
    const extra = { id: 'x', order: 99, requires: { indoor: { control: 'conventional' } }, contributes: { wires: [{ from: 'tstat1.@acc-contact#3', to: 'furnace.@common' }] } };
    expect(() => compose({}, [...rules, extra])).toThrow(/tstat1 has no terminal with function "acc-contact#3"/);
  });

  it('does not mix setups: a communicating thermostat or a Daikin board on a Goodman system is not supported', () => {
    expect(composeSystem({ ...selectionOf(), thermostat: 'daikin-one' }, profiles, rules).supported).toBe(false);
    expect(composeSystem({ ...selectionOf(), indoor: 'daikin.furnace.communicating.2' }, profiles, rules).supported).toBe(false);
  });

  // Rows shaped as migration 050 will seed them (until then the snapshot has no Goodman profiles).
  it('offers the conventional families, thermostats, dehumidifier and float switch as compatible in the picker', async () => {
    const { guidedCatalog } = await import('../frontend/guided/src/catalog.mjs');
    const { pickerLists } = await import('../frontend/guided/src/picker.mjs');
    const row = (model, unitType, brand, series, stages) => ({ model, unit_type: unitType, brand, series, btu: 36000, control: 'conventional', stages });
    const catalog = guidedCatalog({
      equipment: [
        row('GR9S800603AU', 'furnace', 'Goodman', 'GR9S80 SERIES', '1'),
        row('CHPTA3630C3', 'coil', 'Goodman', 'CHPTA', null),
        row('GLXS5BA3610AA', 'condenser', 'Goodman', 'GLXS5BA', '1'),
        row('GLXS5BA6010AA', 'condenser', 'Goodman', 'GLXS5BA 2-STAGE', '2'),
      ],
      items: [
        { item_name: 'S1200', category: 'thermostat', wiring_profile: HONEYWELL },
        { item_name: 'Ecobee', category: 'thermostat', wiring_profile: ECOBEE },
        { item_name: 'Dehum', category: 'accessory', wiring_profile: DEHUM },
        { item_name: 'Float Switch', category: 'accessory', wiring_profile: FLOAT },
        { item_name: 'FIN180P', category: 'accessory', wiring_profile: 'fin180p' },
      ],
    }, profiles, rules);
    const selection = { indoor: 'Goodman GR9S80', coil: 'Goodman CHPTA', outdoor: 'Goodman GLXS5BA', accessories: ['S1200'], zones: 1 };
    const names = list => list.map(r => r.entry.name);
    expect(names(pickerLists('accessories', selection, catalog).compatible)).toEqual(['S1200', 'Ecobee', 'Dehum', 'Float Switch', 'FIN180P']);
    expect(names(pickerLists('indoor', selection, catalog).compatible)).toEqual(['Goodman CHPTA', 'Goodman GR9S80']);
    expect(names(pickerLists('outdoor', selection, catalog).compatible)).toEqual(['Goodman GLXS5BA', 'Goodman GLXS5BA 2-STAGE']);
  });

  describe('catalog (migration 050)', () => {
    let snapshot, equipmentProfileKey, familyName;
    beforeAll(async () => {
      snapshot = readJson('catalog.snapshot.json');
      ({ equipmentProfileKey } = await import('../frontend/guided/src/profile-key.mjs'));
      ({ familyName } = await import('../frontend/guided/src/catalog.mjs'));
    });
    const goodman = () => snapshot.equipment.filter(row => /^(GR9S80|GR9S96|GLXS4BA|GLXS5BA|CHPTA)/.test(row.model));

    it('every Goodman GR9S80 / GR9S96 / GLXS and CHPTA row resolves to a profile', () => {
      expect(goodman()).toHaveLength(37);
      for (const row of goodman()) {
        expect([row.model, row.brand]).toEqual([row.model, 'Goodman']);
        expect([row.model, profiles[equipmentProfileKey(row)] ? 'profile' : 'none']).toEqual([row.model, 'profile']);
      }
      const keyOf = model => equipmentProfileKey(snapshot.equipment.find(row => row.model === model));
      expect(['GR9S800603AU', 'GR9S960804CN', 'CHPTA3630C3'].map(keyOf)).toEqual([FURNACE, FURNACE, COIL]);
    });

    it('stages per model match the sheets (GLXS5BA6010 two-stage, the other GLXS single-stage)', () => {
      const glxs = snapshot.equipment.filter(row => /^GLXS[45]BA/.test(row.model));
      expect(glxs.filter(row => row.stages === '2').map(row => row.model)).toEqual(['GLXS5BA6010AA']);
      expect(glxs.filter(row => row.stages !== '2').every(row => row.stages === '1')).toBe(true);
      // A family is one profile: the two-stage model is its own family.
      const families = {};
      for (const row of goodman()) (families[familyName(row)] ??= new Set()).add(equipmentProfileKey(row));
      expect(Object.fromEntries(Object.entries(families).map(([name, keys]) => [name, [...keys]]))).toEqual({
        'Goodman GR9S80': [FURNACE], 'Goodman GR9S96': [FURNACE], 'Goodman CHPTA': [COIL],
        'Goodman GLXS4BA': [SINGLE], 'Goodman GLXS5BA': [SINGLE], 'Goodman GLXS5BA 2-STAGE': [TWO],
      });
    });

    it('S1200, S900B and T-6 resolve to honeywell-pro-wallplate, Ecobee to ecobee, Dehum to honeywell-dh90', () => {
      const profileOf = name => snapshot.items.find(row => row.item_name === name)?.wiring_profile;
      expect(['S1200', 'S900B', 'T-6', 'Ecobee', 'Dehum'].map(profileOf)).toEqual([HONEYWELL, HONEYWELL, HONEYWELL, ECOBEE, DEHUM]);
    });
  });
});
