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

describe('Guided diagrams without a zone board and with accessories', () => {
  let composeSystem, buildModel, computeLayout, focusGroup, isFieldMeasureSource, systemWithComponentIds;
  let profiles, rules, library;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel, focusGroup, isFieldMeasureSource } = await import('../frontend/guided/src/model.mjs'));
    ({ computeLayout } = await import('../frontend/guided/src/layout.mjs'));
    const adapter = await import('../frontend/guided/src/profiles.mjs');
    systemWithComponentIds = adapter.systemWithComponentIds;
    const files = readJson('profiles/index.json');
    const byFile = Object.fromEntries(files.map(file => [file, readJson(`profiles/${file}`)]));
    profiles = Object.fromEntries(files.map(file => [file.replace(/\.json$/, ''), byFile[file]]));
    library = adapter.libraryFromProfiles(byFile);
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
  });

  const compose = (accessories = [], { zones = 1, dapc = false, ...roles } = {}) =>
    composeSystem({ ...DAIKIN, ...roles, accessories, zones, options: { dapc } }, profiles, rules);
  const modelOf = (accessories = [], ctx = {}) => {
    const result = compose(accessories, ctx);
    expect(result).toMatchObject({ supported: true });
    return buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false, ...ctx });
  };
  const wiresOf = (model, re) => model.wires.filter(w => re.test(w.id)).map(w => `${w.id} ${w.color}`);
  const terminalOf = (model, node, id) => model.nodes.get(node).terminals.find(t => t.id === id);

  describe('base Daikin', () => {
    it('draws the furnace board as the hub, with its three blocks', () => {
      const model = modelOf();
      expect(model.system.board.component).toBe('furnace');
      expect([...model.nodes.values()].filter(n => n.kind === 'block').map(n => [n.id, n.terminals.map(t => t.id)])).toEqual([
        ['comm', ['1', '2', 'R', 'C']],
        ['lv', ['R', 'C', 'G', 'W', 'Y', 'DH/Y2']],
        ['cond', ['IN', 'OUT']],
      ]);
      expect([...model.nodes.keys()]).not.toContain('furnace');
    });

    it('wires thermostat → coil → furnace ← outdoor 1 and 2 only (CHPEA fig. 30)', () => {
      const pairs = modelOf().wires.map(w => w.id).sort();
      expect(pairs).toEqual([
        ...['1', '2', 'C', 'R'].map(id => `coil.${id}>comm.${id}`),
        ...['1', '2'].map(id => `outdoor.${id}>comm.${id}`),
        ...['1', '2', 'C', 'R'].map(id => `tstat1.${id}>coil.${id}`),
      ]);
    });

    it('dims the blocks no wire reaches and never the wired ones', () => {
      const model = modelOf();
      expect(['comm', 'lv', 'cond'].map(id => model.nodes.get(id).idle)).toEqual([false, true, true]);
    });

    it('keeps the column that has no devices out of the drawing', () => {
      const layout = computeLayout(modelOf());
      expect(layout.board.x + layout.board.w).toBeLessThanOrEqual(layout.width);
      expect(layout.width - (layout.board.x + layout.board.w)).toBeLessThan(40);
    });

    it('focuses the whole bus from the communicating block', () => {
      expect([...focusGroup(modelOf(), 'comm').nodes].sort()).toEqual(['coil', 'comm', 'outdoor', 'tstat1']);
    });

    it('is not supported without the coil or with another maker', () => {
      expect(compose([], { coil: undefined }).supported).toBe(false);
      const other = { ...profiles, [DAIKIN.indoor]: { ...profiles[DAIKIN.indoor], maker: 'Other' } };
      expect(composeSystem({ ...DAIKIN, accessories: [], zones: 1 }, other, rules).supported).toBe(false);
    });
  });

  it.each([[[], 'comm'], [['ewc-ut3000'], 'furnace']])('draws the coil communications harness in its real colors with %j', (items, furnace) => {
    expect(wiresOf(modelOf(items), /^coil\./).sort()).toEqual([
      `coil.1>${furnace}.1 black`, `coil.2>${furnace}.2 gray`, `coil.C>${furnace}.C blue`, `coil.R>${furnace}.R red`]);
  });

  it('never feeds or powers the coil board beyond its communications harness, and states the power rule', () => {
    expect(modelOf(['ewc-ut3000']).nodes.get('coil').terminals.map(t => t.id)).toEqual(['C', '2', '1', 'R']);
    expect(profiles[DAIKIN.coil].spec.power).toMatch(/own 24 VAC transformer.*never from furnace R\/C.*never 120 V/);
  });

  const FRESH_AIR = ['fin180p', 'fin6-md', 'aprilaire-8145'];
  const ZONED = { zones: 3, dapc: true };
  const ZONED_ITEMS = ['ewc-ut3000', 'ewc-dapc', 'ewc-sbd2'];

  it.each(FRESH_AIR)('wires only Y, W, R and C of %s to the furnace 24 V terminals', key => {
    const hub = modelOf([key]);
    expect(hub.wires.filter(w => w.from.node === 'freshAir').map(w => w.id).sort()).toEqual(
      ['C', 'R', 'W', 'Y'].map(id => `freshAir.${id}>lv.${id}`));
    const zoned = modelOf(['ewc-ut3000', key], { zones: 2 });
    expect(zoned.wires.filter(w => w.from.node === 'freshAir').map(w => w.id).sort()).toEqual(
      ['C', 'R', 'W', 'Y'].map(id => `freshAir.${id}>furnace.lv.${id}`));
  });

  it.each([['fin6-md', ['G', 'GF'], /p2/], ['aprilaire-8145', ['GS', 'GH'], /p6/]])(
    'shows the fan terminals of %s unwired, with the manual difference and its source', (key, ids, page) => {
      const model = modelOf([key]);
      for (const id of ids) {
        const terminal = terminalOf(model, 'freshAir', id);
        expect(terminal.unused).toBe(true);
        expect(terminal.fact.desc).toMatch(/Manual also shows .* not connected in field practice/);
        expect(terminal.fact.src).toMatch(page);
        expect(model.wires.some(w => w.id.startsWith(`freshAir.${id}>`))).toBe(false);
      }
    });

  it('draws no fan terminals on FIN180P, whose manual has the four-wire option', () => {
    expect(modelOf(['fin180p']).nodes.get('freshAir').terminals.map(t => t.id)).toEqual(['Y', 'W', 'R', 'C']);
  });

  it('marks the furnace Y and W as not in manual and not verified', () => {
    for (const id of ['Y', 'W']) {
      const { fact } = terminalOf(modelOf(['fin180p']), 'lv', id);
      expect(fact.src).toBe('Not in manual · not verified');
      expect(isFieldMeasureSource(fact.src)).toBe(true);
    }
  });

  it('wires the float switch leads to CONDENSATE IN and OUT and nothing else, with or without UT3000', () => {
    const ends = model => model.wires.filter(w => w.from.node === 'floatSwitch').map(w => `${w.to.node}.${w.to.terminal}`).sort();
    expect(ends(modelOf(['float-switch']))).toEqual(['cond.IN', 'cond.OUT']);
    expect(ends(modelOf(['ewc-ut3000', 'float-switch']))).toEqual(['furnace.cond.IN', 'furnace.cond.OUT']);
    expect(modelOf(['float-switch']).wires.filter(w => w.to.node === 'cond')).toHaveLength(2);
  });

  it('does not support the float switch or the fresh air unit on a non-Daikin furnace', () => {
    const other = { ...profiles, [DAIKIN.indoor]: { ...profiles[DAIKIN.indoor], maker: 'Other' } };
    const result = composeSystem({ ...DAIKIN, accessories: ['ewc-ut3000', 'float-switch'], zones: 1 }, other, rules);
    expect(result).toMatchObject({ supported: false, unmatched: ['float-switch'] });
  });

  it('adds 24 V terminals to the furnace device only when an accessory wires them, in profile order', () => {
    const terminals = accessories => modelOf(['ewc-ut3000', ...accessories]).nodes.get('furnace').terminals;
    expect(terminals([]).map(t => t.id)).toEqual(['C', '2', '1', 'R']);
    expect(terminals(['float-switch', 'fin180p']).map(t => [t.id, t.label])).toEqual([
      ['C', 'C'], ['2', '2'], ['1', '1'], ['R', 'R'],
      ['lv.R', '24V R'], ['lv.C', '24V C'], ['lv.W', '24V W'], ['lv.Y', '24V Y'],
      ['cond.IN', 'COND IN'], ['cond.OUT', 'COND OUT'],
    ]);
  });

  const extras = [[], ...FRESH_AIR.map(key => [key]), ['float-switch'], ...FRESH_AIR.map(key => [key, 'float-switch'])];
  const cases = extras.flatMap(list => [
    [list, {}], [['ewc-ut3000', ...list], { zones: 3 }], [[...ZONED_ITEMS, ...list], ZONED],
  ]);
  it.each(cases)('composes %j %o: every device placed, no overlap, same result in any selection order', (accessories, ctx) => {
    const model = modelOf(accessories, ctx);
    const layout = computeLayout(model);
    const boxes = [...model.nodes.keys()].map(id => [id, layout.rects.get(id)]);
    for (const [id, a] of boxes) {
      for (const value of Object.values(a)) expect(Number.isFinite(value)).toBe(true);
      for (const [other, b] of boxes) {
        if (id < other) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h ? `${id}/${other}` : null).toBeNull();
      }
    }
    expect(compose([...accessories].reverse(), ctx)).toEqual(compose(accessories, ctx));
  });

  it('rejects a second fresh air unit instead of leaving it unconnected', () => {
    expect(compose(['fin180p', 'fin6-md'])).toMatchObject({ supported: false, unmatched: ['fin6-md'] });
  });
});
