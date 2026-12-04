const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const guidedDir = path.join(__dirname, '../frontend/guided');
const listed = dir => JSON.parse(fs.readFileSync(path.join(guidedDir, dir, 'index.json'), 'utf8'));

function walk (dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full, base) : [path.relative(base, full)];
  });
}

describe('Standalone Guided build', () => {
  let buildGuided, out, files, read;

  beforeAll(async () => {
    ({ buildGuided } = await import('../scripts/build-guided.mjs'));
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'guided-build-'));
    await buildGuided(out);
    files = walk(out).sort();
    read = file => fs.readFileSync(path.join(out, file), 'utf8');
  });
  afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

  it('ships only what the standalone page needs', () => {
    const expected = [
      'index.html', 'standalone.js', 'guided.js', 'manifest.webmanifest', 'sw.js', '_headers',
      'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
      'shared/i18n.js', 'shared/tokens.css',
      ...fs.readdirSync(path.join(guidedDir, 'src')).filter(file => file.endsWith('.mjs')).map(file => `src/${file}`),
      'data/catalog.snapshot.json',
      'data/profiles/index.json', ...listed('data/profiles').map(file => `data/profiles/${file}`),
      'data/rules/index.json', ...listed('data/rules').map(file => `data/rules/${file}`),
    ].sort();
    expect(files).toEqual(expected);
  });

  it('holds no secrets, prices, manuals, legacy fixtures or FieldOps API calls', () => {
    expect(files.filter(file => /(^|\/)\.env|manual|legacy|\.pdf$|\.sql$/i.test(file))).toEqual([]);
    const text = files.filter(file => !file.endsWith('.png')).map(file => [file, read(file)]);
    for (const [file, content] of text) {
      expect([file, /price/i.test(content)]).toEqual([file, false]);
      expect([file, /postgres(ql)?:\/\/|DATABASE_URL|PASSWORD|SECRET|API_KEY|PRIVATE KEY/.test(content)]).toEqual([file, false]);
      expect([file, /['"`]\/api\//.test(content)]).toEqual([file, false]);
    }
  });

  it('precaches every file of the build in its own versioned service worker', () => {
    const sw = read('sw.js');
    const precached = JSON.parse(sw.match(/const PRECACHE = (\[[^\]]*\])/)[1]);
    expect(precached.sort()).toEqual(files.filter(file => !['sw.js', '_headers'].includes(file)).map(file => `./${file}`).concat('./').sort());
    expect(sw).toMatch(/const CACHE = 'guided-[0-9a-f]{12}'/);
    expect(sw).not.toMatch(/fieldops-shell/);
  });

  it('changes the cache version when any shipped file changes', async () => {
    const version = dir => fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').match(/const CACHE = '([^']+)'/)[1];
    const again = fs.mkdtempSync(path.join(os.tmpdir(), 'guided-build-'));
    try {
      await buildGuided(again);
      expect(version(again)).toBe(version(out));
      await buildGuided(again, { transform: (file, content) => (file === 'guided.js' ? `${content}\n// changed\n` : content) });
      expect(version(again)).not.toBe(version(out));
    } finally {
      fs.rmSync(again, { recursive: true, force: true });
    }
  });

  it('is not indexed and never long-caches the page or the service worker', () => {
    expect(read('index.html')).toContain('<meta name="robots" content="noindex, nofollow" />');
    const headers = read('_headers');
    expect(headers).toMatch(/^\/\*\n {2}X-Robots-Tag: noindex, nofollow$/m);
    for (const route of ['/', '/index.html', '/sw.js', '/manifest.webmanifest']) {
      expect(headers).toMatch(new RegExp(`^${route.replace(/[.*/]/g, '\\$&')}\\n  Cache-Control: no-cache$`, 'm'));
    }
    // Netlify serves .webmanifest as octet-stream unless told.
    expect(headers).toMatch(/^\/manifest\.webmanifest\n  Cache-Control: no-cache\n  Content-Type: application\/manifest\+json$/m);
  });

  it('installs as "Guided" from the page and registers the service worker only over HTTPS', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'));
    expect(manifest).toMatchObject({ name: 'Guided', short_name: 'Guided', start_url: './', display: 'standalone' });
    for (const icon of manifest.icons) expect(files).toContain(icon.src);
    expect(read('index.html')).toContain('<link rel="manifest" href="./manifest.webmanifest" />');
    expect(read('index.html')).toContain('<script type="module" src="./standalone.js"></script>');
    expect(read('standalone.js')).toMatch(/location\.protocol === 'https:'[\s\S]*register\('\.\/sw\.js'\)/);
  });

  it('ends the page above the host badge while the badge is on the page', () => {
    expect(read('index.html')).toContain('body.host-badge #guided { height: calc(100% - 64px); height: calc(100dvh - 64px); }');
    expect(read('standalone.js')).toMatch(/classList\.toggle\('host-badge', Boolean\(document\.getElementById\('nl-badge-frame'\)\)\)/);
  });
});
