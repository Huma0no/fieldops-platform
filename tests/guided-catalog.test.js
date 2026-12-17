const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const app = require('../src/index');
const { pool: appPool } = require('../src/db/pool');
const { pool, truncateTables } = require('./helpers/db');
const { seedDispatcherWithToken, seedTechnicianWithToken, seedCompletedVisit } = require('./helpers/seeds');
const { loadCatalog } = require('../src/services/routeIntake');
const { matchModel } = require('../src/services/modelMatch');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const profilesDir = path.join(__dirname, '../frontend/guided/data/profiles');

afterAll(async () => { await Promise.all([pool.end(), appPool.end()]); });

const COLUMNS = 'SELECT model, unit_type, brand, series, control, stages, board, refrigerant_sensor_input FROM catalog_equipment ORDER BY model';
const ITEMS = 'SELECT item_name, wiring_profile FROM catalog_items ORDER BY item_name';

describe('Guided catalog values', () => {
  let seeded, migrated, snapshotOfSeed, equipmentProfileKey;

  // The real seed and migrations 038, 039, 050, 051 and 052 run in a transaction that is rolled back.
  beforeAll(async () => {
    ({ equipmentProfileKey } = await import('../frontend/guided/src/profile-key.mjs'));
    const client = await pool.connect();
    const snapshot = async () => ({
      equipment: (await client.query(COLUMNS)).rows,
      items: (await client.query(ITEMS)).rows,
    });
    try {
      await client.query('BEGIN');
      await client.query(read('scripts/seed-catalog.sql'));
      seeded = await snapshot();
      const { catalogSnapshot } = await import('../scripts/guided-catalog-snapshot.mjs');
      snapshotOfSeed = await catalogSnapshot(client);
      // Back to the catalog of a database built before 038, then migrate it twice.
      await client.query(`DELETE FROM catalog_equipment
          WHERE unit_type = 'coil' OR series IN ('GR9S96 SERIES', 'ML180UHEK SERIES', 'ML180UHVK SERIES', 'ML296UHVK SERIES')
            OR model IN ('S8X1A026M2PSC', 'S8X1B060M3PSC') OR model LIKE '5TTR6%';
        UPDATE catalog_equipment SET series = 'GLXS5BA' WHERE model = 'GLXS5BA6010AA';
        UPDATE catalog_equipment SET control = NULL, stages = NULL, board = NULL, refrigerant_sensor_input = NULL;
        DELETE FROM catalog_items WHERE item_name = 'S900B';
        UPDATE catalog_items SET wiring_profile = NULL`);
      for (const file of ['038_guided_wiring_profile_fields.sql', '039_guided_fresh_air_items.sql',
        '050_guided_goodman_conventional.sql', '051_guided_lennox_conventional.sql', '052_guided_trane_conventional.sql',
        '053_guided_hz322.sql']) {
        await client.query(read(`src/db/migrations/${file}`));
        await client.query(read(`src/db/migrations/${file}`));
      }
      migrated = await snapshot();
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('migrations 038, 039, 050, 051, 052 and 053 write the same values as the seed', () => {
    expect(migrated).toEqual(seeded);
  });

  it('resolves every in-scope row to an existing profile; no other equipment has one', () => {
    const keys = {};
    for (const row of seeded.equipment) {
      const key = equipmentProfileKey(row);
      if (key) (keys[key] ??= []).push(row.model);
    }
    const count = Object.fromEntries(Object.entries(keys).map(([key, models]) => [key, models.length]));
    expect(count).toEqual({
      'daikin.furnace.communicating.2': 12,
      'daikin.condenser.communicating.variable': 6,
      'daikin.coil.communicating': 9,
      // Migration 050: Goodman (Phase 11).
      'goodman.furnace.conventional.1': 12,
      'goodman.coil.conventional': 11,
      'goodman.condenser.conventional.1': 13,
      'goodman.condenser.conventional.2': 1,
      // Migration 051: Lennox boards a–f (Phase 12).
      'lennox.furnace.conventional.1.a': 16,
      'lennox.furnace.conventional.1.b': 16,
      'lennox.furnace.conventional.1.c': 8,
      'lennox.furnace.conventional.2.d': 4,
      'lennox.furnace.conventional.1.e': 6,
      'lennox.furnace.conventional.2.f': 4,
      'lennox.coil.conventional': 14,
      'lennox.condenser.conventional.1': 10,
      // Migration 052: Trane with the 5TXC MCB (Phase 14).
      'trane.furnace.conventional.1': 9,
      'trane.coil.conventional': 10,
      'trane.condenser.conventional.1': 14,
    });
    for (const key of Object.keys(keys)) expect(fs.existsSync(path.join(profilesDir, `${key}.json`))).toBe(true);
    const all = (key, re) => expect(keys[key].filter(model => !re.test(model))).toEqual([]);
    all('daikin.furnace.communicating.2', /^D[RD]96TC/);
    all('daikin.condenser.communicating.variable', /^DC6VSS/);
    all('daikin.coil.communicating', /^CHPEA/);
    all('goodman.furnace.conventional.1', /^GR9S(80|96)/);
    all('goodman.coil.conventional', /^CHPTA/);
    all('goodman.condenser.conventional.1', /^GLXS(4BA|5BA(18|24|30|36|42|48))/);
    expect(keys['goodman.condenser.conventional.2']).toEqual(['GLXS5BA6010AA']);
    all('lennox.furnace.conventional.1.a', /^(ML180UH\d{3}E\d\d[A-D]|ML196UH\d{3}XE\d\d[A-D])$/); // ML180UHE, ML196UHE
    all('lennox.furnace.conventional.1.b', /^(ML180UH\d{3}X?E\d\d[A-D]|EL196UH\d{3}XE\d\d[A-D])K$/); // ML180UHEK, EL196UHEK
    all('lennox.furnace.conventional.1.c', /^ML180UH\d{3}V\d\d[A-D]K$/); // ML180UHVK
    all('lennox.furnace.conventional.2.d', /^ML296UH\d{3}XV\d\d[A-D]K$/); // ML296UHVK
    all('lennox.furnace.conventional.1.e', /^ML180UH\d{3}V\d\d[A-D]$/); // ML180UHV
    all('lennox.furnace.conventional.2.f', /^ML296UH\d{3}XV\d\d[A-D]$/); // ML296UHV
    all('lennox.coil.conventional', /^CK40HT-/);
    all('lennox.condenser.conventional.1', /^ML14KC1-/);
    all('trane.furnace.conventional.1', /^S8X1[A-D]\d{3}M\dPSC$/);
    expect(keys['trane.coil.conventional'].sort()).toEqual(['5TXCA001AS3', '5TXCA002AS3', '5TXCB003AS3', '5TXCB004AS3',
      '5TXCB006AS3', '5TXCC005AS3', '5TXCC007AS3', '5TXCC009AS3', '5TXCD008AS3', '5TXCD010AS3']);
    all('trane.condenser.conventional.1', /^5TTR[56](018|024|030|036|042|048|060)$/);
  });

  // Phase 14: the 4TTR (R-410A) keeps no profile; 5TTR6 rows are in the call's short form.
  it('keeps the Trane 4TTR without a profile and adds the S8X1 and 5TTR6 rows', () => {
    const trane = seeded.equipment.filter(row => row.brand === 'Trane');
    expect([...new Set(trane.filter(row => !equipmentProfileKey(row)).map(row => row.series))]).toEqual(['4TTR']);
    expect(trane.filter(row => /^(S8X1A026M2PSC|S8X1B060M3PSC|5TTR6\d{3})$/.test(row.model)).length).toBe(2 + 7);
  });

  // Kristo (2026-12-09): CHPTA is Goodman, CHPEA is Daikin.
  it('brands CHPTA Goodman and CHPEA Daikin', () => {
    const brands = series => [...new Set(seeded.equipment.filter(row => row.series === series).map(row => row.brand))];
    expect(brands('CHPTA')).toEqual(['Goodman']);
    expect(brands('CHPEA')).toEqual(['Daikin']);
  });

  // GUIDED-SPEC Lennox: the catalog flag agrees with the board profile; only K boards have a sensor input.
  it('gives every Lennox furnace with a board the sensor-input flag of its board profile', () => {
    const lennox = seeded.equipment.filter(row => row.brand === 'Lennox' && row.unit_type === 'furnace');
    for (const row of lennox.filter(row => row.board)) {
      const profile = JSON.parse(read(`frontend/guided/data/profiles/${equipmentProfileKey(row)}.json`));
      expect([row.model, row.refrigerant_sensor_input]).toEqual([row.model, profile.refrigerantSensorInput]);
      expect([row.model, row.refrigerant_sensor_input]).toEqual([row.model, /K$/.test(row.model)]);
    }
    expect(seeded.equipment.filter(row => !row.board && row.refrigerant_sensor_input !== null)).toEqual([]);
    expect(seeded.equipment.filter(row => row.board && row.brand !== 'Lennox')).toEqual([]);
  });

  // No non-K Lennox coils or outdoor units, nor out-of-scope K ones (ML17KC2).
  it('keeps every other Lennox outdoor unit and air handler without a profile', () => {
    const lennoxWithout = seeded.equipment
      .filter(row => row.brand === 'Lennox' && !equipmentProfileKey(row)).map(row => row.series);
    expect([...new Set(lennoxWithout)].sort()).toEqual(['CBA25UH SERIES', 'CBK45UHET SERIES', 'EL17XP1', 'ML17KC2', 'ML17XC1', 'ML18XC2']);
  });

  it('resolves every item wiring_profile to an existing profile; "none" is charge only', () => {
    const withProfile = seeded.items.filter(row => row.wiring_profile);
    expect(Object.fromEntries(withProfile.map(row => [row.item_name, row.wiring_profile]))).toEqual({
      'Daikin One': 'daikin-one', UT3000: 'ewc-ut3000', DAPC: 'ewc-dapc', eBypass: 'ewc-sbd2',
      FIN180P: 'fin180p', 'FIN6-MD': 'fin6-md', AprilAir: 'aprilaire-8145', 'Float Switch': 'float-switch',
      'EEV Wire': 'none', 'Weight-In-Data': 'none', 'Out of town fee': 'none', Other: 'none',
      'LP Kit Lennox 1stg': 'none', 'LP Kit Lennox 2stg': 'none', 'LP Kit Goodman': 'none', 'F/A': 'none',
      // Migration 050.
      S1200: 'honeywell-pro-wallplate', S900B: 'honeywell-pro-wallplate', 'T-6': 'honeywell-pro-wallplate',
      Ecobee: 'ecobee', Dehum: 'honeywell-dh90',
      // Migration 051 (Phase 14: drawn only where a rule draws the RDS).
      RDS: 'rds-27a02',
      // Migration 052: a charge only; the harness is drawn with the 5TXC MCB.
      'Trane Harness': 'none',
      // Migration 053: HZ322 zone panel, remaining Honeywell Pro thermostats, and Bypass charge-only.
      HZ322: 'honeywell-hz322',
      'T-10': 'honeywell-pro-wallplate', 'T-4': 'honeywell-pro-wallplate',
      'T-8321': 'honeywell-pro-wallplate', TH2110: 'honeywell-pro-wallplate',
      Bypass: 'none',
    });
    for (const row of withProfile.filter(row => row.wiring_profile !== 'none')) {
      expect(fs.existsSync(path.join(profilesDir, `${row.wiring_profile}.json`))).toBe(true);
    }
    expect(fs.existsSync(path.join(profilesDir, 'none.json'))).toBe(false);
  });

  it('ships a standalone catalog snapshot equal to the seed for profile fields, without prices', () => {
    const file = JSON.parse(read('frontend/guided/data/catalog.snapshot.json'));
    expect(file).toEqual(snapshotOfSeed);
    expect(JSON.stringify(file)).not.toMatch(/price/);
  });

  it('keeps catalog model numbers out of the profile and rule files', () => {
    const text = [profilesDir, path.join(profilesDir, '../rules')]
      .flatMap(dir => fs.readdirSync(dir).map(file => fs.readFileSync(path.join(dir, file), 'utf8'))).join('\n');
    expect(seeded.equipment.length).toBeGreaterThan(100);
    expect(seeded.equipment.filter(row => text.includes(row.model))).toEqual([]);
  });

  it('rejects control, stages and board values outside the fixed sets', async () => {
    const insert = (control, stages) => pool.query(
      `INSERT INTO catalog_equipment (model, unit_type, brand, control, stages) VALUES ('GUIDED-CHECK', 'furnace', 'Test', $1, $2)`,
      [control, stages]);
    await expect(insert('wireless', '1')).rejects.toThrow(/check constraint/);
    await expect(insert('conventional', '3')).rejects.toThrow(/check constraint/);
    await expect(pool.query(
      `INSERT INTO catalog_equipment (model, unit_type, brand, board) VALUES ('GUIDED-CHECK', 'furnace', 'Test', 'g')`))
      .rejects.toThrow(/check constraint/);
  });
});

describe('coils stay out of the indoor and outdoor units', () => {
  const COIL = 'CHPEA-TEST-COIL';
  const INDOOR = 'GUIDED-TEST-FURNACE';

  beforeAll(truncateTables);
  afterAll(async () => {
    await truncateTables();
    await pool.query('DELETE FROM catalog_equipment WHERE model = ANY($1)', [[COIL, INDOOR]]);
  });

  it('leaves intake lists and matching unchanged, and Corrections rejects a coil as indoor or outdoor', async () => {
    await pool.query(`INSERT INTO catalog_equipment (model, unit_type, brand) VALUES ($1, 'furnace', 'Test') ON CONFLICT DO NOTHING`, [INDOOR]);
    const before = await loadCatalog(pool);
    await pool.query(
      `INSERT INTO catalog_equipment (model, unit_type, brand, series, control) VALUES ($1, 'coil', 'Daikin', 'CHPEA', 'communicating')`, [COIL]);
    const after = await loadCatalog(pool);
    expect(before.indoor).toContain(INDOOR);
    expect([...after.indoor].sort()).toEqual([...before.indoor].sort());
    expect([...after.outdoor].sort()).toEqual([...before.outdoor].sort());
    expect(matchModel(COIL, [...after.indoor, ...after.outdoor]).matched).toBe(false);

    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const { visitId } = await seedCompletedVisit({ technicianId: tech.id });
    const correctionId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO corrections (id, visit_id, initiator_id, origin, request_message, status, requested_at)
       VALUES ($1, $2, $3, 'technician_requested', 'please fix', 'open', $4)`,
      [correctionId, visitId, tech.id, new Date().toISOString()]);
    for (const [field, message] of [['indoorModel', /Indoor equipment must be/], ['outdoorModel', /Outdoor equipment must be/]]) {
      const res = await request(app).patch(`/api/dispatch/corrections/${correctionId}/apply`)
        .set('Authorization', `Bearer ${token}`)
        .send({ changes: { systems: [{ systemNumber: 1, [field]: COIL }] } });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(message);
    }
  });

  it('gives a coil no unit type in the My Calls briefing', async () => {
    const { myCallsBriefing } = await import('../frontend/pwa/src/lib/my-calls-visit.mjs');
    const equipment = [{ model: COIL, unit_type: 'coil', brand: 'Daikin' }, { model: INDOOR, unit_type: 'furnace', brand: 'Test' }];
    const source = { systems: [{ systemNumber: 1, indoorModel: INDOOR, outdoorModel: null, coilModel: COIL }] };
    expect(myCallsBriefing(source, { equipment })).toEqual(myCallsBriefing(source, { equipment: equipment.slice(1) }));
  });
});
