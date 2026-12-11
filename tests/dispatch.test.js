const request = require('supertest');
const crypto = require('crypto');
const app = require('../src/index');
const { pool, truncateTables } = require('./helpers/db');
const { seedDispatcherWithToken, seedTechnicianWithToken } = require('./helpers/seeds');
const routeIntake = require('../src/services/routeIntake');

// Batch flow tests use two fixed test calls instead of OCR (OCR itself is
// covered by tests/route-intake.test.js with a synthetic route PDF).
const TEST_CALLS = [
  { orderNumber: 'ORD-001', address: '123 MAPLE ST', city: 'HOUSTON', state: 'TX', zip: '77001', subdivision: 'MAPLE GROVE',
    builder: 'DR HORTON', scheduledTime: '2026-06-24T09:30:00', workType: 'AC', systemCount: 1, systems: [], flags: {} },
  { orderNumber: 'ORD-002', address: '456 OAK AVE', city: 'HOUSTON', state: 'TX', zip: '77002', subdivision: 'OAK HILLS',
    builder: 'LENNAR', scheduledTime: '2026-06-24T11:00:00', workType: 'Heat', systemCount: 2, systems: [], flags: {} },
];
let extractSpy;

beforeEach(truncateTables);
beforeEach(() => {
  extractSpy = jest.spyOn(routeIntake, 'extractCalls').mockResolvedValue({ route: {}, calls: TEST_CALLS });
});
afterEach(() => extractSpy.mockRestore());
afterAll(() => pool.end());

// Status with body, so a failed status check shows what came back (CC-19).
const statusAndBody = res => ({ status: res.status, body: res.body });

function uniqueCatalogName(prefix) {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
}

async function insertCatalogItem(itemName, category, defaultPrice = 50) {
  await pool.query(
    `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
     VALUES ($1, $2, $3, true)`,
    [itemName, category, defaultPrice]
  );
}

// ── POST /api/dispatch/parse-pdf ─────────────────────────────────────────────
describe('POST /api/dispatch/parse-pdf', () => {
  it('returns 403 for technician role', async () => {
    const { pool: p } = require('./helpers/db');
    const crypto = require('crypto');
    const tech = await p.query(
      `INSERT INTO technicians (id, name, role, is_active, created_at)
       VALUES (gen_random_uuid()::text, 'T', 'technician', true, $1) RETURNING id`,
      [new Date().toISOString()]
    );
    const token = crypto.randomBytes(32).toString('hex');
    await p.query('INSERT INTO auth_sessions (token_hash, technician_id, created_at, expires_at) VALUES ($1, $2, $3, \'9999-12-31T00:00:00.000Z\')',
      [crypto.createHash('sha256').update(token).digest('hex'), tech.rows[0].id, new Date().toISOString()]);

    const res = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('fake pdf'), 'test.pdf');
    expect(res.status).toBe(403);
  });

  it('creates a batch and returns batchId + 2 calls', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('fake pdf content'), 'upload.pdf');

    expect(res.status).toBe(200);
    expect(res.body.batchId).toBeDefined();
    expect(res.body.totalCalls).toBe(2);
    expect(res.body.calls).toHaveLength(2);
    expect(res.body.calls[0].index).toBe(1);
    expect(res.body.calls[1].index).toBe(2);

    const batch = await pool.query('SELECT * FROM pdf_batches WHERE id = $1', [res.body.batchId]);
    expect(batch.rows[0].status).toBe('in_review');
    expect(batch.rows[0].total_calls).toBe(2);
  });

  it("says it couldn't read the PDF instead of inventing calls", async () => {
    extractSpy.mockRestore();
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('not a pdf'), 'upload.pdf');
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "Couldn't read this PDF", code: 'PDF_UNREADABLE' });
    const batches = await pool.query('SELECT id FROM pdf_batches');
    expect(batches.rows).toHaveLength(0);
  });

  it('deletes released batches before creating a new one', async () => {
    const { token } = await seedDispatcherWithToken();
    // Seed a released batch
    await pool.query(
      `INSERT INTO pdf_batches (id, total_calls, skipped_count, status, created_at)
       VALUES (gen_random_uuid()::text, 1, 0, 'released', $1)`,
      [new Date().toISOString()]
    );

    await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');

    const batches = await pool.query("SELECT * FROM pdf_batches WHERE status = 'released'");
    expect(batches.rows).toHaveLength(0);
  });

  it('keeps a released batch that visits still reference, and still parses (CC-12)', async () => {
    const { token } = await seedDispatcherWithToken();
    const batch = await pool.query(
      `INSERT INTO pdf_batches (id, total_calls, skipped_count, status, created_at)
       VALUES (gen_random_uuid()::text, 1, 0, 'released', $1) RETURNING id`,
      [new Date().toISOString()]
    );
    const address = await pool.query(
      `INSERT INTO addresses (id, street) VALUES (gen_random_uuid()::text, $1) RETURNING id`,
      [`${crypto.randomBytes(4).toString('hex')} BATCH ST`]
    );
    await pool.query(
      `INSERT INTO visits (id, address_id, batch_id, status, has_multiple_systems, is_deferred, date, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, $2, 'in_lobby', false, false, '2026-11-18', $3, $3)`,
      [address.rows[0].id, batch.rows[0].id, new Date().toISOString()]
    );

    const res = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');

    expect(statusAndBody(res)).toMatchObject({ status: 200 });
    expect(res.body.totalCalls).toBe(2);
    const kept = await pool.query('SELECT status FROM pdf_batches WHERE id = $1', [batch.rows[0].id]);
    expect(kept.rows).toEqual([{ status: 'released' }]);
  });
});

// ── GET /api/dispatch/batch/:batchId/call/:index ─────────────────────────────
describe('GET /api/dispatch/batch/:batchId/call/:index', () => {
  async function parsePdf(token) {
    const res = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');
    return res.body;
  }

  it('returns call at index 1', async () => {
    const { token } = await seedDispatcherWithToken();
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .get(`/api/dispatch/batch/${batchId}/call/1`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.index).toBe(1);
    expect(res.body.totalCalls).toBe(2);
    expect(res.body.call.orderNumber).toBe('ORD-001');
  });

  it('returns call at index 2', async () => {
    const { token } = await seedDispatcherWithToken();
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .get(`/api/dispatch/batch/${batchId}/call/2`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.call.orderNumber).toBe('ORD-002');
    expect(res.body.call.systemCount).toBe(2);
  });

  it('returns 404 for out-of-range index', async () => {
    const { token } = await seedDispatcherWithToken();
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .get(`/api/dispatch/batch/${batchId}/call/99`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
  });

  it('returns 404 for unknown batchId', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .get('/api/dispatch/batch/nonexistent-id/call/1')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

// ── POST /api/dispatch/batch/:batchId/call/:index/confirm ────────────────────
describe('POST /api/dispatch/batch/:batchId/call/:index/confirm', () => {
  async function parsePdf(token) {
    const res = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');
    expect(statusAndBody(res)).toMatchObject({ status: 200 });
    return res.body;
  }

  it('creates a visit and returns { created: true, visitId }', async () => {
    const { token } = await seedDispatcherWithToken();
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-001',
        address: '123 Maple St',
        city: 'Houston',
        state: 'TX',
        zip: '77001',
        subdivision: 'MAPLE GROVE',
        builder: 'DR HORTON',
        scheduledTime: '2026-06-21T09:00:00Z',
        workType: 'AC',
        systemCount: 1,
      });

    expect(res.status).toBe(200);
    expect(res.body.created).toBe(true);
    expect(res.body.visitId).toBeDefined();

    const visit = await pool.query('SELECT * FROM visits WHERE id = $1', [res.body.visitId]);
    expect(visit.rows[0].status).toBe('pending_review');
    expect(visit.rows[0].batch_id).toBe(batchId);
    expect(visit.rows[0].order_number).toBe('ORD-001');

    const systems = await pool.query('SELECT * FROM visit_systems WHERE visit_id = $1', [res.body.visitId]);
    expect(systems.rows).toHaveLength(1);
  });

  it('starts pre-identified accessories at the system count only when they multiply (D10-01)', async () => {
    const { token } = await seedDispatcherWithToken();
    const { batchId } = await parsePdf(token);
    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied, multiplies_by_system_count)
       VALUES ('HZ322', 'accessory', 30, true, false), ('Float Switch', 'accessory', 5, true, true)
       ON CONFLICT (item_name) DO UPDATE SET multiplies_by_system_count = EXCLUDED.multiplies_by_system_count`
    );

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-001', address: '5522 Dovish Brook Ln', city: 'Houston', state: 'TX', zip: '77001',
        scheduledTime: '2026-12-08T09:00:00Z', workType: 'AC',
        systems: [{ indoorModel: 'A' }, { indoorModel: 'B' }],
        preIdentifiedAccessories: ['HZ322', 'Float Switch'],
      });

    expect(statusAndBody(res)).toMatchObject({ status: 200, body: { created: true } });
    const items = await pool.query(
      'SELECT item_name, quantity FROM visit_items WHERE visit_id = $1 ORDER BY item_name',
      [res.body.visitId]
    );
    expect(items.rows).toEqual([
      { item_name: 'Float Switch', quantity: 2 },
      { item_name: 'HZ322', quantity: 1 },
    ]);
  });

  // "Other" is never saved as plain "Other": it carries a name and a price,
  // blank = $0 (shared/CATALOG.md, "Other"; 2026-12-10).
  it('saves an "Other" with its name and price, in PDF review and Manual Entry', async () => {
    const { token } = await seedDispatcherWithToken();
    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied, custom_price)
       VALUES ('Other', 'accessory', NULL, true, true)
       ON CONFLICT (item_name) DO UPDATE SET default_price = NULL, custom_price = true`
    );
    const { batchId } = await parsePdf(token);

    const pdf = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-001', address: '6914 Papillon Ln', city: 'Houston', state: 'TX', zip: '77001',
        workType: 'AC', preIdentifiedAccessories: [{ itemName: 'Other', description: 'Thermostat adapter', price: 25 }],
      });
    const manual = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: '6916 Papillon Ln', city: 'Houston', state: 'TX', zip: '77001', workType: 'AC',
        accessories: [{ itemName: 'Other', description: 'Free adapter', price: '' }] });

    const lines = [];
    for (const res of [pdf, manual]) {
      expect(statusAndBody(res)).toMatchObject({ status: 200 });
      const items = await pool.query(
        'SELECT item_name, quantity, price, description FROM visit_items WHERE visit_id = $1',
        [res.body.visitId]
      );
      lines.push(...items.rows);
    }
    expect(lines).toEqual([
      { item_name: 'Other', quantity: 1, price: 25, description: 'Thermostat adapter' },
      { item_name: 'Other', quantity: 1, price: 0, description: 'Free adapter' },
    ]);
  });

  it('refuses an "Other" without a name at intake', async () => {
    const { token } = await seedDispatcherWithToken();
    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied, custom_price)
       VALUES ('Other', 'accessory', NULL, true, true)
       ON CONFLICT (item_name) DO UPDATE SET default_price = NULL, custom_price = true`
    );
    const { batchId } = await parsePdf(token);
    const pdf = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNumber: 'ORD-001', address: '6914 Papillon Ln', city: 'Houston', state: 'TX', zip: '77001',
        workType: 'AC', preIdentifiedAccessories: ['Other'] });
    const manual = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: '6916 Papillon Ln', city: 'Houston', state: 'TX', zip: '77001', workType: 'AC',
        accessories: [{ itemName: 'Other', description: '  ', price: 5 }] });
    for (const res of [pdf, manual]) {
      expect(statusAndBody(res)).toMatchObject({ status: 400, body: { error: 'Other needs a name' } });
    }
    expect((await pool.query("SELECT count(*)::int AS n FROM visit_items WHERE item_name = 'Other'")).rows[0].n).toBe(0);
  });

  it('saves systems entered in review for a call with no equipment line read (D9-01)', async () => {
    const { token } = await seedDispatcherWithToken();
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-001', address: '1015 Providence Landing', city: 'Houston', state: 'TX', zip: '77001',
        scheduledTime: '2026-12-07T09:00:00Z', workType: 'Convert to propane',
        systems: [
          { indoorModel: 'ML180UH110V60C', outdoorModel: 'ML17KC2-060', coilModel: 'CK40HT-51/61' },
          { indoorModel: '', outdoorModel: 'ML17KC2-036', coilModel: '' },
        ],
      });

    expect(statusAndBody(res)).toMatchObject({ status: 200, body: { created: true } });
    const systems = await pool.query(
      'SELECT system_number, indoor_model, outdoor_model, coil_model FROM visit_systems WHERE visit_id = $1 ORDER BY system_number',
      [res.body.visitId]
    );
    expect(systems.rows).toEqual([
      { system_number: 1, indoor_model: 'ML180UH110V60C', outdoor_model: 'ML17KC2-060', coil_model: 'CK40HT-51/61' },
      { system_number: 2, indoor_model: null, outdoor_model: 'ML17KC2-036', coil_model: null },
    ]);
    const visit = await pool.query('SELECT has_multiple_systems FROM visits WHERE id = $1', [res.body.visitId]);
    expect(visit.rows[0].has_multiple_systems).toBe(true);
  });

  it('returns comparisonRequired when near-match address exists', async () => {
    const { token } = await seedDispatcherWithToken();
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES (gen_random_uuid()::text, '123 MAPLE STREET', '77001')`
    );
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-001',
        address: '123 MAPLE ST',
        city: 'Houston',
        state: 'TX',
        zip: '77001',
        workType: 'AC',
      });

    expect(statusAndBody(res)).toMatchObject({ status: 200 });
    expect(res.body.comparisonRequired).toBe(true);
    expect(res.body.existingAddress.street).toBe('123 MAPLE STREET');
    expect(res.body.incomingData).toBeDefined();
  });

  it('persists thermostat and accessories as visit_items', async () => {
    const { token } = await seedDispatcherWithToken();
    const thermostat = uniqueCatalogName('PDF thermostat');
    const accessory = uniqueCatalogName('PDF accessory');
    await insertCatalogItem(thermostat, 'thermostat', 120);
    await insertCatalogItem(accessory, 'accessory', 25);
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-001',
        address: '50 INTAKE ST',
        city: 'Houston',
        state: 'TX',
        zip: '77001',
        workType: 'AC',
        systemCount: 1,
        preSpecifiedThermostat: thermostat,
        preSpecifiedThermostatQty: 2,
        preIdentifiedAccessories: [accessory],
      });

    expect(res.status).toBe(200);
    const items = await pool.query(
      `SELECT category, item_name, quantity FROM visit_items WHERE visit_id = $1 ORDER BY category`,
      [res.body.visitId]
    );
    expect(items.rows).toHaveLength(2);
    expect(items.rows.find(r => r.category === 'thermostat')).toMatchObject({ item_name: thermostat, quantity: 2 });
    expect(items.rows.find(r => r.category === 'accessory')).toMatchObject({ item_name: accessory, quantity: 1 });
  });

  it('creates a confirmed PDF visit when thermostat has price = NULL while preserving accessory prices', async () => {
    const { token } = await seedDispatcherWithToken();
    const thermostat = uniqueCatalogName('S1200');
    const accessory = uniqueCatalogName('PDF priced accessory');
    await insertCatalogItem(thermostat, 'thermostat', null);
    await insertCatalogItem(accessory, 'accessory', 25);
    const { batchId } = await parsePdf(token);

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-S1200',
        address: '52 INTAKE ST',
        city: 'Houston',
        state: 'TX',
        zip: '77001',
        workType: 'AC',
        systemCount: 1,
        preSpecifiedThermostat: thermostat,
        preSpecifiedThermostatQty: 2,
        preIdentifiedAccessories: [accessory],
      });

    expect(res.status).toBe(200);
    expect(res.body.created).toBe(true);
    const items = await pool.query(
      `SELECT category, item_name, quantity, price FROM visit_items WHERE visit_id = $1 ORDER BY category`,
      [res.body.visitId]
    );
    expect(items.rows).toEqual([
      { category: 'accessory', item_name: accessory, quantity: 1, price: 25 },
      { category: 'thermostat', item_name: thermostat, quantity: 2, price: null },
    ]);
  });

  it('rejects an unknown PDF accessory before creating a visit', async () => {
    const { token } = await seedDispatcherWithToken();
    const { batchId } = await parsePdf(token);
    const unknownAccessory = uniqueCatalogName('Unknown PDF accessory');

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'ORD-UNKNOWN-ACCESSORY', address: '51 INTAKE ST', city: 'Houston', state: 'TX', zip: '77001',
        preIdentifiedAccessories: [unknownAccessory],
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain(`accessory \"${unknownAccessory}\"`);
    expect((await pool.query('SELECT id FROM visits WHERE batch_id = $1', [batchId])).rows).toHaveLength(0);
    expect((await pool.query('SELECT item_name FROM catalog_items WHERE item_name = $1', [unknownAccessory])).rows).toHaveLength(0);
  });
});

// ── POST /api/dispatch/batch/:batchId/call/:index/skip ──────────────────────
describe('POST /api/dispatch/batch/:batchId/call/:index/skip', () => {
  it('increments skipped_count and returns it', async () => {
    const { token } = await seedDispatcherWithToken();
    const parseRes = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');
    const { batchId } = parseRes.body;

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/skip`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.skipped).toBe(true);
    expect(res.body.skippedCount).toBe(1);

    const batch = await pool.query('SELECT skipped_count FROM pdf_batches WHERE id = $1', [batchId]);
    expect(batch.rows[0].skipped_count).toBe(1);
  });
});

// ── POST /api/dispatch/batch/:batchId/release-to-lobby ──────────────────────
describe('POST /api/dispatch/batch/:batchId/release-to-lobby', () => {
  async function setupBatchWithConfirmedCalls(token) {
    const parseRes = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');
    const { batchId } = parseRes.body;

    // Confirm call 1
    await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNumber: 'ORD-001', address: '10 FIRST ST', city: 'Houston', state: 'TX', zip: '77001', workType: 'AC' });

    // Confirm call 2
    await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/2/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNumber: 'ORD-002', address: '20 SECOND ST', city: 'Houston', state: 'TX', zip: '77002', workType: 'Heat', systemCount: 2 });

    return batchId;
  }

  it('returns mismatch when not all calls are confirmed or skipped', async () => {
    const { token } = await seedDispatcherWithToken();
    const parseRes = await request(app)
      .post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');
    expect(statusAndBody(parseRes)).toMatchObject({ status: 200 });
    const { batchId } = parseRes.body;

    // Confirm only 1 of 2 calls
    await request(app)
      .post(`/api/dispatch/batch/${batchId}/call/1/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNumber: 'ORD-001', address: '10 FIRST ST', city: 'Houston', state: 'TX', zip: '77001', workType: 'AC' });

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/release-to-lobby`)
      .set('Authorization', `Bearer ${token}`);

    expect(statusAndBody(res)).toMatchObject({ status: 200 });
    expect(res.body.mismatch).toBe(true);
    expect(res.body.expected).toBe(2);
    expect(res.body.actual).toBe(1);
  });

  it('releases visits to in_lobby and marks batch released', async () => {
    const { token } = await seedDispatcherWithToken();
    const batchId = await setupBatchWithConfirmedCalls(token);

    const res = await request(app)
      .post(`/api/dispatch/batch/${batchId}/release-to-lobby`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.releasedCount).toBe(2);
    expect(res.body.visitIds).toHaveLength(2);

    const batch = await pool.query('SELECT status FROM pdf_batches WHERE id = $1', [batchId]);
    expect(batch.rows[0].status).toBe('released');

    const visits = await pool.query('SELECT status FROM visits WHERE batch_id = $1', [batchId]);
    for (const v of visits.rows) expect(v.status).toBe('in_lobby');
  });

  // LOBBY-CALL-INTAKE-SPEC "Carry-over on release": both days are Chicago dates.
  describe('carry-over of assigned calls by company date', () => {
    afterEach(() => jest.useRealTimers());

    async function seedVisit(status, batchId, createdAt, technicianId = null) {
      const address = await pool.query(
        'INSERT INTO addresses (id, street) VALUES (gen_random_uuid()::text, $1) RETURNING id',
        [`${crypto.randomBytes(4).toString('hex')} CARRY ST`]
      );
      const visit = await pool.query(
        `INSERT INTO visits (id, address_id, batch_id, status, technician_id, has_multiple_systems, is_deferred, created_at, updated_at)
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4, false, false, $5, $5) RETURNING id`,
        [address.rows[0].id, batchId, status, technicianId, createdAt]
      );
      return visit.rows[0].id;
    }

    it.each([
      ['release Sat 7 pm Chicago, call created Sat 10 am', '2026-03-08T01:00:00Z', '2026-03-07T16:00:00Z', false],
      ['release Sun 11 pm Chicago, call created Sun 8 am', '2026-03-09T04:00:00Z', '2026-03-08T13:00:00Z', false],
      ['release Sun 9 am Chicago, call created Sat 7 pm', '2026-03-08T14:00:00Z', '2026-03-08T01:00:00Z', true],
      ['release Mon 00:30 Chicago, call created Sun 11 pm', '2026-03-09T05:30:00Z', '2026-03-09T04:00:00Z', true],
    ])('%s', async (_label, releasedAt, createdAt, deferred) => {
      const { token } = await seedDispatcherWithToken();
      const batch = await pool.query(
        `INSERT INTO pdf_batches (id, total_calls, skipped_count, status, created_at)
         VALUES (gen_random_uuid()::text, 1, 0, 'in_review', $1) RETURNING id`,
        [releasedAt]
      );
      await seedVisit('pending_review', batch.rows[0].id, releasedAt);
      const { tech } = await seedTechnicianWithToken();
      const assignedId = await seedVisit('assigned', null, createdAt, tech.id);

      // Only Date is faked: the release reads its time from new Date().
      jest.useFakeTimers({
        now: new Date(releasedAt),
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
          'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
      });
      const res = await request(app)
        .post(`/api/dispatch/batch/${batch.rows[0].id}/release-to-lobby`)
        .set('Authorization', `Bearer ${token}`);
      jest.useRealTimers();

      expect(res.status).toBe(200);
      expect(res.body.releasedCount).toBe(1);
      const row = await pool.query('SELECT is_deferred FROM visits WHERE id = $1', [assignedId]);
      expect(row.rows[0].is_deferred).toBe(deferred);
    });
  });
});

// ── POST /api/dispatch/visits/create-manual ──────────────────────────────────
describe('POST /api/dispatch/visits/create-manual', () => {
  it('creates a visit and a batch, returns visitId + batchId', async () => {
    const { token } = await seedDispatcherWithToken();

    const res = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'MANUAL-1',
        address: '500 MANUAL RD',
        city: 'Houston',
        state: 'TX',
        zip: '77005',
        workType: 'AC',
        systemCount: 1,
      });

    expect(res.status).toBe(200);
    expect(res.body.visitId).toBeDefined();
    expect(res.body.batchId).toBeDefined();

    const visit = await pool.query('SELECT * FROM visits WHERE id = $1', [res.body.visitId]);
    expect(visit.rows[0].status).toBe('pending_review');
    expect(visit.rows[0].batch_id).toBe(res.body.batchId);

    const batch = await pool.query('SELECT * FROM pdf_batches WHERE id = $1', [res.body.batchId]);
    expect(batch.rows[0].status).toBe('in_review');
    expect(batch.rows[0].total_calls).toBe(1);
  });

  it('returns comparisonRequired when near-match address exists', async () => {
    const { token } = await seedDispatcherWithToken();
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES (gen_random_uuid()::text, '500 MANUAL ROAD', '77005')`
    );

    const res = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        address: '500 MANUAL RD',
        city: 'Houston',
        state: 'TX',
        zip: '77005',
        workType: 'AC',
      });

    expect(res.status).toBe(200);
    expect(res.body.comparisonRequired).toBe(true);
    expect(res.body.existingAddress.street).toBe('500 MANUAL ROAD');
  });

  it('persists thermostat and accessories as visit_items', async () => {
    const { token } = await seedDispatcherWithToken();
    const thermostat = uniqueCatalogName('Manual thermostat');
    const accessory = uniqueCatalogName('Manual accessory');
    await insertCatalogItem(thermostat, 'thermostat', 90);
    await insertCatalogItem(accessory, 'accessory', 60);

    const res = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'MANUAL-2',
        address: '600 ITEMS RD',
        city: 'Houston',
        state: 'TX',
        zip: '77006',
        workType: 'AC',
        systems: [{ indoorModel: 'IN-1', outdoorModel: 'OUT-1' }, { indoorModel: 'IN-2', outdoorModel: 'OUT-2' }],
        thermostat,
        thermostatQty: 3,
        accessories: accessory,
      });

    expect(res.status).toBe(200);
    const items = await pool.query(
      `SELECT category, item_name, quantity FROM visit_items WHERE visit_id = $1 ORDER BY category`,
      [res.body.visitId]
    );
    expect(items.rows).toHaveLength(2);
    expect(items.rows.find(r => r.category === 'thermostat')).toMatchObject({ item_name: thermostat, quantity: 3 });
    // 2 systems, but the accessory does not multiply → quantity 1 (D10-01)
    expect(items.rows.find(r => r.category === 'accessory')).toMatchObject({ item_name: accessory, quantity: 1 });
    const catalogItems = await pool.query(
      'SELECT item_name, category, default_price, tech_supplied FROM catalog_items WHERE item_name = ANY($1)',
      [[thermostat, accessory]]
    );
    expect(catalogItems.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ item_name: thermostat, category: 'thermostat', default_price: 90, tech_supplied: true }),
      expect.objectContaining({ item_name: accessory, category: 'accessory', default_price: 60, tech_supplied: true }),
    ]));
  });

  it('creates manual visits with one or multiple NULL-price thermostats while preserving accessory prices and non-thermostat price constraints', async () => {
    const { token } = await seedDispatcherWithToken();
    const thermostat = uniqueCatalogName('S1200');
    const accessoryA = uniqueCatalogName('Accessory-A');
    const accessoryB = uniqueCatalogName('Accessory-B');
    await insertCatalogItem(thermostat, 'thermostat', null);
    await insertCatalogItem(accessoryA, 'accessory', 10);
    await insertCatalogItem(accessoryB, 'accessory', 35);

    const singleRes = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'MANUAL-S1200-1',
        address: '610 S1200 RD',
        city: 'Houston',
        state: 'TX',
        zip: '77006',
        workType: 'AC',
        systems: [{ indoorModel: 'IN-1', outdoorModel: 'OUT-1' }],
        thermostat,
        thermostatQty: 1,
        accessories: accessoryA,
      });

    expect(singleRes.status).toBe(200);
    const singleItems = await pool.query(
      `SELECT category, item_name, quantity, price FROM visit_items WHERE visit_id = $1 ORDER BY category`,
      [singleRes.body.visitId]
    );
    expect(singleItems.rows).toEqual([
      { category: 'accessory', item_name: accessoryA, quantity: 1, price: 10 },
      { category: 'thermostat', item_name: thermostat, quantity: 1, price: null },
    ]);

    const multiRes = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderNumber: 'MANUAL-S1200-2',
        address: '612 S1200 RD',
        city: 'Houston',
        state: 'TX',
        zip: '77006',
        workType: 'AC',
        systems: [{ indoorModel: 'IN-1', outdoorModel: 'OUT-1' }, { indoorModel: 'IN-2', outdoorModel: 'OUT-2' }],
        thermostat,
        thermostatQty: 2,
        accessories: `${accessoryA}, ${accessoryB}`,
      });

    expect(multiRes.status).toBe(200);
    const multiItems = await pool.query(
      `SELECT category, item_name, quantity, price FROM visit_items WHERE visit_id = $1 ORDER BY category, item_name`,
      [multiRes.body.visitId]
    );
    expect(multiItems.rows).toEqual([
      // Not multiplying: once per call, whatever the system count (D10-01).
      { category: 'accessory', item_name: accessoryA, quantity: 1, price: 10 },
      { category: 'accessory', item_name: accessoryB, quantity: 1, price: 35 },
      { category: 'thermostat', item_name: thermostat, quantity: 2, price: null },
    ]);

    // Billable categories (accessory, fix) still reject NULL price at the DB constraint level
    await expect(
      pool.query(
        `INSERT INTO visit_items (visit_id, item_name, category, quantity, price, tech_supplied)
         VALUES ($1, $2, 'accessory', 1, NULL, true)`,
        [multiRes.body.visitId, accessoryA]
      )
    ).rejects.toThrow(/visit_item_price_required/);
  });

  it.each([
    ['unknown thermostat', 'thermostat', 'thermostat'],
    ['wrong-category thermostat', 'thermostat', 'accessory'],
    ['unknown accessory', 'accessory', 'accessory'],
    ['wrong-category accessory', 'accessory', 'thermostat'],
  ])('rejects %s without creating a visit or mutating the catalog', async (_label, field, catalogCategory) => {
    const { token } = await seedDispatcherWithToken();
    const itemName = uniqueCatalogName(_label);
    if (_label.startsWith('wrong-category')) {
      await insertCatalogItem(itemName, catalogCategory);
    }
    const visitsBefore = await pool.query('SELECT COUNT(*) FROM visits');

    const res = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({
        address: `700 ${itemName} RD`,
        city: 'Houston',
        state: 'TX',
        zip: '77007',
        workType: 'AC',
        systems: [{ indoorModel: 'IN-A', outdoorModel: 'OUT-A' }],
        ...(field === 'thermostat' ? { thermostat: itemName } : { accessories: itemName }),
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain(`${field} \"${itemName}\"`);
    const visitsAfter = await pool.query('SELECT COUNT(*) FROM visits');
    expect(visitsAfter.rows[0].count).toBe(visitsBefore.rows[0].count);
    if (_label.startsWith('unknown')) {
      expect((await pool.query('SELECT item_name FROM catalog_items WHERE item_name = $1', [itemName])).rows).toHaveLength(0);
    }
  });

  it('releases a valid manual Intake visit and exposes it through My Calls after assignment', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech, token: technicianToken } = await seedTechnicianWithToken({ name: uniqueCatalogName('Assigned tech') });
    const thermostat = uniqueCatalogName('Release thermostat');
    await insertCatalogItem(thermostat, 'thermostat');

    const create = await request(app)
      .post('/api/dispatch/visits/create-manual')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: '800 RELEASE RD', city: 'Houston', state: 'TX', zip: '77008', workType: 'AC', thermostat });
    expect(create.status).toBe(200);

    const release = await request(app)
      .post(`/api/dispatch/batch/${create.body.batchId}/release-to-lobby`)
      .set('Authorization', `Bearer ${token}`);
    expect(release.body).toMatchObject({ releasedCount: 1, visitIds: [create.body.visitId] });

    const assign = await request(app)
      .patch(`/api/dispatch/visits/${create.body.visitId}/reassign`)
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: tech.id });
    expect(assign.status).toBe(200);

    const mine = await request(app)
      .get('/api/visits/mine')
      .set('Authorization', `Bearer ${technicianToken}`);
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: create.body.visitId, status: 'assigned' })]));
  });
});

// ── Interrupted review: resume or discard (Day 3) ───────────────────────────
describe('unreleased batches: resume or discard (Day 3)', () => {
  async function parsePdf(token) {
    const res = await request(app).post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`).attach('pdf', Buffer.from('pdf'), 'upload.pdf');
    expect(statusAndBody(res)).toMatchObject({ status: 200 });
    return res.body.batchId;
  }
  const confirm = (token, batchId, index, address) => request(app)
    .post(`/api/dispatch/batch/${batchId}/call/${index}/confirm`).set('Authorization', `Bearer ${token}`)
    .send({ orderNumber: `ORD-${index}`, address, city: 'Houston', state: 'TX', zip: '77001', workType: 'AC', systemCount: 1 });
  const open = token => request(app).get('/api/dispatch/batches/open').set('Authorization', `Bearer ${token}`);

  it('lists a half-done PDF review where it stopped, and History does not list its calls (the Day 3 path)', async () => {
    const { token } = await seedDispatcherWithToken();
    const batchId = await parsePdf(token);
    const first = await confirm(token, batchId, 1, '10 FIRST ST');
    expect(first.status).toBe(200);

    const res = await open(token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([expect.objectContaining({
      batchId, origin: 'pdf', totalCalls: 2, nextIndex: 2, resumable: true,
      confirmedCalls: [expect.objectContaining({ visitId: first.body.visitId })],
    })]);

    const visit = await pool.query('SELECT status, address_id FROM visits WHERE id = $1', [first.body.visitId]);
    expect(visit.rows[0].status).toBe('pending_review');
    const history = await request(app).get('/api/dispatch/history').set('Authorization', `Bearer ${token}`);
    expect(history.body.map(v => v.id)).not.toContain(first.body.visitId);
    const byAddress = await request(app).get(`/api/dispatch/history/address/${visit.rows[0].address_id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(byAddress.body.map(v => v.id)).not.toContain(first.body.visitId);
  });

  it('offers only Discard for a PDF batch whose calls are no longer in memory (server restart)', async () => {
    const { token } = await seedDispatcherWithToken();
    await pool.query(`INSERT INTO pdf_batches (id, total_calls, skipped_count, status, created_at)
                      VALUES ('restarted-batch', 3, 0, 'in_review', $1)`, [new Date().toISOString()]);
    const res = await open(token);
    expect(res.body).toEqual([expect.objectContaining({ batchId: 'restarted-batch', origin: 'pdf', resumable: false })]);
  });

  it('lists a manual batch with its confirmed calls; it can always be resumed', async () => {
    const { token } = await seedDispatcherWithToken();
    const created = await request(app).post('/api/dispatch/visits/create-manual').set('Authorization', `Bearer ${token}`)
      .send({ orderNumber: 'MANUAL-1', address: '500 MANUAL RD', city: 'Houston', state: 'TX', zip: '77005', workType: 'AC', systemCount: 1 });
    expect(created.status).toBe(200);
    const res = await open(token);
    expect(res.body).toEqual([expect.objectContaining({
      batchId: created.body.batchId, origin: 'manual', resumable: true,
      confirmedCalls: [expect.objectContaining({ visitId: created.body.visitId })],
    })]);
  });

  it('Discard deletes the batch and its unreleased calls with their rows; released calls stay', async () => {
    const { token } = await seedDispatcherWithToken();
    const releasedBatch = await parsePdf(token);
    const kept = await confirm(token, releasedBatch, 1, '30 KEPT ST');
    await request(app).post(`/api/dispatch/batch/${releasedBatch}/call/2/skip`).set('Authorization', `Bearer ${token}`);
    const release = await request(app).post(`/api/dispatch/batch/${releasedBatch}/release-to-lobby`).set('Authorization', `Bearer ${token}`);
    expect(statusAndBody(release)).toMatchObject({ status: 200 });

    const stuck = await parsePdf(token);
    const a = await confirm(token, stuck, 1, '40 STUCK ST');
    const b = await confirm(token, stuck, 2, '50 STUCK ST');
    const ids = [a.body.visitId, b.body.visitId];
    expect((await pool.query('SELECT 1 FROM visit_systems WHERE visit_id = ANY($1)', [ids])).rowCount).toBe(2);

    const res = await request(app).delete(`/api/dispatch/batch/${stuck}`).set('Authorization', `Bearer ${token}`);
    expect(statusAndBody(res)).toMatchObject({ status: 200, body: { batchId: stuck, deletedCalls: 2 } });
    for (const table of ['visits', 'visit_items', 'visit_systems']) {
      const column = table === 'visits' ? 'id' : 'visit_id';
      expect((await pool.query(`SELECT 1 FROM ${table} WHERE ${column} = ANY($1)`, [ids])).rowCount).toBe(0);
    }
    expect((await pool.query('SELECT 1 FROM pdf_batches WHERE id = $1', [stuck])).rowCount).toBe(0);
    expect((await pool.query('SELECT status FROM visits WHERE id = $1', [kept.body.visitId])).rows[0].status).toBe('in_lobby');
    expect((await open(token)).body).toEqual([]);
    // A released batch cannot be discarded.
    expect((await request(app).delete(`/api/dispatch/batch/${releasedBatch}`).set('Authorization', `Bearer ${token}`)).status).toBe(404);
  });
});

// ── Original PDF kept while unreleased; single-call delete is final (2026-11-29)
describe('intake follow-ups (2026-11-29)', () => {
  const pdfBytes = Buffer.from('%PDF-1.4 route sheet');
  async function parsePdf(token) {
    const res = await request(app).post('/api/dispatch/parse-pdf')
      .set('Authorization', `Bearer ${token}`).attach('pdf', pdfBytes, 'route.pdf');
    expect(statusAndBody(res)).toMatchObject({ status: 200 });
    return res.body.batchId;
  }
  const getPdf = (token, batchId) => request(app).get(`/api/dispatch/batch/${batchId}/pdf`)
    .set('Authorization', `Bearer ${token}`).buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

  it('keeps the original PDF while the batch is unreleased and deletes it on release', async () => {
    const { token } = await seedDispatcherWithToken();
    const batchId = await parsePdf(token);
    const open = await request(app).get('/api/dispatch/batches/open').set('Authorization', `Bearer ${token}`);
    expect(open.body).toEqual([expect.objectContaining({ batchId, pdfAvailable: true })]);
    const pdf = await getPdf(token, batchId);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdf.body.equals(pdfBytes)).toBe(true);

    for (const index of [1, 2]) {
      await request(app).post(`/api/dispatch/batch/${batchId}/call/${index}/skip`).set('Authorization', `Bearer ${token}`);
    }
    const release = await request(app).post(`/api/dispatch/batch/${batchId}/release-to-lobby`).set('Authorization', `Bearer ${token}`);
    expect(statusAndBody(release)).toMatchObject({ status: 200 });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect((await getPdf(token, batchId)).status).toBe(404);
  });

  it('deletes the original PDF on Discard', async () => {
    const { token } = await seedDispatcherWithToken();
    const batchId = await parsePdf(token);
    expect((await request(app).delete(`/api/dispatch/batch/${batchId}`).set('Authorization', `Bearer ${token}`)).status).toBe(200);
    await new Promise(resolve => setTimeout(resolve, 50));
    const file = require('path').join(process.env.INTAKE_STORAGE_DIR, `${batchId}.pdf`);
    expect(require('fs').existsSync(file)).toBe(false);
  });

  it('deletes a single unreleased manual call with its rows; it never reaches History; Release still counts right', async () => {
    const { token } = await seedDispatcherWithToken();
    const send = (body, batchId) => request(app).post('/api/dispatch/visits/create-manual').set('Authorization', `Bearer ${token}`)
      .send({ city: 'Houston', state: 'TX', zip: '77005', workType: 'AC', systemCount: 1, ...body, ...(batchId ? { batchId } : {}) });
    const first = await send({ orderNumber: 'M-1', address: '600 KEEP RD' });
    const second = await send({ orderNumber: 'M-2', address: '700 DROP RD' }, first.body.batchId);
    const { batchId } = first.body;
    const dropped = second.body.visitId;

    const del = await request(app).delete(`/api/dispatch/batch/${batchId}/visits/${dropped}`).set('Authorization', `Bearer ${token}`);
    expect(statusAndBody(del)).toMatchObject({ status: 200, body: { visitId: dropped } });
    expect((await pool.query('SELECT 1 FROM visits WHERE id = $1', [dropped])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM visit_systems WHERE visit_id = $1', [dropped])).rowCount).toBe(0);
    const history = await request(app).get('/api/dispatch/history').set('Authorization', `Bearer ${token}`);
    expect(history.body.map(v => v.id)).not.toContain(dropped);

    const release = await request(app).post(`/api/dispatch/batch/${batchId}/release-to-lobby`).set('Authorization', `Bearer ${token}`);
    expect(statusAndBody(release)).toMatchObject({ status: 200, body: { releasedCount: 1, visitIds: [first.body.visitId] } });
  });
});

describe('confirmed values update an existing address (D4-01)', () => {
  async function seedStale() {
    const r = await pool.query(
      `INSERT INTO addresses (id, street, city, state, zip, subdivision, builder)
       VALUES (gen_random_uuid()::text, '5518 DOVISH BROOK LN', 'OLD CITY', 'TX', '77000', 'STILL CREEK...', 'OLD BUILDER')
       RETURNING id`
    );
    return r.rows[0].id;
  }
  const addressRow = id => pool.query('SELECT city, state, zip, subdivision, builder FROM addresses WHERE id = $1', [id]).then(r => r.rows[0]);

  it('PDF Confirm writes the reviewed subdivision, builder, city, state and ZIP', async () => {
    const { token } = await seedDispatcherWithToken();
    const addressId = await seedStale();
    const parsed = await request(app).post('/api/dispatch/parse-pdf').set('Authorization', `Bearer ${token}`)
      .attach('pdf', Buffer.from('pdf'), 'upload.pdf');
    const res = await request(app).post(`/api/dispatch/batch/${parsed.body.batchId}/call/1/confirm`).set('Authorization', `Bearer ${token}`)
      .send({ address: '5518 Dovish Brook Ln', city: 'Katy', state: 'TX', zip: '77493',
        subdivision: 'STILL CREEK RANCH', builder: 'PERRY HOMES', workType: 'AC', systemCount: 1 });
    expect(statusAndBody(res)).toMatchObject({ status: 200, body: { created: true } });
    const visit = await pool.query('SELECT address_id FROM visits WHERE id = $1', [res.body.visitId]);
    expect(visit.rows[0].address_id).toBe(addressId);
    expect(await addressRow(addressId)).toEqual({ city: 'Katy', state: 'TX', zip: '77493', subdivision: 'STILL CREEK RANCH', builder: 'PERRY HOMES' });
  });

  it('manual Intake writes the typed values; blank fields never clear stored ones', async () => {
    const { token } = await seedDispatcherWithToken();
    const addressId = await seedStale();
    const res = await request(app).post('/api/dispatch/visits/create-manual').set('Authorization', `Bearer ${token}`)
      .send({ address: '5518 DOVISH BROOK LN', city: '', zip: '  ', subdivision: 'STILL CREEK RANCH', workType: 'AC', systemCount: 1 });
    expect(statusAndBody(res)).toMatchObject({ status: 200 });
    expect(await addressRow(addressId)).toEqual({ city: 'OLD CITY', state: 'TX', zip: '77000', subdivision: 'STILL CREEK RANCH', builder: 'OLD BUILDER' });
  });
});
