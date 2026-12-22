const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/index');
const { pool, truncateTables } = require('./helpers/db');
const { seedTechnicianWithToken, seedDispatcherWithToken, seedInLobbyVisit, seedTech, seedToken } = require('./helpers/seeds');

beforeEach(truncateTables);
afterAll(() => pool.end());

// ── GET /api/visits/lobby ────────────────────────────────────────────────────
describe('GET /api/visits/lobby', () => {
  it('returns [] when no in_lobby visits', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app).get('/api/visits/lobby').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('returns visit with builder tag always present', async () => {
    const { token } = await seedTechnicianWithToken();
    await seedInLobbyVisit();
    const res = await request(app).get('/api/visits/lobby').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    const v = res.body[0];
    expect(v.id).toBeDefined();
    expect(v.address.street).toBeDefined();
    expect(v.hasMultipleSystems).toBe(false);
    expect(v.isDeferred).toBe(false);
    expect(v.tags).toContain('builder');
    expect(v.tags).not.toContain('multiSystem');
    expect(v.tags).not.toContain('a2l');
  });

  it('includes multiSystem tag when has_multiple_systems is true', async () => {
    const { token } = await seedTechnicianWithToken();
    await seedInLobbyVisit({ systemCount: 2 });
    const res = await request(app).get('/api/visits/lobby').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body[0].hasMultipleSystems).toBe(true);
    expect(res.body[0].tags).toContain('multiSystem');
  });

  it('includes a2l tag when visit has a2l equipment', async () => {
    const { token } = await seedTechnicianWithToken();
    await seedInLobbyVisit({ withA2l: true });
    const res = await request(app).get('/api/visits/lobby').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body[0].tags).toContain('a2l');
  });

  it('returns 401 without token', async () => {
    const res = await request(app).get('/api/visits/lobby');
    expect(res.status).toBe(401);
  });
});

// ── POST /api/visits/:id/claim ───────────────────────────────────────────────
describe('POST /api/visits/:id/claim', () => {
  it('assigns visit to technician and returns it', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();

    const res = await request(app)
      .post(`/api/visits/${visitId}/claim`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(visitId);
    expect(res.body.technicianId).toBe(tech.id);
    expect(res.body.status).toBe('assigned');
    expect(res.body.address.street).toBeDefined();
    expect(res.body.tags).toContain('builder');

    const row = await pool.query('SELECT status, technician_id FROM visits WHERE id = $1', [visitId]);
    expect(row.rows[0].status).toBe('assigned');
    expect(row.rows[0].technician_id).toBe(tech.id);
  });

  it('returns 404 for unknown visit id', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .post('/api/visits/nonexistent-id/claim')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Visit not found');
  });

  it('returns 409 when visit already claimed', async () => {
    const { token: tokenA } = await seedTechnicianWithToken({ name: 'Tech-A' });
    const { token: tokenB } = await seedTechnicianWithToken({ name: 'Tech-B' });
    const { visitId } = await seedInLobbyVisit();

    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${tokenA}`);

    const res = await request(app)
      .post(`/api/visits/${visitId}/claim`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('This visit was just claimed by another technician');
  });

  it('returns 403 for dispatcher role', async () => {
    const { token } = await seedDispatcherWithToken();
    const { visitId } = await seedInLobbyVisit();
    const res = await request(app)
      .post(`/api/visits/${visitId}/claim`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

// ── GET /api/visits/mine ─────────────────────────────────────────────────────
describe('GET /api/visits/mine', () => {
  it('returns assigned visits for the authenticated technician', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);

    const res = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    const v = res.body[0];
    expect(v.id).toBe(visitId);
    expect(v.technicianId).toBe(tech.id);
    expect(v.status).toBe('assigned');
    expect(v.address.street).toBeDefined();
    expect(v.tags).toContain('builder');
  });

  it('excludes visits assigned to other technicians', async () => {
    const { token: tokenA } = await seedTechnicianWithToken({ name: 'Tech-A' });
    const { token: tokenB } = await seedTechnicianWithToken({ name: 'Tech-B' });
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${tokenA}`);

    const res = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${tokenB}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(0);
  });

  it('returns deferred visits before non-deferred visits', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId: idA } = await seedInLobbyVisit();
    const { visitId: idB } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${idA}/claim`).set('Authorization', `Bearer ${token}`);
    await request(app).post(`/api/visits/${idB}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query('UPDATE visits SET is_deferred = true WHERE id = $1', [idB]);

    const res = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body[0].id).toBe(idB);
    expect(res.body[0].isDeferred).toBe(true);
    expect(res.body[1].id).toBe(idA);
  });

  it('leaves out Temporarily visits: a terminal status, like completed (FT-02)', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId: activeId } = await seedInLobbyVisit();
    const { visitId: temporarilyId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${activeId}/claim`).set('Authorization', `Bearer ${token}`);
    await request(app).post(`/api/visits/${temporarilyId}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query(`UPDATE visits SET status = 'temporarily', completed_at = $1 WHERE id = $2`, [new Date().toISOString(), temporarilyId]);

    const res = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.map(v => v.id)).toEqual([activeId]);
  });

  it('returns 403 for dispatcher role', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('returns only terminal visits with work_type, total_price, and completed_at when status=completed', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId: activeVisitId } = await seedInLobbyVisit();
    const { visitId: completedVisitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${activeVisitId}/claim`).set('Authorization', `Bearer ${token}`);
    await request(app).post(`/api/visits/${completedVisitId}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query(
      `UPDATE visits
       SET status = 'completed', work_type = 'ac_startup', total_price = 175, completed_at = '2026-08-23T15:30:00.000Z'
       WHERE id = $1`,
      [completedVisitId]
    );

    const res = await request(app)
      .get('/api/visits/mine?status=completed&today=true')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      id: completedVisitId,
      status: 'completed',
      work_type: 'ac_startup',
      total_price: 175,
      completed_at: '2026-08-23T15:30:00.000Z',
    });
  });
});

// ── POST /api/visits/:id/start ───────────────────────────────────────────────
describe('POST /api/visits/:id/start', () => {
  it('transitions assigned visit to in_progress', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);

    const res = await request(app)
      .post(`/api/visits/${visitId}/start`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: visitId, status: 'in_progress' });

    const row = await pool.query('SELECT status FROM visits WHERE id = $1', [visitId]);
    expect(row.rows[0].status).toBe('in_progress');
  });

  it('returns 403 if wrong technician tries to start', async () => {
    const { token: tokenA } = await seedTechnicianWithToken({ name: 'Tech-A' });
    const { token: tokenB } = await seedTechnicianWithToken({ name: 'Tech-B' });
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${tokenA}`);

    const res = await request(app)
      .post(`/api/visits/${visitId}/start`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('This visit is not assigned to you');
  });

  it('returns 400 if visit is not in assigned status', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);
    await request(app).post(`/api/visits/${visitId}/start`).set('Authorization', `Bearer ${token}`);

    const res = await request(app)
      .post(`/api/visits/${visitId}/start`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Visit cannot be started — current status: in_progress');
  });

  // Day 3: a stale card (finished on the server) pressed Start. The server
  // rejects it and writes nothing: no status change, no new visit.
  it.each(['completed', 'temporarily', 'cancelled'])('rejects Start on a %s visit and writes nothing', async (status) => {
    const { token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query(`UPDATE visits SET status = $1, completed_at = $2, updated_at = $2 WHERE id = $3`,
      [status, '2026-11-25T19:20:41.839Z', visitId]);
    const before = (await pool.query('SELECT id, status, updated_at FROM visits ORDER BY id')).rows;

    const res = await request(app).post(`/api/visits/${visitId}/start`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(`Visit cannot be started — current status: ${status}`);
    expect((await pool.query('SELECT id, status, updated_at FROM visits ORDER BY id')).rows).toEqual(before);
  });

  it('rejects Start from a Dispatch session (one browser, shared session) and writes nothing', async () => {
    const { token: techToken } = await seedTechnicianWithToken();
    const { token: dispatchToken } = await seedDispatcherWithToken();
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${techToken}`);
    const before = (await pool.query('SELECT id, status, updated_at FROM visits ORDER BY id')).rows;

    const res = await request(app).post(`/api/visits/${visitId}/start`).set('Authorization', `Bearer ${dispatchToken}`);
    expect(res.status).toBe(403);
    expect((await pool.query('SELECT id, status, updated_at FROM visits ORDER BY id')).rows).toEqual(before);
  });

  it('returns 404 for unknown visit', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .post('/api/visits/nonexistent-id/start')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

// ── GET /api/visits/:id ──────────────────────────────────────────────────────
describe('GET /api/visits/:id', () => {
  it('returns full visit detail with nested arrays', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit({ systemCount: 1 });
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);

    const res = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const v = res.body;
    expect(v.id).toBe(visitId);
    expect(v.status).toBe('assigned');
    expect(v.totalPrice).toBe(0);
    expect(v.address.street).toBeDefined();
    expect(v.address.city).toBeDefined();
    expect(Array.isArray(v.systems)).toBe(true);
    expect(v.systems).toHaveLength(1);
    expect(v.systems[0].systemNumber).toBe(1);
    expect(Array.isArray(v.services)).toBe(true);
    expect(Array.isArray(v.items)).toBe(true);
    expect(Array.isArray(v.photos)).toBe(true);
    expect(Array.isArray(v.weighInData)).toBe(true);
    expect(v.checklistAnswers).toEqual([]);
  });

  it('returns persisted checklist answers for Dispatch History detail', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit({ systemCount: 1 });
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);
    const checklistAnswers = [
      { item: 'pdrain_ecoil', answer: 'yes', photoCount: 0, reportText: null },
      { item: 'gas_meter', answer: 'no', photoCount: 1, reportText: 'gas meter closed/missing' },
    ];
    await pool.query(
      `UPDATE visits SET status = 'cancelled', notes = 'Customer unavailable',
       checklist_answers = $2 WHERE id = $1`,
      [visitId, JSON.stringify(checklistAnswers)]
    );

    const res = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    expect(res.body.notes).toBe('Customer unavailable');
    expect(res.body.checklistAnswers).toEqual(checklistAnswers);
  });

  it('returns canonical History context, including completed timing and equipment', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId, addressId } = await seedInLobbyVisit({ systemCount: 1 });
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query(`UPDATE addresses SET builder = 'Context Builder', subdivision = 'Context Subdivision' WHERE id = $1`, [addressId]);
    await pool.query(`UPDATE visits SET status = 'completed', date = '2026-08-22', completed_at = '2026-08-22T18:00:00Z' WHERE id = $1`, [visitId]);
    await pool.query(`UPDATE visit_systems SET indoor_model = 'Indoor Context', outdoor_model = 'Outdoor Context', refrigerant = 'R-32' WHERE visit_id = $1`, [visitId]);

    const res = await request(app).get(`/api/visits/${visitId}`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      scheduledDate: '2026-08-22',
      address: { builder: 'Context Builder', subdivision: 'Context Subdivision' },
    });
    expect(res.body.completedAt).toBeDefined();
    expect(res.body.systems[0]).toMatchObject({ indoorModel: 'Indoor Context', outdoorModel: 'Outdoor Context', refrigerant: 'R-32' });
  });

  it('returns persisted item ids, notes, and weigh-in data for Workspace rehydration', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId, addressId } = await seedInLobbyVisit({ systemCount: 1 });
    const itemName = `Rehydration Accessory ${crypto.randomUUID()}`;
    const configKey = `REHYDRATION-${crypto.randomUUID()}`;
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query(`UPDATE visits SET notes = 'Existing field note' WHERE id = $1`, [visitId]);
    await pool.query(`
      INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
      VALUES ($1, 'accessory', 15, true)
    `, [itemName]);
    const item = await pool.query(`
      INSERT INTO visit_items (id, visit_id, item_name, category, description, quantity, price, tech_supplied)
      VALUES (gen_random_uuid()::text, $1, $2, 'accessory', 'Installed at return', 2, 15, true)
      RETURNING id
    `, [visitId, itemName]);
    await pool.query(`
      INSERT INTO catalog_lineset_configs (config_key, reference_length_ft, adjust_rate_oz_per_ft)
      VALUES ($1, 25, 0.5)
    `, [configKey]);
    await pool.query(`
      INSERT INTO weigh_in_data
        (id, address_id, system_number, lineset_length, factory_line_config, approx_adjust_oz,
         adjusted_oz, fan_speed_cfm, liquid_line_temp, suction_line_temp, condenser_sat_temp,
         subcooling_value, oem_subcooling_goal, subcooling_deviation)
      VALUES
        (gen_random_uuid()::text, $1, 1, 35, $2, 5, 82, 1200, 90, 55, 105, 18, 10, 8)
    `, [addressId, configKey]);

    const res = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.notes).toBe('Existing field note');
    expect(res.body.items).toEqual([expect.objectContaining({
      id: item.rows[0].id,
      itemName,
      description: 'Installed at return',
      quantity: 2,
      price: 15,
    })]);
    expect(res.body.weighInData).toEqual([expect.objectContaining({
      addressId,
      systemNumber: 1,
      linesetLength: 35,
      factoryLineConfig: configKey,
      fanSpeedCfm: 1200,
      subcoolingValue: 18,
    })]);

    const remove = await request(app)
      .delete(`/api/visits/${visitId}/items/${res.body.items[0].id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(remove.status).toBe(200);
    expect((await pool.query('SELECT id FROM visit_items WHERE visit_id = $1', [visitId])).rows).toHaveLength(0);
  });

  it('suppresses Weigh-In photo metadata for a cancelled visit without deleting stored evidence', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit({ systemCount: 1 });
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query("UPDATE visits SET status = 'cancelled', total_price = 0 WHERE id = $1", [visitId]);
    await pool.query(
      `INSERT INTO visit_photos (id, visit_id, system_number, slug, tag, label, category, stored_at)
       VALUES (gen_random_uuid()::text, $1, 1, 'CANCELLED-SCALE', 'SCALE', null, 'weigh_in_scale', null),
              (gen_random_uuid()::text, $1, 1, 'CANCELLED-FAN', 'FAN', null, 'fan_speed', null),
              (gen_random_uuid()::text, $1, null, 'CANCELLED-EVIDENCE', 'gas_meter', null, 'site_evidence', null)`,
      [visitId]
    );

    const res = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.photos).toEqual([expect.objectContaining({ tag: 'gas_meter', category: 'site_evidence' })]);
    await expect(pool.query('SELECT id FROM visit_photos WHERE visit_id = $1', [visitId])).resolves.toMatchObject({ rowCount: 3 });
  });

  it('returns Weigh-In photo metadata for a normal completed visit', async () => {
    const { token } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit({ systemCount: 1 });
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);
    await pool.query("UPDATE visits SET status = 'completed' WHERE id = $1", [visitId]);
    await pool.query(
      `INSERT INTO visit_photos (id, visit_id, system_number, slug, tag, label, category, stored_at)
       VALUES (gen_random_uuid()::text, $1, 1, 'COMPLETED-SCALE', 'SCALE', null, 'weigh_in_scale', null)`,
      [visitId]
    );

    const res = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.photos).toEqual([expect.objectContaining({ tag: 'SCALE', category: 'weigh_in_scale' })]);
  });

  it('returns 403 if technician does not own the visit', async () => {
    const { token: tokenA } = await seedTechnicianWithToken({ name: 'Tech-A' });
    const { token: tokenB } = await seedTechnicianWithToken({ name: 'Tech-B' });
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${tokenA}`);

    const res = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('This visit is not assigned to you');
  });

  it('dispatcher can view any visit regardless of assignment', async () => {
    const { token: techToken } = await seedTechnicianWithToken();
    const { token: dispToken } = await seedDispatcherWithToken();
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${techToken}`);

    const res = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${dispToken}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(visitId);
  });

  it('returns 404 for unknown visit', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .get('/api/visits/nonexistent-id')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});

// ── PATCH /api/dispatch/visits/:id/reassign ──────────────────────────────────
describe('PATCH /api/dispatch/visits/:id/reassign', () => {
  it('reassigns in_lobby visit to technician and creates notification', async () => {
    const { token: dispToken } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}/reassign`)
      .set('Authorization', `Bearer ${dispToken}`)
      .send({ technicianId: tech.id });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(visitId);
    expect(res.body.technicianId).toBe(tech.id);
    expect(res.body.status).toBe('assigned');

    const notif = await pool.query(
      `SELECT * FROM notifications WHERE recipient_id = $1 AND type = 'visit_assigned'`,
      [tech.id]
    );
    expect(notif.rows).toHaveLength(1);
    expect(notif.rows[0].body).toMatch(/assigned to/);
  });

  it('sets status to assigned when visit was in_lobby', async () => {
    const { token: dispToken } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();

    await request(app)
      .patch(`/api/dispatch/visits/${visitId}/reassign`)
      .set('Authorization', `Bearer ${dispToken}`)
      .send({ technicianId: tech.id });

    const row = await pool.query('SELECT status FROM visits WHERE id = $1', [visitId]);
    expect(row.rows[0].status).toBe('assigned');
  });

  it('assigns status to assigned when visit was pending_review (manual direct assign)', async () => {
    const { token: dispToken } = await seedDispatcherWithToken();
    const { tech, token: techToken } = await seedTechnicianWithToken();

    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street, city, subdivision, builder)
       VALUES (gen_random_uuid()::text, '1 MANUAL ST', 'Houston', 'TEST SUB', 'DR HORTON') RETURNING id`
    );
    const now = new Date().toISOString();
    const visitRes = await pool.query(
      `INSERT INTO visits (id, address_id, status, has_multiple_systems, is_deferred, scheduled_time, date, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, 'pending_review', false, false, '2026-07-01T09:00:00Z', '2026-07-01', $2, $2)
       RETURNING id`,
      [addrRes.rows[0].id, now]
    );
    const visitId = visitRes.rows[0].id;

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}/reassign`)
      .set('Authorization', `Bearer ${dispToken}`)
      .send({ technicianId: tech.id });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('assigned');

    const row = await pool.query('SELECT status FROM visits WHERE id = $1', [visitId]);
    expect(row.rows[0].status).toBe('assigned');

    const mine = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${techToken}`);
    expect(mine.status).toBe(200);
    expect(mine.body.some(v => v.id === visitId)).toBe(true);
  });

  it('leaves status unchanged when visit is in_progress', async () => {
    const { token: dispToken } = await seedDispatcherWithToken();
    const { tech: techA, token: tokenA } = await seedTechnicianWithToken({ name: 'Tech-A' });
    const { tech: techB } = await seedTechnicianWithToken({ name: 'Tech-B' });
    const { visitId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${tokenA}`);
    await request(app).post(`/api/visits/${visitId}/start`).set('Authorization', `Bearer ${tokenA}`);

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}/reassign`)
      .set('Authorization', `Bearer ${dispToken}`)
      .send({ technicianId: techB.id });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('in_progress');

    const row = await pool.query('SELECT status FROM visits WHERE id = $1', [visitId]);
    expect(row.rows[0].status).toBe('in_progress');
  });

  it('returns 400 for inactive technician', async () => {
    const { token: dispToken } = await seedDispatcherWithToken();
    const inactive = await seedTech({ role: 'technician', name: 'Inactive', isActive: false });
    const { visitId } = await seedInLobbyVisit();

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}/reassign`)
      .set('Authorization', `Bearer ${dispToken}`)
      .send({ technicianId: inactive.id });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Technician not found or inactive');
  });

  it('returns 404 for unknown visit', async () => {
    const { token: dispToken } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();

    const res = await request(app)
      .patch('/api/dispatch/visits/nonexistent-id/reassign')
      .set('Authorization', `Bearer ${dispToken}`)
      .send({ technicianId: tech.id });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Visit not found');
  });

  it('returns 403 for technician role', async () => {
    const { tech, token: techToken } = await seedTechnicianWithToken();
    const { visitId } = await seedInLobbyVisit();

    const res = await request(app)
      .patch(`/api/dispatch/visits/${visitId}/reassign`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ technicianId: tech.id });

    expect(res.status).toBe(403);
  });
});

// ── GET /api/visits/:id — previousVisit ──────────────────────────────────────
describe('GET /api/visits/:id — follow-up previousVisit', () => {
  it('returns previousVisit: null on a first visit and ignores cancelled prior visits', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const { visitId, addressId } = await seedInLobbyVisit();
    await request(app).post(`/api/visits/${visitId}/claim`).set('Authorization', `Bearer ${token}`);

    const first = await request(app).get(`/api/visits/${visitId}`).set('Authorization', `Bearer ${token}`);
    expect(first.status).toBe(200);
    expect(first.body.previousVisit).toBeNull();

    // A cancelled prior visit at the same address must not become previousVisit.
    const now = new Date().toISOString();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, $2, 'cancelled', $3, $3, $3)`,
      [addressId, tech.id, now]
    );

    const afterCancel = await request(app).get(`/api/visits/${visitId}`).set('Authorization', `Bearer ${token}`);
    expect(afterCancel.status).toBe(200);
    expect(afterCancel.body.previousVisit).toBeNull();
  });

  it('returns read-only previousVisit from the latest completed/temporarily visit without mutating current visit billing', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street, city, state) VALUES (gen_random_uuid()::text, '4838 LITTLE METALMARK DR', 'Needville', 'TX') RETURNING id`
    );
    const addressId = addrRes.rows[0].id;

    // Older completed visit
    const oldVisitId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, checklist_answers, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', '2026-11-01T12:00:00.000Z', $4::jsonb, '2026-11-01T10:00:00.000Z', '2026-11-01T12:00:00.000Z')`,
      [oldVisitId, addressId, tech.id, JSON.stringify([{ item: 'gas_meter', answer: 'no' }])]
    );

    // Latest non-cancelled terminal visit (temporarily)
    const latestPriorId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, checklist_answers, created_at, updated_at)
       VALUES ($1, $2, $3, 'temporarily', '2026-11-10T15:00:00.000Z', $4::jsonb, '2026-11-10T10:00:00.000Z', '2026-11-10T15:00:00.000Z')`,
      [latestPriorId, addressId, tech.id, JSON.stringify([{ item: 'electric_meter', answer: 'yes' }, { item: 'gas_meter', answer: 'no' }])]
    );
    await pool.query(
      `INSERT INTO visit_systems (id, visit_id, system_number, indoor_model, outdoor_model, coil_model, refrigerant)
       VALUES (gen_random_uuid()::text, $1, 1, 'AH-100', '5TTR5036', 'COIL-1', 'R-454B')`,
      [latestPriorId]
    );
    await pool.query(
      `INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
       VALUES ('AC', 30, false, true) ON CONFLICT (service_name) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'AC', false, true, 30, 1)`,
      [latestPriorId]
    );
    await pool.query(
      `INSERT INTO catalog_items (item_name, category, default_price, tech_supplied)
       VALUES ('Float Switch', 'accessory', 5, true) ON CONFLICT (item_name) DO NOTHING`
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Float Switch', 'accessory', 2, 5, true)`,
      [latestPriorId]
    );
    await pool.query(
      `INSERT INTO visit_photos (id, visit_id, slug, tag, label, category, system_number, stored_at)
       VALUES (gen_random_uuid()::text, $1, '4838_SCALE_SYS1', 'SCALE', 'Scale Sys 1', 'weigh_in_scale', 1, '2026-11-10T14:55:00.000Z')`,
      [latestPriorId]
    );

    // Follow-up assigned visit at the same address
    const followUpId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'assigned', '2026-11-15T10:00:00.000Z', '2026-11-15T10:00:00.000Z')`,
      [followUpId, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_systems (id, visit_id, system_number) VALUES (gen_random_uuid()::text, $1, 1)`,
      [followUpId]
    );

    const res = await request(app).get(`/api/visits/${followUpId}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.services).toEqual([]);
    expect(res.body.items).toEqual([]);
    expect(res.body.photos).toEqual([]);
    expect(res.body.previousVisit).toMatchObject({
      id: latestPriorId,
      status: 'temporarily',
      completedAt: '2026-11-10T15:00:00.000Z',
      checklistAnswers: [{ item: 'electric_meter', answer: 'yes' }, { item: 'gas_meter', answer: 'no' }],
      systems: [expect.objectContaining({ systemNumber: 1, indoorModel: 'AH-100', outdoorModel: '5TTR5036', coilModel: 'COIL-1', refrigerant: 'R-454B' })],
      services: [expect.objectContaining({ serviceName: 'AC', isTemporarily: true, systemNumber: 1 })],
      items: [expect.objectContaining({ itemName: 'Float Switch', category: 'accessory', quantity: 2 })],
      photos: [expect.objectContaining({ slug: '4838_SCALE_SYS1', tag: 'SCALE', label: 'Scale Sys 1', category: 'weigh_in_scale', systemNumber: 1, storedAt: '2026-11-10T14:55:00.000Z' })],
    });

    // Confirm read-only: no services, items, or photos were written to the follow-up visit.
    expect((await pool.query('SELECT * FROM visit_services WHERE visit_id = $1', [followUpId])).rowCount).toBe(0);
    expect((await pool.query('SELECT * FROM visit_items WHERE visit_id = $1', [followUpId])).rowCount).toBe(0);
    expect((await pool.query('SELECT * FROM visit_photos WHERE visit_id = $1', [followUpId])).rowCount).toBe(0);
  });

  it('pulls latest SCALE/FAN photos across all prior completed/temporarily visits when the newest prior visit has none', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street, city, state) VALUES (gen_random_uuid()::text, 'TEST PHOTO CARRY', 'Needville', 'TX') RETURNING id`
    );
    const addressId = addrRes.rows[0].id;

    // Visit 1 (completed): has SCALE and FAN photos
    const visit1Id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', '2026-12-22T19:39:41.951Z', '2026-12-22T19:37:33.968Z', '2026-12-22T19:39:41.951Z')`,
      [visit1Id, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_photos (id, visit_id, slug, tag, label, category, system_number, stored_at) VALUES
         (gen_random_uuid()::text, $1, 'TEST_SCALE_SYS1', 'SCALE', NULL, 'weigh_in_scale', 1, '2026-12-22T19:38:00.000Z'),
         (gen_random_uuid()::text, $1, 'TEST_FAN_SYS1',   'FAN',   NULL, 'fan_speed',      1, '2026-12-22T19:38:30.000Z')`,
      [visit1Id]
    );

    // Visit 2 (completed): newer, 0 photos
    const visit2Id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', '2026-12-22T19:52:35.425Z', '2026-12-22T19:40:08.689Z', '2026-12-22T19:52:35.425Z')`,
      [visit2Id, addressId, tech.id]
    );

    // Visit 3 (in_progress): opening it should still see Visit 1's SCALE and FAN photos in previousVisit.photos
    const visit3Id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'in_progress', '2026-12-22T20:09:46.965Z', '2026-12-22T20:09:55.455Z')`,
      [visit3Id, addressId, tech.id]
    );

    const res = await request(app).get(`/api/visits/${visit3Id}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.previousVisit.id).toBe(visit2Id);
    expect(res.body.previousVisit.photos).toEqual([
      expect.objectContaining({ slug: 'TEST_FAN_SYS1', tag: 'FAN', category: 'fan_speed', systemNumber: 1 }),
      expect.objectContaining({ slug: 'TEST_SCALE_SYS1', tag: 'SCALE', category: 'weigh_in_scale', systemNumber: 1 }),
    ]);
  });

  it('skips Drive Run and Cancelled visits when building previousVisit and accumulates operational services/items', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street, city, state) VALUES (gen_random_uuid()::text, '4838 OP PREV RD', 'Needville', 'TX') RETURNING id`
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

    // Visit 1 (completed): AC + Float Switch + system + checklist
    const visit1Id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, checklist_answers, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', '2026-12-20T12:00:00.000Z', $4::jsonb, '2026-12-20T10:00:00.000Z', '2026-12-20T12:00:00.000Z')`,
      [visit1Id, addressId, tech.id, JSON.stringify([{ item: 'electric_meter', answer: 'yes' }])]
    );
    await pool.query(
      `INSERT INTO visit_systems (id, visit_id, system_number, outdoor_model)
       VALUES (gen_random_uuid()::text, $1, 1, '5TTR5036')`,
      [visit1Id]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'AC', false, false, 30, 1)`,
      [visit1Id]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Float Switch', 'accessory', 1, 5, true)`,
      [visit1Id]
    );

    // Visit 2 (completed): Drive Run — must NOT mask Visit 1
    const visit2Id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', '2026-12-21T12:00:00.000Z', '2026-12-21T10:00:00.000Z', '2026-12-21T12:00:00.000Z')`,
      [visit2Id, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'Drive Run', false, false, 10, NULL)`,
      [visit2Id]
    );

    // Visit 3 (cancelled): Cancel — must NOT mask Visit 1
    const visit3Id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'cancelled', '2026-12-22T12:00:00.000Z', '2026-12-22T10:00:00.000Z', '2026-12-22T12:00:00.000Z')`,
      [visit3Id, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'Cancel', false, false, 0, NULL)`,
      [visit3Id]
    );

    // Visit 4 (current): must still surface Visit 1's AC, Float Switch, system, and checklist
    const visit4Id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'assigned', '2026-12-22T15:00:00.000Z', '2026-12-22T15:00:00.000Z')`,
      [visit4Id, addressId, tech.id]
    );

    const res = await request(app).get(`/api/visits/${visit4Id}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.previousVisit.id).toBe(visit1Id);
    expect(res.body.previousVisit.systems).toEqual([expect.objectContaining({ systemNumber: 1, outdoorModel: '5TTR5036' })]);
    expect(res.body.previousVisit.checklistAnswers).toEqual([{ item: 'electric_meter', answer: 'yes' }]);
    expect(res.body.previousVisit.services).toEqual([expect.objectContaining({ serviceName: 'AC', systemNumber: 1 })]);
    expect(res.body.previousVisit.services.map(s => s.serviceName)).not.toContain('Drive Run');
    expect(res.body.previousVisit.services.map(s => s.serviceName)).not.toContain('Cancel');
    expect(res.body.previousVisit.items).toEqual([expect.objectContaining({ itemName: 'Float Switch', category: 'accessory', quantity: 1 })]);
  });

  it('returns visitHistory newest-to-oldest including Drive Run and Cancelled with notes and no prices, without affecting previousVisit', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street, city, state) VALUES (gen_random_uuid()::text, '900 HIST RD', 'Needville', 'TX') RETURNING id`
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

    const v1 = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, notes, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', 'Started AC cleanly', '2026-12-20T12:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-20T12:00:00.000Z')`,
      [v1, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'AC', false, false, 30, 1)`,
      [v1]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Float Switch', 'accessory', 2, 5, true)`,
      [v1]
    );

    const v2 = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, notes, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'completed', 'Gate locked', '2026-12-21T12:00:00.000Z', '2026-12-21T10:00:00.000Z', '2026-12-21T12:00:00.000Z')`,
      [v2, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'Drive Run', false, false, 10, NULL)`,
      [v2]
    );

    const v3 = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, notes, completed_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'cancelled', 'Builder rescheduled', '2026-12-22T12:00:00.000Z', '2026-12-22T10:00:00.000Z', '2026-12-22T12:00:00.000Z')`,
      [v3, addressId, tech.id]
    );
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price, system_number)
       VALUES (gen_random_uuid()::text, $1, 'Cancel', false, false, 0, NULL)`,
      [v3]
    );

    const v4 = crypto.randomUUID();
    await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'assigned', '2026-12-22T15:00:00.000Z', '2026-12-22T15:00:00.000Z')`,
      [v4, addressId, tech.id]
    );

    const res = await request(app).get(`/api/visits/${v4}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    // previousVisit stays strictly operational (v1)
    expect(res.body.previousVisit.id).toBe(v1);
    // visitHistory includes ALL prior visits newest-to-oldest, with no price/total fields
    expect(res.body.visitHistory.map(h => h.id)).toEqual([v3, v2, v1]);
    expect(res.body.visitHistory[0]).toEqual({
      id: v3,
      status: 'cancelled',
      completedAt: '2026-12-22T12:00:00.000Z',
      services: [{ serviceName: 'Cancel', isFinish: false, isTemporarily: false, systemNumber: null }],
      items: [],
      notes: 'Builder rescheduled',
    });
    expect(res.body.visitHistory[1]).toEqual({
      id: v2,
      status: 'completed',
      completedAt: '2026-12-21T12:00:00.000Z',
      services: [{ serviceName: 'Drive Run', isFinish: false, isTemporarily: false, systemNumber: null }],
      items: [],
      notes: 'Gate locked',
    });
    expect(res.body.visitHistory[2]).toEqual({
      id: v1,
      status: 'completed',
      completedAt: '2026-12-20T12:00:00.000Z',
      services: [{ serviceName: 'AC', isFinish: false, isTemporarily: false, systemNumber: 1 }],
      items: [{ category: 'accessory', itemName: 'Float Switch', description: null, quantity: 2 }],
      notes: 'Started AC cleanly',
    });
    for (const entry of res.body.visitHistory) {
      expect(entry).not.toHaveProperty('totalPrice');
      for (const s of entry.services) expect(s).not.toHaveProperty('price');
      for (const i of entry.items) expect(i).not.toHaveProperty('price');
    }
  });
});
