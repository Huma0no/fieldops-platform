-- =============================================================================
-- FIELDOPS CATALOG SEED
-- Source of truth: docs/CATALOG_REVIEW.md (reviewed and approved)
--
-- TRUNCATE at top clears any existing test data and reloads from scratch.
-- CASCADE propagates to dependent tables (visit_items, etc.) — run only in
-- development / staging environments.
-- =============================================================================

TRUNCATE catalog_services, catalog_items, catalog_item_relations, catalog_equipment
  RESTART IDENTITY CASCADE;


-- ─────────────────────────────────────────────────────────────────────────────
-- 1. catalog_services (7 rows)
--    "Finish" is a $0 persistence entry for Finish-only selection. With a
--    base service, Finish remains visit_services.is_finish instead.
--    multiplies_by_system_count: only AC and Heat
--    is_bundle: only AC & Heat (charged as one unit, not $30+$30)
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO catalog_services (service_name, default_price, is_bundle, multiplies_by_system_count)
VALUES
  ('AC',         30, false, true),
  ('Heat',       30, false, true),
  ('AC & Heat',  30, true,  false),
  ('Prestart',   20, false, false),
  ('Drive Run',  10, false, false),
  ('Finish',      0, false, false),
  ('Cancel',      0, false, false)
ON CONFLICT (service_name) DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2a. catalog_items — accessories (21 rows)
--    finish_addon_price: Weight-In-Data adds $10 when Finish is also selected
--    (read by the price engine from this column).
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO catalog_items
  (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price, finish_addon_price)
VALUES
--  item_name               category    price  tech   multi  custom  addon
  ('FIN180P',             'accessory',  10,   false, false, false,  null),
  ('FIN6-MD',             'accessory',  10,   false, false, false,  null),
  ('Float Switch',        'accessory',   5,   true,  true,  false,  null),
  ('Dehum',               'accessory',  10,   false, false, false,  null),
  ('F/A',                 'accessory',  10,   false, false, false,  null),
  ('Harmony',             'accessory',  40,   true,  false, false,  null),
  ('HZ322',               'accessory',  30,   true,  false, false,  null),
  ('UT3000',              'accessory',  30,   true,  false, false,  null),
  ('Bypass',              'accessory',   5,   false, false, false,  null),
  ('eBypass',             'accessory',  10,   false, false, false,  null),
  ('DAPC',                'accessory',  10,   true,  false, false,  null),
  ('AprilAir',            'accessory',  10,   false, false, false,  null),
  ('RDS',                 'accessory',  10,   true,  true,  false,  null),
  ('Trane Harness',       'accessory',  10,   false, true,  false,  null),
  ('EEV Wire',            'accessory',  10,   false, true,  false,  null),
  ('LP Kit Lennox 1stg',  'accessory',  20,   true,  true,  false,  null),
  ('LP Kit Lennox 2stg',  'accessory',  20,   true,  true,  false,  null),
  ('LP Kit Goodman',      'accessory',  20,   true,  true,  false,  null),
  ('Weight-In-Data',      'accessory',  10,   false, true,  false,    10),
  ('Out of town fee',     'accessory',  null, false, false, true,   null),
  ('Other',               'accessory',  null, true,  false, true,   null)
ON CONFLICT (item_name) DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2b. catalog_items — fixes (12 rows)
--    "Other Fix" avoids collision with the accessory "Other".
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO catalog_items
  (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price)
VALUES
  ('Pressure Test',           'fix',  10,   false, false, false),
  ('Open Ecoil',              'fix',  30,   false, false, false),
  ('Wires Jammed',            'fix',   5,   false, false, false),
  ('Stuck Blower',            'fix',  20,   false, false, false),
  ('Cut Sheetrock',           'fix',  15,   false, false, false),
  ('Extended Wire',           'fix',   5,   false, false, false),
  ('Extended Wire(Furnace)',  'fix',   5,   false, false, false),
  ('Extended Wire(Cunit)',    'fix',   5,   false, false, false),
  ('Leaks Ecoil',             'fix',  20,   false, false, false),
  ('Leaks Cunit',             'fix',  20,   false, false, false),
  ('Leaks Wall',              'fix',  50,   false, false, false),
  ('Other Fix',               'fix',  null, false, false, true)
ON CONFLICT (item_name) DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2c. catalog_items — thermostats (8 rows)
--    default_price = 0: thermostat cost is derived by the price engine, not
--    from a fixed catalog price. All tech supplied.
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO catalog_items
  (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price)
VALUES
  ('T-4',        'thermostat', 0, true, false, false),
  ('T-6',        'thermostat', 0, true, false, false),
  ('T-10',       'thermostat', 0, true, false, false),
  ('T-8321',     'thermostat', 0, true, false, false),
  ('Ecobee',     'thermostat', 0, true, false, false),
  ('Daikin One', 'thermostat', 0, true, false, false),
  ('TH2110',     'thermostat', 0, true, false, false),
  ('S1200',      'thermostat', 0, true, false, false)
ON CONFLICT (item_name) DO NOTHING;



-- 2c. W2 Acc + Fix: labels, sub-option groups, default template, wide tiles
--     (same values as migration 032).
-- Labels (keys untouched).
UPDATE catalog_items SET label = 'Open eCoil' WHERE item_name = 'Open Ecoil';
UPDATE catalog_items SET label = 'Weigh-in'   WHERE item_name = 'Weight-In-Data';

-- Sub-options: one tile per group; each option is its own charged line.
UPDATE catalog_items SET group_label = 'LP Kit', option_label = 'Lennox 1Stg' WHERE item_name = 'LP Kit Lennox 1stg';
UPDATE catalog_items SET group_label = 'LP Kit', option_label = 'Lennox 2Stg' WHERE item_name = 'LP Kit Lennox 2stg';
UPDATE catalog_items SET group_label = 'LP Kit', option_label = 'Goodman'     WHERE item_name = 'LP Kit Goodman';
UPDATE catalog_items SET group_label = 'Leaks',  option_label = 'eCoil'       WHERE item_name = 'Leaks Ecoil';
UPDATE catalog_items SET group_label = 'Leaks',  option_label = 'Cunit'       WHERE item_name = 'Leaks Cunit';
UPDATE catalog_items SET group_label = 'Leaks',  option_label = 'Wall'        WHERE item_name = 'Leaks Wall';
UPDATE catalog_items SET group_label = 'Ext. Wire', option_label = 'Furnace'  WHERE item_name = 'Extended Wire(Furnace)';
UPDATE catalog_items SET group_label = 'Ext. Wire', option_label = 'Cunit'    WHERE item_name = 'Extended Wire(Cunit)';

-- Ext. Wire needs a location: the location-less item is retired from selection.
UPDATE catalog_items SET selectable = false WHERE item_name = 'Extended Wire';

-- Default template for a technician with no history (W0 reply).
UPDATE catalog_items SET template_rank = 1 WHERE item_name = 'UT3000';
UPDATE catalog_items SET template_rank = 2 WHERE item_name = 'HZ322';
UPDATE catalog_items SET template_rank = 3 WHERE item_name = 'FIN180P';
UPDATE catalog_items SET template_rank = 4 WHERE item_name = 'Float Switch';
UPDATE catalog_items SET template_rank = 5 WHERE item_name = 'Weight-In-Data';
UPDATE catalog_items SET template_rank = 1 WHERE item_name = 'Pressure Test';
UPDATE catalog_items SET template_rank = 2 WHERE item_name = 'Open Ecoil';
UPDATE catalog_items SET template_rank = 3 WHERE item_name IN ('Leaks Ecoil', 'Leaks Cunit', 'Leaks Wall');

-- Wide tiles (span 2 of 3 columns); group tiles are always wide.
UPDATE catalog_items SET tile_wide = true WHERE item_name IN ('UT3000', 'Harmony');

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. catalog_item_relations (10 rows)
--    No unique constraint on (item_name, relation_type, related_item_name),
--    so WHERE NOT EXISTS is used for idempotency instead of ON CONFLICT.
--
--    Companions (auto-activate when trigger is selected):
--      HZ322  → Bypass
--      UT3000 → DAPC, eBypass, EEV Wire
--
--    Zone board exclusion group (mutually exclusive):
--      HZ322 ↔ Harmony ↔ UT3000 — all 6 directional pairs
-- ─────────────────────────────────────────────────────────────────────────────

WITH to_insert (item_name, relation_type, related_item_name, exclusion_group_id) AS (
  VALUES
    ('HZ322',   'companion',       'Bypass',      null::text),
    ('UT3000',  'companion',       'DAPC',         null),
    ('UT3000',  'companion',       'eBypass',      null),
    ('UT3000',  'companion',       'EEV Wire',     null),
    ('HZ322',   'exclusion_group', 'Harmony',     'zone-boards'),
    ('HZ322',   'exclusion_group', 'UT3000',      'zone-boards'),
    ('Harmony', 'exclusion_group', 'HZ322',       'zone-boards'),
    ('Harmony', 'exclusion_group', 'UT3000',      'zone-boards'),
    ('UT3000',  'exclusion_group', 'HZ322',       'zone-boards'),
    ('UT3000',  'exclusion_group', 'Harmony',     'zone-boards')
)
INSERT INTO catalog_item_relations (item_name, relation_type, related_item_name, exclusion_group_id)
SELECT t.item_name, t.relation_type, t.related_item_name, t.exclusion_group_id
FROM to_insert t
WHERE NOT EXISTS (
  SELECT 1 FROM catalog_item_relations r
  WHERE r.item_name         = t.item_name
    AND r.relation_type     = t.relation_type
    AND r.related_item_name = t.related_item_name
);


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. catalog_equipment — indoor (76 models)
--    unit_type: 'furnace' | 'air_handler'
--    pESP: reference value from prior field readings (NULL = no field data available)
--    No refrigerant / btu / charge fields for indoor units.
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO catalog_equipment (model, unit_type, brand, series, pesp)
VALUES

  -- Lennox ML180UH SERIES
  ('ML180UH045E36A', 'furnace', 'Lennox', 'ML180UH SERIES', 0.6),
  ('ML180UH070E36A', 'furnace', 'Lennox', 'ML180UH SERIES', 0.9),
  ('ML180UH070E36B', 'furnace', 'Lennox', 'ML180UH SERIES', 0.9),
  ('ML180UH090E48B', 'furnace', 'Lennox', 'ML180UH SERIES', null),
  ('ML180UH090E60C', 'furnace', 'Lennox', 'ML180UH SERIES', 1.0),
  ('ML180UH110E60C', 'furnace', 'Lennox', 'ML180UH SERIES', 1.0),
  ('ML180UH135E60D', 'furnace', 'Lennox', 'ML180UH SERIES', null),

  -- Lennox ML180UHV SERIES (dip switch)
  ('ML180UH030V36A', 'furnace', 'Lennox', 'ML180UHV SERIES(DIP SWITCH)', null),
  ('ML180UH045V36A', 'furnace', 'Lennox', 'ML180UHV SERIES(DIP SWITCH)', null),
  ('ML180UH070V36A', 'furnace', 'Lennox', 'ML180UHV SERIES(DIP SWITCH)', null),
  ('ML180UH070V48B', 'furnace', 'Lennox', 'ML180UHV SERIES(DIP SWITCH)', null),
  ('ML180UH090V48B', 'furnace', 'Lennox', 'ML180UHV SERIES(DIP SWITCH)', null),
  ('ML180UH110V60C', 'furnace', 'Lennox', 'ML180UHV SERIES(DIP SWITCH)', null),

  -- Lennox ML196UH SERIES (high efficiency)
  ('ML196UH030XE36B', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', 0.7),
  ('ML196UH045XE36B', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', 0.6),
  ('ML196UH070XE36B', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', 0.7),
  ('ML196UH070XE48B', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', null),
  ('ML196UH090XE36C', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', null),
  ('ML196UH090XE48C', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', 0.7),
  ('ML196UH090XE60C', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', 1.0),
  ('ML196UH110XE60C', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', 1.0),
  ('ML196UH135XE60D', 'furnace', 'Lennox', 'ML196UH SERIES(HIGH EFFICIENCY)', null),

  -- Lennox ML296UH SERIES
  ('ML296UH045XV36B', 'furnace', 'Lennox', 'ML296UH SERIES', null),
  ('ML296UH070XV36B', 'furnace', 'Lennox', 'ML296UH SERIES', null),
  ('ML296UH090XV48C', 'furnace', 'Lennox', 'ML296UH SERIES', null),
  ('ML296UH110XV60C', 'furnace', 'Lennox', 'ML296UH SERIES', null),

  -- Lennox EL196UH SERIES
  ('EL196UH030XE36BK', 'furnace', 'Lennox', 'EL196UH SERIES', 0.0),
  ('EL196UH045XE36BK', 'furnace', 'Lennox', 'EL196UH SERIES', 0.0),
  ('EL196UH070XE36BK', 'furnace', 'Lennox', 'EL196UH SERIES', 0.7),
  ('EL196UH090XE48CK', 'furnace', 'Lennox', 'EL196UH SERIES', 0.7),
  ('EL196UH110XE60CK', 'furnace', 'Lennox', 'EL196UH SERIES', 0.7),

  -- Lennox CBK45UHET SERIES (air handler)
  ('CBK45UHET024', 'air_handler', 'Lennox', 'CBK45UHET SERIES', null),
  ('CBK45UHET030', 'air_handler', 'Lennox', 'CBK45UHET SERIES', null),
  ('CBK45UHET036', 'air_handler', 'Lennox', 'CBK45UHET SERIES', null),
  ('CBK45UHET042', 'air_handler', 'Lennox', 'CBK45UHET SERIES', null),
  ('CBK45UHET048', 'air_handler', 'Lennox', 'CBK45UHET SERIES', null),
  ('CBK45UHET060', 'air_handler', 'Lennox', 'CBK45UHET SERIES', null),

  -- Lennox CBA25UH SERIES (air handler)
  ('CBA25UH018', 'air_handler', 'Lennox', 'CBA25UH SERIES', null),
  ('CBA25UH024', 'air_handler', 'Lennox', 'CBA25UH SERIES', null),
  ('CBA25UH030', 'air_handler', 'Lennox', 'CBA25UH SERIES', null),
  ('CBA25UH036', 'air_handler', 'Lennox', 'CBA25UH SERIES', null),
  ('CBA25UH042', 'air_handler', 'Lennox', 'CBA25UH SERIES', null),
  ('CBA25UH048', 'air_handler', 'Lennox', 'CBA25UH SERIES', null),
  ('CBA25UH060', 'air_handler', 'Lennox', 'CBA25UH SERIES', null),

  -- Trane S8X1/S8X2-S8B1
  ('S8X1A040M3PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', null),
  ('S8X1B040M2PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', 0.9),
  ('S8X1B060M4PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', 0.8),
  ('S8X1B080M4PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', null),
  ('S8X1C080M5PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', null),
  ('S8X1C100M5PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', null),
  ('S8X1D120M5PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', null),

  -- Goodman GR9S80 SERIES
  ('GR9S800403AU', 'furnace', 'Goodman', 'GR9S80 SERIES', 0.0),
  ('GR9S800603AU', 'furnace', 'Goodman', 'GR9S80 SERIES', 0.6),
  ('GR9S800604BU', 'furnace', 'Goodman', 'GR9S80 SERIES', null),
  ('GR9S800804BU', 'furnace', 'Goodman', 'GR9S80 SERIES', null),
  ('GR9S800805CU', 'furnace', 'Goodman', 'GR9S80 SERIES', null),

  -- Goodman AMSTU1300 SERIES (air handler)
  ('AMST24BU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),
  ('AMST30BU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),
  ('AMST36BU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),
  ('AMST36CU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),
  ('AMST42CU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),
  ('AMST48CU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),
  ('AMST48DU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),
  ('AMST60DU', 'air_handler', 'Goodman', 'AMSTU1300 SERIES', null),

  -- Daikin DR96TC / DD96TC SERIES
  ('DR96TC0403BN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DR96TC0603BN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DR96TC0803BN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DR96TC0804CN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DR96TC1005CN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DR96TC1005DN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DR96TC1205DN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DD96TC0403BN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DD96TC0603BN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DD96TC0804CN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DD96TC1005CN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5),
  ('DD96TC1205DN', 'furnace', 'Daikin', 'DR96TC/DD96TC SERIES', 0.5)

ON CONFLICT (model) DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────────────
-- 4b. catalog_equipment — outdoor (68 models)
--    unit_type: 'condenser' | 'heat_pump'
--    is_a2l: true for R-454B and R-32 (A2L class), false for R-410A (A1, legacy)
--    Factory charges live in catalog_equipment_charges (section 4c).
--    R-410A series included as legacy active per CATALOG_REVIEW.md.
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO catalog_equipment
  (model, unit_type, brand, series, refrigerant, is_a2l, btu)
VALUES

  -- Lennox ML17XC1 — R-410A condenser (legacy)
  ('ML17XC1-018', 'condenser', 'Lennox', 'ML17XC1', 'R-410A', false, 18000),
  ('ML17XC1-024', 'condenser', 'Lennox', 'ML17XC1', 'R-410A', false, 24000),
  ('ML17XC1-030', 'condenser', 'Lennox', 'ML17XC1', 'R-410A', false, 30000),
  ('ML17XC1-036', 'condenser', 'Lennox', 'ML17XC1', 'R-410A', false, 36000),
  ('ML17XC1-042', 'condenser', 'Lennox', 'ML17XC1', 'R-410A', false, 42000),
  ('ML17XC1-047', 'condenser', 'Lennox', 'ML17XC1', 'R-410A', false, 47000),
  ('ML17XC1-059', 'condenser', 'Lennox', 'ML17XC1', 'R-410A', false, 59000),

  -- Lennox ML18XC2 — R-410A condenser (legacy)
  ('ML18XC2-036', 'condenser', 'Lennox', 'ML18XC2', 'R-410A', false, 36000),
  ('ML18XC2-048', 'condenser', 'Lennox', 'ML18XC2', 'R-410A', false, 48000),

  -- Lennox EL17XP1 — R-410A heat pump (legacy)
  ('EL17XP1-18', 'heat_pump', 'Lennox', 'EL17XP1', 'R-410A', false, 18000),
  ('EL17XP1-24', 'heat_pump', 'Lennox', 'EL17XP1', 'R-410A', false, 24000),
  ('EL17XP1-30', 'heat_pump', 'Lennox', 'EL17XP1', 'R-410A', false, 30000),
  ('EL17XP1-36', 'heat_pump', 'Lennox', 'EL17XP1', 'R-410A', false, 36000),
  ('EL17XP1-42', 'heat_pump', 'Lennox', 'EL17XP1', 'R-410A', false, 42000),
  ('EL17XP1-48', 'heat_pump', 'Lennox', 'EL17XP1', 'R-410A', false, 48000),
  ('EL17XP1-60', 'heat_pump', 'Lennox', 'EL17XP1', 'R-410A', false, 60000),

  -- Lennox ML14KC1 — R-454B condenser (all revised charges field-verified)
  ('ML14KC1-018', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 18000),
  ('ML14KC1-024', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 24000),
  ('ML14KC1-030', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 30000),
  ('ML14KC1-036', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 36000),
  ('ML14KC1-041', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 41000),
  ('ML14KC1-042', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 42000),
  ('ML14KC1-047', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 47000),
  ('ML14KC1-048', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 48000),
  ('ML14KC1-059', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 59000),
  ('ML14KC1-060', 'condenser', 'Lennox', 'ML14KC1', 'R-454B', true, 60000),

  -- Lennox ML17KC2 — R-454B condenser (revised charges not yet field-verified)
  ('ML17KC2-024', 'condenser', 'Lennox', 'ML17KC2', 'R-454B', true, 24000),
  ('ML17KC2-036', 'condenser', 'Lennox', 'ML17KC2', 'R-454B', true, 36000),
  ('ML17KC2-048', 'condenser', 'Lennox', 'ML17KC2', 'R-454B', true, 48000),
  ('ML17KC2-060', 'condenser', 'Lennox', 'ML17KC2', 'R-454B', true, 60000),

  -- Trane 4TTR — R-410A condenser (legacy)
  ('4TTR6024N1000AA', 'condenser', 'Trane', '4TTR', 'R-410A', false, 24000),
  ('4TTR5042A1000AA', 'condenser', 'Trane', '4TTR', 'R-410A', false, 42000),
  ('4TTR5048A1000AA', 'condenser', 'Trane', '4TTR', 'R-410A', false, 48000),
  ('4TTR5060A1000AA', 'condenser', 'Trane', '4TTR', 'R-410A', false, 60000),

  -- Trane 5TTR — R-454B condenser (partial revised charges)
  ('5TTR5018', 'condenser', 'Trane', '5TTR', 'R-454B', true, 18000),
  ('5TTR5024', 'condenser', 'Trane', '5TTR', 'R-454B', true, 24000),
  ('5TTR5030', 'condenser', 'Trane', '5TTR', 'R-454B', true, 30000),
  ('5TTR5036', 'condenser', 'Trane', '5TTR', 'R-454B', true, 36000),
  ('5TTR5042', 'condenser', 'Trane', '5TTR', 'R-454B', true, 42000),
  ('5TTR5048', 'condenser', 'Trane', '5TTR', 'R-454B', true, 48000),
  ('5TTR5060', 'condenser', 'Trane', '5TTR', 'R-454B', true, 60000),

  -- Goodman GLXS4BA — R-32 condenser
  ('GLXS4BA1810AA', 'condenser', 'Goodman', 'GLXS4BA', 'R-32', true, 18000),
  ('GLXS4BA2410AA', 'condenser', 'Goodman', 'GLXS4BA', 'R-32', true, 24000),
  ('GLXS4BA3010AA', 'condenser', 'Goodman', 'GLXS4BA', 'R-32', true, 30000),
  ('GLXS4BA3610AA', 'condenser', 'Goodman', 'GLXS4BA', 'R-32', true, 36000),
  ('GLXS4BA4210AA', 'condenser', 'Goodman', 'GLXS4BA', 'R-32', true, 42000),
  ('GLXS4BA4810AA', 'condenser', 'Goodman', 'GLXS4BA', 'R-32', true, 48000),
  ('GLXS4BA6010AA', 'condenser', 'Goodman', 'GLXS4BA', 'R-32', true, 60000),

  -- Goodman GLXS5BA — R-32 condenser
  ('GLXS5BA1810AA', 'condenser', 'Goodman', 'GLXS5BA', 'R-32', true, 18000),
  ('GLXS5BA2410AA', 'condenser', 'Goodman', 'GLXS5BA', 'R-32', true, 24000),
  ('GLXS5BA3010AA', 'condenser', 'Goodman', 'GLXS5BA', 'R-32', true, 30000),
  ('GLXS5BA3610AA', 'condenser', 'Goodman', 'GLXS5BA', 'R-32', true, 36000),
  ('GLXS5BA4210AA', 'condenser', 'Goodman', 'GLXS5BA', 'R-32', true, 42000),
  ('GLXS5BA4810AA', 'condenser', 'Goodman', 'GLXS5BA', 'R-32', true, 48000),
  ('GLXS5BA6010AA', 'condenser', 'Goodman', 'GLXS5BA', 'R-32', true, 60000),

  -- Goodman GLZS4BA — R-32 heat pump
  ('GLZS4BA1810AA', 'heat_pump', 'Goodman', 'GLZS4BA', 'R-32', true, 18000),
  ('GLZS4BA2410AA', 'heat_pump', 'Goodman', 'GLZS4BA', 'R-32', true, 24000),
  ('GLZS4BA3010AA', 'heat_pump', 'Goodman', 'GLZS4BA', 'R-32', true, 30000),
  ('GLZS4BA3610AA', 'heat_pump', 'Goodman', 'GLZS4BA', 'R-32', true, 36000),
  ('GLZS4BA4210AA', 'heat_pump', 'Goodman', 'GLZS4BA', 'R-32', true, 42000),
  ('GLZS4BA4810AA', 'heat_pump', 'Goodman', 'GLZS4BA', 'R-32', true, 48000),
  ('GLZS4BA6010AA', 'heat_pump', 'Goodman', 'GLZS4BA', 'R-32', true, 60000),

  -- Daikin DC6VSS — R-32 condenser (no charge for 4810 and 6010)
  ('DC6VSS2410', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 24000),
  ('DC6VSS3010', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 30000),
  ('DC6VSS3610', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 36000),
  ('DC6VSS4210', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 42000),
  ('DC6VSS4810', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 48000),
  ('DC6VSS6010', 'condenser', 'Daikin', 'DC6VSS', 'R-32', true, 60000)

ON CONFLICT (model) DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────────────
-- 4b-2. Guided wiring profile inputs and coils (same values as migration 038)
--     control / stages stay NULL where no profile exists. Coils are indoor
--     catalog entries with unit_type 'coil'.
--     Sources are files in docs/Manuals/ (not in git).
-- ─────────────────────────────────────────────────────────────────────────────
-- DR96TC / DD96TC: two-stage, communicating.
-- Source: Indoor_Units/ss-dr96tc_dd96tc-r32.pdf p1.
UPDATE catalog_equipment SET control = 'communicating', stages = '2'
WHERE brand = 'Daikin' AND series = 'DR96TC/DD96TC SERIES';

-- DC6VSS: communicating, variable-speed inverter.
-- Source: Outdoor_Units/DC6VS outdoor unit.pdf p1-2.
UPDATE catalog_equipment SET control = 'communicating', stages = 'variable'
WHERE brand = 'Daikin' AND series = 'DC6VSS';

-- CHPEA coils (9 models), matched with communicating furnaces only.
-- Source: Indoor_Units/CHPEA Series Two Way Horizontal Cased Coil Installation
-- Instructions.pdf p22 (models) and p4 (communicating).
INSERT INTO catalog_equipment (model, unit_type, brand, series, control) VALUES
  ('CHPEA2422B3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA3026B3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA3026C3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA3626B3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA3626C3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA4830C3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA4830D3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA6030C3', 'coil', 'Daikin', 'CHPEA', 'communicating'),
  ('CHPEA6030D3', 'coil', 'Daikin', 'CHPEA', 'communicating')
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control;

-- Item wiring profiles (docs/fieldops/GUIDED-SPEC.md).
UPDATE catalog_items SET wiring_profile = 'daikin-one' WHERE item_name = 'Daikin One';
UPDATE catalog_items SET wiring_profile = 'ewc-ut3000' WHERE item_name = 'UT3000';
UPDATE catalog_items SET wiring_profile = 'ewc-dapc'   WHERE item_name = 'DAPC';
UPDATE catalog_items SET wiring_profile = 'ewc-sbd2'   WHERE item_name = 'eBypass';
UPDATE catalog_items SET wiring_profile = 'fin180p'        WHERE item_name = 'FIN180P';
UPDATE catalog_items SET wiring_profile = 'fin6-md'        WHERE item_name = 'FIN6-MD';
UPDATE catalog_items SET wiring_profile = 'aprilaire-8145' WHERE item_name = 'AprilAir';
UPDATE catalog_items SET wiring_profile = 'float-switch'   WHERE item_name = 'Float Switch';
-- 'none' = charge only, never drawn and never reported as missing.
UPDATE catalog_items SET wiring_profile = 'none'           WHERE item_name = 'EEV Wire';
-- Charges, not wired devices (Kristo, 2026-12-03). F/A is an obsolete fresh-air damper.
-- Bypass stays NULL: a wired device with no diagram yet (RDS: Lennox section; Trane Harness: Trane section).
UPDATE catalog_items SET wiring_profile = 'none'
  WHERE item_name IN ('Weight-In-Data', 'Out of town fee', 'Other', 'LP Kit Lennox 1stg', 'LP Kit Lennox 2stg', 'LP Kit Goodman', 'F/A');

-- Goodman conventional (same values as migration 050; GUIDED-SPEC Conventional systems).
-- GR9S80: single-stage gas furnace, conventional 24 V.
-- Source: Indoor_Units/Goodman_GR9S80_GD9S80-Install-Manual.pdf p17 fig. 6-7.
UPDATE catalog_equipment SET control = 'conventional', stages = '1'
WHERE brand = 'Goodman' AND series = 'GR9S80 SERIES';

-- GR9S96 upflow furnaces: single-stage, the same board as GR9S80.
-- Source: Indoor_Units/Goodman_GR9S96_GD9S96_GR9S92-Install-Manual.pdf p1, p13 (models), p27 fig. 34-35.
INSERT INTO catalog_equipment (model, unit_type, brand, series, control, stages) VALUES
  ('GR9S960403AN', 'furnace', 'Goodman', 'GR9S96 SERIES', 'conventional', '1'),
  ('GR9S960603BN', 'furnace', 'Goodman', 'GR9S96 SERIES', 'conventional', '1'),
  ('GR9S960803BN', 'furnace', 'Goodman', 'GR9S96 SERIES', 'conventional', '1'),
  ('GR9S960804CN', 'furnace', 'Goodman', 'GR9S96 SERIES', 'conventional', '1'),
  ('GR9S960805CN', 'furnace', 'Goodman', 'GR9S96 SERIES', 'conventional', '1'),
  ('GR9S961005CN', 'furnace', 'Goodman', 'GR9S96 SERIES', 'conventional', '1'),
  ('GR9S961205DN', 'furnace', 'Goodman', 'GR9S96 SERIES', 'conventional', '1')
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control, stages = EXCLUDED.stages;

-- CHPTA coils (11 models, Goodman; CHPEA is Daikin), TXV, R-32 sensor to the furnace board.
-- Source: Indoor_Units/CAPEA, CHPEA, CAPFA, CAPTA, CHPTA, CSCT, CAUTA and CAHEA.pdf (SS-FCoil-R32) p4.
INSERT INTO catalog_equipment (model, unit_type, brand, series, control) VALUES
  ('CHPTA1822A3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA1822B3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA2426B3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA2426C3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA3026B3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA3026C3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA3630B3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA3630C3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA4230C3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA4830C3', 'coil', 'Goodman', 'CHPTA', 'conventional'),
  ('CHPTA6030D3', 'coil', 'Goodman', 'CHPTA', 'conventional')
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control;

-- GLXS4BA and GLXS5BA 1810-4810: single-stage. GLXS5BA6010: two-stage (Y1, Y2), its own
-- series so that a picker family has one profile.
-- Source: Outdoor_Units SS-GLXS4B-R32 p21-22; SS-GLXS5B-R32 p16, p20-21.
UPDATE catalog_equipment SET control = 'conventional', stages = '1'
WHERE brand = 'Goodman' AND series IN ('GLXS4BA', 'GLXS5BA') AND model <> 'GLXS5BA6010AA';
UPDATE catalog_equipment SET control = 'conventional', stages = '2', series = 'GLXS5BA 2-STAGE'
WHERE model = 'GLXS5BA6010AA';

-- S900B: Honeywell Pro thermostat on the shared wall plate (Kristo, 2026-12-05).
INSERT INTO catalog_items (item_name, category, default_price, tech_supplied, multiplies_by_system_count, custom_price)
VALUES ('S900B', 'thermostat', 0, true, false, false)
ON CONFLICT (item_name) DO NOTHING;

-- Thermostats by terminal function; one dehumidifier profile (DR90A3000 / DHM090R4000).
UPDATE catalog_items SET wiring_profile = 'honeywell-pro-wallplate' WHERE item_name IN ('S1200', 'S900B', 'T-6');
UPDATE catalog_items SET wiring_profile = 'ecobee'                  WHERE item_name = 'Ecobee';
UPDATE catalog_items SET wiring_profile = 'honeywell-dh90'          WHERE item_name = 'Dehum';

-- Lennox conventional (same values as migration 051; GUIDED-SPEC Lennox).
-- Board a (non-K, 103217 / 107163): ML180UHE, ML196UHE. Single-stage heat, no sensor input.
-- Source: Indoor_Units/ML180UHE_Series_04-2024.pdf p25 fig. 30; lennox ML196UHE high efficiency.pdf p52.
UPDATE catalog_equipment SET control = 'conventional', stages = '1', board = 'a', refrigerant_sensor_input = false
WHERE brand = 'Lennox' AND series IN ('ML180UH SERIES', 'ML196UH SERIES(HIGH EFFICIENCY)');

-- Board b (K, constant torque, 107792): EL196UHEK (catalog series EL196UH, K models only) and ML180UHEK.
-- Source: Indoor_Units/EL196UHEK install.pdf p2 (models), p40 fig. 59; ML180UHEK service.pdf p10, p33-36.
UPDATE catalog_equipment SET control = 'conventional', stages = '1', board = 'b', refrigerant_sensor_input = true
WHERE brand = 'Lennox' AND series = 'EL196UH SERIES' AND model LIKE '%K';
INSERT INTO catalog_equipment (model, unit_type, brand, series, control, stages, board, refrigerant_sensor_input) VALUES
  ('ML180UH045E36AK',  'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH045XE36AK', 'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH070E36AK',  'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH070E36BK',  'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH070XE36BK', 'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH090E48BK',  'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH090E60CK',  'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH090XE48BK', 'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH110E60CK',  'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH110XE60CK', 'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
  ('ML180UH135E60DK',  'furnace', 'Lennox', 'ML180UHEK SERIES', 'conventional', '1', 'b', true),
-- Board c (K, variable speed, 107791): ML180UHVK.
-- Source: Indoor_Units/Lennox_ML180UHVK_install.pdf p24 fig. 30, p25 tables 8-9.
  ('ML180UH030V36AK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
  ('ML180UH045V36AK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
  ('ML180UH070V36AK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
  ('ML180UH070V36BK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
  ('ML180UH070V48BK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
  ('ML180UH090V48BK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
  ('ML180UH110V60CK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
  ('ML180UH135V60DK',  'furnace', 'Lennox', 'ML180UHVK SERIES', 'conventional', '1', 'c', true),
-- Board d (K, two-stage variable speed, 107629): ML296UHVK. Two-stage heat.
-- Source: Indoor_Units/Lennox_ML296UHVK_install.pdf p2 (models), p40 fig. 59, p41.
  ('ML296UH045XV36BK', 'furnace', 'Lennox', 'ML296UHVK SERIES', 'conventional', '2', 'd', true),
  ('ML296UH070XV36BK', 'furnace', 'Lennox', 'ML296UHVK SERIES', 'conventional', '2', 'd', true),
  ('ML296UH090XV48CK', 'furnace', 'Lennox', 'ML296UHVK SERIES', 'conventional', '2', 'd', true),
  ('ML296UH110XV60CK', 'furnace', 'Lennox', 'ML296UHVK SERIES', 'conventional', '2', 'd', true)
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control, stages = EXCLUDED.stages,
  board = EXCLUDED.board, refrigerant_sensor_input = EXCLUDED.refrigerant_sensor_input;

-- Board e (non-K, variable speed): ML180UHV.
-- Source: Indoor_Units/ML180UHV install.pdf p24 fig. 30.
UPDATE catalog_equipment SET control = 'conventional', stages = '1', board = 'e', refrigerant_sensor_input = false
WHERE brand = 'Lennox' AND series = 'ML180UHV SERIES(DIP SWITCH)';

-- Board f (non-K, two-stage variable speed): ML296UHV. Two-stage heat.
-- Source: Indoor_Units/ML296UHV install.pdf p45 fig. 62, p40 fig. 60.
UPDATE catalog_equipment SET control = 'conventional', stages = '2', board = 'f', refrigerant_sensor_input = false
WHERE brand = 'Lennox' AND series = 'ML296UH SERIES';

-- CK40HT coils (R-454B, TXV, refrigerant sensor): model CK40HT-<size><cabinet>, minor revision omitted.
-- Source: Indoor_Units/CK40HT Series Coils – R454B.pdf p1 (model number identification), p3-4 (sizes).
INSERT INTO catalog_equipment (model, unit_type, brand, series, control) VALUES
  ('CK40HT-18A',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-24A',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-24B',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-30A',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-30B',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-36A',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-36B',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-36C',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-42B',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-42C',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-48B',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-48C',    'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-51/61C', 'coil', 'Lennox', 'CK40HT', 'conventional'),
  ('CK40HT-60D',    'coil', 'Lennox', 'CK40HT', 'conventional')
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control;

-- ML14KC1: single-stage R-454B outdoor unit, Y1 and C.
-- Source: Outdoor_Units/ML14KC1_lennox-Install.pdf p17 fig. 14.
UPDATE catalog_equipment SET control = 'conventional', stages = '1'
WHERE brand = 'Lennox' AND series = 'ML14KC1';

-- RDS 27A02 item (Phase 14, Kristo 2026-12-09): drawn only where a rule draws it (Lennox
-- furnace without a sensor input); on other systems a call's RDS stays on the call list.
UPDATE catalog_items SET wiring_profile = 'rds-27a02' WHERE item_name = 'RDS';

-- Trane conventional with the 5TXC MCB (same values as migration 052; GUIDED-SPEC Trane).
-- S8X1: single-stage gas furnace, conventional 24 V (its profile has no sensor input: the MCB is on the coil).
-- Source: Indoor_Units/trane_S8X1_Install.pdf p60 (cooling call R-Y1-G); strip W, R, G, B/C, Y2, Y/Y1.
UPDATE catalog_equipment SET control = 'conventional', stages = '1'
WHERE brand = 'Trane' AND series = 'S8X1/S8X2-S8B1';
INSERT INTO catalog_equipment (model, unit_type, brand, series, control, stages) VALUES
  ('S8X1A026M2PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', 'conventional', '1'),
  ('S8X1B060M3PSC', 'furnace', 'Trane', 'S8X1/S8X2-S8B1', 'conventional', '1')
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control, stages = EXCLUDED.stages;

-- 5TTR5 and 5TTR6: single-stage R-454B outdoor units, Y (yellow) and B (blue) pigtails.
-- Source: Outdoor_Units/5TTR5018 – 060.pdf, Outdoor_Units/5TTR60.pdf.
-- 5TTR6 in the call's short form (Kristo, 2026-12-09); no charge rows yet.
UPDATE catalog_equipment SET control = 'conventional', stages = '1'
WHERE brand = 'Trane' AND series = '5TTR';
INSERT INTO catalog_equipment (model, unit_type, brand, series, refrigerant, is_a2l, btu, control, stages) VALUES
  ('5TTR6018', 'condenser', 'Trane', '5TTR', 'R-454B', true, 18000, 'conventional', '1'),
  ('5TTR6024', 'condenser', 'Trane', '5TTR', 'R-454B', true, 24000, 'conventional', '1'),
  ('5TTR6030', 'condenser', 'Trane', '5TTR', 'R-454B', true, 30000, 'conventional', '1'),
  ('5TTR6036', 'condenser', 'Trane', '5TTR', 'R-454B', true, 36000, 'conventional', '1'),
  ('5TTR6042', 'condenser', 'Trane', '5TTR', 'R-454B', true, 42000, 'conventional', '1'),
  ('5TTR6048', 'condenser', 'Trane', '5TTR', 'R-454B', true, 48000, 'conventional', '1'),
  ('5TTR6060', 'condenser', 'Trane', '5TTR', 'R-454B', true, 60000, 'conventional', '1')
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control, stages = EXCLUDED.stages;

-- 5TXC coils (R-454B, factory MCB and A2L sensor): the p1 model list without the trailing HCA.
-- Source: Indoor_Units/trane_5txc-installation.pdf p1 (model numbers), p13-18 (MCB).
INSERT INTO catalog_equipment (model, unit_type, brand, series, control) VALUES
  ('5TXCA001AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCA002AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCB003AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCB004AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCB006AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCC005AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCC007AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCD008AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCC009AS3', 'coil', 'Trane', '5TXC', 'conventional'),
  ('5TXCD010AS3', 'coil', 'Trane', '5TXC', 'conventional')
ON CONFLICT (model) DO UPDATE SET control = EXCLUDED.control;

-- Trane Harness item: a charge only; the harness is drawn as part of the 5TXC MCB.
UPDATE catalog_items SET wiring_profile = 'none' WHERE item_name = 'Trane Harness';

-- Honeywell HZ322, remaining Honeywell Pro thermostats, and Bypass charge-only (same values as migration 053).
UPDATE catalog_items SET wiring_profile = 'honeywell-hz322' WHERE item_name = 'HZ322';
UPDATE catalog_items SET wiring_profile = 'honeywell-pro-wallplate' WHERE item_name IN ('T-10', 'T-4', 'T-8321', 'TH2110');
UPDATE catalog_items SET wiring_profile = 'none' WHERE item_name = 'Bypass';


-- ─────────────────────────────────────────────────────────────────────────────
-- 4c. catalog_manufacturers and catalog_equipment_charges (W3)
--    A factory charge per manufacturer + factory length. Former "factory"
--    values are the 15 ft charge; former "revised" values are Trane 25 ft
--    and Lennox 30 ft. A missing combination is typed by the technician.
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO catalog_manufacturers (name, oz_per_ft, default_length_ft) VALUES
  ('Daikin', 0.6, 15), ('Goodman', 0.6, 15), ('Lennox', 0.6, 30), ('Trane', 0.47, 15)
ON CONFLICT (name) DO NOTHING;

INSERT INTO catalog_equipment_charges (model, manufacturer, length_ft, charge_oz)
VALUES
  ('ML17XC1-018', 'Lennox', 15, 72),
  ('ML17XC1-024', 'Lennox', 15, 82),
  ('ML17XC1-030', 'Lennox', 15, 104),
  ('ML17XC1-036', 'Lennox', 15, 136),
  ('ML17XC1-042', 'Lennox', 15, 146),
  ('ML17XC1-047', 'Lennox', 15, 157),
  ('ML17XC1-059', 'Lennox', 15, 190),
  ('ML18XC2-036', 'Lennox', 15, 128),
  ('ML18XC2-048', 'Lennox', 15, 177),
  ('EL17XP1-18', 'Lennox', 15, 92),
  ('EL17XP1-24', 'Lennox', 15, 90),
  ('EL17XP1-30', 'Lennox', 15, 111),
  ('EL17XP1-36', 'Lennox', 15, 131),
  ('EL17XP1-42', 'Lennox', 15, 156),
  ('EL17XP1-48', 'Lennox', 15, 140),
  ('EL17XP1-60', 'Lennox', 15, 158),
  ('ML14KC1-018', 'Lennox', 15, 78),
  ('ML14KC1-018', 'Lennox', 30, 92),
  ('ML14KC1-024', 'Lennox', 15, 78),
  ('ML14KC1-024', 'Lennox', 30, 87),
  ('ML14KC1-030', 'Lennox', 15, 90),
  ('ML14KC1-030', 'Lennox', 30, 99),
  ('ML14KC1-036', 'Lennox', 15, 109),
  ('ML14KC1-036', 'Lennox', 30, 118),
  ('ML14KC1-041', 'Lennox', 15, 119),
  ('ML14KC1-041', 'Lennox', 30, 128),
  ('ML14KC1-042', 'Lennox', 15, 114),
  ('ML14KC1-042', 'Lennox', 30, 123),
  ('ML14KC1-047', 'Lennox', 15, 125),
  ('ML14KC1-047', 'Lennox', 30, 134),
  ('ML14KC1-048', 'Lennox', 15, 142),
  ('ML14KC1-048', 'Lennox', 30, 151),
  ('ML14KC1-059', 'Lennox', 15, 152),
  ('ML14KC1-059', 'Lennox', 30, 161),
  ('ML14KC1-060', 'Lennox', 15, 142),
  ('ML14KC1-060', 'Lennox', 30, 151),
  ('ML17KC2-024', 'Lennox', 15, 100),
  ('ML17KC2-036', 'Lennox', 15, 104),
  ('ML17KC2-048', 'Lennox', 15, 126),
  ('ML17KC2-060', 'Lennox', 15, 149),
  ('4TTR6024N1000AA', 'Trane', 15, 148),
  ('4TTR5042A1000AA', 'Trane', 15, 130),
  ('4TTR5048A1000AA', 'Trane', 15, 114),
  ('4TTR5060A1000AA', 'Trane', 15, 152),
  ('5TTR5018', 'Trane', 15, 60),
  ('5TTR5024', 'Trane', 15, 58),
  ('5TTR5024', 'Trane', 25, 83),
  ('5TTR5030', 'Trane', 15, 56),
  ('5TTR5036', 'Trane', 15, 56),
  ('5TTR5036', 'Trane', 25, 80),
  ('5TTR5042', 'Trane', 15, 81),
  ('5TTR5048', 'Trane', 15, 106),
  ('5TTR5048', 'Trane', 25, 130),
  ('5TTR5060', 'Trane', 15, 95),
  ('5TTR5060', 'Trane', 25, 119),
  ('GLXS4BA1810AA', 'Goodman', 15, 53),
  ('GLXS4BA2410AA', 'Goodman', 15, 53),
  ('GLXS4BA3010AA', 'Goodman', 15, 63),
  ('GLXS4BA3610AA', 'Goodman', 15, 69),
  ('GLXS4BA4210AA', 'Goodman', 15, 83),
  ('GLXS4BA4810AA', 'Goodman', 15, 91),
  ('GLXS4BA6010AA', 'Goodman', 15, 94),
  ('GLXS5BA1810AA', 'Goodman', 15, 54),
  ('GLXS5BA2410AA', 'Goodman', 15, 65),
  ('GLXS5BA3010AA', 'Goodman', 15, 87),
  ('GLXS5BA3610AA', 'Goodman', 15, 88),
  ('GLXS5BA4210AA', 'Goodman', 15, 141),
  ('GLXS5BA4810AA', 'Goodman', 15, 138),
  ('GLXS5BA6010AA', 'Goodman', 15, 167),
  ('GLZS4BA1810AA', 'Goodman', 15, 70),
  ('GLZS4BA2410AA', 'Goodman', 15, 70),
  ('GLZS4BA3010AA', 'Goodman', 15, 81),
  ('GLZS4BA3610AA', 'Goodman', 15, 83),
  ('GLZS4BA4210AA', 'Goodman', 15, 139),
  ('GLZS4BA4810AA', 'Goodman', 15, 174),
  ('GLZS4BA6010AA', 'Goodman', 15, 194),
  ('DC6VSS2410', 'Daikin', 15, 74),
  ('DC6VSS3010', 'Daikin', 15, 76),
  ('DC6VSS3610', 'Daikin', 15, 83),
  ('DC6VSS4210', 'Daikin', 15, 100)
ON CONFLICT DO NOTHING;


-- ─────────────────────────────────────────────────────────────────────────────
-- catalog_lineset_configs (7 rows) — kept only for Weigh-In readings
-- recorded before W3 (weigh_in_data.factory_line_config).
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO catalog_lineset_configs (config_key, reference_length_ft, adjust_rate_oz_per_ft, brand)
VALUES
  ('TRANE-PRE-2025', 10, 0.47, 'Trane'),
  ('TRANE-MID-2025', 25, 0.47, 'Trane'),
  ('TRANE-2026',     15, 0.47, 'Trane'),
  ('LENNOX-30',      30, 0.60, 'Lennox'),
  ('LENNOX-15',      15, 0.60, 'Lennox'),
  ('GOODMAN',        15, 0.60, 'Goodman'),
  ('DAIKIN',         15, 0.60, 'Daikin')
ON CONFLICT (config_key) DO NOTHING;
