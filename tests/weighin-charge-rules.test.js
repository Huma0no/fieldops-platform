// Quick Charge Calc v3 Step 2: Weigh-In integration with chargeAdjust,
// migration 042 (liquid_od / suction_od), API validation & persistence,
// and Company Form constant preservation.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const app = require('../src/index');
const { pool: appPool } = require('../src/db/pool');
const { pool, truncateTables } = require('./helpers/db');
const { seedAssignedVisit } = require('./helpers/seeds');

const MIGRATION_040 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/040_charge_rules.sql'),
  'utf8'
);
const MIGRATION_042 = fs.readFileSync(
  path.join(__dirname, '../src/db/migrations/042_weighin_line_sizes.sql'),
  'utf8'
);
const DAIKIN_CSV = path.join(__dirname, '../docs/reference/daikin-dc6vs-charge-table.csv');

function daikinAcRows() {
  const [, ...lines] = fs.readFileSync(DAIKIN_CSV, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  return lines
    .map(line => line.split(','))
    .filter(cells => cells[6] === 'false')
    .map(([tonnage, liquid, suction, length, , additional]) => ({
      tonnage: Number(tonnage),
      liquid_od: liquid,
      suction_od: suction,
      length_ft: Number(length),
      additional_oz: Number(additional),
    }));
}

let lineset;
let companyForm;

beforeAll(async () => {
  lineset = await import('../frontend/pwa/src/lib/lineset.mjs');
  companyForm = await import('../frontend/pwa/src/lib/company-form.mjs');
  // Ensure seeded Calc v3 charge rules and Daikin equipment exist in test DB.
  await pool.query(MIGRATION_040.slice(MIGRATION_040.indexOf('-- The rules reference')));
  await pool.query(`
    INSERT INTO catalog_equipment (model, unit_type, brand, series, refrigerant, is_a2l, btu) VALUES
      ('WI-STEP2-DAIKIN-3T', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 36000),
      ('WI-STEP2-DAIKIN-2T', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 24000),
      ('WI-STEP2-DAIKIN-NOBTU', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, NULL),
      ('WI-STEP2-LENNOX', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 36000)
    ON CONFLICT (model) DO UPDATE SET btu = EXCLUDED.btu
  `);
  await pool.query(
    `INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
     VALUES ('AC', 30, false, true) ON CONFLICT (service_name) DO NOTHING`
  );
});

beforeEach(truncateTables);

afterAll(async () => {
  await Promise.all([pool.end(), appPool.end()]);
});

describe('Migration 042 (weigh_in_data line sizes)', () => {
  it('adds nullable liquid_od and suction_od columns idempotently inside a *_test schema', async () => {
    const dbRes = await pool.query('SELECT current_database() AS name');
    if (!/_test$/.test(dbRes.rows[0]?.name ?? '')) {
      throw new Error(`Refusing migration fixture outside a *_test database (connected to ${dbRes.rows[0]?.name})`);
    }
    const schema = `mig042_${randomUUID().replaceAll('-', '')}`;
    await pool.query(`CREATE SCHEMA ${schema}`);
    try {
      await pool.query(`CREATE TABLE ${schema}.weigh_in_data (id text PRIMARY KEY, lineset_length real)`);
      await pool.query(`SET search_path TO ${schema}`);
      await pool.query(MIGRATION_042);
      await pool.query(MIGRATION_042); // idempotent
      const cols = await pool.query(
        `SELECT column_name, data_type, is_nullable
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = 'weigh_in_data' AND column_name IN ('liquid_od', 'suction_od')
         ORDER BY column_name`,
        [schema]
      );
      expect(cols.rows).toEqual([
        { column_name: 'liquid_od', data_type: 'text', is_nullable: 'YES' },
        { column_name: 'suction_od', data_type: 'text', is_nullable: 'YES' },
      ]);
    } finally {
      await pool.query('SET search_path TO public');
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    }
  });
});

describe('Weigh-In Step 2 frontend helper (weighInCharge)', () => {
  const rules = {
    lennox: {
      manufacturer: 'Lennox', method: 'absolute', refrigerant: 'R-454B',
      default_factory_length_ft: 30, factory_length_selectable: true,
      factory_credit_oz_per_ft: 0.6, long_line_warning_ft: 50,
      rates: [
        { liquid_od: '5/16', suction_od: null, oz_per_ft: 0.4 },
        { liquid_od: '3/8', suction_od: null, oz_per_ft: 0.6 },
        { liquid_od: '1/2', suction_od: null, oz_per_ft: 1.0 },
      ],
    },
    trane: {
      manufacturer: 'Trane', method: 'incremental', refrigerant: 'R-454B',
      default_factory_length_ft: 15, factory_length_selectable: true,
      factory_credit_oz_per_ft: null, long_line_warning_ft: 150,
      rates: [
        { liquid_od: '5/16', suction_od: null, oz_per_ft: 0.3 },
        { liquid_od: '3/8', suction_od: null, oz_per_ft: 0.47 },
      ],
    },
    goodman: {
      manufacturer: 'Goodman', method: 'incremental', refrigerant: 'R-32',
      default_factory_length_ft: 15, factory_length_selectable: false,
      factory_credit_oz_per_ft: null, long_line_warning_ft: 79,
      rates: [
        { liquid_od: '1/4', suction_od: '5/8', oz_per_ft: 0.23 },
        { liquid_od: '3/8', suction_od: '7/8', oz_per_ft: 0.58 },
      ],
    },
    daikin: {
      manufacturer: 'Daikin', method: 'table', refrigerant: 'R-32',
      default_factory_length_ft: 15, factory_length_selectable: false,
      factory_credit_oz_per_ft: null, long_line_warning_ft: null,
      rates: [], table_rows: daikinAcRows(),
    },
  };
  const equipment = [
    { model: 'DC6VSS3610', brand: 'Daikin', refrigerant: 'R-32', btu: 36000 },
    { model: 'DC6VSS2410', brand: 'Daikin', refrigerant: 'R-32', btu: 24000 },
    { model: 'DC6VSS-NOBTU', brand: 'Daikin', refrigerant: 'R-32', btu: null },
  ];

  it('handles Lennox positive, negative removal, and long-line warning', () => {
    const pos = lineset.weighInCharge({ rule: rules.lennox, linesetLength: 40, factoryLengthFt: 30, liquidOd: '3/8' });
    expect(pos).toMatchObject({ status: 'ok', approxAdjustOz: 6, rate: 0.6, removalText: null, warning: null });

    const neg = lineset.weighInCharge({ rule: rules.lennox, linesetLength: 25, factoryLengthFt: 30, liquidOd: '3/8' });
    expect(neg).toMatchObject({ status: 'ok', approxAdjustOz: -3, removalText: 'Remove 3 oz', warning: null });

    const longLine = lineset.weighInCharge({ rule: rules.lennox, linesetLength: 55, factoryLengthFt: 30, liquidOd: '3/8' });
    expect(longLine).toMatchObject({
      status: 'ok',
      approxAdjustOz: 15,
      warning: "Long line — check the manufacturer's long-line requirements.",
    });
  });

  it('handles Trane incremental, within factory length, and missing line size rate', () => {
    const ok = lineset.weighInCharge({ rule: rules.trane, linesetLength: 40, factoryLengthFt: 15, liquidOd: '3/8' });
    expect(ok).toMatchObject({ status: 'ok', approxAdjustOz: 11.8, rate: 0.47, warning: null });

    const short = lineset.weighInCharge({ rule: rules.trane, linesetLength: 10, factoryLengthFt: 15, liquidOd: '3/8' });
    expect(short).toMatchObject({ status: 'ok', approxAdjustOz: 0, note: 'Within factory length — no adjustment.' });

    const noRate = lineset.weighInCharge({ rule: rules.trane, linesetLength: 40, factoryLengthFt: 15, liquidOd: '1/2' });
    expect(noRate).toMatchObject({ status: 'none', approxAdjustOz: null, warning: 'No manufacturer rate for this line size.' });
  });

  it('handles Goodman requiring suction OD, fixed 15 ft baseline, and long-line warning', () => {
    const pending = lineset.weighInCharge({ rule: rules.goodman, linesetLength: 40, liquidOd: '3/8', suctionOd: null });
    expect(pending).toMatchObject({ status: 'pending', approxAdjustOz: null });

    const ok = lineset.weighInCharge({ rule: rules.goodman, linesetLength: 40, factoryLengthFt: 30, liquidOd: '3/8', suctionOd: '7/8' });
    expect(ok).toMatchObject({ status: 'ok', approxAdjustOz: 14.5, rate: 0.58, warning: null });

    const longLine = lineset.weighInCharge({ rule: rules.goodman, linesetLength: 80, liquidOd: '3/8', suctionOd: '7/8' });
    expect(longLine).toMatchObject({
      status: 'ok',
      approxAdjustOz: 37.7,
      warning: "Long line — check the manufacturer's long-line requirements.",
    });
  });

  it('handles Daikin TABLE tonnage from outdoor model BTU, missing BTU notice, beyond table, and not in table', () => {
    const threeTon = lineset.weighInCharge({
      rule: rules.daikin, equipment, outdoorModel: 'DC6VSS3610',
      linesetLength: 40, liquidOd: '3/8', suctionOd: '7/8',
    });
    expect(threeTon).toMatchObject({ status: 'ok', tonnage: 3, approxAdjustOz: 16, warning: null });
    expect(threeTon.breakdown).toContain('Daikin table 3 ton 3/8×7/8 @ 40 ft = 16 oz');

    const interp = lineset.weighInCharge({
      rule: rules.daikin, equipment, outdoorModel: 'DC6VSS2410',
      linesetLength: 52, liquidOd: '3/8', suctionOd: '3/4',
    });
    expect(interp).toMatchObject({ status: 'ok', tonnage: 2, approxAdjustOz: 24.8 });

    const noBtu = lineset.weighInCharge({
      rule: rules.daikin, equipment, outdoorModel: 'DC6VSS-NOBTU',
      linesetLength: 40, liquidOd: '3/8', suctionOd: '7/8',
    });
    expect(noBtu).toMatchObject({ status: 'missing-tonnage', approxAdjustOz: null });
    expect(noBtu.warning).toMatch(/tonnage/i);

    const unknownModel = lineset.weighInCharge({
      rule: rules.daikin, equipment, outdoorModel: 'UNLISTED-MODEL',
      linesetLength: 40, liquidOd: '3/8', suctionOd: '7/8',
    });
    expect(unknownModel).toMatchObject({ status: 'missing-tonnage', approxAdjustOz: null });

    const beyond = lineset.weighInCharge({
      rule: rules.daikin, equipment, outdoorModel: 'DC6VSS2410',
      linesetLength: 105, liquidOd: '3/8', suctionOd: '3/4',
    });
    expect(beyond).toMatchObject({ status: 'none', approxAdjustOz: null, warning: 'Beyond manufacturer table.' });

    const missingCombo = lineset.weighInCharge({
      rule: rules.daikin, equipment, outdoorModel: 'DC6VSS3610',
      linesetLength: 40, liquidOd: '1/4', suctionOd: '5/8',
    });
    expect(missingCombo).toMatchObject({ status: 'none', approxAdjustOz: null, warning: 'Line size not in Daikin table.' });
  });

  it('handles + New manual mode with typed oz/ft and factory length', () => {
    const manual = lineset.weighInCharge({
      rule: null, isNew: true, linesetLength: 55, factoryLengthFt: 30, ozPerFt: 0.6,
    });
    expect(manual).toMatchObject({ status: 'ok', approxAdjustOz: 15, rate: 0.6, warning: null });
  });

  it('keeps Company Form constants at "3/8" liquid diameter and "15 ft." factory length', () => {
    const [entry] = companyForm.companyFormLinks({
      address: { street: '123 Main St' },
      systems: [{ systemNumber: 1 }],
      weighInData: [{
        systemNumber: 1,
        manufacturer: 'Lennox',
        factoryLengthFt: 30,
        liquidOd: '5/16',
        suctionOd: '7/8',
        linesetLength: 40,
        factoryChargeOz: 92,
        approxAdjustOz: -2,
        adjustedOz: -2,
        fanSpeedCfm: 1200,
        liquidLineTemp: 90,
        suctionLineTemp: 55,
        condenserSatTemp: 100,
        subcoolingValue: 10,
        oemSubcoolingGoal: 10,
        subcoolingDeviation: 0,
      }],
    });
    const params = new URL(entry.url).searchParams;
    expect(params.get('entry.1317202447')).toBe('15 ft.');
    expect(params.get('entry.1678145086')).toBe('3/8');
    expect(params.get('entry.799811941')).toBe('-2');
  });
});

describe('API Weigh-In Step 2 persistence, validation, and chargeAdjust calculation', () => {
  async function seedWithOutdoor(outdoorModel) {
    const seeded = await seedAssignedVisit();
    await pool.query(
      'UPDATE visit_systems SET outdoor_model = $1 WHERE visit_id = $2 AND system_number = 1',
      [outdoorModel, seeded.visitId]
    );
    return seeded;
  }

  it('validates liquidOd and suctionOd on PUT /weigh-in and returns persisted values on GET /visits/:id', async () => {
    const { visitId, token } = await seedWithOutdoor('WI-STEP2-LENNOX');

    const badLiquid = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'Lennox', linesetLength: 40, factoryLengthFt: 30, liquidOd: '9/9' });
    expect(badLiquid.status).toBe(400);

    const badSuction = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'Goodman', linesetLength: 40, liquidOd: '3/8', suctionOd: '2-1/2' });
    expect(badSuction.status).toBe(400);

    // Lennox removal: 0.60 × 25 − 0.60 × 30 = -3.0 oz
    const lennox = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'Lennox', linesetLength: 25, factoryLengthFt: 30, liquidOd: '3/8' });
    expect(lennox.status).toBe(200);
    expect(lennox.body).toMatchObject({
      manufacturer: 'Lennox',
      factoryLengthFt: 30,
      liquidOd: '3/8',
      suctionOd: null,
      approxAdjustOz: -3,
    });

    const detail = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.weighInData[0]).toMatchObject({
      liquidOd: '3/8',
      suctionOd: null,
      approxAdjustOz: -3,
    });
  });

  it('computes Trane, Goodman, Daikin (with and without BTU), and + New on PUT /weigh-in', async () => {
    const { visitId, token } = await seedWithOutdoor('WI-STEP2-DAIKIN-3T');

    // Trane 5/16 liquid: (40 - 15) * 0.30 = 7.5
    const trane = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'Trane', linesetLength: 40, factoryLengthFt: 15, liquidOd: '5/16' });
    expect(trane.status).toBe(200);
    expect(trane.body).toMatchObject({ approxAdjustOz: 7.5, liquidOd: '5/16', suctionOd: null });

    // Goodman 3/8 × 7/8: fixed 15 ft -> (40 - 15) * 0.58 = 14.5
    const goodman = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'Goodman', linesetLength: 40, factoryLengthFt: 30, liquidOd: '3/8', suctionOd: '7/8' });
    expect(goodman.status).toBe(200);
    expect(goodman.body).toMatchObject({ factoryLengthFt: 15, liquidOd: '3/8', suctionOd: '7/8', approxAdjustOz: 14.5 });

    // Daikin 3 ton (from WI-STEP2-DAIKIN-3T btu=36000) 3/8 × 7/8 @ 40 ft -> 16 oz
    const daikin = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'Daikin', linesetLength: 40, liquidOd: '3/8', suctionOd: '7/8' });
    expect(daikin.status).toBe(200);
    expect(daikin.body).toMatchObject({ factoryLengthFt: 15, liquidOd: '3/8', suctionOd: '7/8', approxAdjustOz: 16 });

    // Daikin without model BTU -> non-blocking 200 with approxAdjustOz: null
    await pool.query(
      'UPDATE visit_systems SET outdoor_model = $1 WHERE visit_id = $2 AND system_number = 1',
      ['WI-STEP2-DAIKIN-NOBTU', visitId]
    );
    const daikinNoBtu = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'Daikin', linesetLength: 40, liquidOd: '3/8', suctionOd: '7/8' });
    expect(daikinNoBtu.status).toBe(200);
    expect(daikinNoBtu.body).toMatchObject({ liquidOd: '3/8', suctionOd: '7/8', approxAdjustOz: null });

    // + New custom brand with typed ozPerFt
    const custom = await request(app)
      .put(`/api/visits/${visitId}/weigh-in/1`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manufacturer: 'BrandX', linesetLength: 55, factoryLengthFt: 30, ozPerFt: 0.6 });
    expect(custom.status).toBe(200);
    expect(custom.body).toMatchObject({
      manufacturer: 'BrandX', factoryLengthFt: 30, ozPerFt: 0.6,
      liquidOd: null, suctionOd: null, approxAdjustOz: 15,
    });
  });

  it('persists and validates liquidOd / suctionOd on POST /complete and preserves legacy omission', async () => {
    const { visitId, token, tech } = await seedWithOutdoor('WI-STEP2-DAIKIN-3T');
    const detail = await request(app).get(`/api/visits/${visitId}`).set('Authorization', `Bearer ${token}`);
    const baseSnapshot = {
      version: 2,
      submissionId: `sub-${randomUUID()}`,
      visitId,
      technicianId: tech.id,
      address: detail.body.address,
      propertyId: detail.body.propertyId,
      orderNumber: detail.body.orderNumber,
      scheduledDate: detail.body.scheduledDate,
      scheduledTime: detail.body.scheduledTime,
      workType: detail.body.workType,
      hasMultipleSystems: false,
      createdAt: '2026-12-15T12:00:00.000Z',
      terminalIntent: 'completed',
      cancel: false,
      services: [{ systemNumber: 1, serviceName: 'AC', isFinish: false, isTemporarily: false, price: 30 }],
      items: [],
      systems: detail.body.systems,
      notes: 'Step 2 complete',
      checklistAnswers: [],
      evidenceRefs: [],
      totalPrice: 30,
    };

    // Invalid OD rejected with 400
    const badComplete = await request(app)
      .post(`/api/visits/${visitId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        submissionId: baseSnapshot.submissionId,
        snapshot: {
          ...baseSnapshot,
          weighInData: [{ systemNumber: 1, manufacturer: 'Daikin', linesetLength: 40, liquidOd: 'invalid', suctionOd: '7/8' }],
        },
      });
    expect(badComplete.status).toBe(400);

    // Valid completion with liquidOd + suctionOd (omitting approxAdjustOz triggers server chargeAdjust)
    const subId = `sub-${randomUUID()}`;
    const okComplete = await request(app)
      .post(`/api/visits/${visitId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        submissionId: subId,
        snapshot: {
          ...baseSnapshot,
          submissionId: subId,
          weighInData: [{
            systemNumber: 1,
            manufacturer: 'Daikin',
            linesetLength: 40,
            liquidOd: '3/8',
            suctionOd: '7/8',
            adjustedOz: 16,
          }],
        },
      });
    expect(okComplete.status).toBe(200);
    expect(okComplete.body.weighInData[0]).toMatchObject({
      manufacturer: 'Daikin',
      factoryLengthFt: 15,
      liquidOd: '3/8',
      suctionOd: '7/8',
      approxAdjustOz: 16,
      adjustedOz: 16,
    });

    const reloaded = await request(app).get(`/api/visits/${visitId}`).set('Authorization', `Bearer ${token}`);
    expect(reloaded.body.weighInData[0]).toMatchObject({
      liquidOd: '3/8',
      suctionOd: '7/8',
      approxAdjustOz: 16,
    });
  });
});
