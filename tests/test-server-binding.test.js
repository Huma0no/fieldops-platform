const app = require('../src/index');
const { pool } = require('../src/db/pool');

afterAll(() => pool.end());

// Guards the jest.setup.js binding: supertest connects to 127.0.0.1, so the
// ephemeral test server must listen there, not on every interface.
it('binds the ephemeral test server to 127.0.0.1', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  expect(server.address().address).toBe('127.0.0.1');
  await new Promise(resolve => server.close(resolve));
});

// supertest wraps the app in http.createServer and listens itself; that server
// must listen on 127.0.0.1 too (Day 3: requests reached other local processes).
it('binds the server supertest starts to 127.0.0.1', async () => {
  const http = require('http');
  const request = require('supertest');
  const seen = [];
  const address = http.Server.prototype.address;
  http.Server.prototype.address = function () {
    const addr = address.call(this);
    if (addr) seen.push(addr.address);
    return addr;
  };
  try {
    expect((await request(app).get('/api/health')).status).toBe(200);
  } finally {
    http.Server.prototype.address = address;
  }
  expect(seen.length).toBeGreaterThan(0);
  expect(new Set(seen)).toEqual(new Set(['127.0.0.1']));
});
