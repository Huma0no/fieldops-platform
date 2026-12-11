// Call location on the phone (docs/shared/PHOTOS-GPS-INTEGRATIONS.md, Call
// location; docs/OFFLINE-FIRST-CONTRACT.md, Local Visit Draft).
const fs = require('fs/promises');
const path = require('path');

let calls;
let myCalls;
let drafts;

function asModule(source) {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

beforeAll(async () => {
  const read = file => fs.readFile(path.join(__dirname, '../frontend/pwa/src/lib', file), 'utf8');
  const source = (await read('call-location.mjs'))
    .replace("'../../../shared/api.js'", `'${asModule('export const api = {};')}'`)
    .replace("'./db.js'", `'${asModule('export const getActiveTechnicianId = () => null; export const getLocalVisitDraft = async () => null; export const saveLocalVisitDraft = async () => {};')}'`)
    .replace("'./photo-location.mjs'", `'${asModule(await read('photo-location.mjs'))}'`);
  calls = await import(asModule(source));
  myCalls = await import('../frontend/pwa/src/lib/my-calls-visit.mjs');
  drafts = await import('../frontend/pwa/src/lib/workspace-visit.mjs');
});

function memoryStorage() {
  const data = new Map();
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

const offline = () => Promise.reject(new TypeError('Failed to fetch'));
const AT = '2026-12-10T15:14:00.000Z';
const OLD = { lat: 29.4795, lon: -95.7643, capturedAt: '2026-12-09T14:00:00.000Z' };

function phone(storage, draft, extra = {}) {
  const saved = [];
  return {
    saved,
    options: {
      storage, technicianId: 'tech-1', now: () => AT, send: offline,
      getDraft: async () => draft, saveDraft: async d => saved.push(structuredClone(d)),
      ...extra,
    },
  };
}

describe('Start captures the call location', () => {
  it('saves it in the draft and queues it when the call has none', async () => {
    const storage = memoryStorage();
    const draft = { id: 'visit-1', status: 'in_progress', location: null };
    const { saved, options } = phone(storage, draft);
    const location = await calls.markCallLocation('visit-1', { ...options, reading: Promise.resolve({ lat: 30.1, lon: -95.4 }) });
    expect(location).toEqual({ lat: 30.1, lon: -95.4, capturedAt: AT });
    expect(saved).toEqual([{ ...draft, location }]);
    expect(calls.readPendingLocations(storage, 'tech-1')).toEqual({ 'visit-1': { ...location, replace: false } });
  });

  it('never replaces a location the call already has', async () => {
    const storage = memoryStorage();
    const position = jest.fn(async () => ({ lat: 30.1, lon: -95.4 }));
    const { saved, options } = phone(storage, { id: 'visit-1', location: OLD }, { position });
    expect(await calls.markCallLocation('visit-1', options)).toEqual(OLD);
    expect(position).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
    expect(calls.readPendingLocations(storage, 'tech-1')).toEqual({});
    // Without a draft, the server's location counts too.
    const noDraft = phone(storage, null, { position });
    expect(await calls.markCallLocation('visit-2', { ...noDraft.options, current: OLD })).toEqual(OLD);
    expect(position).not.toHaveBeenCalled();
  });

  it('saves nothing when the phone gives no reading in time', async () => {
    const storage = memoryStorage();
    const { saved, options } = phone(storage, { id: 'visit-1', location: null });
    expect(await calls.markCallLocation('visit-1', { ...options, reading: Promise.resolve(null) })).toBeNull();
    expect(saved).toEqual([]);
    expect(calls.readPendingLocations(storage, 'tech-1')).toEqual({});
  });
});

describe('Capture while the Workspace saves', () => {
  it('keeps an edit saved during the reading (the draft is read again before saving)', async () => {
    const storage = memoryStorage();
    const before = { id: 'visit-1', notes: '', location: null };
    const during = { id: 'visit-1', notes: 'Saved while locating', location: null };
    const reads = [before, during];
    const { saved, options } = phone(storage, null, { getDraft: async () => reads.shift() ?? during });
    const location = await calls.markCallLocation('visit-1', { ...options, replace: true, reading: Promise.resolve({ lat: 30.1, lon: -95.4 }) });
    expect(saved).toEqual([{ id: 'visit-1', notes: 'Saved while locating', location }]);
  });
});

describe('Mark again', () => {
  it('replaces the location and sends it as a replacement', async () => {
    const storage = memoryStorage();
    const sent = [];
    const { saved, options } = phone(storage, { id: 'visit-1', location: OLD }, {
      position: async () => ({ lat: 30.1, lon: -95.4 }),
      send: async (id, body) => { sent.push([id, body]); return body; },
    });
    const location = await calls.markCallLocation('visit-1', { ...options, replace: true });
    expect(location).toEqual({ lat: 30.1, lon: -95.4, capturedAt: AT });
    expect(saved[0].location).toEqual(location);
    await new Promise(setImmediate);
    expect(sent).toEqual([['visit-1', { ...location, replace: true }]]);
    expect(calls.readPendingLocations(storage, 'tech-1')).toEqual({});
  });
});

describe('Offline capture, sent later', () => {
  it('keeps the location while offline and sends it once the server answers', async () => {
    const storage = memoryStorage();
    const { options } = phone(storage, { id: 'visit-1', location: null });
    const location = await calls.markCallLocation('visit-1', { ...options, reading: Promise.resolve({ lat: 30.1, lon: -95.4 }) });
    await new Promise(setImmediate);
    expect(calls.readPendingLocations(storage, 'tech-1')['visit-1']).toEqual({ ...location, replace: false });

    await calls.flushPendingLocations({ storage, technicianId: 'tech-1', send: offline });
    expect(calls.readPendingLocations(storage, 'tech-1')['visit-1']).toBeDefined();

    const sent = [];
    await calls.flushPendingLocations({ storage, technicianId: 'tech-1', send: async (id, body) => { sent.push([id, body]); } });
    expect(sent).toEqual([['visit-1', { ...location, replace: false }]]);
    expect(calls.readPendingLocations(storage, 'tech-1')).toEqual({});
  });

  it('drops a location the server refuses, and keeps it when signed out', async () => {
    const storage = memoryStorage();
    const { options } = phone(storage, { id: 'visit-1', location: null });
    await calls.markCallLocation('visit-1', { ...options, reading: Promise.resolve({ lat: 30.1, lon: -95.4 }) });
    await calls.flushPendingLocations({ storage, technicianId: 'tech-1', send: () => Promise.reject(Object.assign(new Error('x'), { status: 401 })) });
    expect(calls.readPendingLocations(storage, 'tech-1')['visit-1']).toBeDefined();
    await calls.flushPendingLocations({ storage, technicianId: 'tech-1', send: () => Promise.reject(Object.assign(new Error('x'), { status: 403 })) });
    expect(calls.readPendingLocations(storage, 'tech-1')).toEqual({});
  });
});

describe('Where the phone shows the call location', () => {
  it('My Calls shows the draft’s location over the server’s', () => {
    const visits = [{ id: 'visit-1', location: OLD }, { id: 'visit-2', location: null }];
    const newer = { lat: 30.1, lon: -95.4, capturedAt: AT };
    expect(myCalls.withDraftLocations(visits, [{ id: 'visit-1', location: newer }, { id: 'visit-2', location: null }]))
      .toEqual([{ id: 'visit-1', location: newer }, { id: 'visit-2', location: null }]);
  });

  it('has the row’s strings in English and Spanish', async () => {
    const { t } = await import(asModule(await fs.readFile(path.join(__dirname, '../frontend/shared/i18n.js'), 'utf8')));
    for (const key of ['mark', 'saved', 'locating', 'failed', 'view', 'again', 'cancel']) {
      expect(t(`myCalls.location.${key}`, {}, 'en')).not.toBe(`myCalls.location.${key}`);
      expect(t(`myCalls.location.${key}`, {}, 'es')).not.toBe(`myCalls.location.${key}`);
    }
    expect(t('myCalls.location.saved', { time: '9:14 am' }, 'es')).toBe('⌖ Ubicación 9:14 am · mapa');
  });

  it('a downloaded draft keeps the server’s location', () => {
    const draft = drafts.createLocalVisitDraft({ id: 'visit-1', technicianId: 'tech-1', status: 'assigned', location: OLD }, { now: AT });
    expect(draft.location).toEqual(OLD);
  });
});
