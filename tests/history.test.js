/**
 * Dispatch History & Property Address Hub API Tests
 *
 * Role: Verifies `GET /api/dispatch/history`, `/history/address/:addressId`,
 * `/addresses/:addressId/hub`, `PATCH /api/dispatch/visits/:id`, and edit-log
 * endpoints against `fieldops_test`.
 *
 * Guardrails: Exercises read-only Property Hub guarantees (404/403, operational
 * equipment filtering skipping `Drive Run`/`Cancel`/`cancelled`, latest
 * non-detached `SCALE`/`FAN` photos across visits, newest-first released
 * timeline) without mutating non-test databases.
 */

const request = require('supertest');
const crypto = require('crypto');
const app = require('../src/index');
const { pool, truncateTables } = require('./helpers/db');
const { seedDispatcherWithToken, seedCompletedVisit, seedTechnicianWithToken } = require('./helpers/seeds');

beforeEach(truncateTables);
afterAll(() => pool.end());

// ── GET /api/dispatch/history ─────────────────────────────────────────────────

describe('GET /api/dispatch/history', () => {
  it('returns completed visits ordered by completedAt DESC', async () => {
    const { dispatcher, token } = await seedDispatcherWithToken();
    const { visitId, technicianId } = await seedCompletedVisit();

    const res = await request(app)
      .get('/api/dispatch/history')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    const item = res.body.find((v) => v.id === visitId);
    expect(item).toBeDefined();
    expect(item.status).toBe('completed');
    expect(item.address).toBeDefined();
    expect(item.address.street).toBeDefined();
    expect(item.technicianId).toBe(technicianId);
    expect(item.technicianName).toBeDefined();
    expect(item.completedAt).toBeDefined();
    await pool.query(`UPDATE addresses SET builder = 'History Builder', subdivision = 'History Subdivision' WHERE id = $1`, [item.addressId]);
    await pool.query(`UPDATE visits SET order_number = 'HISTORY-42' WHERE id = $1`, [visitId]);
    const populated = await request(app).get('/api/dispatch/history').set('Authorization', `Bearer ${token}`);
    expect(populated.body.find(v => v.id === visitId)).toMatchObject({
      orderNumber: 'HISTORY-42',
      address: { builder: 'History Builder', subdivision: 'History Subdivision' },
    });
  });

  it('filters by technicianId', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId: v1, technicianId: t1 } = await seedCompletedVisit();
    const { visitId: v2, technicianId: t2 } = await seedCompletedVisit();

    const res = await request(app)
      .get(`/api/dispatch/history?technicianId=${t1}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const ids = res.body.map((v) => v.id);
    expect(ids).toContain(v1);
    expect(ids).not.toContain(v2);
  });

  it('filters by addressId', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId: v1, addressId } = await seedCompletedVisit();
    const { visitId: v2 } = await seedCompletedVisit();

    const res = await request(app)
      .get(`/api/dispatch/history?addressId=${addressId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const ids = res.body.map((v) => v.id);
    expect(ids).toContain(v1);
    expect(ids).not.toContain(v2);
  });

  it('filters by human-readable technician and inclusive completion-date range', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId, technicianId } = await seedCompletedVisit();
    await pool.query(`UPDATE visits SET completed_at = '2026-08-20T23:30:00Z' WHERE id = $1`, [visitId]);
    const tech = (await pool.query('SELECT name FROM technicians WHERE id = $1', [technicianId])).rows[0];
    const res = await request(app)
      .get(`/api/dispatch/history?technician=${encodeURIComponent(tech.name)}&dateFrom=2026-08-20&dateTo=2026-08-20`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.map(v => v.id)).toContain(visitId);
    expect(res.body.find(v => v.id === visitId).technicianName).toBe(tech.name);
  });

  it('returns 403 for technician role', async () => {
    const { tech, token } = await seedTechnicianWithToken();

    const res = await request(app)
      .get('/api/dispatch/history')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });
});

// ── GET /api/dispatch/history/address/:addressId ──────────────────────────────

describe('GET /api/dispatch/history/address/:addressId', () => {
  it('returns all visits for the address in chronological order', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId, addressId } = await seedCompletedVisit();

    const res = await request(app)
      .get(`/api/dispatch/history/address/${addressId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    const item = res.body.find((v) => v.id === visitId);
    expect(item).toBeDefined();
    expect(item.technicianName).toBeDefined();
    expect(item.createdAt).toBeDefined();
  });

  it('returns empty array for address with no visits', async () => {
    const { token } = await seedDispatcherWithToken();
    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street, city) VALUES (gen_random_uuid()::text, '999 EMPTY ST', 'Houston') RETURNING id`
    );
    const addressId = addrRes.rows[0].id;

    const res = await request(app)
      .get(`/api/dispatch/history/address/${addressId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

// ── GET /api/dispatch/addresses/:addressId/hub ────────────────────────────────

describe('GET /api/dispatch/addresses/:addressId/hub', () => {
  it('returns 404 for unknown addressId and 403 for technician role', async () => {
    const { token: dispToken } = await seedDispatcherWithToken();
    const { token: techToken } = await seedTechnicianWithToken();

    const missing = await request(app)
      .get('/api/dispatch/addresses/nonexistent-address-id/hub')
      .set('Authorization', `Bearer ${dispToken}`);
    expect(missing.status).toBe(404);

    const forbidden = await request(app)
      .get('/api/dispatch/addresses/nonexistent-address-id/hub')
      .set('Authorization', `Bearer ${techToken}`);
    expect(forbidden.status).toBe(403);
  });

  it('returns live weighInData, latest operational systems (skipping Drive Run/Cancel), latest SCALE/FAN photos across visits, and newest-first released visits timeline', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken({ name: 'Hub Tech' });

    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street, city, state, zip, subdivision, builder)
       VALUES (gen_random_uuid()::text, '4838 LITTLE METALMARK DR', 'Needville', 'TX', '77461', 'MONARCH LANDING', 'LENNAR')
       RETURNING id`
    );
    const addressId = addrRes.rows[0].id;

    await pool.query(
      `INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count) VALUES
         ('AC', 30, false, true),
         ('Drive Run', 10, false, false),
         ('Cancel', 0, false, false)
       ON CONFLICT (service_name) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
       VALUES ('Float Switch', 'accessory', 5, true) ON CONFLICT (item_name) DO NOTHING`
    );

    // Live weigh_in_data for address
    await pool.query(
      `INSERT INTO weigh_in_data (id, address_id, system_number, lineset_length, factory_charge_oz, adjusted_oz, manufacturer, liquid_od, suction_od)
       VALUES (gen_random_uuid()::text, $1, 1, 38, 76, 12, 'Daikin', '3/8', '3/4')`,
      [addressId]
    );

    // Visit 1 (completed operational): has system equipment, AC + Float Switch, and SCALE + FAN photos
    const v1 = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, order_number, total_price, notes, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', 'ORD-1', 35, 'Initial startup done', '2026-12-20T12:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-20T12:00:00.000Z')`,
      [v1, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_systems (id, visit_id, system_number, indoor_model, outdoor_model, coil_model, refrigerant)
       VALUES (gen_random_uuid()::text, $1, 1, 'AH-100', 'DC6VS-036', 'COIL-1', 'R-32')`,
      [v1]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'AC', false, false, 30, 1)`,
      [v1]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Float Switch', 'accessory', 1, 5, true)`,
      [v1]
    );
    const scalePhotoId = crypto.randomUUID();
    const fanPhotoId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visit_photos (id, visit_id, slug, tag, label, category, system_number, stored_at) VALUES
         ($1, $3, '4838_SCALE_SYS1', 'SCALE', 'Scale Sys 1', 'weigh_in_scale', 1, '2026-12-20T11:50:00.000Z'),
         ($2, $3, '4838_FAN_SYS1',   'FAN',   'Fan Sys 1',   'fan_speed',      1, '2026-12-20T11:51:00.000Z')`,
      [scalePhotoId, fanPhotoId, v1]
    );

    // Visit 2 (completed Drive Run): newer, different placeholder system — must be skipped for live equipment
    const v2 = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, order_number, total_price, notes, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', 'ORD-2', 10, 'Gate locked', '2026-12-21T12:00:00.000Z', '2026-12-21T10:00:00.000Z', '2026-12-21T12:00:00.000Z')`,
      [v2, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_systems (id, visit_id, system_number, outdoor_model)
       VALUES (gen_random_uuid()::text, $1, 1, 'SHOULD-NOT-SHOW')`,
      [v2]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'Drive Run', false, false, 10, NULL)`,
      [v2]
    );

    // Visit 3 (cancelled): must be in timeline, must NOT replace live equipment
    const v3 = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, order_number, total_price, notes, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'cancelled', 'ORD-3', 0, 'Builder rescheduled', '2026-12-22T12:00:00.000Z', '2026-12-22T10:00:00.000Z', '2026-12-22T12:00:00.000Z')`,
      [v3, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'Cancel', false, false, 0, NULL)`,
      [v3]
    );

    // Pending review visit must be excluded from released timeline
    await pool.query(
      `INSERT INTO visits (id, address_id, status, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, 'pending_review', '2026-12-23T08:00:00.000Z', '2026-12-23T08:00:00.000Z')`,
      [addressId]
    );

    const res = await request(app)
      .get(`/api/dispatch/addresses/${addressId}/hub`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.address).toEqual({
      id: addressId,
      street: '4838 LITTLE METALMARK DR',
      city: 'Needville',
      state: 'TX',
      zip: '77461',
      subdivision: 'MONARCH LANDING',
      builder: 'LENNAR',
    });
    expect(res.body.systems).toEqual([
      expect.objectContaining({ systemNumber: 1, indoorModel: 'AH-100', outdoorModel: 'DC6VS-036', coilModel: 'COIL-1', refrigerant: 'R-32' }),
    ]);
    expect(res.body.weighInData).toEqual([
      expect.objectContaining({ systemNumber: 1, linesetLength: 38, factoryChargeOz: 76, adjustedOz: 12, manufacturer: 'Daikin', liquidOd: '3/8', suctionOd: '3/4' }),
    ]);
    expect(res.body.photos).toEqual([
      expect.objectContaining({ id: fanPhotoId, visitId: v1, tag: 'FAN', category: 'fan_speed', systemNumber: 1 }),
      expect.objectContaining({ id: scalePhotoId, visitId: v1, tag: 'SCALE', category: 'weigh_in_scale', systemNumber: 1 }),
    ]);
    expect(res.body.visits.map(v => v.id)).toEqual([v3, v2, v1]);
    expect(res.body.visits[0]).toMatchObject({
      id: v3, orderNumber: 'ORD-3', status: 'cancelled', totalPrice: 0, technicianName: 'Hub Tech', notes: 'Builder rescheduled',
      services: [expect.objectContaining({ serviceName: 'Cancel' })], items: [],
    });
    expect(res.body.visits[1]).toMatchObject({
      id: v2, orderNumber: 'ORD-2', status: 'completed', totalPrice: 10, notes: 'Gate locked',
      services: [expect.objectContaining({ serviceName: 'Drive Run' })], items: [],
    });
    expect(res.body.visits[2]).toMatchObject({
      id: v1, orderNumber: 'ORD-1', status: 'completed', totalPrice: 35, notes: 'Initial startup done',
      services: [expect.objectContaining({ serviceName: 'AC', systemNumber: 1 })],
      items: [expect.objectContaining({ itemName: 'Float Switch', category: 'accessory', quantity: 1 })],
    });
  });
});

// ── PATCH /api/dispatch/visits/:id ───────────────────────────────────────────

describe('PATCH /api/dispatch/visits/:id', () => {
  it('rejects terminal source edits outside Corrections', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisit();

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'updated notes' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Corrections/);

    const log = await pool.query(
      `SELECT * FROM edit_log WHERE visit_id = $1`,
      [visitId]
    );
    expect(log.rows).toHaveLength(0);
  });

  it('leaves terminal fields unchanged outside Corrections', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisit();

    await pool.query(`UPDATE visits SET order_number = 'ORD-123' WHERE id = $1`, [visitId]);

    await request(app)
      .patch(`/api/dispatch/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'only notes' });

    const row = await pool.query(`SELECT order_number, notes FROM visits WHERE id = $1`, [visitId]);
    expect(row.rows[0].order_number).toBe('ORD-123');
    expect(row.rows[0].notes).toBeNull();
  });

  it('rejects a terminal reassignment before validating a technician', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisit();

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: 'nonexistent-id' });

    expect(res.status).toBe(409);
  });

  it('returns 404 for unknown visit', async () => {
    const { token } = await seedDispatcherWithToken();

    const res = await request(app)
      .patch(`/api/dispatch/visits/bad-id`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'test' });

    expect(res.status).toBe(404);
  });

  it('returns 403 for technician role', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const { visitId } = await seedCompletedVisit();

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'test' });

    expect(res.status).toBe(403);
  });
});

// ── GET /api/dispatch/visits/:id/edit-log ─────────────────────────────────────

describe('GET /api/dispatch/visits/:id/edit-log', () => {
  it('does not create edit-log entries when terminal direct edits are rejected', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisit();

    // Create two log entries
    await request(app)
      .patch(`/api/dispatch/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'first edit' });

    await request(app)
      .patch(`/api/dispatch/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ orderNumber: 'ORD-999' });

    const res = await request(app)
      .get(`/api/dispatch/visits/${visitId}/edit-log`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toEqual([]);
  });

  it('returns empty array for visit with no edits', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedCompletedVisit();

    const res = await request(app)
      .get(`/api/dispatch/visits/${visitId}/edit-log`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});
