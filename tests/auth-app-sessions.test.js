// PP-04: per-app sessions. Own file: login attempts count against the
// in-memory per-IP limit of the app instance this file loads.
const request = require('supertest');
const crypto = require('crypto');
const app = require('../src/index');
const auth = require('../src/routes/auth');
const { pool: appPool } = require('../src/db/pool');
const { pool, truncateTables } = require('./helpers/db');

beforeEach(truncateTables);
afterAll(async () => Promise.all([pool.end(), appPool.end()]));

async function seedAccount({ role = 'technician', password = 'TemporaryPassword123!' } = {}) {
  const username = `user-${crypto.randomBytes(4).toString('hex')}`;
  const passwordHash = await auth.hashPassword(password);
  const result = await pool.query(
    `INSERT INTO technicians (id, name, role, is_active, created_at, username, password_hash, must_change_password)
     VALUES (gen_random_uuid()::text, $1, $2, true, $3, $4, $5, false) RETURNING id, username, role`,
    [`Test ${role}`, role, new Date().toISOString(), username, passwordHash]
  );
  return { ...result.rows[0], password };
}

async function login(account) {
  return request(app).post('/api/auth/login').send({ username: account.username, password: account.password });
}

describe('per-app sessions in one browser (PP-04)', () => {
  const cookieOf = (response, name) => {
    const header = (response.headers['set-cookie'] ?? []).find(c => c.startsWith(`${name}=`));
    return header ? header.split(';')[0] : null;
  };

  it('keeps a Dispatch sign-in and a FieldOps sign-in apart', async () => {
    const owner = await seedAccount({ role: 'owner' });
    const tech = await seedAccount({ role: 'technician' });
    const dispatchLogin = await request(app).post('/api/auth/login').set('X-FieldOps-App', 'dispatch')
      .send({ username: owner.username, password: owner.password });
    const fieldopsLogin = await login(tech);
    const dispatchCookie = cookieOf(dispatchLogin, 'dispatch_session');
    const fieldopsCookie = cookieOf(fieldopsLogin, 'fieldops_session');
    expect(dispatchCookie).toBeTruthy();
    expect(cookieOf(dispatchLogin, 'fieldops_session')).toBeNull();
    expect(fieldopsCookie).toBeTruthy();

    // One browser sends both cookies; each app is answered as its own account.
    const both = `${dispatchCookie}; ${fieldopsCookie}`;
    const asDispatch = await request(app).get('/api/auth/me').set('Cookie', both).set('X-FieldOps-App', 'dispatch');
    const asFieldops = await request(app).get('/api/auth/me').set('Cookie', both);
    expect(asDispatch.body.user.id).toBe(owner.id);
    expect(asFieldops.body.user.id).toBe(tech.id);
    // Links that cannot send headers (Dispatch photo <img>) name the app in the query.
    expect((await request(app).get('/api/auth/me?app=dispatch').set('Cookie', both)).body.user.id).toBe(owner.id);

    // A Dispatch-only browser is not signed in to FieldOps.
    expect((await request(app).get('/api/auth/me').set('Cookie', dispatchCookie)).status).toBe(401);

    // Signing out of Dispatch clears only Dispatch.
    const logout = await request(app).post('/api/auth/logout').set('Cookie', both)
      .set('X-FieldOps-App', 'dispatch').set('X-FieldOps-Request', '1').send({});
    expect(logout.status).toBe(200);
    expect(cookieOf(logout, 'dispatch_session')).toMatch(/^dispatch_session=$/);
    expect(cookieOf(logout, 'fieldops_session')).toBeNull();
    expect((await request(app).get('/api/auth/me').set('Cookie', both)).body.user.id).toBe(tech.id);
    expect((await request(app).get('/api/auth/me').set('Cookie', both).set('X-FieldOps-App', 'dispatch')).status).toBe(401);
  });
});

