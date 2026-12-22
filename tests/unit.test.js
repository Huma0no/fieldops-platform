const { pool, truncateTables } = require('./helpers/db');
const { normalizeStreet, findNearMatch, findOrCreateAddress } = require('../src/helpers/address');
const { createVisitWithSystems } = require('../src/helpers/visit');

beforeEach(truncateTables);
afterAll(() => pool.end());

// ── address.js ───────────────────────────────────────────────────────────────
describe('normalizeStreet', () => {
  it('uppercases, trims, strips punctuation, and collapses spaces', () => {
    expect(normalizeStreet('  123   maple,  st.  ')).toBe('123 MAPLE ST');
    expect(normalizeStreet('4902  Little Metalmark  DRive.')).toBe('4902 LITTLE METALMARK DR');
  });

  it('standardizes all trailing USPS street suffixes', () => {
    const cases = [
      ['100 MAIN STREET', '100 MAIN ST'],
      ['4838 LITTLE METALMARK DRIVE', '4838 LITTLE METALMARK DR'],
      ['6806 SLEEPY ORANGE COURT', '6806 SLEEPY ORANGE CT'],
      ['6914 PAPILLON LANE', '6914 PAPILLON LN'],
      ['200 OAK AVENUE', '200 OAK AVE'],
      ['300 PEACH VALLEY ROAD', '300 PEACH VALLEY RD'],
      ['400 WESTHEIMER BOULEVARD', '400 WESTHEIMER BLVD'],
      ['500 SUNSET CIRCLE', '500 SUNSET CIR'],
      ['600 GARDEN PLACE', '600 GARDEN PL'],
      ['700 GRAND PARKWAY', '700 GRAND PKWY'],
      ['800 RIDGE TERRACE', '800 RIDGE TER'],
      ['8918 COLONNADE WAY', '8918 COLONNADE WAY'],
      ['900 FOREST TRAIL', '900 FOREST TRL'],
      ['1000 STATE HIGHWAY', '1000 STATE HWY'],
    ];
    for (const [input, expected] of cases) {
      expect(normalizeStreet(input)).toBe(expected);
      expect(normalizeStreet(expected)).toBe(expected);
    }
  });

  it('only replaces trailing suffix and leaves interior or single-token words intact', () => {
    expect(normalizeStreet('123 COURT STREET')).toBe('123 COURT ST');
    expect(normalizeStreet('456 TRAIL RIDGE DRIVE')).toBe('456 TRAIL RIDGE DR');
    expect(normalizeStreet('COURT')).toBe('COURT');
  });

  it('is idempotent on already-normalized input', () => {
    expect(normalizeStreet('456 OAK AVE')).toBe('456 OAK AVE');
  });
});

describe('findNearMatch', () => {
  it('returns null when no addresses exist', async () => {
    const match = await findNearMatch(pool, '123 MAPLE ST', '77001');
    expect(match).toBeNull();
  });

  it('returns existing row when first 6 chars and zip match but street differs', async () => {
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES (gen_random_uuid()::text, '123 MAPLE STREET', '77001')`
    );
    const match = await findNearMatch(pool, '123 MAPLE ST', '77001');
    expect(match).not.toBeNull();
    expect(match.street).toBe('123 MAPLE STREET');
  });

  it('matches when zip is NULL in DB and incoming zip is null or empty', async () => {
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES (gen_random_uuid()::text, '4824 LITTILE MATALMARK DR', NULL)`
    );
    const matchNull = await findNearMatch(pool, '4824 LITTLE METALMARK DR', null);
    expect(matchNull).not.toBeNull();
    expect(matchNull.street).toBe('4824 LITTILE MATALMARK DR');

    const matchEmpty = await findNearMatch(pool, '4824 LITTLE METALMARK DR', '');
    expect(matchEmpty).not.toBeNull();
    expect(matchEmpty.street).toBe('4824 LITTILE MATALMARK DR');
  });

  it('does not collide unrelated streets with the same 4- or 5-digit house number when zip is NULL', async () => {
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES
         (gen_random_uuid()::text, '12345 OAK ST', NULL),
         (gen_random_uuid()::text, '4838 LAKEVIEW DR', NULL)`
    );
    expect(await findNearMatch(pool, '12345 PINE ST', null)).toBeNull();
    expect(await findNearMatch(pool, '4838 LITTLE METALMARK DR', null)).toBeNull();
  });

  it('returns null when zip differs even with matching prefix', async () => {
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES (gen_random_uuid()::text, '123 MAPLE STREET', '77002')`
    );
    const match = await findNearMatch(pool, '123 MAPLE ST', '77001');
    expect(match).toBeNull();
  });

  it('returns null for an exact street match (same street is not a near-match)', async () => {
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES (gen_random_uuid()::text, '123 MAPLE ST', '77001')`
    );
    const match = await findNearMatch(pool, '123 MAPLE ST', '77001');
    expect(match).toBeNull();
  });
});

describe('findOrCreateAddress', () => {
  it('creates a new address and returns it', async () => {
    const result = await findOrCreateAddress(pool, {
      street: '  100 pine ln  ',
      city: 'Houston',
      state: 'TX',
      zip: '77010',
      subdivision: 'Pine Park',
      builder: 'DR HORTON',
    });
    expect(result.nearMatch).toBeNull();
    expect(result.address).not.toBeNull();
    expect(result.address.street).toBe('100 PINE LN');
    expect(result.address.city).toBe('Houston');
  });

  it('returns existing address on exact match without inserting, including suffix variants', async () => {
    await findOrCreateAddress(pool, { street: '200 ELM STREET', zip: '77011' });
    const result = await findOrCreateAddress(pool, { street: '  200  elm, st.  ', zip: '77011' });
    expect(result.nearMatch).toBeNull();
    expect(result.address.street).toBe('200 ELM ST');
    const count = await pool.query("SELECT COUNT(*) FROM addresses WHERE street = '200 ELM ST'");
    expect(parseInt(count.rows[0].count)).toBe(1);
  });

  it('returns nearMatch instead of address when near-match exists', async () => {
    await pool.query(
      `INSERT INTO addresses (id, street, zip) VALUES (gen_random_uuid()::text, '300 OAK AVENUE', '77012')`
    );
    const result = await findOrCreateAddress(pool, { street: '300 OAK AVE', zip: '77012' });
    expect(result.address).toBeNull();
    expect(result.nearMatch).not.toBeNull();
    expect(result.nearMatch.street).toBe('300 OAK AVENUE');
  });
});

// ── visit.js ─────────────────────────────────────────────────────────────────
describe('createVisitWithSystems', () => {
  it('creates a visit with status pending_review and one system row', async () => {
    const addrResult = await pool.query(
      `INSERT INTO addresses (id, street) VALUES (gen_random_uuid()::text, '999 TEST ST') RETURNING id`
    );
    const addressId = addrResult.rows[0].id;

    const { visitId } = await createVisitWithSystems(pool, {
      addressId,
      batchId: null,
      orderNumber: 'ORD-X',
      scheduledTime: '2026-06-21T09:00:00Z',
      workType: 'AC',
      systemCount: 1,
      notes: null,
    });

    const visit = await pool.query('SELECT * FROM visits WHERE id = $1', [visitId]);
    expect(visit.rows[0].status).toBe('pending_review');
    expect(visit.rows[0].has_multiple_systems).toBe(false);
    expect(visit.rows[0].is_deferred).toBe(false);
    expect(visit.rows[0].date).toBe('2026-06-21');

    const systems = await pool.query('SELECT * FROM visit_systems WHERE visit_id = $1 ORDER BY system_number', [visitId]);
    expect(systems.rows).toHaveLength(1);
    expect(systems.rows[0].system_number).toBe(1);
    expect(systems.rows[0].indoor_model).toBeNull();
  });

  it('creates two system rows when systemCount is 2', async () => {
    const addrResult = await pool.query(
      `INSERT INTO addresses (id, street) VALUES (gen_random_uuid()::text, '888 MULTI ST') RETURNING id`
    );
    const addressId = addrResult.rows[0].id;

    const { visitId } = await createVisitWithSystems(pool, {
      addressId,
      batchId: null,
      orderNumber: 'ORD-Y',
      scheduledTime: '2026-06-21T10:00:00Z',
      workType: 'Heat',
      systemCount: 2,
      notes: null,
    });

    const visit = await pool.query('SELECT * FROM visits WHERE id = $1', [visitId]);
    expect(visit.rows[0].has_multiple_systems).toBe(true);

    const systems = await pool.query('SELECT * FROM visit_systems WHERE visit_id = $1 ORDER BY system_number', [visitId]);
    expect(systems.rows).toHaveLength(2);
    expect(systems.rows[0].system_number).toBe(1);
    expect(systems.rows[1].system_number).toBe(2);
  });
});

// ── calculateVisitPrice ───────────────────────────────────────────────────────
describe('calculateVisitPrice', () => {
  const { calculateVisitPrice } = require('../src/services/pricing');

  async function makePricingVisit({ systemCount = 1 } = {}) {
    const addrRes = await pool.query(
      `INSERT INTO addresses (id, street) VALUES (gen_random_uuid()::text, '1 PRICING ST') RETURNING id`
    );
    const techRes = await pool.query(
      `INSERT INTO technicians (id, name, role, is_active, created_at)
       VALUES (gen_random_uuid()::text, 'PT', 'technician', true, $1) RETURNING id`,
      [new Date().toISOString()]
    );
    const visitRes = await pool.query(
      `INSERT INTO visits (id, address_id, technician_id, status, has_multiple_systems, is_deferred, created_at, updated_at)
       VALUES (gen_random_uuid()::text, $1, $2, 'assigned', $3, false, $4, $4) RETURNING id`,
      [addrRes.rows[0].id, techRes.rows[0].id, systemCount > 1, new Date().toISOString()]
    );
    const visitId = visitRes.rows[0].id;
    const techId = techRes.rows[0].id;
    for (let i = 1; i <= systemCount; i++) {
      await pool.query(
        `INSERT INTO visit_systems (id, visit_id, system_number) VALUES (gen_random_uuid()::text, $1, $2)`,
        [visitId, i]
      );
    }
    return { visitId, techId };
  }

  beforeEach(async () => {
    await pool.query(`
      INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
      VALUES
        ('PT-SVC',        150, false, false),
        ('PT-SVC-MULTI',   50, false, true),
        ('Cancel',          0, false, false)
      ON CONFLICT (service_name) DO NOTHING
    `);
    await pool.query(`
      INSERT INTO catalog_items (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price, finish_addon_price)
      VALUES
        ('PT-ITEM-A',    'accessory', 25, false, false, false, 15),
        ('PT-ITEM-MULTI','accessory', 40, false, true,  false, null),
        ('PT-ITEM-CUST', 'fix',        0, false, false, true,  null),
        ('Weight-In-Data', 'accessory', 10, false, false, false, 10)
      ON CONFLICT (item_name) DO NOTHING
    `);
  });

  it('returns service default_price for basic service with no items', async () => {
    const { visitId } = await makePricingVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'PT-SVC', false, false, 150)`,
      [visitId]
    );
    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(150);
  });

  it('returns 0 when Cancel is the service regardless of items', async () => {
    const { visitId } = await makePricingVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'Cancel', false, false, 0)`,
      [visitId]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'PT-ITEM-A', 'accessory', 1, 25, false)`,
      [visitId]
    );
    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(0);
  });

  it('multiplies service price by systemCount when multiplies_by_system_count = true', async () => {
    const { visitId } = await makePricingVisit({ systemCount: 3 });
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'PT-SVC-MULTI', false, false, 50)`,
      [visitId]
    );
    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(150); // 50 * 3 systems
  });

  it('adds finish_addon_price when service is_finish = true', async () => {
    const { visitId } = await makePricingVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'PT-SVC', true, false, 150)`,
      [visitId]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'PT-ITEM-A', 'accessory', 1, 25, false)`,
      [visitId]
    );
    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(190); // 150 (service) + 25 (item default) + 15 (finish addon)
  });

  it('uses the persisted Finish service price without double-counting the normal service price', async () => {
    const { visitId } = await makePricingVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'PT-SVC', true, false, 20)`,
      [visitId]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'PT-ITEM-A', 'accessory', 1, 25, false)`,
      [visitId]
    );

    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(60); // 20 (stored Finish service) + 25 (item) + 15 (Finish addon)
  });

  it('uses the persisted Weight-In-Data Finish price without adding its addon twice', async () => {
    const { visitId } = await makePricingVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'PT-SVC', true, false, 20)`,
      [visitId]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'Weight-In-Data', 'accessory', 1, 20, false)`,
      [visitId]
    );

    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(40);
  });

  it('uses visit_items.price directly for custom_price items', async () => {
    const { visitId } = await makePricingVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'PT-SVC', false, false, 150)`,
      [visitId]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'PT-ITEM-CUST', 'fix', 1, 99, false)`,
      [visitId]
    );
    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(249); // 150 + 99 (custom stored price)
  });

  it('uses technician price override when available', async () => {
    const { visitId, techId } = await makePricingVisit();
    await pool.query(
      `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
       VALUES (gen_random_uuid()::text, $1, 'PT-SVC', false, false, 150)`,
      [visitId]
    );
    await pool.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, 'PT-ITEM-A', 'accessory', 1, 25, false)`,
      [visitId]
    );
    await pool.query(
      `INSERT INTO technician_price_overrides (id, technician_id, item_name, override_price)
       VALUES (gen_random_uuid()::text, $1, 'PT-ITEM-A', 30)`,
      [techId]
    );
    const total = await calculateVisitPrice(pool, visitId);
    expect(total).toBe(180); // 150 (service) + 30 (override, not catalog 25)
  });
});
