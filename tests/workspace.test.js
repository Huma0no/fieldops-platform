const request = require('supertest');
const app = require('../src/index');
const { pool, truncateTables } = require('./helpers/db');
const {
  seedTechnicianWithToken,
  seedAssignedVisit,
} = require('./helpers/seeds');

beforeEach(truncateTables);
afterAll(() => pool.end());

// ── PATCH /api/visits/:id/services ───────────────────────────────────────────
describe('PATCH /api/visits/:id/services', () => {
  beforeEach(async () => {
    await pool.query(`
      INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
      VALUES
        ('AC',       150, false, false),
        ('Heat',     100, false, false),
        ('AC & Heat', 175, true,  false),
        ('Cancel',     0, false, false),
        ('Prestart',  20, false, false),
        ('Drive Run', 10, false, false),
        ('Finish',     0, false, false)
      ON CONFLICT (service_name) DO NOTHING
    `);
  });

  it('sets service and returns totalPrice from catalog', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'AC' });
    expect(res.status).toBe(200);
    expect(res.body.serviceName).toBe('AC');
    expect(res.body.isFinish).toBe(false);
    expect(res.body.isTemporarily).toBe(false);
    expect(res.body.totalPrice).toBe(150);
  });

  it('sets Prestart service end-to-end (regression: was rejected due to serviceName/catalog naming mismatch)', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'Prestart' });
    expect(res.status).toBe(200);
    expect(res.body.serviceName).toBe('Prestart');
    expect(res.body.totalPrice).toBe(20);
    const rows = await pool.query('SELECT * FROM visit_services WHERE visit_id = $1', [visitId]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].service_name).toBe('Prestart');
  });

  it.each([
    ['AC', 150],
    ['Heat', 100],
    ['AC & Heat', 175],
  ])('preserves the normal price for %s without Finish', async (serviceName, expectedPrice) => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName });

    expect(res.status).toBe(200);
    expect(res.body.totalPrice).toBe(expectedPrice);
    const service = await pool.query('SELECT price FROM visit_services WHERE visit_id = $1', [visitId]);
    expect(service.rows[0].price).toBe(expectedPrice);
  });

  it.each(['AC', 'Heat', 'AC & Heat'])('resolves Finish + %s to a persisted $20 service price', async (serviceName) => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName, isFinish: true });

    expect(res.status).toBe(200);
    expect(res.body.totalPrice).toBe(20);
    const service = await pool.query('SELECT price FROM visit_services WHERE visit_id = $1', [visitId]);
    expect(service.rows[0].price).toBe(20);
  });

  it('persists Finish-only as a zero-priced finish selection', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'Finish' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ serviceName: 'Finish', isFinish: true, totalPrice: 0 }));
    const service = await pool.query(
      'SELECT service_name, is_finish, price FROM visit_services WHERE visit_id = $1',
      [visitId]
    );
    expect(service.rows).toEqual([{ service_name: 'Finish', is_finish: true, price: 0 }]);
  });

  it('applies the existing Weight-In-Data Finish price for Finish-only', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(
      `INSERT INTO catalog_items
         (item_name, category, default_price, tech_supplied, finish_addon_price)
       VALUES ('Weight-In-Data', 'accessory', 10, false, 10)
       ON CONFLICT (item_name) DO UPDATE
       SET default_price = EXCLUDED.default_price,
           finish_addon_price = EXCLUDED.finish_addon_price`
    );

    await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'Finish' });
    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'Weight-In-Data' });

    expect(res.status).toBe(200);
    expect(res.body.totalPrice).toBe(20);
    const item = await pool.query('SELECT price FROM visit_items WHERE visit_id = $1 AND item_name = $2', [visitId, 'Weight-In-Data']);
    expect(item.rows[0].price).toBe(20);
  });

  it('persists Weight-In-Data at $20 when Finish is already active', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(
      `INSERT INTO catalog_items
         (item_name, category, default_price, tech_supplied, finish_addon_price)
       VALUES ('Weight-In-Data', 'accessory', 10, false, 10)
       ON CONFLICT (item_name) DO UPDATE
       SET default_price = EXCLUDED.default_price,
           finish_addon_price = EXCLUDED.finish_addon_price`
    );

    await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'AC', isFinish: true });
    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'Weight-In-Data' });

    expect(res.status).toBe(200);
    expect(res.body.totalPrice).toBe(40);
    const service = await pool.query('SELECT price FROM visit_services WHERE visit_id = $1', [visitId]);
    expect(service.rows[0].price).toBe(20);
    const item = await pool.query('SELECT price FROM visit_items WHERE visit_id = $1 AND item_name = $2', [visitId, 'Weight-In-Data']);
    expect(item.rows[0].price).toBe(20);
  });

  it('updates Weight-In-Data when Finish changes without changing unrelated accessories', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(
      `INSERT INTO catalog_items
         (item_name, category, default_price, tech_supplied, finish_addon_price)
       VALUES
         ('Weight-In-Data', 'accessory', 10, false, 10),
         ('WS-UNCHANGED', 'accessory', 7, false, null)
       ON CONFLICT (item_name) DO UPDATE
       SET default_price = EXCLUDED.default_price,
           finish_addon_price = EXCLUDED.finish_addon_price`
    );

    await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'AC' });
    await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'Weight-In-Data' });
    await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'WS-UNCHANGED' });

    let items = await pool.query(
      'SELECT item_name, price FROM visit_items WHERE visit_id = $1 ORDER BY item_name COLLATE "C"',
      [visitId]
    );
    expect(items.rows).toEqual([
      { item_name: 'WS-UNCHANGED', price: 7 },
      { item_name: 'Weight-In-Data', price: 10 },
    ]);

    let res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'AC', isFinish: true });
    expect(res.body.totalPrice).toBe(47);

    items = await pool.query(
      'SELECT item_name, price FROM visit_items WHERE visit_id = $1 ORDER BY item_name COLLATE "C"',
      [visitId]
    );
    expect(items.rows).toEqual([
      { item_name: 'WS-UNCHANGED', price: 7 },
      { item_name: 'Weight-In-Data', price: 20 },
    ]);

    res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'AC', isFinish: false });
    expect(res.body.totalPrice).toBe(167);

    items = await pool.query(
      'SELECT item_name, price FROM visit_items WHERE visit_id = $1 ORDER BY item_name COLLATE "C"',
      [visitId]
    );
    expect(items.rows).toEqual([
      { item_name: 'WS-UNCHANGED', price: 7 },
      { item_name: 'Weight-In-Data', price: 10 },
    ]);
  });

  it('does not invent a $20 Finish charge for Drive Run', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'Drive Run', isFinish: true });

    expect(res.status).toBe(200);
    expect(res.body.totalPrice).toBe(10);
    const service = await pool.query('SELECT price FROM visit_services WHERE visit_id = $1', [visitId]);
    expect(service.rows[0].price).toBe(10);
  });

  it('overwrites existing service — only one row in visit_services after second call', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'AC' });
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'Heat' });
    expect(res.status).toBe(200);
    expect(res.body.serviceName).toBe('Heat');
    const rows = await pool.query('SELECT * FROM visit_services WHERE visit_id = $1', [visitId]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].service_name).toBe('Heat');
  });

  it('rejects Cancel as an active-work mutation without modifying DB', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(`
      INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
      VALUES ('WS-ITEM-X', 'accessory', 10, false)
      ON CONFLICT (item_name) DO NOTHING
    `);
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'WS-ITEM-X', 'accessory', 1, 10, false)`,
      [visitId]
    );
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'Cancel' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Cancel is finalized by Generate Report');
    const items = await pool.query('SELECT * FROM visit_items WHERE visit_id = $1', [visitId]);
    expect(items.rows).toHaveLength(1); // unchanged
  });

  it('does not clear persisted work before Cancel is finalized by Generate Report', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'AC' });
    await pool.query(`
      INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
      VALUES ('WS-ITEM-X', 'accessory', 10, false)
      ON CONFLICT (item_name) DO NOTHING
    `);
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'WS-ITEM-X', 'accessory', 1, 10, false)`,
      [visitId]
    );
    await pool.query('UPDATE visits SET total_price = 160 WHERE id = $1', [visitId]);
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'Cancel' });
    expect(res.status).toBe(400);
    const items = await pool.query('SELECT * FROM visit_items WHERE visit_id = $1', [visitId]);
    expect(items.rows).toHaveLength(1);
    const visit = await pool.query('SELECT total_price FROM visits WHERE id = $1', [visitId]);
    expect(visit.rows[0].total_price).toBe(160);
    const services = await pool.query('SELECT service_name, price FROM visit_services WHERE visit_id = $1', [visitId]);
    expect(services.rows).toEqual([expect.objectContaining({ service_name: 'AC', price: 150 })]);
  });

  it('returns 400 for unrecognised serviceName', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceName: 'BOGUS' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid service name');
  });

  it('returns 403 when token belongs to a different technician', async () => {
    const { visitId } = await seedAssignedVisit();
    const { token: otherToken } = await seedTechnicianWithToken({ name: 'Other-Tech' });
    const res = await request(app)
      .patch(`/api/visits/${visitId}/services`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ serviceName: 'AC' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('This visit is not assigned to you');
  });
});

// ── POST /api/visits/:id/items ────────────────────────────────────────────────
describe('POST /api/visits/:id/items', () => {
  beforeEach(async () => {
    // Clean test catalog_item_relations to avoid accumulation across runs
    await pool.query(`
      DELETE FROM catalog_item_relations
      WHERE item_name LIKE 'TEST-%' OR related_item_name LIKE 'TEST-%'
    `);
    await pool.query(`
      INSERT INTO catalog_items
        (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price)
      VALUES
        ('TEST-PARENT',    'accessory', 50, false, false, false),
        ('TEST-COMPANION', 'accessory', 20, false, false, false),
        ('TEST-EXCL-A',    'accessory', 30, false, false, false),
        ('TEST-EXCL-B',    'accessory', 30, false, false, false),
        ('TEST-EXCL-COMP', 'accessory', 10, false, false, false),
        ('TEST-CUSTOM',    'fix',        0, false, false, true),
        ('Other',          'accessory', null, true,  false, true),
        ('Other Fix',      'fix',       null, false, false, true)
      ON CONFLICT (item_name) DO NOTHING
    `);
    await pool.query(`UPDATE catalog_items SET tech_supplied = true WHERE item_name = 'Other'`);
    await pool.query(`
      INSERT INTO catalog_item_relations (id, item_name, relation_type, related_item_name, exclusion_group_id)
      VALUES
        (gen_random_uuid()::text, 'TEST-PARENT', 'companion',       'TEST-COMPANION', null),
        (gen_random_uuid()::text, 'TEST-EXCL-A', 'exclusion_group', 'TEST-EXCL-B',    'TEST-EXG'),
        (gen_random_uuid()::text, 'TEST-EXCL-B', 'exclusion_group', 'TEST-EXCL-A',    'TEST-EXG'),
        (gen_random_uuid()::text, 'TEST-EXCL-B', 'companion',       'TEST-EXCL-COMP', null)
    `);
    await pool.query(`
      INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
      VALUES ('AC', 150, false, false)
      ON CONFLICT (service_name) DO NOTHING
    `);
  });

  it('inserts item and auto-adds companion', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'TEST-PARENT' });
    expect(res.status).toBe(200);
    expect(res.body.addedItems).toContain('TEST-PARENT');
    expect(res.body.addedItems).toContain('TEST-COMPANION');
    expect(res.body.removedItems).toHaveLength(0);
    const rows = await pool.query(
      `SELECT item_name FROM visit_items WHERE visit_id = $1 ORDER BY item_name`,
      [visitId]
    );
    expect(rows.rows.map(r => r.item_name)).toEqual(['TEST-COMPANION', 'TEST-PARENT']);
  });

  it('returns the existing item identity instead of creating a duplicate selection', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const first = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'TEST-PARENT' });
    const repeated = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'TEST-PARENT' });

    expect(first.status).toBe(200);
    expect(repeated.status).toBe(200);
    expect(repeated.body).toMatchObject({
      id: first.body.id,
      alreadySelected: true,
      item: { id: first.body.id, itemName: 'TEST-PARENT', category: 'accessory' },
    });
    const rows = await pool.query(
      `SELECT id FROM visit_items WHERE visit_id = $1 AND item_name = 'TEST-PARENT'`,
      [visitId]
    );
    expect(rows.rows).toHaveLength(1);
  });

  it('removes conflicting exclusion-group item (and its companion) when adding', async () => {
    const { visitId, token } = await seedAssignedVisit();
    // Pre-seed TEST-EXCL-A in the visit (simulate it was previously added)
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'TEST-EXCL-A', 'accessory', 1, 30, false)`,
      [visitId]
    );
    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'TEST-EXCL-B' });
    expect(res.status).toBe(200);
    expect(res.body.addedItems).toContain('TEST-EXCL-B');
    expect(res.body.addedItems).toContain('TEST-EXCL-COMP');
    expect(res.body.removedItems).toContain('TEST-EXCL-A');
    const rows = await pool.query(
      `SELECT item_name FROM visit_items WHERE visit_id = $1 ORDER BY item_name`,
      [visitId]
    );
    const names = rows.rows.map(r => r.item_name);
    expect(names).toContain('TEST-EXCL-B');
    expect(names).toContain('TEST-EXCL-COMP');
    expect(names).not.toContain('TEST-EXCL-A');
  });

  it('returns 400 for item not in catalog', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'NO-SUCH-ITEM' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Item not found in catalog');
  });

  it('returns 400 when custom_price item sent without price', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'fix', itemName: 'TEST-CUSTOM' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('price is required for this item');
  });

  it('requires and persists descriptions for Other and Other Fix using catalog-derived tech_supplied', async () => {
    const { visitId, token } = await seedAssignedVisit();

    const missingDescription = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'Other', price: 25 });
    expect(missingDescription.status).toBe(400);
    expect(missingDescription.body.error).toBe('description is required for this item');

    for (const itemName of ['Other', 'Other Fix']) {
      const res = await request(app)
        .post(`/api/visits/${visitId}/items`)
        .set('Authorization', `Bearer ${token}`)
        .send({ category: itemName === 'Other' ? 'accessory' : 'fix', itemName, price: 25, description: '   ' });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('description is required for this item');
    }

    const otherRes = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'Other', price: 25, description: 'Thermostat adapter', techSupplied: false });
    expect(otherRes.status).toBe(200);
    expect(otherRes.body.totalPrice).toBe(25);

    const otherFixRes = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'fix', itemName: 'Other Fix', price: 40, description: 'Repaired drain pan', techSupplied: true });
    expect(otherFixRes.status).toBe(200);
    expect(otherFixRes.body.totalPrice).toBe(65);

    const rows = await pool.query(
      `SELECT item_name, description, price, tech_supplied FROM visit_items
       WHERE visit_id = $1 ORDER BY item_name`,
      [visitId]
    );
    expect(rows.rows).toEqual([
      { item_name: 'Other', description: 'Thermostat adapter', price: 25, tech_supplied: true },
      { item_name: 'Other Fix', description: 'Repaired drain pan', price: 40, tech_supplied: false },
    ]);

    const visitRes = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(visitRes.status).toBe(200);
    expect(visitRes.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemName: 'Other', description: 'Thermostat adapter', techSupplied: true }),
      expect.objectContaining({ itemName: 'Other Fix', description: 'Repaired drain pan', techSupplied: false }),
    ]));
  });

  it('persists NULL price when adding a thermostat without default_price in Workspace', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price)
       VALUES ('S1200', 'thermostat', NULL, true, false, false)
       ON CONFLICT (item_name) DO UPDATE SET default_price = NULL`
    );

    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'thermostat', itemName: 'S1200', quantity: 2 });
    expect(res.status).toBe(200);
    expect(res.body.totalPrice).toBe(0);

    const rows = await pool.query(
      'SELECT item_name, category, quantity, price, tech_supplied FROM visit_items WHERE visit_id = $1',
      [visitId]
    );
    expect(rows.rows).toEqual([
      { item_name: 'S1200', category: 'thermostat', quantity: 2, price: null, tech_supplied: true },
    ]);
  });

  it('returns 403 when token belongs to a different technician', async () => {
    const { visitId } = await seedAssignedVisit();
    const { token: otherToken } = await seedTechnicianWithToken({ name: 'Other-Tech' });
    const res = await request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ category: 'accessory', itemName: 'TEST-PARENT' });
    expect(res.status).toBe(403);
  });
});

// ── DELETE /api/visits/:id/items/:itemId ──────────────────────────────────────
describe('DELETE /api/visits/:id/items/:itemId', () => {
  beforeEach(async () => {
    await pool.query(`
      DELETE FROM catalog_item_relations
      WHERE item_name LIKE 'TEST-%' OR related_item_name LIKE 'TEST-%'
    `);
    await pool.query(`
      INSERT INTO catalog_items
        (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price)
      VALUES
        ('TEST-PARENT',    'accessory', 50, false, false, false),
        ('TEST-COMPANION', 'accessory', 20, false, false, false)
      ON CONFLICT (item_name) DO NOTHING
    `);
    await pool.query(`
      INSERT INTO catalog_item_relations (id, item_name, relation_type, related_item_name, exclusion_group_id)
      VALUES (gen_random_uuid()::text, 'TEST-PARENT', 'companion', 'TEST-COMPANION', null)
    `);
    await pool.query(`
      INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
      VALUES ('AC', 150, false, false)
      ON CONFLICT (service_name) DO NOTHING
    `);
  });

  it('deletes item and cascades removal of its companions', async () => {
    const { visitId, token } = await seedAssignedVisit();
    // Seed parent + companion directly in visit_items
    const parentRes = await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'TEST-PARENT', 'accessory', 1, 50, false) RETURNING id`,
      [visitId]
    );
    const parentId = parentRes.rows[0].id;
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'TEST-COMPANION', 'accessory', 1, 20, false)`,
      [visitId]
    );
    const res = await request(app)
      .delete(`/api/visits/${visitId}/items/${parentId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.removedItems).toContain('TEST-PARENT');
    expect(res.body.removedItems).toContain('TEST-COMPANION');
    const rows = await pool.query(`SELECT * FROM visit_items WHERE visit_id = $1`, [visitId]);
    expect(rows.rows).toHaveLength(0);
  });

  it('returns 404 for unknown itemId', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .delete(`/api/visits/${visitId}/items/no-such-id`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Item not found');
  });

  it('recalculates totalPrice after deletion', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'AC', false, false, 150)`,
      [visitId]
    );
    const itemRes = await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'TEST-PARENT', 'accessory', 1, 50, false) RETURNING id`,
      [visitId]
    );
    const itemId = itemRes.rows[0].id;
    const res = await request(app)
      .delete(`/api/visits/${visitId}/items/${itemId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.totalPrice).toBe(150); // AC service remains
  });

  it('keeps totals correct through repeated accessory add and remove cycles', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const add = () => request(app)
      .post(`/api/visits/${visitId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'accessory', itemName: 'TEST-PARENT' });

    const firstAdd = await add();
    expect(firstAdd.status).toBe(200);
    expect(firstAdd.body.totalPrice).toBe(70);

    const firstDelete = await request(app)
      .delete(`/api/visits/${visitId}/items/${firstAdd.body.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(firstDelete.status).toBe(200);
    expect(firstDelete.body.totalPrice).toBe(0);

    const secondAdd = await add();
    expect(secondAdd.status).toBe(200);
    expect(secondAdd.body.totalPrice).toBe(70);
    const visit = await pool.query('SELECT total_price FROM visits WHERE id = $1', [visitId]);
    expect(visit.rows[0].total_price).toBe(70);
  });
});

// ── PATCH /api/visits/:id/systems/:systemNumber ───────────────────────────────
describe('PATCH /api/visits/:id/systems/:systemNumber', () => {
  it('updates indoorModel and returns merged system state', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/systems/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ indoorModel: 'AH1234' });
    expect(res.status).toBe(200);
    expect(res.body.systemNumber).toBe(1);
    expect(res.body.indoorModel).toBe('AH1234');
    const row = await pool.query(
      `SELECT indoor_model FROM visit_systems WHERE visit_id = $1 AND system_number = 1`,
      [visitId]
    );
    expect(row.rows[0].indoor_model).toBe('AH1234');
  });

  it('pulls refrigerant from catalog_equipment when outdoorModel is provided', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(`
      INSERT INTO catalog_equipment (model, unit_type, brand, refrigerant)
      VALUES ('TEST-CONDENSER', 'outdoor', 'TEST', 'R-410A')
      ON CONFLICT (model) DO NOTHING
    `);
    const res = await request(app)
      .patch(`/api/visits/${visitId}/systems/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ outdoorModel: 'TEST-CONDENSER' });
    expect(res.status).toBe(200);
    expect(res.body.outdoorModel).toBe('TEST-CONDENSER');
    expect(res.body.refrigerant).toBe('R-410A');
  });

  it('returns 404 for systemNumber that does not exist on this visit', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/systems/99`)
      .set('Authorization', `Bearer ${token}`)
      .send({ indoorModel: 'X' });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('System not found');
  });
});

// ── PATCH /api/visits/:id/notes ───────────────────────────────────────────────
describe('PATCH /api/visits/:id/notes', () => {
  it('updates notes and returns id + notes', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .patch(`/api/visits/${visitId}/notes`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'Check both systems carefully.' });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(visitId);
    expect(res.body.notes).toBe('Check both systems carefully.');
    const row = await pool.query(`SELECT notes FROM visits WHERE id = $1`, [visitId]);
    expect(row.rows[0].notes).toBe('Check both systems carefully.');
  });

  it('rejects a write on a finished visit and leaves it unchanged (Day 3)', async () => {
    const { visitId, token } = await seedAssignedVisit();
    await pool.query(`UPDATE visits SET status = 'completed', notes = 'Final', completed_at = $1 WHERE id = $2`,
      [new Date().toISOString(), visitId]);
    const res = await request(app)
      .patch(`/api/visits/${visitId}/notes`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'From a stale card' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Visit cannot be modified — current status: completed');
    expect((await pool.query('SELECT notes, status FROM visits WHERE id = $1', [visitId])).rows[0])
      .toEqual({ notes: 'Final', status: 'completed' });
  });

  it('returns 403 when token belongs to a different technician', async () => {
    const { visitId } = await seedAssignedVisit();
    const { token: otherToken } = await seedTechnicianWithToken({ name: 'Other-Tech' });
    const res = await request(app)
      .patch(`/api/visits/${visitId}/notes`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ notes: 'Unauthorized' });
    expect(res.status).toBe(403);
  });
});

// ── PUT /api/visits/:id/weigh-in/:systemNumber ────────────────────────────────
describe('PUT /api/visits/:id/weigh-in/:systemNumber', () => {
  beforeEach(async () => {
    await pool.query(`
      INSERT INTO catalog_manufacturers (name, oz_per_ft, default_length_ft)
      VALUES ('TESTMFR', 0.5, 25)
      ON CONFLICT (name) DO NOTHING
    `);
    await pool.query(`
      INSERT INTO catalog_equipment (model, unit_type, brand)
      VALUES ('TEST-COND-WI', 'outdoor', 'TESTMFR')
      ON CONFLICT (model) DO NOTHING
    `);
    await pool.query(`
      INSERT INTO catalog_equipment_charges (model, manufacturer, length_ft, charge_oz)
      VALUES ('TEST-COND-WI', 'TESTMFR', 25, 80), ('TEST-COND-WI', 'TESTMFR', 15, 70)
      ON CONFLICT DO NOTHING
    `);
  });

  const body = {
    linesetLength: 35,
    manufacturer: 'TESTMFR',
    factoryLengthFt: 25,
    adjustedOz: 82,
    fanSpeedCfm: 1200,
    liquidLineTemp: 90,
    suctionLineTemp: 55,
    condenserSatTemp: 105,
  };

  async function seedWeighInVisit () {
    const seeded = await seedAssignedVisit();
    await pool.query(
      `UPDATE visit_systems SET outdoor_model = 'TEST-COND-WI' WHERE visit_id = $1 AND system_number = 1`,
      [seeded.visitId]
    );
    return seeded;
  }

  it('stores weigh-in against address_id and returns all calculated fields', async () => {
    const { visitId, addressId, token } = await seedWeighInVisit();
    const res = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body.addressId).toBe(addressId);
    expect(res.body.systemNumber).toBe(1);
    // approxAdjustOz = (35 - 25) * 0.5 oz/ft (from the manufacturer) = 5.0
    expect(res.body.approxAdjustOz).toBeCloseTo(5.0);
    expect(res.body.ozPerFt).toBe(0.5);
    // OEM subcooling goal defaults to 10°F when omitted
    expect(res.body.oemSubcoolingGoal).toBe(10);
    // subcooling = condenser sat − liquid = 105 − 90 = 15; deviation = 15 − 10
    expect(res.body.subcoolingValue).toBeCloseTo(15);
    expect(res.body.subcoolingDeviation).toBeCloseTo(5);
    // The catalog charge for TESTMFR at 25 ft
    expect(res.body).toMatchObject({ factoryChargeOz: 80, factoryChargeSource: 'catalog', factoryLineConfig: null });
    const row = await pool.query(
      `SELECT * FROM weigh_in_data WHERE address_id = $1 AND system_number = 1`,
      [addressId]
    );
    expect(row.rows).toHaveLength(1);
  });

  it('upserts on second call — only one row per (address_id, system_number)', async () => {
    const { visitId, addressId, token } = await seedWeighInVisit();
    await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
    const secondBody = { ...body, liquidLineTemp: 93, oemSubcoolingGoal: 14 };
    const res = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send(secondBody);
    expect(res.status).toBe(200);
    expect(res.body.oemSubcoolingGoal).toBe(14);
    expect(res.body.subcoolingDeviation).toBeCloseTo(-2); // (105 − 93) − 14
    const rows = await pool.query(
      `SELECT * FROM weigh_in_data WHERE address_id = $1 AND system_number = 1`,
      [addressId]
    );
    expect(rows.rows).toHaveLength(1);
  });

  it('preserves hydrated weigh-in fields when one value is changed and the complete record is saved', async () => {
    const { visitId, addressId, token } = await seedWeighInVisit();
    await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

    const detail = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);
    const saved = detail.body.weighInData[0];
    expect(saved).toMatchObject({ manufacturer: 'TESTMFR', factoryLengthFt: 25, ozPerFt: 0.5, factoryChargeSource: 'catalog' });
    const update = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        linesetLength: saved.linesetLength,
        manufacturer: saved.manufacturer,
        factoryLengthFt: saved.factoryLengthFt,
        adjustedOz: saved.adjustedOz,
        fanSpeedCfm: 1300,
        liquidLineTemp: saved.liquidLineTemp,
        suctionLineTemp: saved.suctionLineTemp,
        condenserSatTemp: saved.condenserSatTemp,
        oemSubcoolingGoal: saved.oemSubcoolingGoal,
      });

    expect(update.status).toBe(200);
    const row = await pool.query(
      `SELECT lineset_length, adjusted_oz, fan_speed_cfm, liquid_line_temp,
              suction_line_temp, condenser_sat_temp, subcooling_value
       FROM weigh_in_data WHERE address_id = $1 AND system_number = 1`,
      [addressId]
    );
    expect(row.rows[0]).toMatchObject({
      lineset_length: 35,
      adjusted_oz: 82,
      fan_speed_cfm: 1300,
      liquid_line_temp: 90,
      suction_line_temp: 55,
      condenser_sat_temp: 105,
      subcooling_value: 15,
    });
  });

  it('persists an editable OEM subcooling goal and calculates deviation from it', async () => {
    const { visitId, addressId, token } = await seedWeighInVisit();

    const res = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...body, oemSubcoolingGoal: 12 });

    expect(res.status).toBe(200);
    expect(res.body.oemSubcoolingGoal).toBe(12);
    expect(res.body.subcoolingDeviation).toBeCloseTo(3);

    const row = await pool.query(
      `SELECT oem_subcooling_goal, subcooling_deviation
       FROM weigh_in_data WHERE address_id = $1 AND system_number = 1`,
      [addressId]
    );
    expect(row.rows[0]).toEqual({ oem_subcooling_goal: 12, subcooling_deviation: 3 });
  });

  it('rejects a non-finite OEM subcooling goal', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...body, oemSubcoolingGoal: 'not-a-number' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('OEM subcooling goal must be a finite number');
  });

  it('uses the catalog charge for the chosen length; a typed charge is "edited"', async () => {
    const { visitId, token } = await seedWeighInVisit();
    const at15 = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...body, factoryLengthFt: 15 });
    expect(at15.status).toBe(200);
    expect(at15.body).toMatchObject({ factoryChargeOz: 70, factoryChargeSource: 'catalog' });

    const typed = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...body, factoryChargeOz: 77 });
    expect(typed.body).toMatchObject({ factoryChargeOz: 77, factoryChargeSource: 'edited' });
  });

  it('leaves the charge and approx adjust empty when the catalog has no value', async () => {
    const { visitId, token } = await seedWeighInVisit();
    const res = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...body, manufacturer: 'Unknown Brand', factoryLengthFt: 30 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ factoryChargeOz: null, factoryChargeSource: null, approxAdjustOz: null, ozPerFt: null });
  });
});

// ── POST /api/visits/:id/photos ───────────────────────────────────────────────
describe('POST /api/visits/:id/photos', () => {
  it('stores the photo and returns photoId, slug, and its storage key', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/photos`)
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'weigh_in_scale')
      .field('tag', 'SCALE_READING')
      .attach('photo', Buffer.from('fake-image-bytes'), 'scale.jpg');
    expect(res.status).toBe(200);
    expect(res.body.photoId).toBeTruthy();
    expect(res.body.storedAt).toBe(`${visitId}/${res.body.photoId}.jpg`);
    const image = await request(app)
      .get(`/api/visits/${visitId}/photos/${res.body.photoId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toMatch(/image\/jpeg/);
    expect(Buffer.from(image.body).toString()).toBe('fake-image-bytes');
    expect(res.body.slug).toMatch(/SCALE_READING/);
    expect(res.body.slug).not.toMatch(/ /); // no spaces in slug
  });

  it('stores SCALE/FAN photos with the GPS embedded in the file (CC-17)', async () => {
    const piexif = require('piexifjs');
    const { createCanvas } = require('@napi-rs/canvas');
    const jpeg = await createCanvas(16, 16).encode('jpeg');
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/photos`)
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'weigh_in_scale')
      .field('tag', 'SCALE')
      .field('systemNumber', '1')
      .field('lat', '29.7604')
      .field('lon', '-95.3698')
      .attach('photo', jpeg, 'scale.jpg');
    expect(res.status).toBe(200);
    const image = await request(app)
      .get(`/api/visits/${visitId}/photos/${res.body.photoId}`)
      .set('Authorization', `Bearer ${token}`);
    const gps = piexif.load(`data:image/jpeg;base64,${Buffer.from(image.body).toString('base64')}`).GPS;
    expect(gps[piexif.GPSIFD.GPSLatitudeRef]).toBe('N');
    expect(gps[piexif.GPSIFD.GPSLongitudeRef]).toBe('W');
    expect(gps[piexif.GPSIFD.GPSLatitude][0]).toEqual([29, 1]);
  });

  it('includes SYS{N} suffix in slug when systemNumber is provided', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/photos`)
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'fan_speed')
      .field('tag', 'FAN_READING')
      .field('systemNumber', '1')
      .attach('photo', Buffer.from('fake'), 'fan.jpg');
    expect(res.status).toBe(200);
    expect(res.body.slug).toMatch(/SYS1/);
  });

  it('returns 400 for invalid photo category', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/photos`)
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'INVALID')
      .field('tag', 'X')
      .attach('photo', Buffer.from('fake'), 'x.jpg');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid category');
  });

  it('returns 400 when tag is missing', async () => {
    const { visitId, token } = await seedAssignedVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/photos`)
      .set('Authorization', `Bearer ${token}`)
      .field('category', 'weigh_in_scale')
      .attach('photo', Buffer.from('fake'), 'x.jpg');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('tag is required');
  });
});
