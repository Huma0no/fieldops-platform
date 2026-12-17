// Drawing safety rule (docs/fieldops/GUIDED-SPEC.md, Drawing): two different wires never
// share a run or touch, except at a terminal both land on, at a drawn splice, or as a clean
// crossing. A wire never passes over a terminal it does not land on.
const fs = require('node:fs');
const path = require('node:path');

const dataDir = path.join(__dirname, '../frontend/guided/data');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const CLEAR = 6; // wire centerlines closer than this read as touching (outline 3.6, halo 6.4)
const TERMINAL = 10; // wires that land on the same terminal may meet this close to it (pin and fan)
const STEP = 0.25;

const DAIKIN = { indoor: 'daikin.furnace.communicating.2', coil: 'daikin.coil.communicating', outdoor: 'daikin.condenser.communicating.variable', thermostat: 'daikin-one' };
const THERMOSTATS = ['honeywell-pro-wallplate', 'ecobee'];
const CONVENTIONAL_ACCESSORIES = [[], ['float-switch'], ['honeywell-dh90'], ['fin180p'], ['float-switch', 'honeywell-dh90'], ['fin180p', 'float-switch', 'honeywell-dh90']];

function conventionalSystems (profiles) {
  const coil = Object.keys(profiles).find(key => /^(goodman|daikin)\.coil\.conventional$/.test(key));
  return [
    ...['goodman.condenser.conventional.1', 'goodman.condenser.conventional.2']
      .map(outdoor => ({ name: `Goodman ${outdoor.slice(-1)}-stage`, indoor: 'goodman.furnace.conventional.1', coil, outdoor })),
    ...['1.a', '1.b', '1.c', '2.d', '1.e', '2.f']
      .map(board => ({ name: `Lennox ${board}`, indoor: `lennox.furnace.conventional.${board}`, coil: 'lennox.coil.conventional', outdoor: 'lennox.condenser.conventional.1' })),
    { name: 'Trane S8X1 + 5TXC MCB', indoor: 'trane.furnace.conventional.1', coil: 'trane.coil.conventional', outdoor: 'trane.condenser.conventional.1' },
  ];
}

function matrix (profiles) {
  const out = [];
  for (const accessories of [[], ['fin180p'], ['fin6-md'], ['aprilaire-8145'], ['float-switch'], ['fin180p', 'float-switch']]) {
    out.push({ name: `Daikin communicating ${accessories.join('+') || 'base'}`, selection: { ...DAIKIN, accessories }, ctx: { zones: 1, dapc: false } });
  }
  for (const zones of [1, 2, 3]) {
    for (const dapc of [false, true]) {
      const accessories = ['ewc-ut3000', ...(dapc ? ['ewc-dapc', 'ewc-sbd2'] : [])];
      out.push({ name: `Daikin UT3000 ${zones} zones${dapc ? ' DAPC' : ''}`, selection: { ...DAIKIN, accessories }, ctx: { zones, dapc } });
    }
  }
  for (const system of conventionalSystems(profiles)) {
    for (const thermostat of THERMOSTATS) {
      for (const accessories of CONVENTIONAL_ACCESSORIES) {
        const { name, ...roles } = system;
        out.push({ name: `${name} ${thermostat} ${accessories.join('+') || 'base'}`, selection: { ...roles, thermostat, accessories }, ctx: { zones: 1, dapc: false } });
      }
    }
  }
  for (const outdoor of ['goodman.condenser.conventional.1', 'goodman.condenser.conventional.2']) {
    for (const thermostat of THERMOSTATS) {
      for (const zones of [1, 2, 3]) {
        out.push({
          name: `Goodman ${outdoor.slice(-1)}-stage HZ322 ${thermostat} ${zones} zones`,
          selection: { indoor: 'goodman.furnace.conventional.1', coil: 'goodman.coil.conventional', outdoor, thermostat, accessories: ['honeywell-hz322'] },
          ctx: { zones, dapc: false },
        });
      }
    }
  }
  return out;
}

const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

function pointToSegment (p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

const segmentsOf = points => points.slice(1).map((b, i) => [points[i], b]).filter(([a, b]) => dist(a, b) > 0);

// A clean crossing: the segments intersect away from every end of both.
function crossing ([a, b], [c, d]) {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (!den) return null;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  const p = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  return [a, b, c, d].every(end => dist(p, end) >= CLEAR) ? p : null;
}

function samples (points) {
  const out = [];
  for (const [a, b] of segmentsOf(points)) {
    const n = Math.max(1, Math.ceil(dist(a, b) / STEP));
    for (let i = 0; i <= n; i++) out.push({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n });
  }
  for (const outdoor of ['goodman.condenser.conventional.1', 'goodman.condenser.conventional.2']) {
    for (const thermostat of THERMOSTATS) {
      for (const zones of [1, 2, 3]) {
        out.push({
          name: `Goodman ${outdoor.slice(-1)}-stage HZ322 ${thermostat} ${zones} zones`,
          selection: { indoor: 'goodman.furnace.conventional.1', coil: 'goodman.coil.conventional', outdoor, thermostat, accessories: ['honeywell-hz322'] },
          ctx: { zones, dapc: false },
        });
      }
    }
  }
  return out;
}

// Problems in one laid-out model, as readable strings.
function overlaps (model, layout, pinKey) {
  const problems = new Set();
  const wires = model.wires.map(wire => ({
    wire,
    points: layout.wirePaths.get(wire.id),
    pins: [wire.from, wire.to].filter(Boolean).map(end => pinKey(end.node, end.terminal)),
  }));
  const splices = [...(layout.splices ?? [])];
  const box = points => ({ x1: Math.min(...points.map(p => p.x)) - CLEAR, x2: Math.max(...points.map(p => p.x)) + CLEAR, y1: Math.min(...points.map(p => p.y)) - CLEAR, y2: Math.max(...points.map(p => p.y)) + CLEAR });
  const inBox = (p, b) => p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2;
  for (const [i, A] of wires.entries()) {
    const sampled = samples(A.points);
    for (const B of wires.slice(i + 1)) {
      const boxB = box(B.points);
      const segsB = segmentsOf(B.points);
      const boxesB = segsB.map(box);
      const shared = A.pins.filter(key => B.pins.includes(key)).map(key => layout.pins.get(key));
      const crossings = segmentsOf(A.points).flatMap(s => segsB.map(t => crossing(s, t)).filter(Boolean));
      for (const p of sampled) {
        if (!inBox(p, boxB)) continue;
        if (!segsB.some((seg, k) => inBox(p, boxesB[k]) && pointToSegment(p, seg[0], seg[1]) < CLEAR)) continue;
        if (shared.some(pin => dist(p, pin) <= TERMINAL)) continue;
        if (splices.some(s => dist(p, s) <= TERMINAL)) continue;
        if (crossings.some(c => dist(p, c) < CLEAR + 1)) continue;
        problems.add(`${A.wire.id} touches ${B.wire.id} near (${Math.round(p.x)}, ${Math.round(p.y)})`);
        break;
      }
    }
    for (const [key, pin] of layout.pins) {
      if (A.pins.includes(key)) continue;
      if (segmentsOf(A.points).some(([a, b]) => pointToSegment(pin, a, b) < 3.5)) problems.add(`${A.wire.id} passes over terminal ${key}`);
    }
  }
  return [...problems];
}

describe('Guided drawing: wires never share a run or touch', () => {
  let composeSystem, buildModel, computeLayout, pinKey, systemWithComponentIds;
  let profiles, rules, library, cases;

  beforeAll(async () => {
    ({ composeSystem } = await import('../frontend/guided/src/compose.mjs'));
    ({ buildModel } = await import('../frontend/guided/src/model.mjs'));
    ({ computeLayout, pinKey } = await import('../frontend/guided/src/layout.mjs'));
    const adapter = await import('../frontend/guided/src/profiles.mjs');
    systemWithComponentIds = adapter.systemWithComponentIds;
    const files = readJson('profiles/index.json');
    const byFile = Object.fromEntries(files.map(file => [file, readJson(`profiles/${file}`)]));
    profiles = Object.fromEntries(files.map(file => [file.replace(/\.json$/, ''), byFile[file]]));
    library = adapter.libraryFromProfiles(byFile);
    rules = readJson('rules/index.json').map(file => readJson(`rules/${file}`));
    cases = matrix(profiles);
  });

  it('checks every brand and system in the matrix', () => {
    expect(cases.length).toBe(6 + 6 + 9 * 2 * 6 + 2 * 2 * 3);
  });

  it('draws every composition with no shared run, no touch and no wire over a foreign terminal', () => {
    const report = {};
    for (const { name, selection, ctx } of cases) {
      const result = composeSystem({ ...selection, zones: ctx.zones, options: { dapc: ctx.dapc } }, profiles, rules);
      expect({ name, supported: result.supported }).toEqual({ name, supported: true });
      const model = buildModel(library, systemWithComponentIds(result.system), ctx);
      const problems = overlaps(model, computeLayout(model), pinKey);
      if (problems.length) report[name] = problems;
    }
    expect(report).toEqual({});
  });

  it('joins the Trane harness G and Y with the thermostat Y in one wirenut, and caps BK, BKi and the thermostat G', () => {
    const selection = { indoor: 'trane.furnace.conventional.1', coil: 'trane.coil.conventional', outdoor: 'trane.condenser.conventional.1', thermostat: 'honeywell-pro-wallplate', accessories: ['float-switch'] };
    const result = composeSystem({ ...selection, zones: 1, options: { dapc: false } }, profiles, rules);
    const model = buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
    const layout = computeLayout(model);
    const splice = layout.pins.get(pinKey('ySplice', 'splice.J'));
    expect(layout.splices).toContain(splice);
    expect(model.wires.filter(w => w.to?.node === 'ySplice').map(w => w.from.node + '.' + w.from.terminal).sort())
      .toEqual(['mcbTstat.tstat.G', 'mcbTstat.tstat.Y1', 'tstat1.Y']);
    for (const id of ['mcbTstat.tstat.BK>open', 'mcbFurnace.furnace.BKi>open', 'tstat1.G>open']) {
      const stub = layout.wirePaths.get(id);
      expect({ id, length: Math.abs(stub[stub.length - 1].x - stub[0].x) }).toEqual({ id, length: 12 + 7 });
    }
  });

  it('marks the leads joined with a wirenut as splices, and ends the open G in a wirenut', () => {
    const selection = { indoor: 'lennox.furnace.conventional.1.a', coil: 'lennox.coil.conventional', outdoor: 'lennox.condenser.conventional.1', thermostat: 'honeywell-pro-wallplate', accessories: ['float-switch', 'honeywell-dh90'] };
    const result = composeSystem({ ...selection, zones: 1, options: { dapc: false } }, profiles, rules);
    const model = buildModel(library, systemWithComponentIds(result.system), { zones: 1, dapc: false });
    const layout = computeLayout(model);
    expect(layout.splices.map(pin => `${pin.node}.${pin.terminal}`).sort())
      .toEqual(['dehum.DHUM', 'dehum.R', 'floatSwitch.COM', 'floatSwitch.NC', 'outdoor.C', 'outdoor.Y1']);
    const stub = layout.wirePaths.get('tstat1.G>open');
    expect(Math.abs(stub[stub.length - 1].x - stub[0].x)).toBe(12 + 7); // stub, then its wirenut cap
  });

  it('flags a shared run and a T, and allows a clean crossing', () => {
    const pins = new Map([['a.1', { x: 0, y: 0 }], ['b.1', { x: 100, y: 0 }], ['c.1', { x: 0, y: 40 }], ['d.1', { x: 100, y: 40 }]]);
    const wire = (id, from, to) => ({ id, from: { node: from, terminal: '1' }, to: { node: to, terminal: '1' } });
    const run = (paths, wires) => overlaps({ wires }, { pins, wirePaths: new Map(Object.entries(paths)) }, (n, t) => `${n}.${t}`);
    // Shared run: both wires ride y = 20 between x 30 and 60.
    expect(run({
      w1: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 70, y: 20 }, { x: 70, y: 0 }, { x: 100, y: 0 }],
      w2: [{ x: 0, y: 40 }, { x: 20, y: 40 }, { x: 20, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 40 }, { x: 100, y: 40 }],
    }, [wire('w1', 'a', 'b'), wire('w2', 'c', 'd')])).toHaveLength(1);
    // A T: w2 ends its vertical on w1's run.
    expect(run({
      w1: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      w2: [{ x: 0, y: 40 }, { x: 50, y: 40 }, { x: 50, y: 2 }, { x: 50, y: 40 }, { x: 100, y: 40 }],
    }, [wire('w1', 'a', 'b'), wire('w2', 'c', 'd')])).toHaveLength(1);
    // A clean crossing.
    expect(run({
      w1: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 40 }],
      w2: [{ x: 0, y: 40 }, { x: 30, y: 40 }, { x: 30, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 0 }, { x: 100, y: 0 }],
    }, [wire('w1', 'a', 'd'), wire('w2', 'c', 'b')])).toEqual([]);
  });
});
