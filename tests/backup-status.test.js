// Backup-age warning (HOME-SCREEN-SPEC §2.6): Dispatch warns when the newest
// successful backup in the backup job's log is older than 26 h.
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const app = require('../src/index');
const { pool: appPool } = require('../src/db/pool');
const { pool, truncateTables } = require('./helpers/db');
const { seedDispatcherWithToken, seedTechnicianWithToken } = require('./helpers/seeds');

beforeEach(truncateTables);
afterEach(() => { delete process.env.BACKUP_LOG_PATH; });
afterAll(async () => Promise.all([pool.end(), appPool.end()]));

const logLine = (date, ok = true) => {
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return ok ? `${stamp} backup ok: fieldops-x.dump, photos-x.tar.gz` : `${stamp} something else`;
};
function writeLog(lines) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'backup-log-')), 'backup.log');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  process.env.BACKUP_LOG_PATH = file;
}
const status = token => request(app).get('/api/dispatch/backup-status').set('Authorization', `Bearer ${token}`);
const hoursAgo = h => new Date(Date.now() - h * 3600 * 1000);

describe('GET /api/dispatch/backup-status', () => {
  it('is not stale when the newest successful backup is under 26 h old', async () => {
    const { token } = await seedDispatcherWithToken();
    writeLog([logLine(hoursAgo(80)), logLine(hoursAgo(3)), logLine(hoursAgo(1), false)]);
    const res = await status(token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ configured: true, stale: false });
    expect(Math.abs(new Date(res.body.lastSuccessAt) - hoursAgo(3))).toBeLessThan(2000);
  });

  it('is stale past 26 h, and when no backup succeeded or the log is missing', async () => {
    const { token } = await seedDispatcherWithToken();
    writeLog([logLine(hoursAgo(27))]);
    expect((await status(token)).body).toMatchObject({ configured: true, stale: true });
    writeLog([logLine(hoursAgo(1), false)]);
    expect((await status(token)).body).toMatchObject({ configured: true, stale: true, lastSuccessAt: null });
    process.env.BACKUP_LOG_PATH = path.join(os.tmpdir(), 'no-such-backup.log');
    expect((await status(token)).body).toMatchObject({ configured: true, stale: true, lastSuccessAt: null });
  });

  it('warns nothing where no backup job is configured (development), and is Dispatch only', async () => {
    const { token } = await seedDispatcherWithToken();
    expect((await status(token)).body).toEqual({ configured: false, stale: false, lastSuccessAt: null });
    const { token: techToken } = await seedTechnicianWithToken();
    expect((await status(techToken)).status).toBe(403);
  });
});
