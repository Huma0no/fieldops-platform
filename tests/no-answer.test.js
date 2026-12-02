// Day 5 (D5-01): a phone can look online (VPN up, weak signal) while the server
// never answers. No FieldOps action may wait on that (OFFLINE-FIRST-CONTRACT.md).
const fs = require('fs/promises');
const path = require('path');
const vm = require('vm');

const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const read = file => fs.readFile(path.join(__dirname, '../frontend', file), 'utf8');
const noAnswer = () => Object.assign(new Error('signal timed out'), { name: 'TimeoutError' });

describe('API client time limits', () => {
  let client;
  let calls;
  const realFetch = globalThis.fetch;

  beforeEach(async () => {
    client = await import(asModule(`${await read('shared/api.js')}\n// ${Math.random()}`));
    calls = [];
    // Never answers; only an abort signal ends it, like a dead connection.
    globalThis.fetch = (url, init) => new Promise((_, reject) => {
      calls.push(init);
      init.signal?.addEventListener('abort', () => reject(init.signal.reason));
    });
  });
  afterEach(() => { globalThis.fetch = realFetch; });

  it('gives up on an unanswered request as a network failure (no HTTP status)', async () => {
    for (const attempt of [
      () => client.api.get('/x', { timeoutMs: 20 }),
      () => client.api.post('/x', {}, { timeoutMs: 20 }),
      () => client.api.upload('/x', new FormData(), { timeoutMs: 20 }),
    ]) {
      const error = await attempt().catch(e => e);
      expect(error.name).toBe('TimeoutError');
      expect(error.status).toBeUndefined();
    }
  });

  it('limits every FieldOps read by default, and nothing in Dispatch (PDF reading is slow)', () => {
    void client.api.get('/x').catch(() => {});
    void client.api.post('/x', {}).catch(() => {});
    client.setApiApp('dispatch');
    void client.api.get('/x').catch(() => {});
    void client.api.upload('/x', new FormData()).catch(() => {});
    expect(calls.map(init => Boolean(init.signal))).toEqual([true, false, false, false]);
  });
});

describe('Start with no answer', () => {
  let starts;
  const storage = () => {
    const data = new Map();
    return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  };

  beforeAll(async () => {
    starts = await import(asModule((await read('pwa/src/lib/pending-starts.mjs'))
      .replace("'../../../shared/api.js'", `'${asModule('export const api = { post: (...args) => globalThis.__startPost(...args) };')}'`)
      .replace("'./db.js'", `'${asModule('export const getActiveTechnicianId = () => null; export const getLocalVisitDraft = async () => null; export const saveLocalVisitDraft = async () => {};')}'`)));
  });

  it('waits a few seconds for a downloaded call, then starts it on the phone', async () => {
    const store = storage();
    const saved = [];
    let options;
    globalThis.__startPost = async (_path, _body, opts) => { options = opts; throw noAnswer(); };
    await starts.startVisitLocalFirst('v-1', {
      storage: store, technicianId: 't-1', getDraft: async () => ({ id: 'v-1', status: 'assigned' }), saveDraft: async d => saved.push(d.status),
    });
    expect(options.timeoutMs).toBeLessThanOrEqual(5000);
    expect(saved).toEqual(['in_progress']);
    expect(starts.readPendingStarts(store, 't-1')).toEqual(['v-1']);
  });

  it('limits a call that was never downloaded and the later delivery too', async () => {
    const limits = [];
    globalThis.__startPost = async (_path, _body, opts) => { limits.push(opts?.timeoutMs); throw noAnswer(); };
    const store = storage();
    await expect(starts.startVisitLocalFirst('v-2', { storage: store, technicianId: 't-1', getDraft: async () => null })).rejects.toThrow('timed out');
    starts.recordPendingStart(store, 't-1', 'v-1');
    await starts.flushPendingStarts({ storage: store, technicianId: 't-1' });
    expect(limits).toEqual([expect.any(Number), expect.any(Number)]);
    expect(starts.readPendingStarts(store, 't-1')).toEqual(['v-1']);
  });

  it('shows a started call as in progress until the server knows', async () => {
    const { withPendingStarts } = await import('../frontend/pwa/src/lib/my-calls-visit.mjs');
    expect(withPendingStarts([{ id: 'a', status: 'assigned' }, { id: 'b', status: 'assigned' }], ['a']))
      .toEqual([{ id: 'a', status: 'in_progress' }, { id: 'b', status: 'assigned' }]);
  });
});

describe('photo upload with no answer', () => {
  it('tries again after a successful sync, but does not resend a rejected photo on every sync', async () => {
    const sends = [];
    globalThis.window = new EventTarget();
    globalThis.__photoSend = async (_path, _form, opts) => { sends.push(opts?.timeoutMs); throw noAnswer(); };
    const photos = await import(asModule((await read('pwa/src/lib/photo-upload.mjs'))
      .replace("'../../../shared/api.js'", `'${asModule('export const api = { upload: (...args) => globalThis.__photoSend(...args) };')}'`)
      .replace("'./db.js'", `'${asModule(`export const getActiveTechnicianId = () => 't-1';
        export const getPendingPhotos = async () => [{ id: 1, photoId: 'p', visitId: 'v', blob: new Blob(['x']), slug: 's', tag: 'FAN', category: 'fan_speed' }];
        export const markPhotoUploaded = async () => {}; export const deleteUploadedPhotosBefore = async () => {}; export const savePendingPhoto = async () => {};`)}'`)));
    const settle = () => new Promise(resolve => setTimeout(resolve, 30));
    const realSetTimeout = globalThis.setTimeout;
    const spy = jest.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms) => (ms >= 60000 ? 0 : realSetTimeout(fn, ms)));
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      photos.startPhotoUploadRetry(); await settle();
      expect(sends).toEqual([expect.any(Number)]);
      globalThis.__photoSend = async () => { sends.push('rejected'); throw Object.assign(new Error('no'), { status: 409 }); };
      window.dispatchEvent(new Event('sync:update')); await settle();
      window.dispatchEvent(new Event('sync:update')); await settle();
      expect(sends.slice(1)).toEqual(['rejected']);
    } finally {
      spy.mockRestore(); errors.mockRestore(); delete globalThis.window;
    }
  });
});

describe('service worker with no answer', () => {
  // The page's own time limit does not end the worker's copy of the request;
  // dead ones used up the browser's connections, so nothing loaded on reconnect.
  async function apiRequest(fetchStub) {
    const listeners = {};
    const context = vm.createContext({
      self: { addEventListener: (type, fn) => { listeners[type] = fn; }, location: { origin: 'http://x' } },
      caches: { match: async () => undefined }, fetch: fetchStub, Response, URL, AbortController, clearTimeout,
      setTimeout: (fn, ms) => setTimeout(fn, ms / 1000),
    });
    vm.runInContext(await read('pwa/sw.js'), context);
    let answer;
    listeners.fetch({ request: { method: 'GET', url: 'http://x/api/visits/mine' }, respondWith: promise => { answer = promise; } });
    return answer;
  }

  it('ends a request the server never answers', async () => {
    let signal;
    const response = await apiRequest((_request, init) => new Promise((_, reject) => {
      signal = init.signal;
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    expect(signal.aborted).toBe(true);
    expect(response.status).toBe(503);
  });

  it('does not cut a slow download once the server has answered', async () => {
    let signal;
    await apiRequest(async (_request, init) => { signal = init.signal; return new Response('photo'); });
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(signal.aborted).toBe(false);
  });
});
