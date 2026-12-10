// Phase 12: Lennox conventional systems by function, with the RDS 27A02 when the
// furnace board has no refrigerant sensor input (docs/fieldops/GUIDED-SPEC.md, Lennox).
const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

// Board letters as in the spec's board table.
const BOARDS = {
  a: 'lennox.furnace.conventional.1.a', // ML180UHE, ML196UHE, EL196UHE (non-K)
  b: 'lennox.furnace.conventional.1.b', // ML180UHEK, EL196UHEK (K, constant torque)
  c: 'lennox.furnace.conventional.1.c', // ML180UHVK (K, variable speed)
  d: 'lennox.furnace.conventional.2.d', // ML296UHVK (K, two-stage)
  e: 'lennox.furnace.conventional.1.e', // ML180UHV (non-K, variable speed)
  f: 'lennox.furnace.conventional.2.f', // ML296UHV (non-K, two-stage)
};
const K = ['b', 'c', 'd'];
const NON_K = ['a', 'e', 'f'];
const COIL = 'lennox.coil.conventional'; // CK40HT
const OUTDOOR = 'lennox.condenser.conventional.1'; // ML14KC1
const HONEYWELL = 'honeywell-pro-wallplate';
const ECOBEE = 'ecobee';
const FLOAT = 'float-switch';
const DEHUM = 'honeywell-dh90';

describe('Guided Lennox conventional systems', () => {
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

  const selectionOf = ({ board = 'b', thermostat = HONEYWELL, accessories = [] } = {}) =>
    ({ indoor: BOARDS[board], coil: COIL, outdoor: OUTDOOR, thermostat, accessories, zones: 1, options: { dapc: false } });
  const compose = (options, r = rules) => composeSystem(selectionOf(options), profiles, r);
  const modelOf = options => {
    const result = compose(options);
    expect(result).toMatchObject({ supported: true });
    return buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
  };
  const wiresOf = (model, re = /./) => model.wires.filter(w => re.test(w.id))
    .map(w => `${w.id} ${w.type === 'wire' ? '' : `${w.type} `}${w.color}`);
  const stepsOf = options => buildSteps(compose(options).system.guide, modelOf(options));

  const combos = [];
  for (const board of Object.keys(BOARDS)) {
    for (const thermostat of [HONEYWELL, ECOBEE]) {
      for (const accessories of [[], [FLOAT], [DEHUM], ['fin180p']]) combos.push({ board, thermostat, accessories });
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
    const stepped = new Set(steps.flatMap(step => [...step.wires]));
    expect(model.wires.map(w => w.id).filter(id => !stepped.has(id))).toEqual([]);
    for (const step of steps) for (const fact of step.facts) expect(fact.value).toBeTruthy();
    // Every wired terminal has a function (rules by function).
    for (const wire of model.wires) {
      for (const end of [wire.from, wire.to].filter(Boolean)) {
        const terminal = model.nodes.get(end.node).terminals.find(t => t.id === end.terminal);
        expect([end.node, end.terminal, terminal.fact.function ?? null]).toEqual([end.node, end.terminal, expect.any(String)]);
      }
    }
  });

  it('marks the sensor input on the board profile: K boards yes, non-K no', () => {
    expect(Object.fromEntries(Object.entries(BOARDS).map(([letter, key]) => [letter, profiles[key].refrigerantSensorInput])))
      .toEqual({ a: false, b: true, c: true, d: true, e: false, f: false });
    // A board without the input draws no sensor connector.
    for (const letter of NON_K) expect(Object.keys(profiles[BOARDS[letter]].blocks)).toEqual(['line', 'lv']);
    for (const letter of K) expect(Object.keys(profiles[BOARDS[letter]].blocks)).toEqual(['line', 'sensor', 'lv']);
  });

  it('wires a K furnace without the RDS: thermostat and outdoor unit to the board, sensor to LGWP1, no jumpers', () => {
    expect(wiresOf(modelOf({ board: 'b' }))).toEqual([
      'tstat1.R>lv.R red',
      'tstat1.C>lv.C blue',
      'tstat1.W>lv.W white',
      'tstat1.Y>lv.Y yellow',
      'tstat1.G>open open green',
      'outdoor.Y1>lv.Y yellow',
      'outdoor.C>lv.C blue',
      'coil.SENSOR>sensor.LGWP1 cable black',
    ]);
    for (const letter of K) {
      const model = modelOf({ board: letter });
      expect([...model.nodes.values()].filter(n => n.component === 'rds-27a02')).toEqual([]);
      expect(wiresOf(model, /coil/)).toEqual(['coil.SENSOR>sensor.LGWP1 cable black']);
    }
  });

  it('wires a non-K furnace through the RDS 27A02: thermostat and outdoor unit on TSTAT, INDOOR to the furnace, sensor on SENSOR 1', () => {
    expect(wiresOf(modelOf({ board: 'a' }))).toEqual([
      'tstat1.R>rdsTstat.tstat.R red',
      'tstat1.C>rdsTstat.tstat.C blue',
      'tstat1.W>rdsTstat.tstat.W1 white',
      'tstat1.Y>rdsTstat.tstat.Y1 yellow',
      'tstat1.G>open open green',
      'rdsIndoor.indoor.R>lv.R red',
      'rdsIndoor.indoor.C>lv.C blue',
      'rdsIndoor.indoor.W1>lv.W white',
      'rdsIndoor.indoor.G>lv.G green',
      'rdsIndoor.indoor.Y1>lv.Y yellow',
      'outdoor.Y1>rdsTstat.tstat.Y1 yellow',
      'outdoor.C>rdsTstat.tstat.C blue',
      'coil.SENSOR>rdsTstat.sensor.1 cable black',
    ]);
    for (const letter of NON_K) {
      const model = modelOf({ board: letter });
      expect([model.nodes.get('rdsIndoor').component, model.nodes.get('rdsTstat').component]).toEqual(['rds-27a02', 'rds-27a02']);
      // The sensor never lands on the furnace; the thermostat and outdoor unit never on the board.
      expect(wiresOf(model, /^(coil|tstat1|outdoor)\.[^>]*>lv\./)).toEqual([]);
    }
  });

  it('lands the thermostat on heat stage 1 only, on the two-stage furnaces too', () => {
    expect(wiresOf(modelOf({ board: 'd' }), /\.W/)).toEqual(['tstat1.W>lv.W1 white']);
    expect(wiresOf(modelOf({ board: 'f', thermostat: ECOBEE }), /\.W/)).toEqual(['tstat1.W1>rdsTstat.tstat.W1 white', 'rdsIndoor.indoor.W1>lv.W1 white']);
  });

  it('limits the RDS rules to Lennox: another maker\'s furnace without a sensor input never gets an RDS', () => {
    const trane = { ...profiles[BOARDS.a], name: 'Trane test furnace', maker: 'Trane' };
    const wider = { ...profiles, 'trane.furnace.conventional.1': trane };
    const selection = { ...selectionOf({ board: 'a' }), indoor: 'trane.furnace.conventional.1' };
    const result = composeSystem(selection, wider, rules);
    expect(JSON.stringify(result)).not.toContain('rds-27a02');
    for (const rule of rules.filter(r => r.id.includes('rds'))) expect([rule.id, rule.requires.indoor.maker]).toEqual([rule.id, 'Lennox']);
  });

  it('never jumpers a Lennox board', () => {
    for (const options of combos) expect(modelOf(options).wires.filter(w => w.type === 'jumper')).toEqual([]);
  });

  it('puts the float switch between the thermostat and the RDS (RDS 27A02 p8), or on furnace R without it', () => {
    expect(wiresOf(modelOf({ board: 'a', accessories: [FLOAT] }), /floatSwitch|tstat1\.R/)).toEqual([
      'tstat1.R>floatSwitch.NC red',
      'floatSwitch.COM>rdsTstat.tstat.R red',
    ]);
    expect(wiresOf(modelOf({ board: 'b', accessories: [FLOAT] }), /floatSwitch|tstat1\.R/)).toEqual([
      'tstat1.R>floatSwitch.NC red',
      'floatSwitch.COM>lv.R red',
    ]);
  });

  it('keeps the dehumidifier on the thermostat contacts and fresh air on the furnace, with or without the RDS', () => {
    for (const board of ['a', 'b']) {
      expect(wiresOf(modelOf({ board, accessories: [DEHUM] }), /dehum/)).toEqual(['tstat1.U (1)>dehum.R brown', 'tstat1.U (2)>dehum.DHUM orange']);
      expect(wiresOf(modelOf({ board, accessories: ['fin180p'] }), /^freshAir/).map(w => w.replace(/^freshAir\.[^>]+>/, '')))
        .toEqual(['lv.R red', 'lv.C blue', 'lv.Y yellow', 'lv.W white']);
    }
  });

  it('explains the RDS G wire, the leak response and the start-up test in the RDS steps', () => {
    const steps = stepsOf({ board: 'a' });
    expect(steps.map(step => step.id)).toEqual(['tstatRds', 'rdsIndoor', 'outdoorRds', 'rdsSensor']);
    const indoor = steps.find(step => step.id === 'rdsIndoor');
    expect(indoor.notes.map(note => note.en).join(' ')).toMatch(/G .*leak-purge blower call/);
    const sensor = steps.find(step => step.id === 'rdsSensor');
    expect(sensor.facts.map(fact => fact.value.en).join(' ')).toMatch(/cuts R to the thermostat.*blower on high/);
    expect(sensor.facts.map(fact => fact.value.en).join(' ')).toMatch(/press TEST/);
    const tstat = steps.find(step => step.id === 'tstatRds');
    expect(tstat.notes.map(note => note.en).join(' ')).toMatch(/not landed/);
  });

  it('notes on boards C–F that the factory dehumidification jumper stays intact', () => {
    for (const [letter, id] of [['c', 'DH/DS'], ['d', 'DH/DS'], ['e', 'DEHUM'], ['f', 'DEHUM']]) {
      expect(profiles[BOARDS[letter]].blocks.lv.terminals[id].desc.en).toMatch(/Leave it intact/);
    }
  });

  it('shows the heat staging setting behind an info item on the two-stage boards only', () => {
    const settings = Object.fromEntries(Object.keys(BOARDS).map(letter => {
      const model = modelOf({ board: letter });
      const info = model.boardItems.filter(item => item.data.type === 'info');
      return [letter, info.map(item => item.data.setting.en)];
    }));
    expect(settings).toEqual({ a: [], b: [], c: [], d: ['SW1-1 ON'], e: [], f: ['Automatic heat staging jumper: 10 min'] });
    // Not in the step text.
    for (const letter of ['d', 'f']) {
      const text = JSON.stringify(stepsOf({ board: letter }).map(step => [step.notes, step.facts]));
      expect(text).not.toMatch(/SW1-1|10 min/);
    }
  });

  // Phase 13: "Etapas de calefacción" overflowed its footer cell on boards d and f.
  it('sizes the info item box to its longest label (EN or ES), within the board and clear of other items', () => {
    for (const letter of ['d', 'f']) {
      const model = modelOf({ board: letter });
      const layout = computeLayout(model);
      const rects = model.boardItems.map(item => ({ item, r: layout.itemRects.get(item.key) }));
      for (const { item, r } of rects.filter(({ item }) => item.data.type === 'info')) {
        const longest = Math.max(item.label.en.length, item.label.es.length);
        // Label starts 12 px in; mono 6.5 px ≈ 3.9 px per character; 2 px clear at the end.
        expect([letter, r.w >= 12 + longest * 3.9 + 2]).toEqual([letter, true]);
        expect([letter, r.x >= layout.board.x && r.x + r.w <= layout.board.x + layout.board.w]).toEqual([letter, true]);
      }
      for (const [i, a] of rects.entries()) {
        for (const b of rects.slice(i + 1)) {
          const apart = a.r.x + a.r.w <= b.r.x || b.r.x + b.r.w <= a.r.x || a.r.y + a.r.h <= b.r.y || b.r.y + b.r.h <= a.r.y;
          expect([letter, a.item.key, b.item.key, apart]).toEqual([letter, a.item.key, b.item.key, true]);
        }
      }
    }
  });

  it('keeps the profile keys of the six boards apart, and the Daikin and Goodman keys unchanged', async () => {
    const { equipmentProfileKey } = await import('../frontend/guided/src/profile-key.mjs');
    const row = (board, stages) => ({ brand: 'Lennox', unit_type: 'furnace', control: 'conventional', stages, board });
    expect(['a', 'b', 'c', 'e'].map(b => equipmentProfileKey(row(b, '1')))).toEqual([BOARDS.a, BOARDS.b, BOARDS.c, BOARDS.e]);
    expect(['d', 'f'].map(b => equipmentProfileKey(row(b, '2')))).toEqual([BOARDS.d, BOARDS.f]);
    expect(equipmentProfileKey({ brand: 'Goodman', unit_type: 'furnace', control: 'conventional', stages: '1' })).toBe('goodman.furnace.conventional.1');
    expect(equipmentProfileKey({ brand: 'Daikin', unit_type: 'furnace', control: 'communicating', stages: '2', board: null })).toBe('daikin.furnace.communicating.2');
    expect(equipmentProfileKey({ brand: 'Lennox', unit_type: 'coil', control: 'conventional', stages: null })).toBe(COIL);
  });

  // Rows shaped as migration 051 will seed them: K models are their own series.
  it('offers the Lennox families as compatible in the picker, a K and a non-K family never mixed', async () => {
    const { guidedCatalog } = await import('../frontend/guided/src/catalog.mjs');
    const { pickerLists } = await import('../frontend/guided/src/picker.mjs');
    const row = (model, unitType, series, stages, board = null) => ({ model, unit_type: unitType, brand: 'Lennox', series, btu: 36000, control: 'conventional', stages, board });
    const catalog = guidedCatalog({
      equipment: [
        row('ML180UH070E36A', 'furnace', 'ML180UH SERIES', '1', 'a'),
        row('ML180UH070E36AK', 'furnace', 'ML180UHEK SERIES', '1', 'b'),
        row('ML296UH070XV36B', 'furnace', 'ML296UHV SERIES', '2', 'f'),
        row('CK40HT-36', 'coil', 'CK40HT', null),
        row('ML14KC1-036', 'condenser', 'ML14KC1', '1'),
      ],
      items: [
        { item_name: 'S1200', category: 'thermostat', wiring_profile: HONEYWELL },
        { item_name: 'Ecobee', category: 'thermostat', wiring_profile: ECOBEE },
        { item_name: 'Dehum', category: 'accessory', wiring_profile: DEHUM },
        { item_name: 'Float Switch', category: 'accessory', wiring_profile: FLOAT },
      ],
    }, profiles, rules);
    expect(catalog.byName.get('Lennox ML180UH').profile).toBe(BOARDS.a);
    expect(catalog.byName.get('Lennox ML180UHEK').profile).toBe(BOARDS.b);
    const names = list => list.map(r => r.entry.name);
    for (const indoor of ['Lennox ML180UH', 'Lennox ML180UHEK', 'Lennox ML296UHV']) {
      const selection = { indoor, coil: 'Lennox CK40HT', outdoor: 'Lennox ML14KC1', accessories: ['S1200'], zones: 1 };
      expect(names(pickerLists('accessories', selection, catalog).compatible)).toEqual(['S1200', 'Ecobee', 'Dehum', 'Float Switch']);
      expect(names(pickerLists('outdoor', selection, catalog).compatible)).toEqual(['Lennox ML14KC1']);
    }
  });

  it('labels each device with brand and model only; the RDS blocks keep their color', () => {
    const keys = [...Object.values(BOARDS), COIL, OUTDOOR, 'rds-27a02'];
    for (const key of keys) expect(profiles[key].name).not.toMatch(/[()]/);
    expect(profiles[BOARDS.b].name).toBe('Lennox ML180UHEK / EL196UHEK furnace');
    expect(profiles[COIL].name).toBe('Lennox CK40HT coil');
    expect(profiles[OUTDOOR].name).toBe('Lennox ML14KC1 air conditioner');
    const rds = profiles['rds-27a02'].blocks;
    expect([rds.indoor.title, rds.tstat.title]).toEqual(['INDOOR · blue block', 'TSTAT · black block']);
    // Drawing section labels (frontend/shared/i18n.js, EN then ES).
    const strings = fs.readFileSync(path.join(__dirname, '../frontend/shared/i18n.js'), 'utf8');
    const sections = [...strings.matchAll(/'guided\.section\.rds(?:Indoor|Tstat)': '([^']+)'/g)].map(match => match[1]);
    expect(sections).toEqual(['INDOOR · blue block', 'TSTAT · black block', 'INDOOR · bloque azul', 'TSTAT · bloque negro']);
    const titles = stepsOf({ board: 'a' }).map(step => step.title);
    expect(titles.find(title => /INDOOR/.test(title.en))).toEqual({ en: 'RDS INDOOR · blue block → furnace 24 V', es: 'RDS INDOOR · bloque azul → 24 V del furnace' });
    for (const title of titles) expect(`${title.en} ${title.es}`).not.toMatch(/\((blue|black|azul|negro)\)/);
  });

  it('gives Spanish to every terminal note of the Lennox and RDS profiles', () => {
    for (const key of [...Object.values(BOARDS), COIL, OUTDOOR, 'rds-27a02']) {
      const groups = [profiles[key].terminals ?? {}, ...Object.values(profiles[key].blocks ?? {}).map(block => block.terminals ?? {})];
      for (const terminal of groups.flatMap(Object.values)) expect(terminal.desc).toEqual({ en: expect.any(String), es: expect.any(String) });
    }
  });

  describe('catalog (migration 051)', () => {
    let snapshot, equipmentProfileKey, familyName;
    beforeAll(async () => {
      snapshot = readJson('catalog.snapshot.json');
      ({ equipmentProfileKey } = await import('../frontend/guided/src/profile-key.mjs'));
      ({ familyName } = await import('../frontend/guided/src/catalog.mjs'));
    });
    const furnaces = () => snapshot.equipment.filter(row => row.brand === 'Lennox' && row.unit_type === 'furnace');

    it('every in-scope Lennox furnace row has its board and resolves to that board profile', () => {
      const withBoard = furnaces().filter(row => row.board);
      expect(withBoard).toHaveLength(54);
      for (const row of withBoard) expect([row.model, equipmentProfileKey(row)]).toEqual([row.model, BOARDS[row.board]]);
      // K models carry the sensor input (b, c, d); the others do not (a, e, f).
      for (const row of withBoard) expect([row.model, K.includes(row.board)]).toEqual([row.model, /K$/.test(row.model)]);
      // The catalog's sensor-input flag itself is checked against the profiles in guided-catalog.test.js (it is not shipped).
    });

    it('K models are their own series: no family mixes boards', () => {
      const families = {};
      for (const row of furnaces().filter(row => row.board)) (families[familyName(row)] ??= new Set()).add(row.board);
      expect(Object.fromEntries(Object.entries(families).map(([name, boards]) => [name, [...boards]]))).toEqual({
        'Lennox ML180UH': ['a'], 'Lennox ML196UH (HIGH EFFICIENCY)': ['a'], 'Lennox EL196UH': ['b'],
        'Lennox ML180UHEK': ['b'], 'Lennox ML180UHVK': ['c'], 'Lennox ML296UHVK': ['d'],
        'Lennox ML180UHV (DIP SWITCH)': ['e'], 'Lennox ML296UH': ['f'],
      });
    });

    it('CK40HT and ML14KC1 rows resolve to lennox.coil.conventional and lennox.condenser.conventional.1', () => {
      const keysOf = re => [...new Set(snapshot.equipment.filter(row => re.test(row.model)).map(equipmentProfileKey))];
      expect(keysOf(/^CK40HT/)).toEqual([COIL]);
      expect(keysOf(/^ML14KC1/)).toEqual([OUTDOOR]);
      expect(snapshot.equipment.filter(row => /^CK40HT/.test(row.model))).toHaveLength(14);
    });
  });
});
