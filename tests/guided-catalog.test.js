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

const COLUMNS = 'SELECT model, unit_type, brand, series, control, stages FROM catalog_equipment ORDER BY model';
const ITEMS = 'SELECT item_name, wiring_profile FROM catalog_items ORDER BY item_name';

describe('Guided catalog values', () => {
  let seeded, migrated, snapshotOfSeed, equipmentProfileKey;

  // The real seed and migrations 038 and 039 run in a transaction that is rolled back.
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
      await client.query(`DELETE FROM catalog_equipment WHERE unit_type = 'coil';
        UPDATE catalog_equipment SET control = NULL, stages = NULL;
        UPDATE catalog_items SET wiring_profile = NULL`);
      for (const file of ['038_guided_wiring_profile_fields.sql', '039_guided_fresh_air_items.sql']) {
        await client.query(read(`src/db/migrations/${file}`));
        await client.query(read(`src/db/migrations/${file}`));
      }
      migrated = await snapshot();
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('migrations 038 and 039 write the same values as the seed', () => {
    expect(migrated).toEqual(seeded);
  });

  it('resolves every DR96TC, DC6VSS and CHPEA row to an existing profile; no other equipment has one', () => {
    const keys = {};
    for (const row of seeded.equipment) {
      const key = equipmentProfileKey(row);
      if (key) (keys[key] ??= []).push(row.model);
    }
    expect(Object.fromEntries(Object.entries(keys).map(([key, models]) => [key, models.length]))).toEqual({
      'daikin.furnace.communicating.2': 12,
      'daikin.condenser.communicating.variable': 6,
      'daikin.coil.communicating': 9,
    });
    for (const key of Object.keys(keys)) expect(fs.existsSync(path.join(profilesDir, `${key}.json`))).toBe(true);
    expect(keys['daikin.furnace.communicating.2'].every(model => /^D[RD]96TC/.test(model))).toBe(true);
    expect(keys['daikin.condenser.communicating.variable'].every(model => model.startsWith('DC6VSS'))).toBe(true);
    expect(keys['daikin.coil.communicating'].every(model => model.startsWith('CHPEA'))).toBe(true);
  });

  it('resolves every item wiring_profile to an existing profile; "none" is charge only', () => {
    const withProfile = seeded.items.filter(row => row.wiring_profile);
    expect(Object.fromEntries(withProfile.map(row => [row.item_name, row.wiring_profile]))).toEqual({
      'Daikin One': 'daikin-one', UT3000: 'ewc-ut3000', DAPC: 'ewc-dapc', eBypass: 'ewc-sbd2',
      FIN180P: 'fin180p', 'FIN6-MD': 'fin6-md', AprilAir: 'aprilaire-8145', 'Float Switch': 'float-switch',
      'EEV Wire': 'none', 'Weight-In-Data': 'none', 'Out of town fee': 'none', Other: 'none',
      'LP Kit Lennox 1stg': 'none', 'LP Kit Lennox 2stg': 'none', 'LP Kit Goodman': 'none', 'F/A': 'none',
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

  it('rejects control and stages values outside the fixed sets', async () => {
    const insert = (control, stages) => pool.query(
      `INSERT INTO catalog_equipment (model, unit_type, brand, control, stages) VALUES ('GUIDED-CHECK', 'furnace', 'Test', $1, $2)`,
      [control, stages]);
    await expect(insert('wireless', '1')).rejects.toThrow(/check constraint/);
    await expect(insert('conventional', '3')).rejects.toThrow(/check constraint/);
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
