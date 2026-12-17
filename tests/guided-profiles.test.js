const fs = require('node:fs');
const path = require('node:path');

const profilesDir = path.join(__dirname, '../frontend/guided/data/profiles');
const readProfile = file => JSON.parse(fs.readFileSync(path.join(profilesDir, file), 'utf8'));

describe('equipmentProfileKey', () => {
  let equipmentProfileKey;
  beforeAll(async () => { ({ equipmentProfileKey } = await import('../frontend/guided/src/profile-key.mjs')); });

  it.each([
    [{ brand: 'Daikin', unit_type: 'furnace', control: 'communicating', stages: '2' }, 'daikin.furnace.communicating.2'],
    [{ brand: 'Daikin', unit_type: 'condenser', control: 'communicating', stages: 'variable' }, 'daikin.condenser.communicating.variable'],
    [{ brand: 'Daikin', unit_type: 'coil', control: 'communicating', stages: null }, 'daikin.coil.communicating'],
    [{ brand: 'Daikin', unit_type: 'coil', control: 'communicating', stages: '2' }, 'daikin.coil.communicating'],
    [{ brand: 'Daikin', unit_type: 'furnace', control: 'communicating', stages: null }, null],
    [{ brand: 'Daikin', unit_type: 'furnace', control: null, stages: '2' }, null],
    [{ brand: 'Daikin', unit_type: 'coil', control: null, stages: null }, null],
  ])('%o → %s', (equipment, key) => {
    expect(equipmentProfileKey(equipment)).toBe(key);
  });
});

describe('Guided profile files', () => {
  const index = () => readProfile('index.json');

  it('lists every profile file in index.json', () => {
    expect([...index()].sort()).toEqual(fs.readdirSync(profilesDir).filter(file => file !== 'index.json').sort());
  });

  it('marks exactly the implied profiles', () => {
    expect(index().filter(file => readProfile(file).implied === true).sort()).toEqual(
      ['chpea-xfmr.json', 'ewc-damper.json', 'ewc-sas.json', 'honeywell-damper.json', 'honeywell-dats.json', 'pressure-taps.json', 'xfmr-dedicated.json']);
  });

  it('precaches index.json and every file it lists', async () => {
    const { shellAssets } = await import('../scripts/pwa-version.mjs');
    const listed = new Set(shellAssets(fs.readFileSync(path.join(__dirname, '../frontend/pwa/sw.js'), 'utf8')));
    const needed = ['index.json', ...index()].map(file => `/guided/data/profiles/${file}`);
    expect(needed.filter(file => !listed.has(file))).toEqual([]);
  });

  it('assembles the v0.1 component ids in the v0.1 order, then the new profiles under their key', async () => {
    const { libraryFromProfiles } = await import('../frontend/guided/src/profiles.mjs');
    const { components } = libraryFromProfiles(Object.fromEntries(index().map(file => [file, readProfile(file)])));
    expect(Object.keys(components)).toEqual(
      ['ut3000', 'dapc', 'sbd2', 'damper', 'tstat', 'furnace', 'coil', 'outdoor', 'sas', 'xfmr', 'taps',
        'fin180p', 'fin6-md', 'aprilaire-8145', 'float-switch', 'chpea-xfmr',
        'goodman.furnace.conventional.1', 'goodman.coil.conventional', 'goodman.condenser.conventional.1',
        'goodman.condenser.conventional.2', 'honeywell-pro-wallplate', 'ecobee', 'honeywell-dh90',
        'lennox.furnace.conventional.1.a', 'lennox.furnace.conventional.1.b', 'lennox.furnace.conventional.1.c', 'lennox.furnace.conventional.2.d',
        'lennox.furnace.conventional.1.e', 'lennox.furnace.conventional.2.f', 'lennox.coil.conventional', 'lennox.condenser.conventional.1', 'rds-27a02',
        'trane.furnace.conventional.1', 'trane.coil.conventional', 'trane.condenser.conventional.1', 'trane-mcb',
        'honeywell-hz322', 'honeywell-dats', 'honeywell-damper']);
    expect(Object.values(components).every(Boolean)).toBe(true);
  });
});
