// Every text a conventional system shows in its guide has Spanish: step titles,
// cables, notes, fact labels and fact values, the map warning and info items
// (docs/fieldops/GUIDED-SPEC.md, Language).
const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const THERMOSTATS = ['honeywell-pro-wallplate', 'ecobee'];
const ACCESSORIES = [[], ['float-switch'], ['honeywell-dh90'], ['fin180p']];
const SYSTEMS = [
  ...['goodman.condenser.conventional.1', 'goodman.condenser.conventional.2']
    .map(outdoor => ({ indoor: 'goodman.furnace.conventional.1', coil: 'goodman.coil.conventional', outdoor })),
  ...['1.a', '1.b', '1.c', '2.d', '1.e', '2.f']
    .map(board => ({ indoor: `lennox.furnace.conventional.${board}`, coil: 'lennox.coil.conventional', outdoor: 'lennox.condenser.conventional.1' })),
  { indoor: 'trane.furnace.conventional.1', coil: 'trane.coil.conventional', outdoor: 'trane.condenser.conventional.1' },
];

describe('Guided Spanish text in conventional systems', () => {
  let composeSystem, buildModel, buildSteps, localized, systemWithComponentIds;
  let profiles, rules, library;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel } = await import('../frontend/guided/src/model.mjs'));
    ({ buildSteps, localized } = await import('../frontend/guided/src/guide.mjs'));
    const adapter = await import('../frontend/guided/src/profiles.mjs');
    systemWithComponentIds = adapter.systemWithComponentIds;
    const files = readJson('profiles/index.json');
    const byFile = Object.fromEntries(files.map(file => [file, readJson(`profiles/${file}`)]));
    profiles = Object.fromEntries(files.map(file => [file.replace(/\.json$/, ''), byFile[file]]));
    library = adapter.libraryFromProfiles(byFile);
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
  });

  const hasSpanish = text => Boolean(text && typeof text === 'object' && text.en && text.es);

  const combos = SYSTEMS.flatMap(system => THERMOSTATS.flatMap(thermostat =>
    ACCESSORIES.map(accessories => ({ ...system, thermostat, accessories }))));

  it.each(combos)('every shown text of %o has Spanish', selection => {
    const result = composeSystem({ ...selection, zones: 1, options: { dapc: false } }, profiles, rules);
    expect(result).toMatchObject({ supported: true });
    const system = systemWithComponentIds(result.system);
    const model = buildModel(library, system, { zones: 1, dapc: false });
    const missing = [];
    const check = (where, text) => { if (!hasSpanish(text)) missing.push(`${where}: ${JSON.stringify(text)}`); };
    check('map warning', system.guide.map?.warning);
    for (const step of buildSteps(system.guide, model)) {
      check(`${step.id} title`, step.title);
      if (step.cable) check(`${step.id} cable`, step.cable);
      step.notes.forEach((note, i) => check(`${step.id} note ${i}`, note));
      for (const fact of step.facts) {
        check(`${step.id} fact label`, fact.label);
        for (const value of [].concat(fact.value)) check(`${step.id} fact ${localized(fact.label, 'en')}`, value);
      }
    }
    for (const item of model.boardItems.filter(entry => entry.data.type === 'info')) {
      for (const field of ['title', 'setting', 'desc']) check(`info ${item.key} ${field}`, item.data[field]);
      check(`info ${item.key} label`, item.label);
    }
    expect(missing).toEqual([]);
  });

  it('localized keeps a plain string and picks the language of an {en, es} text', () => {
    expect(localized('40 VA', 'es')).toBe('40 VA');
    expect(localized({ en: 'Setting', es: 'Ajuste' }, 'es')).toBe('Ajuste');
    expect(localized({ en: 'Setting' }, 'es')).toBe('Setting');
    expect(localized(undefined, 'es')).toBe('');
  });
});
