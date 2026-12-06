// Phase 11: conventional (24 V) systems composed by function (docs/fieldops/GUIDED-SPEC.md,
// Conventional systems).
const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const FURNACE = 'goodman.furnace.conventional.1'; // GR9S80 and GR9S96 share the board
const COIL = 'daikin.coil.conventional'; // CHPTA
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

  const selectionOf = ({ outdoor = SINGLE, thermostat = HONEYWELL, accessories = [] } = {}) =>
    ({ indoor: FURNACE, coil: COIL, outdoor, thermostat, accessories, zones: 1, options: { dapc: false } });
  const compose = (options, r = rules) => composeSystem(selectionOf(options), profiles, r);
  const modelOf = options => {
    const result = compose(options);
    expect(result).toMatchObject({ supported: true });
    return buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
  };
  const wiresOf = (model, re = /./) => model.wires.filter(w => re.test(w.id)).map(w => `${w.id} ${w.type === 'wire' ? '' : `${w.type} `}${w.color}`);

  const combos = [];
  for (const outdoor of [SINGLE, TWO]) {
    for (const thermostat of [HONEYWELL, ECOBEE]) {
      for (const accessories of [[], [FLOAT], [DEHUM], [FLOAT, DEHUM]]) combos.push({ outdoor, thermostat, accessories });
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
      ['line', true], ['r32', false], ['acc', true], ['lv', false],
    ]);
    expect(model.boardItems.map(item => item.key)).toEqual(['led:r32led', 'led:seg', 'part:btn']);
  });

  it('wires a single-stage system by function: thermostat and outdoor to the furnace strip, coil sensor cable', () => {
    expect(wiresOf(modelOf())).toEqual([
      'tstat1.R>lv.R red',
      'tstat1.C>lv.C blue',
      'tstat1.W>lv.W white',
      'tstat1.Y>lv.Y/Y1 yellow',
      'tstat1.G>lv.G green',
      'outdoor.Y>lv.Y/Y1 yellow',
      'outdoor.C>lv.C blue',
      'coil.R-32 SENSOR>r32.SENSOR cable black',
    ]);
  });

  it('adds Y2 from the thermostat and the outdoor unit only with a two-stage outdoor unit', () => {
    expect(wiresOf(modelOf({ outdoor: TWO }), /Y2/)).toEqual(['tstat1.Y2>lv.Y2 black', 'outdoor.Y2>lv.Y2 black']);
    expect(wiresOf(modelOf({ outdoor: TWO }), /^outdoor/)).toEqual(['outdoor.Y1>lv.Y/Y1 yellow', 'outdoor.C>lv.C blue', 'outdoor.Y2>lv.Y2 black']);
    expect(wiresOf(modelOf(), /Y2/)).toEqual([]);
  });

  it('maps the ecobee labels to the same functions', () => {
    expect(wiresOf(modelOf({ thermostat: ECOBEE, outdoor: TWO }), /^tstat1/)).toEqual([
      'tstat1.Rc>lv.R red',
      'tstat1.C>lv.C blue',
      'tstat1.W1>lv.W white',
      'tstat1.Y1>lv.Y/Y1 yellow',
      'tstat1.G>lv.G green',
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
        for (const end of [wire.from, wire.to]) {
          const terminal = model.nodes.get(end.node).terminals.find(t => t.id === end.terminal);
          expect([end.node, end.terminal, terminal.fact.function ?? null]).toEqual([end.node, end.terminal, expect.any(String)]);
        }
      }
    }
    const conventional = rules.filter(rule => JSON.stringify(rule.requires).includes('conventional'));
    for (const rule of conventional) {
      for (const wire of rule.contributes.wires ?? []) expect([wire.from, wire.to].filter(end => end && !end.includes('.@'))).toEqual([]);
    }
  });

  it('throws when a rule names a function the device does not have', () => {
    const extra = { id: 'x', order: 99, requires: { indoor: { control: 'conventional' } }, contributes: { wires: [{ from: 'tstat1.@acc-contact#3', to: 'furnace.@common' }] } };
    expect(() => compose({}, [...rules, extra])).toThrow(/tstat1 has no terminal with function "acc-contact#3"/);
  });

  it('does not mix setups: a communicating thermostat or a Daikin board on a Goodman system is not supported', () => {
    expect(composeSystem({ ...selectionOf(), thermostat: 'daikin-one' }, profiles, rules).supported).toBe(false);
    expect(composeSystem({ ...selectionOf(), indoor: 'daikin.furnace.communicating.2' }, profiles, rules).supported).toBe(false);
  });

  describe('catalog (migration 050, pending the 050–059 reservation on main)', () => {
    it.todo('every Goodman GR9S80 / GR9S96 / GLXS and CHPTA row resolves to a profile');
    it.todo('stages per model match the sheets (GLXS5BA6010 two-stage, the other GLXS single-stage)');
    it.todo('S1200, S900B and T-6 resolve to honeywell-pro-wallplate, Ecobee to ecobee, Dehum to honeywell-dh90');
  });
});
