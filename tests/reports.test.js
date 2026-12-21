const request = require('supertest');
const app = require('../src/index');
const { pool, truncateTables } = require('./helpers/db');
const { seedDispatcherWithToken } = require('./helpers/seeds');

beforeEach(truncateTables);
afterAll(() => pool.end());

async function seedCompletedVisitWithItem(overrides = {}) {
  const now = new Date().toISOString();
  const completedAt = overrides.completedAt ?? '2026-07-15T10:00:00.000Z';

  const techRes = await pool.query(
    `INSERT INTO technicians (id, name, role, is_active, created_at)
     VALUES (gen_random_uuid()::text, $1, 'technician', true, $2) RETURNING id`,
    [overrides.techName ?? 'Report Tech', now]
  );
  const techId = techRes.rows[0].id;

  const addrRes = await pool.query(
    `INSERT INTO addresses (id, street, city, state, zip, subdivision, builder)
     VALUES (gen_random_uuid()::text, $1, 'Houston', 'TX', '77001', 'TEST', 'DR HORTON')
     RETURNING id`,
    [overrides.street ?? '100 REPORT RD']
  );
  const addressId = addrRes.rows[0].id;

  const visitRes = await pool.query(
    `INSERT INTO visits (id, address_id, technician_id, status, completed_at, created_at, updated_at, order_number)
     VALUES (gen_random_uuid()::text, $1, $2, 'completed', $3, $4, $4, 'RPT-001')
     RETURNING id`,
    [addressId, techId, completedAt, now]
  );
  const visitId = visitRes.rows[0].id;

  await pool.query(
    `INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
     VALUES ('AC', 150, false, false) ON CONFLICT (service_name) DO NOTHING`
  );
  await pool.query(
    `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
     VALUES (gen_random_uuid()::text, $1, 'AC', false, false, 150)`,
    [visitId]
  );

  return { techId, addressId, visitId };
}

// ── GET /api/dispatch/reports/equipment ──────────────────────────────────────

describe('GET /api/dispatch/reports/equipment', () => {
  it('returns 400 when dateFrom or dateTo is missing', async () => {
    const { token } = await seedDispatcherWithToken();

    const res1 = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2026-07-01')
      .set('Authorization', `Bearer ${token}`);
    expect(res1.status).toBe(400);

    const res2 = await request(app)
      .get('/api/dispatch/reports/equipment?dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res2.status).toBe(400);
  });

  it('returns empty array when no completed visits in range', async () => {
    const { token } = await seedDispatcherWithToken();

    const res = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2020-01-01&dateTo=2020-01-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('returns one row per visit with its accessories and thermostats', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisitWithItem();

    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
       VALUES ('Test Filter', 'accessory', 25, true) ON CONFLICT (item_name) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Test Filter', 'accessory', 2, 25, true)`,
      [visitId]
    );

    const res = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{
      visitId, date: '2026-07-15', address: '100 REPORT RD', technicianName: 'Report Tech',
      items: [{ itemName: 'Test Filter', category: 'accessory', description: null, quantity: 2 }],
    }]);
  });

  it('lists thermostats, tech-supplied accessories and "Other" only (restock)', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisitWithItem();
    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied) VALUES
         ('Stuck Blower', 'fix', 20, false), ('Other', 'accessory', NULL, false), ('T-6', 'thermostat', 0, true),
         ('Dehum', 'accessory', 40, false), ('Float Switch', 'accessory', 5, true)
       ON CONFLICT (item_name) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, description, quantity, price, tech_supplied) VALUES
         (gen_random_uuid()::text, $1, 'Stuck Blower', 'fix', NULL, 1, 20, false),
         (gen_random_uuid()::text, $1, 'Other', 'accessory', 'Drain pan', 1, 0, false),
         (gen_random_uuid()::text, $1, 'T-6', 'thermostat', NULL, 2, 0, true),
         (gen_random_uuid()::text, $1, 'Dehum', 'accessory', NULL, 1, 40, false),
         (gen_random_uuid()::text, $1, 'Float Switch', 'accessory', NULL, 2, 5, true)`,
      [visitId]
    );
    const res = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body[0].items).toEqual([
      { itemName: 'T-6', category: 'thermostat', description: null, quantity: 2 },
      { itemName: 'Float Switch', category: 'accessory', description: null, quantity: 2 },
      { itemName: 'Other', category: 'accessory', description: 'Drain pan', quantity: 1 },
    ]);
  });

  it('uses the company date of the completion for the range', async () => {
    const { token } = await seedDispatcherWithToken();
    // 03:00 UTC on Aug 1 is the evening of Jul 31 in Chicago; on Jul 1 it is Jun 30.
    const late = await seedCompletedVisitWithItem({ completedAt: '2026-08-01T03:00:00.000Z', street: '1 LATE ST' });
    const early = await seedCompletedVisitWithItem({ completedAt: '2026-07-01T03:00:00.000Z', street: '2 EARLY ST', techName: 'Other Tech' });
    for (const { visitId } of [late, early]) {
      await pool.query(
        `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
         VALUES (gen_random_uuid()::text, $1, 'Bypass', 'accessory', 1, 5, true)`,
        [visitId]
      );
    }
    const res = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res.body.map(row => [row.address, row.date])).toEqual([['1 LATE ST', '2026-07-31']]);
  });

  it('excludes visits outside the date range', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisitWithItem({ completedAt: '2025-01-10T10:00:00.000Z' });

    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
       VALUES ('Old Filter', 'accessory', 25, false) ON CONFLICT (item_name) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Old Filter', 'accessory', 1, 25, false)`,
      [visitId]
    );

    const res = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('filters by technicianId when provided', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId, techId } = await seedCompletedVisitWithItem({ techName: 'Filtered Tech' });

    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
       VALUES ('Tech Item', 'accessory', 50, true) ON CONFLICT (item_name) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Tech Item', 'accessory', 1, 50, true)`,
      [visitId]
    );

    // Query with the correct technicianId
    const res = await request(app)
      .get(`/api/dispatch/reports/equipment?dateFrom=2026-07-01&dateTo=2026-07-31&technicianId=${techId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);

    // Query with a different technicianId — should return nothing
    const res2 = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2026-07-01&dateTo=2026-07-31&technicianId=nonexistent')
      .set('Authorization', `Bearer ${token}`);
    expect(res2.status).toBe(200);
    expect(res2.body).toEqual([]);
  });

  it('returns 403 for technician role', async () => {
    const now = new Date().toISOString();
    const techRes = await pool.query(
      `INSERT INTO technicians (id, name, role, is_active, created_at)
       VALUES (gen_random_uuid()::text, 'Field Tech', 'technician', true, $1) RETURNING id`,
      [now]
    );
    const crypto = require('crypto');
    const rawToken = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `INSERT INTO auth_sessions (token_hash, technician_id, created_at, expires_at) VALUES ($1, $2, $3, '9999-12-31T00:00:00.000Z')`,
      [crypto.createHash('sha256').update(rawToken).digest('hex'), techRes.rows[0].id, now]
    );

    const res = await request(app)
      .get('/api/dispatch/reports/equipment?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${rawToken}`);

    expect(res.status).toBe(403);
  });
});

// ── GET /api/dispatch/reports/refrigerant ────────────────────────────────────

describe('GET /api/dispatch/reports/refrigerant', () => {
  it('returns 400 when dateFrom or dateTo is missing', async () => {
    const { token } = await seedDispatcherWithToken();

    const res = await request(app)
      .get('/api/dispatch/reports/refrigerant?dateFrom=2026-07-01')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('returns empty array when no weigh_in_data for completed visits in range', async () => {
    const { token } = await seedDispatcherWithToken();

    const res = await request(app)
      .get('/api/dispatch/reports/refrigerant?dateFrom=2020-01-01&dateTo=2020-01-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('returns refrigerant rows for completed visits with weigh_in_data', async () => {
    const { token } = await seedDispatcherWithToken();
    const { addressId } = await seedCompletedVisitWithItem();

    await pool.query(
      `INSERT INTO catalog_lineset_configs (config_key, reference_length_ft, adjust_rate_oz_per_ft)
       VALUES ('STD-15', 15, 0.6) ON CONFLICT (config_key) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO weigh_in_data
         (id, address_id, system_number, lineset_length, adjusted_oz, factory_charge_oz, factory_line_config)
       VALUES (gen_random_uuid()::text, $1, 1, 25, 6.0, 40.0, 'STD-15')`,
      [addressId]
    );

    const res = await request(app)
      .get('/api/dispatch/reports/refrigerant?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].address).toBe('100 REPORT RD');
    expect(res.body[0].systemNumber).toBe(1);
    expect(Number(res.body[0].adjustedOz)).toBe(6);
    expect(res.body[0]).toMatchObject({ date: '2026-07-15', refrigerant: null });
  });

  it('normalizes the refrigerant type', async () => {
    const { token } = await seedDispatcherWithToken();
    const { addressId } = await seedCompletedVisitWithItem();
    await pool.query(
      `INSERT INTO weigh_in_data (id, address_id, system_number, adjusted_oz, refrigerant) VALUES
         (gen_random_uuid()::text, $1, 1, 12, '32'),
         (gen_random_uuid()::text, $1, 2, 10.5, 'r454b'),
         (gen_random_uuid()::text, $1, 3, 8, 'R-410A')`,
      [addressId]
    );
    const res = await request(app)
      .get('/api/dispatch/reports/refrigerant?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.map(row => [row.systemNumber, row.refrigerant])).toEqual([[1, 'R-32'], [2, 'R-454B'], [3, 'R-410A']]);
  });

  it('returns the manufacturer, factory length, and line sizes of a Weigh-In reading (A16 + Calc v3 Step 3)', async () => {
    const { token } = await seedDispatcherWithToken();
    const { addressId } = await seedCompletedVisitWithItem();
    await pool.query(
      `INSERT INTO weigh_in_data (id, address_id, system_number, lineset_length, adjusted_oz, factory_charge_oz, manufacturer, factory_length_ft, liquid_od, suction_od)
       VALUES (gen_random_uuid()::text, $1, 1, 40, 14.5, 92, 'Goodman', 15, '3/8', '7/8')`,
      [addressId]
    );
    const res = await request(app)
      .get('/api/dispatch/reports/refrigerant?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({
      manufacturer: 'Goodman', factoryLengthFt: 15, liquidOd: '3/8', suctionOd: '7/8', factoryLineConfig: null,
    });
  });

  it('returns 403 for technician role', async () => {
    const now = new Date().toISOString();
    const techRes = await pool.query(
      `INSERT INTO technicians (id, name, role, is_active, created_at)
       VALUES (gen_random_uuid()::text, 'Field Tech 2', 'technician', true, $1) RETURNING id`,
      [now]
    );
    const crypto = require('crypto');
    const rawToken = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `INSERT INTO auth_sessions (token_hash, technician_id, created_at, expires_at) VALUES ($1, $2, $3, '9999-12-31T00:00:00.000Z')`,
      [crypto.createHash('sha256').update(rawToken).digest('hex'), techRes.rows[0].id, now]
    );

    const res = await request(app)
      .get('/api/dispatch/reports/refrigerant?dateFrom=2026-07-01&dateTo=2026-07-31')
      .set('Authorization', `Bearer ${rawToken}`);

    expect(res.status).toBe(403);
  });
});
