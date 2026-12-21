// Standalone Quick Charge Calc build (scripts/build-calc.mjs; docs/fieldops/CALC-SPEC.md, Hosting).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function walk (dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full, base) : [path.relative(base, full)];
  });
}

describe('Standalone Calc build', () => {
  let buildCalc, out, files, read;

  beforeAll(async () => {
    ({ buildCalc } = await import('../scripts/build-calc.mjs'));
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'calc-build-'));
    await buildCalc(out);
    files = walk(out).sort();
    read = file => fs.readFileSync(path.join(out, file), 'utf8');
  });
  afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

  it('ships only what the standalone page needs', () => {
    expect(files).toEqual([
      'index.html', 'standalone.js', 'manifest.webmanifest', 'sw.js', '_headers',
      'icons/icon-192.png', 'icons/icon-512.png',
      'shared/tokens.css',
      'src/components/calc-panel.js', 'src/lib/lineset.mjs', 'src/lib/db.js',
      'data/charge-rules.snapshot.json',
    ].sort());
  });

  it('holds no secrets, prices, database dumps or FieldOps API calls', () => {
    expect(files.filter(file => /(^|\/)\.env|\.pdf$|\.sql$|\.csv$/i.test(file))).toEqual([]);
    const text = files.filter(file => !file.endsWith('.png')).map(file => [file, read(file)]);
    for (const [file, content] of text) {
      expect([file, /price/i.test(content)]).toEqual([file, false]);
      expect([file, /postgres(ql)?:\/\/|DATABASE_URL|PASSWORD|SECRET|API_KEY|PRIVATE KEY/.test(content)]).toEqual([file, false]);
      expect([file, /['"`]\/api\//.test(content)]).toEqual([file, false]);
    }
  });

  it('ships the charge rules for every manufacturer, with the Daikin table', () => {
    const rules = JSON.parse(read('data/charge-rules.snapshot.json'));
    expect(rules.map(rule => rule.manufacturer)).toEqual(['Daikin', 'Goodman', 'Lennox', 'Trane']);
    expect(rules.find(rule => rule.manufacturer === 'Daikin').table_rows).toHaveLength(370);
    expect(rules.find(rule => rule.manufacturer === 'Goodman').rates).toHaveLength(5);
  });

  it('precaches every file of the build in its own versioned service worker', () => {
    const sw = read('sw.js');
    const precached = JSON.parse(sw.match(/const PRECACHE = (\[[^\]]*\])/)[1]);
    expect(precached.sort()).toEqual(files.filter(file => !['sw.js', '_headers'].includes(file)).map(file => `./${file}`).concat('./').sort());
    expect(sw).toMatch(/const CACHE = 'calc-[0-9a-f]{12}'/);
    expect(sw).not.toMatch(/fieldops-shell|guided-/);
  });

  it('changes the cache version when any shipped file changes', async () => {
    const version = dir => fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').match(/const CACHE = '([^']+)'/)[1];
    const again = fs.mkdtempSync(path.join(os.tmpdir(), 'calc-build-'));
    try {
      await buildCalc(again);
      expect(version(again)).toBe(version(out));
      await buildCalc(again, { transform: (file, content) => (file === 'src/lib/lineset.mjs' ? `${content}\n// changed\n` : content) });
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
    expect(headers).toMatch(/^\/manifest\.webmanifest\n  Cache-Control: no-cache\n  Content-Type: application\/manifest\+json$/m);
  });

  it('installs as "Calc", shows the panel as a full page and registers the service worker only over HTTPS', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'));
    expect(manifest).toMatchObject({ name: 'Calc', short_name: 'Calc', start_url: './', display: 'standalone' });
    for (const icon of manifest.icons) expect(files).toContain(icon.src);
    const page = read('index.html');
    expect(page).toContain('<script type="module" src="./standalone.js"></script>');
    expect(page).toContain('#calc .cp-close-btn { display: none; }');
    expect(page).toContain('body.host-badge #calc { padding-bottom: 64px; }');
    expect(read('standalone.js')).toMatch(/setCatalog\('charge-rules', rules\)/);
    expect(read('standalone.js')).toMatch(/location\.protocol === 'https:'[\s\S]*register\('\.\/sw\.js'\)/);
  });
});
