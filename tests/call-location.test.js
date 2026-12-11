// Call location on the server (docs/shared/PHOTOS-GPS-INTEGRATIONS.md, Call
// location; DATA_MODEL.md visits.location_*).
const request = require('supertest');
const piexif = require('piexifjs');
const { createCanvas } = require('@napi-rs/canvas');
const app = require('../src/index');
const { pool: appPool } = require('../src/db/pool');
const { pool, truncateTables } = require('./helpers/db');
const { seedAssignedVisit, seedTechnicianWithToken } = require('./helpers/seeds');

beforeEach(truncateTables);
afterAll(async () => {
  await Promise.all([pool.end(), appPool.end()]);
});

const AT = '2026-12-10T15:14:00.000Z';
const putLocation = ({ visitId, token }, body) => request(app)
  .post(`/api/visits/${visitId}/location`)
  .set('Authorization', `Bearer ${token}`)
  .send(body);

describe('POST /api/visits/:id/location', () => {
  it('stores a Start capture when the call has none, and never replaces one', async () => {
    const visit = await seedAssignedVisit();
    const first = await putLocation(visit, { lat: 29.479522, lon: -95.764291, capturedAt: AT, replace: false });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ lat: 29.479522, lon: -95.764291, capturedAt: AT });

    const second = await putLocation(visit, { lat: 30, lon: -96, capturedAt: '2026-12-10T16:00:00.000Z', replace: false });
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ lat: 29.479522, lon: -95.764291, capturedAt: AT });
  });

  it('replaces the location on Mark again', async () => {
    const visit = await seedAssignedVisit();
    await putLocation(visit, { lat: 29.479522, lon: -95.764291, capturedAt: AT, replace: false });
    const again = await putLocation(visit, { lat: 30.1, lon: -95.4, capturedAt: '2026-12-10T16:00:00.000Z', replace: true });
    expect(again.body).toEqual({ lat: 30.1, lon: -95.4, capturedAt: '2026-12-10T16:00:00.000Z' });
  });

  it('is shown on My Calls and in the visit detail', async () => {
    const visit = await seedAssignedVisit();
    const none = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${visit.token}`);
    expect(none.body[0].location).toBeNull();
    await putLocation(visit, { lat: 29.479522, lon: -95.764291, capturedAt: AT, replace: true });
    const mine = await request(app).get('/api/visits/mine').set('Authorization', `Bearer ${visit.token}`);
    const detail = await request(app).get(`/api/visits/${visit.visitId}`).set('Authorization', `Bearer ${visit.token}`);
    expect(mine.body[0].location).toEqual({ lat: 29.479522, lon: -95.764291, capturedAt: AT });
    expect(detail.body.location).toEqual({ lat: 29.479522, lon: -95.764291, capturedAt: AT });
  });

  it('refuses another technician and invalid coordinates', async () => {
    const visit = await seedAssignedVisit();
    const { token: other } = await seedTechnicianWithToken({ name: 'Other-Tech' });
    expect((await putLocation({ ...visit, token: other }, { lat: 29, lon: -95, capturedAt: AT, replace: true })).status).toBe(403);
    for (const bad of [{ lat: 91, lon: 0 }, { lat: 0, lon: -181 }, { lat: 'x', lon: 0 }, { lat: 29, lon: -95, capturedAt: 'yesterday' }]) {
      expect((await putLocation(visit, { capturedAt: AT, replace: true, ...bad })).status).toBe(400);
    }
  });
});

describe('SCALE/FAN upload without coordinates', () => {
  const upload = async ({ visitId, token }) => request(app)
    .post(`/api/visits/${visitId}/photos`)
    .set('Authorization', `Bearer ${token}`)
    .field('category', 'weigh_in_scale')
    .field('tag', 'SCALE')
    .field('systemNumber', '1')
    .attach('photo', await createCanvas(16, 16).encode('jpeg'), 'scale.jpg');
  const storedGps = async ({ visitId, token }, photoId) => {
    const image = await request(app).get(`/api/visits/${visitId}/photos/${photoId}`).set('Authorization', `Bearer ${token}`);
    return piexif.load(`data:image/jpeg;base64,${Buffer.from(image.body).toString('base64')}`).GPS;
  };

  it('embeds the visit’s stored location', async () => {
    const visit = await seedAssignedVisit();
    await putLocation(visit, { lat: 29.479522, lon: -95.764291, capturedAt: AT, replace: true });
    const res = await upload(visit);
    expect(res.status).toBe(200);
    const gps = await storedGps(visit, res.body.photoId);
    expect(gps[piexif.GPSIFD.GPSLatitudeRef]).toBe('N');
    expect(gps[piexif.GPSIFD.GPSLongitudeRef]).toBe('W');
    expect(gps[piexif.GPSIFD.GPSLatitude][0]).toEqual([29, 1]);
  });

  it('stores the photo without GPS when the visit has no location', async () => {
    const visit = await seedAssignedVisit();
    const res = await upload(visit);
    expect(res.status).toBe(200);
    expect(await storedGps(visit, res.body.photoId)).toEqual({});
  });
});
