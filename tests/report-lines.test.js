// Reports day share (fieldops/REPORTS-SPEC.md, Days and Day share): each Sent
// Report's day, and the text lines of one day, by generation date in the
// company time zone (default America/Chicago).
const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/index');
const { pool, truncateTables } = require('./helpers/db');
const { seedTechnicianWithToken, seedDispatcherWithToken } = require('./helpers/seeds');

beforeEach(truncateTables);
afterAll(() => pool.end());

// A visit with an accepted Report whose canonical snapshot is `snapshot`.
async function seedSentReport(technicianId, { street, generatedAt, status = 'completed', totalPrice, notes = '',
  checklistAnswers = [], services, items = [] }) {
  const address = await pool.query(
    `INSERT INTO addresses (id, street, city) VALUES (gen_random_uuid()::text, $1, 'Houston') RETURNING id`,
    [street]
  );
  const acceptedAt = '2026-12-06T12:00:00.000Z';
  const visit = await pool.query(
    `INSERT INTO visits (id, address_id, technician_id, status, created_at, updated_at, completed_at, total_price)
     VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $4, $4, $5) RETURNING id`,
    [address.rows[0].id, technicianId, status, acceptedAt, totalPrice]
  );
  const visitId = visit.rows[0].id;
  const snapshot = {
    version: 2, visitId, generatedAt, acceptedAt, status, totalPrice, notes, checklistAnswers,
    address: { street }, systems: [{ systemNumber: 1 }], items,
    services: services ?? [{ serviceName: 'AC', isFinish: false, isTemporarily: false, price: totalPrice, systemNumber: 1 }],
  };
  await pool.query(
    `INSERT INTO completion_submissions (submission_id, visit_id, technician_id, terminal_intent, snapshot, accepted_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [crypto.randomUUID(), visitId, technicianId, status, JSON.stringify(snapshot), acceptedAt]
  );
  return visitId;
}

describe('GET /api/visits/mine/report-lines', () => {
  it('returns the Sent lines of the day in generation order, cancelled calls included', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const other = await seedTechnicianWithToken({ name: 'Other' });
    // 22:30 Chicago on Dec 4 is already Dec 5 in UTC: it belongs to Dec 4.
    const late = await seedSentReport(tech.id, { street: '3 LATE ST', generatedAt: '2026-12-05T04:30:00.000Z', totalPrice: 30 });
    const first = await seedSentReport(tech.id, { street: '1 FIRST ST', generatedAt: '2026-12-04T14:00:00.000Z', totalPrice: 60 });
    const cancelled = await seedSentReport(tech.id, {
      street: '2 CANCEL ST', generatedAt: '2026-12-04T18:00:00.000Z', status: 'cancelled', totalPrice: 0,
      services: [{ serviceName: 'Cancel', isFinish: false, isTemporarily: false, price: 0, systemNumber: null }],
    });
    await seedSentReport(tech.id, { street: '4 NEXT DAY ST', generatedAt: '2026-12-05T14:00:00.000Z', totalPrice: 30 });
    await seedSentReport(other.tech.id, { street: '5 OTHER ST', generatedAt: '2026-12-04T15:00:00.000Z', totalPrice: 30 });

    const res = await request(app)
      .get('/api/visits/mine/report-lines?date=2026-12-04')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { visitId: first, text: '1 FIRST ST, AC started $60, total $60', totalPrice: 60, generatedAt: '2026-12-04T14:00:00.000Z' },
      { visitId: cancelled, text: '2 CANCEL ST, service canceled $0, total $0', totalPrice: 0, generatedAt: '2026-12-04T18:00:00.000Z' },
      { visitId: late, text: '3 LATE ST, AC started $30, total $30', totalPrice: 30, generatedAt: '2026-12-05T04:30:00.000Z' },
    ]);
  });

  it('separates notes and checklist findings with ", "', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    await seedSentReport(tech.id, {
      street: '8007 READY ST', generatedAt: '2026-12-04T14:00:00.000Z', totalPrice: 30, notes: 'house is ready',
      checklistAnswers: [
        { answer: 'no', reportText: 'cond breakers missing' },
        { answer: 'yes', reportText: 'Media filter missing' },
        { answer: 'no', reportText: 'Disconnect box missing' },
      ],
    });

    const res = await request(app)
      .get('/api/visits/mine/report-lines?date=2026-12-04')
      .set('Authorization', `Bearer ${token}`);

    expect(res.body.map(line => line.text)).toEqual([
      '8007 READY ST, house is ready, cond breakers missing, Disconnect box missing, AC started $30, total $30',
    ]);
  });

  it('refuses a malformed date', async () => {
    const { token } = await seedTechnicianWithToken();
    const res = await request(app)
      .get('/api/visits/mine/report-lines?date=12/04/2026')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('is for technicians only', async () => {
    const { token } = await seedDispatcherWithToken();
    const res = await request(app)
      .get('/api/visits/mine/report-lines?date=2026-12-04')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

describe('GET /api/visits/mine?status=completed reportDate', () => {
  it('gives each Sent Report its generation date in the company time zone', async () => {
    const { tech, token } = await seedTechnicianWithToken();
    const late = await seedSentReport(tech.id, { street: '3 LATE ST', generatedAt: '2026-12-05T04:30:00.000Z', totalPrice: 30 });

    const res = await request(app)
      .get('/api/visits/mine?status=completed')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.find(visit => visit.id === late).reportDate).toBe('2026-12-04');
  });
});
