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
});
