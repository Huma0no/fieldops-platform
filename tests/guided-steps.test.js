const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const DAIKIN = {
  indoor: 'daikin.furnace.communicating.2',
  coil: 'daikin.coil.communicating',
  outdoor: 'daikin.condenser.communicating.variable',
  thermostat: 'daikin-one',
};
const FRESH_AIR = ['fin180p', 'fin6-md', 'aprilaire-8145'];
const EXTRAS = [[], ...FRESH_AIR.map(key => [key]), ['float-switch'], ...FRESH_AIR.map(key => [key, 'float-switch'])];
const ZONED = [];
for (const zones of [1, 2, 3]) for (const dapc of [false, true]) ZONED.push({ zones, dapc });
const zonedItems = dapc => ['ewc-ut3000', ...(dapc ? ['ewc-dapc', 'ewc-sbd2'] : [])];
const ALL = [
  ...EXTRAS.map(extra => [extra, { zones: 1, dapc: false }]),
  ...EXTRAS.flatMap(extra => ZONED.map(ctx => [[...zonedItems(ctx.dapc), ...extra], ctx])),
];

describe('Guided steps generated from rules', () => {
  let composeSystem, buildModel, buildSteps, guideAvailable, systemWithComponentIds;
  let profiles, rules, library;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel } = await import('../frontend/guided/src/model.mjs'));
    ({ buildSteps, guideAvailable } = await import('../frontend/guided/src/guide.mjs'));
    const adapter = await import('../frontend/guided/src/profiles.mjs');
    systemWithComponentIds = adapter.systemWithComponentIds;
    const files = readJson('profiles/index.json');
    const byFile = Object.fromEntries(files.map(file => [file, readJson(`profiles/${file}`)]));
    profiles = Object.fromEntries(files.map(file => [file.replace(/\.json$/, ''), byFile[file]]));
    library = adapter.libraryFromProfiles(byFile);
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
  });

  const setup = (accessories, ctx) => {
    const result = composeSystem({ ...DAIKIN, accessories, zones: ctx.zones, options: { dapc: ctx.dapc } }, profiles, rules);
    expect(result).toMatchObject({ supported: true });
    const system = systemWithComponentIds(result.system);
    const model = buildModel(library, system, ctx);
    return { system, model, steps: buildSteps(system.guide, model) };
  };
  const ids = (accessories, ctx) => setup(accessories, ctx).steps.map(step => step.id);
  // Order markers are new in v0.2; the rest of a step must be unchanged.
  const plain = ({ voltage: _v, phase: _p, ...step }) => ({ ...step, nodes: [...step.nodes].sort(), wires: [...step.wires].sort(), contextWires: [...step.contextWires].sort() });

  it.each(ZONED)('keeps every v0.1 step (text, frame and wires) for UT3000 %o', ctx => {
    const legacySystem = readJson('legacy/ut3000-comm.system.json');
    const legacy = buildSteps(readJson('legacy/ut3000-comm.guide.json'), buildModel(library, legacySystem, ctx));
    const generated = new Map(setup(zonedItems(ctx.dapc), ctx).steps.map(step => [step.id, plain(step)]));
    for (const step of legacy) {
      expect(generated.get(step.id)).toEqual(plain(step));
    }
  });

  it('orders the UT3000 steps by connection type, zones consecutive, 120 V last, power-on after', () => {
    expect(ids(zonedItems(false), { zones: 3, dapc: false })).toEqual([
      'bus', 'tstat1', 'tstat2', 'tstat3', 'damper1', 'damper2', 'damper3', 'coilPower', 'sas', 'xfmr',
      'coilXfmrLine', 'xfmrLine',
    ]);
    expect(ids(zonedItems(true), { zones: 3, dapc: true })).toEqual([
      'bus', 'tstat1', 'tstat2', 'tstat3', 'dapcIn1', 'dapcIn2', 'dapcIn3', 'dapcOut1', 'dapcOut2', 'dapcOut3',
      'dapcPower', 'dapcTubes', 'sbd2', 'coilPower', 'sas', 'xfmr', 'coilXfmrLine', 'xfmrLine', 'commissioning', 'autoSetup',
    ]);
  });

  it('builds the base Daikin guide, with fresh air and float switch steps only when selected', () => {
    expect(ids([], { zones: 1, dapc: false })).toEqual(['busDirect', 'tstat', 'coilPower', 'coilXfmrLine']);
    expect(ids(['fin180p', 'float-switch'], { zones: 1, dapc: false })).toEqual(
      ['busDirect', 'tstat', 'coilPower', 'freshAir', 'floatSwitch', 'coilXfmrLine']);
    expect(ids(['ewc-ut3000', 'fin6-md'], { zones: 1, dapc: false })).toContain('freshAir');
  });

  it.each(ALL)('%j %o: offers a valid guide, no low-voltage step after a 120 V one', (accessories, ctx) => {
    const { system, model, steps } = setup(accessories, ctx);
    expect(guideAvailable(system.guide, model)).toBe(true);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect([...step.nodes].every(id => model.nodes.has(id))).toBe(true);
      if (step.phase !== 'power-on') expect(step.wires.size).toBeGreaterThan(0);
    }
    const kinds = steps.map(step => step.phase === 'power-on' ? 2 : step.voltage === 'line' ? 1 : 0);
    expect(kinds).toEqual([...kinds].sort());
    expect(steps.filter(step => step.voltage === 'line').every(step =>
      [...step.wires].every(id => model.wires.find(w => w.id === id).type === 'line'))).toBe(true);
    // Per-zone steps of one type are consecutive.
    const types = steps.map(step => step.id.replace(/\d+$/, ''));
    const runs = types.filter((type, i) => type !== types[i - 1]);
    expect(new Set(runs).size).toBe(runs.length);
  });

  it('gives a step only to a rule whose wires exist', () => {
    expect(ids(zonedItems(true), { zones: 2, dapc: true }).some(id => id.startsWith('damper'))).toBe(false);
    expect(ids([], { zones: 1, dapc: false })).not.toContain('xfmrLine');
    expect(ids(zonedItems(false), { zones: 1, dapc: false })).not.toContain('freshAir');
    for (const rule of rules) {
      const wired = (rule.contributes.wires ?? []).length + (rule.contributes.wireTemplates?.perZone ?? []).length;
      // `stepWith`: the wires are drawn in that rule's step (same node pairs).
      const own = Boolean(rule.step || rule.steps);
      expect([rule.id, wired > 0]).toEqual([rule.id, own || Boolean(rule.stepWith)]);
      if (rule.stepWith) expect([rule.id, own, rules.find(other => other.id === rule.stepWith)?.step?.id]).toEqual([rule.id, false, expect.any(String)]);
    }
  });

  it('marks only 120 V rules as line voltage', () => {
    for (const rule of rules) {
      const line = (rule.contributes.wires ?? []).filter(w => w.type === 'line').length;
      expect([rule.id, rule.voltage === 'line']).toEqual([rule.id, line > 0]);
      if (line) expect(line).toBe(rule.contributes.wires.length);
    }
  });

  it('resolves facts of the selected accessory and the 120 V warnings', () => {
    for (const key of FRESH_AIR) {
      const step = setup([key], { zones: 1, dapc: false }).steps.find(s => s.id === 'freshAir');
      expect(step.facts.find(f => f.label.en === 'Power').value).toBe(profiles[key].spec.power);
      expect(step.facts.find(f => f.label.en === 'Furnace G').value).toMatch(/fan/i);
      const notes = step.notes.map(n => `${n.en} | ${n.es}`).join(' ');
      expect(step.cable.en).toBe('18 AWG solid · 3 conductors (R, C, fan call)');
      expect(notes).toMatch(/fan call.*furnace G/i);
      expect(notes).toMatch(/Y and W.*0 V/);
      expect(notes).not.toMatch(/not verified/);
    }
    const steps = setup(zonedItems(false), { zones: 1, dapc: false }).steps;
    const text = id => steps.find(s => s.id === id).notes.map(n => n.en).join(' ');
    expect(text('coilXfmrLine')).toMatch(/power off.*never from EAC/i);
    expect(text('xfmrLine')).toMatch(/power off.*piggyback.*Do not cut factory transformer leads/i);
    expect(setup([], { zones: 1, dapc: false }).system.guide.map.warning.en).toMatch(/power OFF.*transformer last/);
  });

  it('keeps the v0.1 guide only as a legacy fixture, not precached', () => {
    expect(fs.existsSync(path.join(dataDir, 'ut3000-comm.guide.json'))).toBe(false);
    const sw = fs.readFileSync(path.join(__dirname, '../frontend/pwa/sw.js'), 'utf8');
    expect(sw).not.toMatch(/guide\.json/);
  });

  // Kristo (2026-12-03): field cable R red, C blue, 1 black, 2 white (drawn gray), the same as the CHPEA harness.
  describe('field communicating cable', () => {
    const FIELD = { 1: 'black', 2: 'gray', R: 'red', C: 'blue' };
    const HARNESS = FIELD;
    const colorsOf = (model, test) => model.wires.filter(test).map(w => [w.id, w.color]).sort();
    const expected = (model, test, colors) => model.wires.filter(test).map(w => [w.id, colors[w.from.terminal]]).sort();
    const between = (a, b) => w => [w.from.node, w.to.node].sort().join() === [a, b].sort().join();
    // Colors match, so no step warns to match by terminal.
    const warned = steps => steps.filter(step => step.notes.some(note => /by terminal, not by color/.test(note.en))).map(step => step.id);
    const graySaid = steps => steps.filter(step => /2 white wire, drawn gray/.test(step.cable?.en ?? '') && /2 cable blanco, dibujado gris/.test(step.cable?.es ?? '')).map(step => step.id);

    it('draws 1 black and 2 gray at full color, the gray clearly between black and white', async () => {
      const { WIRE_COLORS } = await import('../frontend/guided/src/render.mjs');
      const luminance = hex => {
        const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      expect(luminance(WIRE_COLORS.gray)).toBeGreaterThan(luminance(WIRE_COLORS.black) + 0.1);
      expect(luminance(WIRE_COLORS.gray)).toBeLessThan(0.2);
      // The overview draws wires at full color; only a focus dims what is outside it.
      const css = fs.readFileSync(path.join(__dirname, '../frontend/guided/guided.js'), 'utf8');
      expect(css).toContain('.gd-wire{pointer-events:none;}');
      expect(css).toContain('.gd-focused .gd-wire{opacity:.08;}');
    });

    it('uses the field colors without a zone board and keeps the harness colors', () => {
      const { model, steps } = setup([], { zones: 1, dapc: false });
      for (const test of [between('tstat1', 'coil'), between('outdoor', 'comm')]) {
        expect(colorsOf(model, test)).toEqual(expected(model, test, FIELD));
      }
      expect(colorsOf(model, between('coil', 'comm'))).toEqual(expected(model, between('coil', 'comm'), HARNESS));
      expect(warned(steps)).toEqual([]);
      expect(graySaid(steps)).toEqual(['busDirect', 'tstat']);
    });

    it.each(ZONED)('uses the field colors with UT3000 %o and keeps the harness colors', ctx => {
      const { model, steps } = setup(zonedItems(ctx.dapc), ctx);
      for (let n = 1; n <= ctx.zones; n++) {
        const tstat = between(`tstat${n}`, `z${n}c`);
        expect(colorsOf(model, tstat)).toEqual(expected(model, tstat, FIELD));
      }
      // UT3000 out terminals W, Y, G, R carry C, 2, 1, R: colors follow the furnace end.
      const out = between('furnace', 'out');
      expect(colorsOf(model, out)).toEqual(model.wires.filter(out).map(w => [w.id, FIELD[w.from.terminal]]).sort());
      expect(colorsOf(model, between('outdoor', 'coil'))).toEqual(expected(model, between('outdoor', 'coil'), FIELD));
      expect(colorsOf(model, between('coil', 'furnace'))).toEqual(expected(model, between('coil', 'furnace'), HARNESS));
      expect(warned(steps)).toEqual([]);
      expect(graySaid(steps)).toEqual(['bus', ...Array.from({ length: ctx.zones }, (_, i) => `tstat${i + 1}`)]);
    });
  });

  it('notes the R-32 zoning kit on the CHPEA coil ficha, without drawing it', () => {
    expect(profiles[DAIKIN.coil].spec.zoningKit).toBe('Daikin lists 0230K00007 (R32 Zoning Accessory Kit) for zoning with this coil — SS-FCoil-R32 p19.');
  });
});
