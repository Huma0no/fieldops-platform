const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pool, truncateTables } = require('./helpers/db');
const { seedTechnicianWithToken, seedCompletedVisit } = require('./helpers/seeds');
const { autoClosePeriods, ensureCurrentPeriodExists } = require('../src/services/autoClose');
const { pool: servicePool } = require('../src/db/pool');

// The service reads "today" and auto-close time from Postgres now() in
// America/Chicago. Pin to a fixed Thursday, noon Chicago, so week-boundary
// assertions hold whatever day the suite runs. A test may move fixedNow to
// check boundary timestamps.
const FIXED_TODAY = '2026-11-19';
const DEFAULT_NOW = `${FIXED_TODAY}T18:00:00Z`;
let fixedNow = DEFAULT_NOW;

beforeAll(() => {
  const query = servicePool.query.bind(servicePool);
  jest.spyOn(servicePool, 'query').mockImplementation((text, ...rest) =>
    query(typeof text === 'string'
      ? text.replaceAll('CURRENT_DATE', `DATE '${FIXED_TODAY}'`).replaceAll('now()', `TIMESTAMPTZ '${fixedNow}'`)
      : text, ...rest));
});
beforeEach(() => { fixedNow = DEFAULT_NOW; });
beforeEach(truncateTables);
afterAll(() => {
  jest.restoreAllMocks();
  return pool.end();
});

async function seedPayPeriod(weekStart, weekEnd, status = 'open') {
  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO pay_periods (id, week_start, week_end, status) VALUES ($1, $2, $3, $4)`,
    [id, weekStart, weekEnd, status]
  );
  return id;
}

// Independent re-implementation of the Monday-of-week math, so the tests
// verify behavior rather than mirror the implementation's internals.
function mondayOf(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
}

function toDateStr(date) {
  return date.toISOString().slice(0, 10);
}

async function currentMonday() {
  return mondayOf(new Date(FIXED_TODAY));
}

describe('autoClosePeriods', () => {
  it('closes overdue open periods and expires their open corrections', async () => {
    const { tech } = await seedTechnicianWithToken();
    // week_end more than 3 days in the past — overdue
    const periodId = await seedPayPeriod('2020-01-06', '2020-01-12', 'open');

    const { visitId } = await seedCompletedVisit({ technicianId: tech.id });
    await pool.query(
      `UPDATE visits SET completed_at = '2020-01-08T10:00:00Z', total_price = 200 WHERE id = $1`,
      [visitId]
    );

    const corrId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO corrections (id, visit_id, initiator_id, origin, request_message, status, requested_at)
       VALUES ($1, $2, $3, 'technician_requested', 'msg', 'open', $4)`,
      [corrId, visitId, tech.id, new Date().toISOString()]
    );

    await autoClosePeriods();

    const period = await pool.query('SELECT status FROM pay_periods WHERE id = $1', [periodId]);
    expect(period.rows[0].status).toBe('closed');

    const line = await pool.query('SELECT * FROM pay_period_lines WHERE period_id = $1 AND technician_id = $2', [periodId, tech.id]);
    expect(line.rows).toHaveLength(1);
    expect(line.rows[0].gross_amount).toBe(200);

    const corr = await pool.query('SELECT status FROM corrections WHERE id = $1', [corrId]);
    expect(corr.rows[0].status).toBe('expired');
  });

  it('assigns visits by their Chicago completion date, Monday through Sunday inclusive', async () => {
    const { tech } = await seedTechnicianWithToken();
    const periodId = await seedPayPeriod('2026-03-02', '2026-03-08', 'open');
    async function visitAt(completedAt, price) {
      const { visitId } = await seedCompletedVisit({ technicianId: tech.id });
      await pool.query('UPDATE visits SET completed_at = $1, total_price = $2 WHERE id = $3', [completedAt, price, visitId]);
      return visitId;
    }
    await visitAt('2026-03-02T05:00:00Z', 1);  // Sun Mar 1, 11 pm Chicago: previous week
    await visitAt('2026-03-02T06:30:00Z', 2);  // Mon 00:30 Chicago
    const saturdayEvening = await visitAt('2026-03-08T01:00:00Z', 4); // Sat 7 pm Chicago
    await visitAt('2026-03-09T04:00:00Z', 8);  // Sun 11 pm Chicago (after DST change)
    await visitAt('2026-03-09T05:30:00Z', 16); // Mon Mar 9, 00:30 Chicago: next week
    const corrId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO corrections (id, visit_id, initiator_id, origin, request_message, status, requested_at)
       VALUES ($1, $2, $3, 'technician_requested', 'msg', 'open', $4)`,
      [corrId, saturdayEvening, tech.id, new Date().toISOString()]
    );

    await autoClosePeriods();

    const line = await pool.query('SELECT gross_amount FROM pay_period_lines WHERE period_id = $1 AND technician_id = $2', [periodId, tech.id]);
    expect(line.rows[0].gross_amount).toBe(14);
    const corr = await pool.query('SELECT status FROM corrections WHERE id = $1', [corrId]);
    expect(corr.rows[0].status).toBe('expired');
  });

  // LEDGER-SPEC "Auto-close cutoff": Wednesday >= 18:00 America/Chicago.
  // Week Nov 9-15 2026 (CST, UTC-6); Wednesday is Nov 18 (18:00 CST = Nov 19 00:00Z).
  it.each([
    ['Tuesday 7 pm Chicago (already Wednesday UTC)', '2026-11-18T01:00:00Z', 'open'],
    ['Wednesday 00:30 Chicago', '2026-11-18T06:30:00Z', 'open'],
    ['Wednesday 17:59 Chicago', '2026-11-18T23:59:00Z', 'open'],
    ['Wednesday 18:00 Chicago', '2026-11-19T00:00:00Z', 'closed'],
    ['Wednesday 18:15 Chicago', '2026-11-19T00:15:00Z', 'closed'],
  ])('auto-close cutoff (CST): %s', async (_label, now, status) => {
    fixedNow = now;
    const periodId = await seedPayPeriod('2026-11-09', '2026-11-15', 'open');

    await autoClosePeriods();

    const period = await pool.query('SELECT status FROM pay_periods WHERE id = $1', [periodId]);
    expect(period.rows[0].status).toBe(status);
  });

  // Week Jul 6-12 2026 (CDT, UTC-5); Wednesday is Jul 15 (18:00 CDT = Jul 15 23:00Z).
  it.each([
    ['Wednesday 17:59 CDT', '2026-07-15T22:59:00Z', 'open'],
    ['Wednesday 18:00 CDT', '2026-07-15T23:00:00Z', 'closed'],
  ])('auto-close cutoff (CDT): %s', async (_label, now, status) => {
    fixedNow = now;
    const periodId = await seedPayPeriod('2026-07-06', '2026-07-12', 'open');

    await autoClosePeriods();

    const period = await pool.query('SELECT status FROM pay_periods WHERE id = $1', [periodId]);
    expect(period.rows[0].status).toBe(status);
  });

  it('does not touch periods that are not yet overdue', async () => {
    const future = addDays(new Date(FIXED_TODAY), 30);
    const weekEnd = future.toISOString().slice(0, 10);
    const periodId = await seedPayPeriod(weekEnd, weekEnd, 'open');

    await autoClosePeriods();

    const period = await pool.query('SELECT status FROM pay_periods WHERE id = $1', [periodId]);
    expect(period.rows[0].status).toBe('open');
  });
});

describe('ensureCurrentPeriodExists', () => {
  it('creates the current week\'s row when none exists', async () => {
    await ensureCurrentPeriodExists();

    const all = await pool.query('SELECT week_start, week_end, status FROM pay_periods');
    expect(all.rows).toHaveLength(1);

    const monday = await currentMonday();
    expect(all.rows[0].week_start).toBe(toDateStr(monday));
    expect(all.rows[0].week_end).toBe(toDateStr(addDays(monday, 6)));
    expect(all.rows[0].status).toBe('open');
  });

  it('attaches each pending correction adjustment when it creates the next open period', async () => {
    const technician = (await pool.query(
      `INSERT INTO technicians (id, name, role, is_active, created_at)
       VALUES (gen_random_uuid()::text, 'Pending-adjustment tech', 'technician', true, now()::text)
       RETURNING id`
    )).rows[0];
    const adjustmentId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO pay_period_adjustments (id, technician_id, delta_amount, status, created_at)
       VALUES ($1, $2, -25, 'pending', now()::text)`, [adjustmentId, technician.id]
    );
    await ensureCurrentPeriodExists();
    const adjustment = (await pool.query('SELECT status, destination_pay_period_id, applied_at FROM pay_period_adjustments WHERE id = $1', [adjustmentId])).rows[0];
    expect(adjustment.status).toBe('applied');
    expect(adjustment.destination_pay_period_id).toBeTruthy();
    expect(adjustment.applied_at).toBeTruthy();
    await ensureCurrentPeriodExists();
    expect((await pool.query('SELECT count(*)::int AS count FROM pay_period_adjustments WHERE id = $1', [adjustmentId])).rows[0].count).toBe(1);
  });

  it('is idempotent — calling it twice in the same week creates no duplicate row', async () => {
    await ensureCurrentPeriodExists();
    await ensureCurrentPeriodExists();

    const all = await pool.query('SELECT * FROM pay_periods');
    expect(all.rows).toHaveLength(1);
  });

  it('backfills every missing week between the last existing row and the current week', async () => {
    const monday = await currentMonday();
    const threeWeeksAgo = addDays(monday, -21);
    await seedPayPeriod(toDateStr(threeWeeksAgo), toDateStr(addDays(threeWeeksAgo, 6)), 'paid');

    await ensureCurrentPeriodExists();

    const all = await pool.query('SELECT week_start, status FROM pay_periods ORDER BY week_start');
    const weekStarts = all.rows.map((r) => r.week_start);
    expect(weekStarts).toEqual([
      toDateStr(threeWeeksAgo),
      toDateStr(addDays(threeWeeksAgo, 7)),
      toDateStr(addDays(threeWeeksAgo, 14)),
      toDateStr(monday),
    ]);
    // Newly backfilled weeks are open; the pre-existing row is untouched.
    expect(all.rows.find((r) => r.week_start === toDateStr(threeWeeksAgo)).status).toBe('paid');
    expect(all.rows.find((r) => r.week_start === toDateStr(addDays(threeWeeksAgo, 7))).status).toBe('open');
    expect(all.rows.find((r) => r.week_start === toDateStr(addDays(threeWeeksAgo, 14))).status).toBe('open');
    expect(all.rows.find((r) => r.week_start === toDateStr(monday)).status).toBe('open');
  });

  it('does not modify any field on an existing row', async () => {
    const monday = await currentMonday();
    const id = await seedPayPeriod(toDateStr(monday), toDateStr(addDays(monday, 6)), 'closed');
    await pool.query('UPDATE pay_periods SET gross_total = 500, paid_at = $1 WHERE id = $2', ['2026-01-01T00:00:00Z', id]);
    const before = (await pool.query('SELECT * FROM pay_periods WHERE id = $1', [id])).rows[0];

    await ensureCurrentPeriodExists();

    const after = (await pool.query('SELECT * FROM pay_periods WHERE id = $1', [id])).rows[0];
    expect(after).toEqual(before);
  });

  it('a backfilled old week gets closed by autoClosePeriods in the same job run', async () => {
    const monday = await currentMonday();
    const threeWeeksAgo = addDays(monday, -21);
    await seedPayPeriod(toDateStr(threeWeeksAgo), toDateStr(addDays(threeWeeksAgo, 6)), 'paid');

    await ensureCurrentPeriodExists();
    await autoClosePeriods();

    const rows = (await pool.query('SELECT week_start, status FROM pay_periods ORDER BY week_start')).rows;
    // The two backfilled weeks strictly before the current week are now overdue and closed.
    expect(rows[1].status).toBe('closed');
    expect(rows[2].status).toBe('closed');
    // The current week is not yet overdue.
    expect(rows[3].week_start).toBe(toDateStr(monday));
    expect(rows[3].status).toBe('open');
  });

  it('computes currentMonday using America/Chicago date on Sunday evening (already Monday UTC)', async () => {
    // Sunday Nov 15, 20:00 CST = Monday Nov 16, 02:00 UTC
    fixedNow = '2026-11-16T02:00:00Z';

    await ensureCurrentPeriodExists();

    const all = await pool.query('SELECT week_start, week_end FROM pay_periods');
    expect(all.rows).toEqual([{ week_start: '2026-11-09', week_end: '2026-11-15' }]);
  });

  it('re-aligns cursor to Monday-Sunday even if an earlier row started on Sunday', async () => {
    // Seed a misaligned Sun-Sat row (Sun Nov 8 - Sat Nov 14)
    await seedPayPeriod('2026-11-08', '2026-11-14', 'closed');

    await ensureCurrentPeriodExists();

    const all = await pool.query('SELECT week_start, week_end FROM pay_periods ORDER BY week_start');
    const created = all.rows.filter((r) => r.week_start !== '2026-11-08');
    expect(created).toEqual([
      { week_start: '2026-11-09', week_end: '2026-11-15' },
      { week_start: '2026-11-16', week_end: '2026-11-22' },
    ]);
  });
});

describe('Ledger UI formatRange (Mon-Sun UTC date-only formatting)', () => {
  function extractFormatRange(relPath) {
    const src = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
    const match = src.match(/(?:export\s+)?function\s+formatRange\s*\([\s\S]*?\n\}/);
    if (!match) throw new Error(`formatRange not found in ${relPath}`);
    const fnBody = match[0].replace(/^export\s+/, '');
    return new Function(`${fnBody}; return formatRange;`)();
  }

  it.each([
    'frontend/dispatch/src/screens/PayPeriods.jsx',
    'frontend/pwa/src/screens/pay.js',
  ])('%s formats Mon-Sun date-only strings without shifting back a day', (relPath) => {
    const formatRange = extractFormatRange(relPath);
    expect(formatRange('2026-12-07', '2026-12-13')).toBe('Dec 7 – Dec 13');
    expect(formatRange('2026-12-14', '2026-12-20')).toBe('Dec 14 – Dec 20');
    expect(formatRange('2026-12-28', '2027-01-03')).toBe('Dec 28 – Jan 3');
    expect(formatRange(null, '2026-12-13')).toBe('—');
  });
});
