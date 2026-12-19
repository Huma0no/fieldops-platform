const request = require('supertest');
const crypto = require('crypto');
const app = require('../src/index');
const { pool, truncateTables } = require('./helpers/db');
const {
  seedDispatcherWithToken, seedTechnicianWithToken, seedTech, seedToken,
  seedCompletedVisit,
} = require('./helpers/seeds');

beforeEach(truncateTables);
afterAll(() => pool.end());

async function seedPayPeriod(weekStart, weekEnd) {
  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO pay_periods (id, week_start, week_end, status) VALUES ($1, $2, $3, 'open')`,
    [id, weekStart, weekEnd]
  );
  return id;
}

async function seedOwnerWithToken() {
  const owner = await seedTech({ role: 'owner', name: `Owner-${crypto.randomBytes(3).toString('hex')}` });
  const token = await seedToken(owner.id);
  return { owner, token };
}

async function seedVisitInPeriod(technicianId, completedAt, totalPrice = 200) {
  const { visitId } = await seedCompletedVisit({ technicianId });
  await pool.query(
    `UPDATE visits SET completed_at = $1, total_price = $2 WHERE id = $3`,
    [completedAt, totalPrice, visitId]
  );
  return visitId;
}

// ── GET /api/dispatch/pay-periods ─────────────────────────────────────────────

describe('GET /api/dispatch/pay-periods', () => {
  it('returns pay periods ordered by week_start DESC', async () => {
    const { token } = await seedDispatcherWithToken();
    await seedPayPeriod('2026-06-16', '2026-06-22');
    await seedPayPeriod('2026-06-23', '2026-06-29');

    const res = await request(app)
      .get('/api/dispatch/pay-periods')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThanOrEqual(2);
    expect(res.body[0].weekStart).toBe('2026-06-23');
    expect(res.body[1].weekStart).toBe('2026-06-16');
  });

  it('returns correct shape', async () => {
    const { token } = await seedDispatcherWithToken();
    await seedPayPeriod('2026-06-23', '2026-06-29');

    const res = await request(app)
      .get('/api/dispatch/pay-periods')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const p = res.body[0];
    expect(p).toHaveProperty('id');
    expect(p).toHaveProperty('weekStart');
    expect(p).toHaveProperty('weekEnd');
    expect(p).toHaveProperty('status');
    expect(p).toHaveProperty('totalGross', 0);
    expect(p).toHaveProperty('paidAt');
    expect(p).toHaveProperty('createdAt');
  });

  it('computes totalGross directly from completed/temporarily visits in America/Chicago Mon-Sun bounds', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech: techA } = await seedTechnicianWithToken({ name: 'Alpha Tech' });
    const { tech: techB } = await seedTechnicianWithToken({ name: 'Beta Tech' });

    // Mon Dec 7 – Sun Dec 13, 2026 (CST = UTC-6) and Mon Dec 14 – Sun Dec 20, 2026
    const period1 = await seedPayPeriod('2026-12-07', '2026-12-13');
    const period2 = await seedPayPeriod('2026-12-14', '2026-12-20');

    // Mon Dec 7, 10:00 CST -> period1 ($150.25)
    await seedVisitInPeriod(techA.id, '2026-12-07T16:00:00Z', 150.25);
    // Sun Dec 13, 22:30 CST = Mon Dec 14, 04:30 UTC -> STILL period1 ($200.50)
    await seedVisitInPeriod(techB.id, '2026-12-14T04:30:00Z', 200.50);
    // Temporarily visit on Wed Dec 9 -> counts toward period1 ($99.25)
    const tempVisitId = await seedVisitInPeriod(techA.id, '2026-12-09T18:00:00Z', 99.25);
    await pool.query(`UPDATE visits SET status = 'temporarily' WHERE id = $1`, [tempVisitId]);
    // Cancelled visit on Thu Dec 10 -> MUST NOT count
    const cancelledVisitId = await seedVisitInPeriod(techA.id, '2026-12-10T18:00:00Z', 500);
    await pool.query(`UPDATE visits SET status = 'cancelled' WHERE id = $1`, [cancelledVisitId]);

    const res = await request(app)
      .get('/api/dispatch/pay-periods')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const p1 = res.body.find((p) => p.id === period1);
    const p2 = res.body.find((p) => p.id === period2);
    expect(p1.totalGross).toBe(450);
    expect(p2.totalGross).toBe(0);
  });

  it('returns 403 for technician role', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .get('/api/dispatch/pay-periods')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

// ── GET /api/dispatch/pay-periods/:id ─────────────────────────────────────────

describe('GET /api/dispatch/pay-periods/:id', () => {
  it('returns period with lines including technician name', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 300, 60, 240)`,
      [periodId, tech.id]
    );

    const res = await request(app)
      .get(`/api/dispatch/pay-periods/${periodId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(periodId);
    expect(res.body.weekStart).toBe('2026-06-23');
    expect(res.body.weekEnd).toBe('2026-06-29');
    expect(res.body.status).toBe('open');
    expect(Array.isArray(res.body.lines)).toBe(true);
    const line = res.body.lines[0];
    expect(line.technicianId).toBe(tech.id);
    expect(line.technicianName).toBe(tech.name);
    expect(line.grossAmount).toBe(300);
    expect(line.commissionRetained).toBe(60);
    expect(line.netAmount).toBe(240);
  });

  it('returns 404 for unknown period', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .get('/api/dispatch/pay-periods/nonexistent-id')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it('returns 403 for technician role', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .get('/api/dispatch/pay-periods/some-id')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

// ── POST /api/dispatch/pay-periods/close ──────────────────────────────────────

describe('POST /api/dispatch/pay-periods/close', () => {
  it('calculates gross, applies 80/20 for technician, inserts lines, closes period', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await seedVisitInPeriod(tech.id, '2026-06-25T10:00:00Z', 200);
    await seedVisitInPeriod(tech.id, '2026-06-26T10:00:00Z', 100);

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(periodId);
    expect(res.body.status).toBe('closed');
    expect(Array.isArray(res.body.lines)).toBe(true);
    const line = res.body.lines.find((l) => l.technicianId === tech.id);
    expect(line).toBeDefined();
    expect(line.grossAmount).toBe(300);
    expect(line.commissionRetained).toBe(60);
    expect(line.netAmount).toBe(240);
  });

  it('uses the technician\'s own commission_rate, snapshotted into commission_rate_applied', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    await pool.query('UPDATE technicians SET commission_rate = 30 WHERE id = $1', [tech.id]);
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await seedVisitInPeriod(tech.id, '2026-06-25T10:00:00Z', 200);

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);
    const line = res.body.lines.find((l) => l.technicianId === tech.id);
    expect(line.grossAmount).toBe(200);
    expect(line.commissionRateApplied).toBe(30);
    expect(line.commissionRetained).toBe(60);
    expect(line.netAmount).toBe(140);

    const row = await pool.query(
      'SELECT commission_rate_applied FROM pay_period_lines WHERE period_id = $1 AND technician_id = $2',
      [periodId, tech.id]
    );
    expect(row.rows[0].commission_rate_applied).toBe(30);
  });

  it('applies 100% net for owner role', async () => {
    const { token } = await seedDispatcherWithToken();
    const { owner } = await seedOwnerWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await seedVisitInPeriod(owner.id, '2026-06-25T10:00:00Z', 500);

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);
    const line = res.body.lines.find((l) => l.technicianId === owner.id);
    expect(line).toBeDefined();
    expect(line.grossAmount).toBe(500);
    expect(line.commissionRetained).toBe(0);
    expect(line.netAmount).toBe(500);
  });

  it('excludes cancelled visits from gross', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await seedVisitInPeriod(tech.id, '2026-06-25T10:00:00Z', 200);

    // cancelled visit — must be excluded
    const { visitId } = await seedCompletedVisit({ technicianId: tech.id });
    await pool.query(
      `UPDATE visits SET status = 'cancelled', completed_at = '2026-06-26T10:00:00Z', total_price = 999 WHERE id = $1`,
      [visitId]
    );

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);
    const line = res.body.lines.find((l) => l.technicianId === tech.id);
    expect(line.grossAmount).toBe(200);
  });

  it('expires open corrections on visits within the closing period, leaves others untouched', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    const inPeriodVisitId = await seedVisitInPeriod(tech.id, '2026-06-25T10:00:00Z', 200);
    const { visitId: outsidePeriodVisitId } = await seedCompletedVisit({ technicianId: tech.id });
    await pool.query(`UPDATE visits SET completed_at = '2026-07-10T10:00:00Z' WHERE id = $1`, [outsidePeriodVisitId]);
    const { visitId: appliedVisitId } = await seedCompletedVisit({ technicianId: tech.id });
    await pool.query(`UPDATE visits SET completed_at = '2026-06-26T10:00:00Z' WHERE id = $1`, [appliedVisitId]);

    async function seedCorrection(visitId, status) {
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO corrections (id, visit_id, initiator_id, origin, request_message, status, requested_at)
         VALUES ($1, $2, $3, 'technician_requested', 'msg', $4, $5)`,
        [id, visitId, tech.id, status, new Date().toISOString()]
      );
      return id;
    }

    const openInPeriodId = await seedCorrection(inPeriodVisitId, 'open');
    const openOutsidePeriodId = await seedCorrection(outsidePeriodVisitId, 'open');
    const alreadyAppliedId = await seedCorrection(appliedVisitId, 'applied');

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);

    const rows = await pool.query(
      'SELECT id, status FROM corrections WHERE id IN ($1, $2, $3)',
      [openInPeriodId, openOutsidePeriodId, alreadyAppliedId]
    );
    const statusById = Object.fromEntries(rows.rows.map((r) => [r.id, r.status]));
    expect(statusById[openInPeriodId]).toBe('expired');
    expect(statusById[openOutsidePeriodId]).toBe('open');
    expect(statusById[alreadyAppliedId]).toBe('applied');
  });

  // LEDGER-SPEC "Week assignment": the completion date in America/Chicago
  // decides the week, Monday 00:00 through Sunday 23:59:59 inclusive.
  // Week 2026-03-02..03-08 contains the spring DST change (Sun Mar 8, 02:00);
  // week 2026-10-26..11-01 contains the fall one (Sun Nov 1, 02:00).
  it.each([
    ['Sunday daytime (after the spring DST change)', '2026-03-02', '2026-03-08', '2026-03-08T19:00:00Z', true],
    ['Saturday 7 pm Chicago (already Sunday UTC)', '2026-03-02', '2026-03-08', '2026-03-08T01:00:00Z', true],
    ['Sunday 11 pm Chicago (already Monday UTC)', '2026-03-02', '2026-03-08', '2026-03-09T04:00:00Z', true],
    ['Monday 00:30 Chicago, first day of the week', '2026-03-02', '2026-03-08', '2026-03-02T06:30:00Z', true],
    ['Sunday 11 pm Chicago the day before the week', '2026-03-02', '2026-03-08', '2026-03-02T05:00:00Z', false],
    ['Monday 00:30 Chicago after the spring DST change, next week', '2026-03-02', '2026-03-08', '2026-03-09T05:30:00Z', false],
    ['Sunday 11:30 pm Chicago after the fall DST change', '2026-10-26', '2026-11-01', '2026-11-02T05:30:00Z', true],
  ])('week assignment: %s', async (_label, weekStart, weekEnd, completedAt, counted) => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod(weekStart, weekEnd);
    await seedVisitInPeriod(tech.id, completedAt, 200);

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);
    const line = res.body.lines.find((l) => l.technicianId === tech.id);
    expect(line?.grossAmount ?? 0).toBe(counted ? 200 : 0);
  });

  it('expires an open correction on a visit completed Saturday 7 pm Chicago in the closing week', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-03-02', '2026-03-08');
    const visitId = await seedVisitInPeriod(tech.id, '2026-03-08T01:00:00Z', 200);
    const correctionId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO corrections (id, visit_id, initiator_id, origin, request_message, status, requested_at)
       VALUES ($1, $2, $3, 'technician_requested', 'msg', 'open', $4)`,
      [correctionId, visitId, tech.id, new Date().toISOString()]
    );

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);
    const row = await pool.query('SELECT status FROM corrections WHERE id = $1', [correctionId]);
    expect(row.rows[0].status).toBe('expired');
  });

  it('does not create a line for technician with zero completed visits in period', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    // visit outside the period window
    await seedVisitInPeriod(tech.id, '2026-07-10T10:00:00Z', 200);

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(200);
    expect(res.body.lines).toHaveLength(0);
  });

  it('returns 400 if period is already closed', async () => {
    const { token } = await seedDispatcherWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');
    await pool.query(`UPDATE pay_periods SET status = 'closed' WHERE id = $1`, [periodId]);

    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId });

    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown period', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId: 'nonexistent-id' });
    expect(res.status).toBe(404);
  });

  it('returns 403 for technician role', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .post('/api/dispatch/pay-periods/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ periodId: 'any-id' });
    expect(res.status).toBe(403);
  });
});

// ── PATCH /api/dispatch/pay-periods/:id/mark-paid ─────────────────────────────

describe('PATCH /api/dispatch/pay-periods/:id/mark-paid', () => {
  it('transitions closed period to paid and returns paidAt', async () => {
    const { token } = await seedDispatcherWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');
    await pool.query(`UPDATE pay_periods SET status = 'closed' WHERE id = $1`, [periodId]);

    const res = await request(app)
      .patch(`/api/dispatch/pay-periods/${periodId}/mark-paid`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(periodId);
    expect(res.body.status).toBe('paid');
    expect(res.body.paidAt).toBeDefined();
  });

  it('returns 400 if period is not closed (open)', async () => {
    const { token } = await seedDispatcherWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    const res = await request(app)
      .patch(`/api/dispatch/pay-periods/${periodId}/mark-paid`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown period', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .patch('/api/dispatch/pay-periods/nonexistent-id/mark-paid')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it('returns 403 for technician role', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .patch('/api/dispatch/pay-periods/some-id/mark-paid')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

// ── GET /api/pay/mine ─────────────────────────────────────────────────────────

describe('GET /api/pay/mine', () => {
  it('returns all lines for authenticated technician across periods, newest first', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const { tech: other } = await seedTechnicianWithToken({ name: 'Other-Tech' });

    const periodId1 = await seedPayPeriod('2026-06-16', '2026-06-22');
    const periodId2 = await seedPayPeriod('2026-06-23', '2026-06-29');
    await pool.query(`UPDATE pay_periods SET status = 'closed' WHERE id IN ($1, $2)`, [periodId1, periodId2]);

    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 200, 40, 160)`,
      [periodId1, tech.id]
    );
    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 300, 60, 240)`,
      [periodId2, tech.id]
    );
    // other tech line — must never appear
    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 500, 100, 400)`,
      [periodId2, other.id]
    );

    const res = await request(app)
      .get('/api/pay/mine')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(2);
    expect(res.body[0].periodId).toBe(periodId2);
    expect(res.body[0].weekStart).toBe('2026-06-23');
    expect(res.body[0].grossAmount).toBe(300);
    expect(res.body[1].periodId).toBe(periodId1);
    const hasOther = res.body.some((l) => l.technicianId === other.id);
    expect(hasOther).toBe(false);
  });

  it('filters by periodId when provided', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const periodId1 = await seedPayPeriod('2026-06-16', '2026-06-22');
    const periodId2 = await seedPayPeriod('2026-06-23', '2026-06-29');

    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 200, 40, 160)`,
      [periodId1, tech.id]
    );
    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 300, 60, 240)`,
      [periodId2, tech.id]
    );

    const res = await request(app)
      .get(`/api/pay/mine?periodId=${periodId1}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].periodId).toBe(periodId1);
    expect(res.body[0].grossAmount).toBe(200);
  });

  it('returns shape with periodId, weekStart, weekEnd, grossAmount, commissionRetained, netAmount', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');
    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 200, 40, 160)`,
      [periodId, tech.id]
    );

    const res = await request(app)
      .get('/api/pay/mine')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const line = res.body[0];
    expect(line).toHaveProperty('periodId');
    expect(line).toHaveProperty('weekStart');
    expect(line).toHaveProperty('weekEnd');
    expect(line).toHaveProperty('grossAmount');
    expect(line).toHaveProperty('commissionRetained');
    expect(line).toHaveProperty('netAmount');
  });

  it('returns 403 for dispatcher role', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .get('/api/pay/mine')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

// ── POST /api/dispatch/pay-periods/:id/adjustments ────────────────────────────

describe('POST /api/dispatch/pay-periods/:id/adjustments', () => {
  it('creates adjustment and returns updated period with adjusted netAmount', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 300, 60, 240)`,
      [periodId, tech.id]
    );

    const res = await request(app)
      .post(`/api/dispatch/pay-periods/${periodId}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: tech.id, amount: -50, note: 'Late deduction' });

    expect(res.status).toBe(201);
    expect(res.body.id).toBe(periodId);
    const line = res.body.lines.find(l => l.technicianId === tech.id);
    expect(line).toBeDefined();
    expect(line.netAmount).toBeCloseTo(190);
    expect(line.adjustments).toHaveLength(1);
    expect(line.adjustments[0].amount).toBeCloseTo(-50);
    expect(line.adjustments[0].note).toBe('Late deduction');
  });

  it('sums multiple adjustments correctly', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 300, 60, 240)`,
      [periodId, tech.id]
    );

    await request(app)
      .post(`/api/dispatch/pay-periods/${periodId}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: tech.id, amount: 100, note: 'Bonus' });

    const res = await request(app)
      .post(`/api/dispatch/pay-periods/${periodId}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: tech.id, amount: -25, note: 'Deduction' });

    expect(res.status).toBe(201);
    const line = res.body.lines.find(l => l.technicianId === tech.id);
    expect(line.netAmount).toBeCloseTo(315);
    expect(line.adjustments).toHaveLength(2);
  });

  it('returns 400 when period is not open', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');
    await pool.query(`UPDATE pay_periods SET status = 'closed' WHERE id = $1`, [periodId]);

    const res = await request(app)
      .post(`/api/dispatch/pay-periods/${periodId}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: tech.id, amount: -50 });

    expect(res.status).toBe(400);
  });

  it('returns 400 when technicianId or amount is missing', async () => {
    const { token } = await seedDispatcherWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    const res = await request(app)
      .post(`/api/dispatch/pay-periods/${periodId}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: -50 });

    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown period', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .post('/api/dispatch/pay-periods/nonexistent/adjustments')
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: 'any', amount: -10 });
    expect(res.status).toBe(404);
  });

  it('returns 403 for technician role', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .post('/api/dispatch/pay-periods/any-id/adjustments')
      .set('Authorization', `Bearer ${token}`)
      .send({ technicianId: 'any', amount: -10 });
    expect(res.status).toBe(403);
  });
});

// ── GET /:id includes adjustments ─────────────────────────────────────────────

describe('GET /api/dispatch/pay-periods/:id (extended fields)', () => {
  it('includes an adjustments array (empty) on lines', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-06-23', '2026-06-29');

    await pool.query(
      `INSERT INTO pay_period_lines (id, period_id, technician_id, gross_amount, commission_retained, net_amount)
       VALUES (gen_random_uuid()::text, $1, $2, 300, 60, 240)`,
      [periodId, tech.id]
    );

    const res = await request(app)
      .get(`/api/dispatch/pay-periods/${periodId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.lines[0]).toHaveProperty('adjustments');
    expect(res.body.lines[0].adjustments).toEqual([]);
  });

  it('returns 1-tech daily breakdown with Mon-Fri always shown (empty weekdays = 0) and Sat/Sun omitted when inactive', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech } = await seedTechnicianWithToken({ name: 'Solo Tech' });
    // Mon Dec 14 – Sun Dec 20, 2026
    const periodId = await seedPayPeriod('2026-12-14', '2026-12-20');

    // Only Tuesday Dec 15 and Thursday Dec 17 have visits
    await seedVisitInPeriod(tech.id, '2026-12-15T16:00:00Z', 175);
    await seedVisitInPeriod(tech.id, '2026-12-15T19:00:00Z', 125);
    await seedVisitInPeriod(tech.id, '2026-12-17T17:00:00Z', 200);

    const res = await request(app)
      .get(`/api/dispatch/pay-periods/${periodId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.totalGross).toBe(500);
    expect(res.body.technicians).toHaveLength(1);

    const t = res.body.technicians[0];
    expect(t.technicianId).toBe(tech.id);
    expect(t.technicianName).toBe('Solo Tech');
    expect(t.visitCount).toBe(3);
    expect(t.totalGross).toBe(500);

    // Exactly Mon–Fri (5 days); Sat Dec 19 and Sun Dec 20 omitted because no activity
    expect(t.days.map((d) => d.date)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
    ]);
    expect(t.days[0]).toEqual({ date: '2026-12-14', visitCount: 0, totalGross: 0, visits: [] });
    expect(t.days[1].visitCount).toBe(2);
    expect(t.days[1].totalGross).toBe(300);
    expect(t.days[1].visits).toHaveLength(2);
    expect(t.days[1].visits[0]).toEqual(expect.objectContaining({ address: expect.any(String), totalPrice: 175 }));
    expect(t.days[2]).toEqual({ date: '2026-12-16', visitCount: 0, totalGross: 0, visits: [] });
    expect(t.days[3].visitCount).toBe(1);
    expect(t.days[3].totalGross).toBe(200);
    expect(t.days[4]).toEqual({ date: '2026-12-18', visitCount: 0, totalGross: 0, visits: [] });

    const daySum = t.days.reduce((s, d) => s + d.totalGross, 0);
    expect(daySum).toBe(t.totalGross);
  });

  it('groups multi-tech weeks consistently, includes Sat/Sun only when active, and keeps sums strictly consistent with list totalGross', async () => {
    const { token } = await seedDispatcherWithToken();
    const { tech: techA } = await seedTechnicianWithToken({ name: 'Alice' });
    const { tech: techB } = await seedTechnicianWithToken({ name: 'Bob' });
    // Mon Dec 7 – Sun Dec 13, 2026 (CST = UTC-6)
    const periodId = await seedPayPeriod('2026-12-07', '2026-12-13');

    // Alice: Mon Dec 7 ($120.10) + Sun Dec 13 22:00 CST = Mon Dec 14 04:00 UTC ($80.20); Sat inactive
    await seedVisitInPeriod(techA.id, '2026-12-07T18:00:00Z', 120.10);
    await seedVisitInPeriod(techA.id, '2026-12-14T04:00:00Z', 80.20);

    // Bob: Sat Dec 12 ($310.70); Sun inactive, weekdays empty
    await seedVisitInPeriod(techB.id, '2026-12-12T18:00:00Z', 310.70);

    const [listRes, detailRes] = await Promise.all([
      request(app).get('/api/dispatch/pay-periods').set('Authorization', `Bearer ${token}`),
      request(app).get(`/api/dispatch/pay-periods/${periodId}`).set('Authorization', `Bearer ${token}`),
    ]);

    expect(listRes.status).toBe(200);
    expect(detailRes.status).toBe(200);

    const listPeriod = listRes.body.find((p) => p.id === periodId);
    expect(listPeriod.totalGross).toBe(511);
    expect(detailRes.body.totalGross).toBe(511);
    expect(detailRes.body.technicians).toHaveLength(2);

    const [alice, bob] = detailRes.body.technicians;
    expect(alice.technicianName).toBe('Alice');
    expect(alice.visitCount).toBe(2);
    expect(alice.totalGross).toBe(200.3);
    // Mon–Fri + Sun (Sat Dec 12 omitted)
    expect(alice.days.map((d) => d.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-13',
    ]);

    expect(bob.technicianName).toBe('Bob');
    expect(bob.visitCount).toBe(1);
    expect(bob.totalGross).toBe(310.7);
    // Mon–Fri + Sat (Sun Dec 13 omitted)
    expect(bob.days.map((d) => d.date)).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ]);

    // Strict sum consistency: days -> tech -> week === list totalGross
    for (const t of detailRes.body.technicians) {
      const daysSum = Math.round(t.days.reduce((s, d) => s + d.totalGross, 0) * 100) / 100;
      expect(daysSum).toBe(t.totalGross);
    }
    const techsSum = Math.round(detailRes.body.technicians.reduce((s, t) => s + t.totalGross, 0) * 100) / 100;
    expect(techsSum).toBe(detailRes.body.totalGross);
    expect(techsSum).toBe(listPeriod.totalGross);
  });
});
