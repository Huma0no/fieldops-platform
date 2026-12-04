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
    it('draws the furnace board as the hub, with its four blocks', () => {
      const model = modelOf();
      expect(model.system.board.component).toBe('furnace');
      expect([...model.nodes.values()].filter(n => n.kind === 'block').map(n => [n.id, n.terminals.map(t => t.id)])).toEqual([
        ['line', ['LINE', 'NEUTRAL', 'EAC']],
        ['comm', ['1', '2', 'R', 'C']],
        ['lv', ['R', 'C', 'G', 'W', 'Y', 'DH/Y2']],
        ['cond', ['IN', 'OUT']],
      ]);
      expect([...model.nodes.keys()]).not.toContain('furnace');
    });

    it('wires thermostat → coil → furnace ← outdoor 1 and 2 only (CHPEA fig. 30)', () => {
      const pairs = modelOf().wires.map(w => w.id).filter(id => !id.startsWith('chpeaXfmr.')).sort();
      expect(pairs).toEqual([
        ...['1', '2', 'C', 'R'].map(id => `coil.${id}>comm.${id}`),
        ...['1', '2'].map(id => `outdoor.${id}>comm.${id}`),
        ...['1', '2', 'C', 'R'].map(id => `tstat1.${id}>coil.${id}`),
      ]);
    });

    it('dims the blocks no wire reaches and never the wired ones', () => {
      const model = modelOf();
      expect(['comm', 'line', 'lv', 'cond'].map(id => model.nodes.get(id).idle)).toEqual([false, false, true, true]);
    });

    it('keeps the column that has no devices out of the drawing', () => {
      const layout = computeLayout(modelOf());
      expect(layout.board.x + layout.board.w).toBeLessThanOrEqual(layout.width);
      expect(layout.width - (layout.board.x + layout.board.w)).toBeLessThan(40);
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

  describe('line voltage and transformers', () => {
    const typed = (model, re) => model.wires.filter(w => re.test(w.id)).map(w => `${w.id} ${w.color} ${w.type}${w.adapter ? ` ${w.adapter}` : ''}`).sort();

    it.each([[[], 'line.'], [['ewc-ut3000'], 'furnace.line.']])('powers the coil from its own transformer with %j (CHPEA p29)', (items, line) => {
      expect(typed(modelOf(items), /^chpeaXfmr\./)).toEqual([
        `chpeaXfmr.120>${line}LINE red line`,
        `chpeaXfmr.COM>${line}NEUTRAL black line`,
        'chpeaXfmr.PU>coil.TR1 purple wire',
        'chpeaXfmr.YL>coil.TH1 yellow wire',
      ]);
    });

    it('feeds the UT3000 transformer from the same LINE and NEUTRAL through piggyback adapters', () => {
      expect(typed(modelOf(['ewc-ut3000']), /^xfmr\.pri\./)).toEqual([
        'xfmr.pri.L>furnace.line.LINE black line piggyback',
        'xfmr.pri.N>furnace.line.NEUTRAL white line piggyback',
      ]);
      expect(terminalOf(modelOf(['ewc-ut3000']), 'xfmr', 'pri.L').fact.desc).toMatch(/Do not cut factory transformer leads/);
    });

    it('never feeds the coil board from furnace R/C or line voltage, and never uses EAC', () => {
      for (const items of [[], ['ewc-ut3000'], [...ZONED_ITEMS, 'fin180p']]) {
        const model = modelOf(items, items.length > 1 ? ZONED : {});
        const coilEnds = model.wires.filter(w => w.from.node === 'coil' || w.to.node === 'coil')
          .map(w => [w.from, w.to].find(end => end.node !== 'coil')).map(end => `${end.node}.${end.terminal}`);
        expect(coilEnds.filter(end => /(lv|line)\./.test(end))).toEqual([]);
        expect(model.wires.filter(w => w.type === 'line' && (w.from.node === 'coil' || w.to.node === 'coil'))).toEqual([]);
        expect(model.wires.filter(w => /EAC/.test(w.id))).toEqual([]);
      }
      expect(profiles[DAIKIN.coil].spec.power).toMatch(/own 24 VAC transformer.*never from furnace R\/C/i);
    });

    it('adds the 120 V block to the hub with EAC drawn, dimmed and labeled switched', () => {
      const model = modelOf();
      const line = model.nodes.get('line');
      expect(line.terminals.map(t => t.id)).toEqual(['LINE', 'NEUTRAL', 'EAC']);
      expect(line.idle).toBe(false);
      const eac = terminalOf(model, 'line', 'EAC');
      expect(eac.unused).toBe(true);
      expect(line.silk.EAC).toBe('switched');
      expect(eac.fact.fn).toBe('Switched — do not use for transformers');
      expect(terminalOf(model, 'line', 'LINE').fact.desc).toMatch(/Line voltage — power off/);
      expect(terminalOf(model, 'line', 'LINE').unused).toBe(false);
    });

    it('dims the board letter only on the dual-label UT3000 output in a communicating setup', () => {
      const zoned = modelOf(['ewc-ut3000']);
      expect(zoned.system.setup).toBe('communicating');
      expect(zoned.nodes.get('out')).toMatchObject({ silk: { W: 'C', Y: '2', G: '1', R: 'R' }, silkFirst: true });
      expect([...zoned.nodes.values()].filter(node => node.silkFirst).map(node => node.id)).toEqual(['out']);
      expect(modelOf().nodes.get('line')).toMatchObject({ silk: { EAC: 'switched' }, silkFirst: false });
    });

    it('shows LINE, NEUTRAL and the switched EAC on the furnace device with UT3000', () => {
      const furnace = modelOf(['ewc-ut3000']).nodes.get('furnace');
      expect(furnace.terminals.filter(t => t.id.startsWith('line.')).map(t => [t.id, t.label, t.unused])).toEqual([
        ['line.LINE', '120V LINE', false], ['line.NEUTRAL', '120V NEUTRAL', false], ['line.EAC', '120V EAC · switched', true],
      ]);
    });
  });

  // Explore focus: the tapped node plus the nodes wired directly to it (one hop).
  describe('Explore focus', () => {
    const nodesOf = (model, id) => [...focusGroup(model, id).nodes].sort();
    const wiresAt = (model, id) => model.wires.filter(w => !w.inactive && (w.from.node === id || w.to.node === id)).map(w => w.id).sort();

    it('does not follow the communicating bus without a zone board', () => {
      const model = modelOf();
      expect(nodesOf(model, 'tstat1')).toEqual(['coil', 'tstat1']);
      expect(nodesOf(model, 'coil')).toEqual(['chpeaXfmr', 'coil', 'comm', 'tstat1']);
      expect(nodesOf(model, 'comm')).toEqual(['comm', 'coil', 'outdoor'].sort());
      expect(nodesOf(model, 'outdoor')).toEqual(['comm', 'outdoor']);
    });

    it('does not follow the communicating bus with a zone board', () => {
      const model = modelOf(['ewc-ut3000', 'ewc-dapc', 'ewc-sbd2'], { zones: 3, dapc: true });
      expect(nodesOf(model, 'tstat1')).toEqual(['tstat1', 'z1c']);
      expect(nodesOf(model, 'coil')).toEqual(['chpeaXfmr', 'coil', 'furnace', 'outdoor']);
      expect(nodesOf(model, 'furnace')).toEqual(['chpeaXfmr', 'coil', 'furnace', 'out', 'xfmr']);
      expect(nodesOf(model, 'out')).toEqual(['furnace', 'out']);
    });

    it('lights only the wires attached to the tapped node, 120 V included', () => {
      const base = modelOf();
      expect([...focusGroup(base, 'comm').wires].sort()).toEqual(wiresAt(base, 'comm'));
      expect([...focusGroup(base, 'comm').wires].some(id => id.startsWith('chpeaXfmr.') || id.startsWith('tstat1.'))).toBe(false);
      const zoned = modelOf(['ewc-ut3000']);
      expect(nodesOf(zoned, 'xfmr')).toEqual(['furnace', 'xf', 'xfmr']);
      expect([...focusGroup(zoned, 'xfmr').wires].sort()).toEqual([
        'xfmr.C>xf.C', 'xfmr.R>xf.R', 'xfmr.pri.L>furnace.line.LINE', 'xfmr.pri.N>furnace.line.NEUTRAL']);
      expect(nodesOf(base, 'line')).toEqual(['chpeaXfmr', 'line']);
    });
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

  it('adds 24 V terminals to the furnace device only when an accessory wires them, after the 120 V ones, in profile order', () => {
    const terminals = accessories => modelOf(['ewc-ut3000', ...accessories]).nodes.get('furnace').terminals;
    const line = [['line.LINE', '120V LINE'], ['line.NEUTRAL', '120V NEUTRAL'], ['line.EAC', '120V EAC · switched']];
    expect(terminals([]).map(t => [t.id, t.label])).toEqual([['C', 'C'], ['2', '2'], ['1', '1'], ['R', 'R'], ...line]);
    expect(terminals(['float-switch', 'fin180p']).map(t => [t.id, t.label])).toEqual([
      ['C', 'C'], ['2', '2'], ['1', '1'], ['R', 'R'], ...line,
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

  it.each(cases)('composes %j %o: no two wires share a horizontal run longer than one lane', (accessories, ctx) => {
    const model = modelOf(accessories, ctx);
    const layout = computeLayout(model);
    const runs = model.wires.filter(w => !w.inactive).flatMap(wire => {
      const p = layout.wirePaths.get(wire.id);
      return [[p[0], p[1]], [p[2], p[3]]].map(([a, b]) => ({ wire, a, b, y: a.y, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x) }));
    });
    const samePin = (r, q) => [r.a, r.b].some(e => [q.a, q.b].some(f => e.x === f.x && e.y === f.y));
    const shared = [];
    for (const [i, r] of runs.entries()) {
      for (const q of runs.slice(i + 1)) {
        if (r.wire === q.wire || r.y !== q.y || samePin(r, q)) continue;
        if (Math.min(r.x2, q.x2) - Math.max(r.x1, q.x1) > 8) shared.push(`${r.wire.id} / ${q.wire.id}`);
      }
    }
    expect(shared).toEqual([]);
  });

  it('rejects a second fresh air unit instead of leaving it unconnected', () => {
    expect(compose(['fin180p', 'fin6-md'])).toMatchObject({ supported: false, unmatched: ['fin6-md'] });
  });
});
