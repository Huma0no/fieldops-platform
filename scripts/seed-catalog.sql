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
-- 4c. catalog_manufacturers and catalog_equipment_charges (W3)
--    A factory charge per manufacturer + factory length. Former "factory"
--    values are the 15 ft charge; former "revised" values are Trane 25 ft
--    and Lennox 30 ft. A missing combination is typed by the technician.
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO catalog_manufacturers (name, oz_per_ft, default_length_ft) VALUES
  ('Daikin', 0.6, 15), ('Goodman', 0.6, 15), ('Lennox', 0.6, 30), ('Trane', 0.47, 15)
ON CONFLICT (name) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4d. Quick Charge Calc v3 charge rules (same rows as migration 040)
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO catalog_charge_rules (rule_id, manufacturer, method, refrigerant, default_factory_length_ft,
  factory_length_selectable, factory_credit_oz_per_ft, long_line_warning_ft, source) VALUES
  ('lennox',  'Lennox',  'absolute',    'R-454B', 30, true,  0.6,  50,   'ML14KC1 Service Literature, Corp. 100119, p. 39'),
  ('trane',   'Trane',   'incremental', 'R-454B', 15, true,  NULL, 150,  '5TTR5 Installation and Operation Manual 18-AC129D1-1C-EN, Section 14'),
  ('goodman', 'Goodman', 'incremental', 'R-32',   15, false, NULL, 79,   'IOG-4048D, p. 8'),
  ('daikin',  'Daikin',  'table',       'R-32',   15, false, NULL, NULL, '3P761829-1B, pp. 27–29')
ON CONFLICT DO NOTHING;

INSERT INTO catalog_charge_rule_series (series, rule_id) VALUES
  ('ML14KC1', 'lennox'), ('ML17KC2', 'lennox'), ('5TTR5', 'trane'),
  ('GLXS4B', 'goodman'), ('GLXS5B', 'goodman'), ('GLZS4B', 'goodman'), ('DC6VS', 'daikin')
ON CONFLICT DO NOTHING;

INSERT INTO catalog_charge_rates (rule_id, liquid_od, suction_od, oz_per_ft) VALUES
  ('lennox', '5/16', NULL, 0.40), ('lennox', '3/8', NULL, 0.60), ('lennox', '1/2', NULL, 1.00),
  ('trane', '5/16', NULL, 0.30), ('trane', '3/8', NULL, 0.47),
  ('goodman', '1/4', '5/8', 0.23), ('goodman', '3/8', '5/8', 0.53), ('goodman', '3/8', '3/4', 0.55),
  ('goodman', '3/8', '7/8', 0.58), ('goodman', '3/8', '1-1/8', 0.64)
ON CONFLICT DO NOTHING;

-- Daikin DC6VS: the AC rows (hp_only = false) of docs/reference/daikin-dc6vs-charge-table.csv.
INSERT INTO catalog_charge_table_rows (rule_id, tonnage, liquid_od, suction_od, length_ft, additional_oz) VALUES
  ('daikin', 1.5, '1/4', '5/8', 40, 6),
  ('daikin', 1.5, '1/4', '5/8', 45, 7),
  ('daikin', 1.5, '1/4', '5/8', 50, 8),
  ('daikin', 1.5, '1/4', '5/8', 55, 9),
  ('daikin', 1.5, '1/4', '5/8', 60, 10),
  ('daikin', 1.5, '1/4', '5/8', 65, 11),
  ('daikin', 1.5, '1/4', '5/8', 70, 12),
  ('daikin', 1.5, '1/4', '5/8', 75, 13),
  ('daikin', 1.5, '1/4', '5/8', 80, 15),
  ('daikin', 1.5, '1/4', '5/8', 85, 16),
  ('daikin', 1.5, '1/4', '5/8', 90, 17),
  ('daikin', 1.5, '1/4', '5/8', 95, 18),
  ('daikin', 1.5, '1/4', '5/8', 100, 19),
  ('daikin', 1.5, '1/4', '3/4', 25, 2),
  ('daikin', 1.5, '1/4', '3/4', 30, 4),
  ('daikin', 1.5, '1/4', '3/4', 35, 5),
  ('daikin', 1.5, '1/4', '3/4', 40, 6),
  ('daikin', 1.5, '1/4', '3/4', 45, 7),
  ('daikin', 1.5, '1/4', '3/4', 50, 9),
  ('daikin', 1.5, '1/4', '3/4', 55, 10),
  ('daikin', 1.5, '1/4', '3/4', 60, 11),
  ('daikin', 1.5, '1/4', '3/4', 65, 12),
  ('daikin', 1.5, '1/4', '3/4', 70, 14),
  ('daikin', 1.5, '1/4', '3/4', 75, 15),
  ('daikin', 1.5, '1/4', '3/4', 80, 16),
  ('daikin', 1.5, '1/4', '3/4', 85, 17),
  ('daikin', 1.5, '1/4', '3/4', 90, 19),
  ('daikin', 1.5, '1/4', '3/4', 95, 20),
  ('daikin', 1.5, '1/4', '3/4', 100, 21),
  ('daikin', 1.5, '5/16', '5/8', 25, 3),
  ('daikin', 1.5, '5/16', '5/8', 30, 5),
  ('daikin', 1.5, '5/16', '5/8', 35, 7),
  ('daikin', 1.5, '5/16', '5/8', 40, 9),
  ('daikin', 1.5, '5/16', '5/8', 45, 10),
  ('daikin', 1.5, '5/16', '5/8', 50, 12),
  ('daikin', 1.5, '5/16', '5/8', 55, 14),
  ('daikin', 1.5, '5/16', '5/8', 60, 16),
  ('daikin', 1.5, '5/16', '5/8', 65, 17),
  ('daikin', 1.5, '5/16', '5/8', 70, 19),
  ('daikin', 1.5, '5/16', '5/8', 75, 21),
  ('daikin', 1.5, '5/16', '5/8', 80, 23),
  ('daikin', 1.5, '5/16', '5/8', 85, 24),
  ('daikin', 1.5, '5/16', '5/8', 90, 26),
  ('daikin', 1.5, '5/16', '5/8', 95, 28),
  ('daikin', 1.5, '5/16', '5/8', 100, 30),
  ('daikin', 1.5, '5/16', '3/4', 20, 2),
  ('daikin', 1.5, '5/16', '3/4', 25, 4),
  ('daikin', 1.5, '5/16', '3/4', 30, 7),
  ('daikin', 1.5, '5/16', '3/4', 35, 9),
  ('daikin', 1.5, '5/16', '3/4', 40, 11),
  ('daikin', 1.5, '5/16', '3/4', 45, 13),
  ('daikin', 1.5, '5/16', '3/4', 50, 16),
  ('daikin', 1.5, '5/16', '3/4', 55, 18),
  ('daikin', 1.5, '5/16', '3/4', 60, 20),
  ('daikin', 1.5, '5/16', '3/4', 65, 22),
  ('daikin', 1.5, '5/16', '3/4', 70, 25),
  ('daikin', 1.5, '5/16', '3/4', 75, 27),
  ('daikin', 1.5, '5/16', '3/4', 80, 29),
  ('daikin', 1.5, '5/16', '3/4', 85, 31),
  ('daikin', 1.5, '5/16', '3/4', 90, 33),
  ('daikin', 1.5, '5/16', '3/4', 95, 36),
  ('daikin', 1.5, '5/16', '3/4', 100, 38),
  ('daikin', 1.5, '3/8', '5/8', 20, 3),
  ('daikin', 1.5, '3/8', '5/8', 25, 5),
  ('daikin', 1.5, '3/8', '5/8', 30, 8),
  ('daikin', 1.5, '3/8', '5/8', 35, 10),
  ('daikin', 1.5, '3/8', '5/8', 40, 13),
  ('daikin', 1.5, '3/8', '5/8', 45, 16),
  ('daikin', 1.5, '3/8', '5/8', 50, 18),
  ('daikin', 1.5, '3/8', '5/8', 55, 21),
  ('daikin', 1.5, '3/8', '5/8', 60, 23),
  ('daikin', 1.5, '3/8', '5/8', 65, 26),
  ('daikin', 1.5, '3/8', '5/8', 70, 29),
  ('daikin', 1.5, '3/8', '5/8', 75, 31),
  ('daikin', 1.5, '3/8', '5/8', 80, 34),
  ('daikin', 1.5, '3/8', '5/8', 85, 36),
  ('daikin', 1.5, '3/8', '5/8', 90, 39),
  ('daikin', 1.5, '3/8', '5/8', 95, 42),
  ('daikin', 1.5, '3/8', '5/8', 100, 44),
  ('daikin', 1.5, '3/8', '3/4', 15, 0),
  ('daikin', 1.5, '3/8', '3/4', 20, 3),
  ('daikin', 1.5, '3/8', '3/4', 25, 5),
  ('daikin', 1.5, '3/8', '3/4', 30, 10),
  ('daikin', 1.5, '3/8', '3/4', 35, 14),
  ('daikin', 1.5, '3/8', '3/4', 40, 17),
  ('daikin', 1.5, '3/8', '3/4', 45, 21),
  ('daikin', 1.5, '3/8', '3/4', 50, 24),
  ('daikin', 1.5, '3/8', '3/4', 55, 26),
  ('daikin', 1.5, '3/8', '3/4', 60, 29),
  ('daikin', 1.5, '3/8', '3/4', 65, 33),
  ('daikin', 1.5, '3/8', '3/4', 70, 36),
  ('daikin', 1.5, '3/8', '3/4', 75, 39),
  ('daikin', 1.5, '3/8', '3/4', 80, 42),
  ('daikin', 1.5, '3/8', '3/4', 85, 46),
  ('daikin', 1.5, '3/8', '3/4', 90, 49),
  ('daikin', 1.5, '3/8', '3/4', 95, 52),
  ('daikin', 1.5, '3/8', '3/4', 100, 55),
  ('daikin', 2, '5/16', '5/8', 25, 3),
  ('daikin', 2, '5/16', '5/8', 30, 5),
  ('daikin', 2, '5/16', '5/8', 35, 7),
  ('daikin', 2, '5/16', '5/8', 40, 9),
  ('daikin', 2, '5/16', '5/8', 45, 10),
  ('daikin', 2, '5/16', '5/8', 50, 12),
  ('daikin', 2, '5/16', '5/8', 55, 14),
  ('daikin', 2, '5/16', '5/8', 60, 16),
  ('daikin', 2, '5/16', '5/8', 65, 17),
  ('daikin', 2, '5/16', '5/8', 70, 19),
  ('daikin', 2, '5/16', '3/4', 20, 2),
  ('daikin', 2, '5/16', '3/4', 25, 4),
  ('daikin', 2, '5/16', '3/4', 30, 7),
  ('daikin', 2, '5/16', '3/4', 35, 9),
  ('daikin', 2, '5/16', '3/4', 40, 11),
  ('daikin', 2, '5/16', '3/4', 45, 13),
  ('daikin', 2, '5/16', '3/4', 50, 16),
  ('daikin', 2, '5/16', '3/4', 55, 18),
  ('daikin', 2, '5/16', '3/4', 60, 20),
  ('daikin', 2, '5/16', '3/4', 65, 22),
  ('daikin', 2, '5/16', '3/4', 70, 25),
  ('daikin', 2, '3/8', '5/8', 20, 3),
  ('daikin', 2, '3/8', '5/8', 25, 5),
  ('daikin', 2, '3/8', '5/8', 30, 8),
  ('daikin', 2, '3/8', '5/8', 35, 10),
  ('daikin', 2, '3/8', '5/8', 40, 13),
  ('daikin', 2, '3/8', '5/8', 45, 16),
  ('daikin', 2, '3/8', '5/8', 50, 18),
  ('daikin', 2, '3/8', '5/8', 55, 21),
  ('daikin', 2, '3/8', '5/8', 60, 23),
  ('daikin', 2, '3/8', '5/8', 65, 26),
  ('daikin', 2, '3/8', '5/8', 70, 29),
  ('daikin', 2, '3/8', '5/8', 75, 31),
  ('daikin', 2, '3/8', '5/8', 80, 34),
  ('daikin', 2, '3/8', '5/8', 85, 36),
  ('daikin', 2, '3/8', '5/8', 90, 39),
  ('daikin', 2, '3/8', '5/8', 95, 42),
  ('daikin', 2, '3/8', '5/8', 100, 44),
  ('daikin', 2, '3/8', '3/4', 15, 0),
  ('daikin', 2, '3/8', '3/4', 20, 3),
  ('daikin', 2, '3/8', '3/4', 25, 5),
  ('daikin', 2, '3/8', '3/4', 30, 10),
  ('daikin', 2, '3/8', '3/4', 35, 14),
  ('daikin', 2, '3/8', '3/4', 40, 17),
  ('daikin', 2, '3/8', '3/4', 45, 21),
  ('daikin', 2, '3/8', '3/4', 50, 24),
  ('daikin', 2, '3/8', '3/4', 55, 26),
  ('daikin', 2, '3/8', '3/4', 60, 29),
  ('daikin', 2, '3/8', '3/4', 65, 33),
  ('daikin', 2, '3/8', '3/4', 70, 36),
  ('daikin', 2, '3/8', '3/4', 75, 39),
  ('daikin', 2, '3/8', '3/4', 80, 42),
  ('daikin', 2, '3/8', '3/4', 85, 46),
  ('daikin', 2, '3/8', '3/4', 90, 49),
  ('daikin', 2, '3/8', '3/4', 95, 52),
  ('daikin', 2, '3/8', '3/4', 100, 55),
  ('daikin', 2.5, '5/16', '3/4', 25, 4),
  ('daikin', 2.5, '5/16', '3/4', 30, 6),
  ('daikin', 2.5, '5/16', '3/4', 35, 7),
  ('daikin', 2.5, '5/16', '3/4', 40, 9),
  ('daikin', 2.5, '5/16', '3/4', 45, 11),
  ('daikin', 2.5, '5/16', '3/4', 50, 13),
  ('daikin', 2.5, '5/16', '3/4', 55, 15),
  ('daikin', 2.5, '5/16', '3/4', 60, 17),
  ('daikin', 2.5, '5/16', '3/4', 65, 19),
  ('daikin', 2.5, '5/16', '3/4', 70, 21),
  ('daikin', 2.5, '5/16', '7/8', 20, 2),
  ('daikin', 2.5, '5/16', '7/8', 25, 4),
  ('daikin', 2.5, '5/16', '7/8', 30, 6),
  ('daikin', 2.5, '5/16', '7/8', 35, 8),
  ('daikin', 2.5, '5/16', '7/8', 40, 10),
  ('daikin', 2.5, '5/16', '7/8', 45, 13),
  ('daikin', 2.5, '5/16', '7/8', 50, 15),
  ('daikin', 2.5, '5/16', '7/8', 55, 17),
  ('daikin', 2.5, '5/16', '7/8', 60, 19),
  ('daikin', 2.5, '5/16', '7/8', 65, 21),
  ('daikin', 2.5, '5/16', '7/8', 70, 23),
  ('daikin', 2.5, '3/8', '3/4', 20, 3),
  ('daikin', 2.5, '3/8', '3/4', 25, 5),
  ('daikin', 2.5, '3/8', '3/4', 30, 8),
  ('daikin', 2.5, '3/8', '3/4', 35, 11),
  ('daikin', 2.5, '3/8', '3/4', 40, 14),
  ('daikin', 2.5, '3/8', '3/4', 45, 16),
  ('daikin', 2.5, '3/8', '3/4', 50, 19),
  ('daikin', 2.5, '3/8', '3/4', 55, 22),
  ('daikin', 2.5, '3/8', '3/4', 60, 25),
  ('daikin', 2.5, '3/8', '3/4', 65, 27),
  ('daikin', 2.5, '3/8', '3/4', 70, 30),
  ('daikin', 2.5, '3/8', '3/4', 75, 33),
  ('daikin', 2.5, '3/8', '3/4', 80, 36),
  ('daikin', 2.5, '3/8', '3/4', 85, 38),
  ('daikin', 2.5, '3/8', '3/4', 90, 41),
  ('daikin', 2.5, '3/8', '3/4', 95, 44),
  ('daikin', 2.5, '3/8', '3/4', 100, 46),
  ('daikin', 2.5, '3/8', '7/8', 15, 0),
  ('daikin', 2.5, '3/8', '7/8', 20, 3),
  ('daikin', 2.5, '3/8', '7/8', 25, 6),
  ('daikin', 2.5, '3/8', '7/8', 30, 10),
  ('daikin', 2.5, '3/8', '7/8', 35, 13),
  ('daikin', 2.5, '3/8', '7/8', 40, 16),
  ('daikin', 2.5, '3/8', '7/8', 45, 20),
  ('daikin', 2.5, '3/8', '7/8', 50, 23),
  ('daikin', 2.5, '3/8', '7/8', 55, 26),
  ('daikin', 2.5, '3/8', '7/8', 60, 30),
  ('daikin', 2.5, '3/8', '7/8', 65, 33),
  ('daikin', 2.5, '3/8', '7/8', 70, 36),
  ('daikin', 2.5, '3/8', '7/8', 75, 39),
  ('daikin', 2.5, '3/8', '7/8', 80, 43),
  ('daikin', 2.5, '3/8', '7/8', 85, 46),
  ('daikin', 2.5, '3/8', '7/8', 90, 49),
  ('daikin', 2.5, '3/8', '7/8', 95, 52),
  ('daikin', 2.5, '3/8', '7/8', 100, 56),
  ('daikin', 3, '5/16', '3/4', 25, 4),
  ('daikin', 3, '5/16', '3/4', 30, 6),
  ('daikin', 3, '5/16', '3/4', 35, 8),
  ('daikin', 3, '5/16', '3/4', 40, 9),
  ('daikin', 3, '5/16', '3/4', 45, 11),
  ('daikin', 3, '5/16', '3/4', 50, 13),
  ('daikin', 3, '5/16', '3/4', 55, 15),
  ('daikin', 3, '5/16', '3/4', 60, 17),
  ('daikin', 3, '5/16', '3/4', 65, 19),
  ('daikin', 3, '5/16', '3/4', 70, 21),
  ('daikin', 3, '5/16', '7/8', 20, 2),
  ('daikin', 3, '5/16', '7/8', 25, 4),
  ('daikin', 3, '5/16', '7/8', 30, 6),
  ('daikin', 3, '5/16', '7/8', 35, 8),
  ('daikin', 3, '5/16', '7/8', 40, 10),
  ('daikin', 3, '5/16', '7/8', 45, 13),
  ('daikin', 3, '5/16', '7/8', 50, 15),
  ('daikin', 3, '5/16', '7/8', 55, 17),
  ('daikin', 3, '5/16', '7/8', 60, 19),
  ('daikin', 3, '5/16', '7/8', 65, 21),
  ('daikin', 3, '5/16', '7/8', 70, 23),
  ('daikin', 3, '3/8', '3/4', 20, 3),
  ('daikin', 3, '3/8', '3/4', 25, 6),
  ('daikin', 3, '3/8', '3/4', 30, 8),
  ('daikin', 3, '3/8', '3/4', 35, 11),
  ('daikin', 3, '3/8', '3/4', 40, 14),
  ('daikin', 3, '3/8', '3/4', 45, 17),
  ('daikin', 3, '3/8', '3/4', 50, 19),
  ('daikin', 3, '3/8', '3/4', 55, 22),
  ('daikin', 3, '3/8', '3/4', 60, 25),
  ('daikin', 3, '3/8', '3/4', 65, 28),
  ('daikin', 3, '3/8', '3/4', 70, 30),
  ('daikin', 3, '3/8', '3/4', 75, 33),
  ('daikin', 3, '3/8', '3/4', 80, 36),
  ('daikin', 3, '3/8', '3/4', 85, 39),
  ('daikin', 3, '3/8', '3/4', 90, 41),
  ('daikin', 3, '3/8', '3/4', 95, 44),
  ('daikin', 3, '3/8', '3/4', 100, 47),
  ('daikin', 3, '3/8', '7/8', 15, 0),
  ('daikin', 3, '3/8', '7/8', 20, 3),
  ('daikin', 3, '3/8', '7/8', 25, 7),
  ('daikin', 3, '3/8', '7/8', 30, 10),
  ('daikin', 3, '3/8', '7/8', 35, 13),
  ('daikin', 3, '3/8', '7/8', 40, 16),
  ('daikin', 3, '3/8', '7/8', 45, 20),
  ('daikin', 3, '3/8', '7/8', 50, 23),
  ('daikin', 3, '3/8', '7/8', 55, 25),
  ('daikin', 3, '3/8', '7/8', 60, 28),
  ('daikin', 3, '3/8', '7/8', 65, 32),
  ('daikin', 3, '3/8', '7/8', 70, 35),
  ('daikin', 3, '3/8', '7/8', 75, 38),
  ('daikin', 3, '3/8', '7/8', 80, 41),
  ('daikin', 3, '3/8', '7/8', 85, 44),
  ('daikin', 3, '3/8', '7/8', 90, 47),
  ('daikin', 3, '3/8', '7/8', 95, 50),
  ('daikin', 3, '3/8', '7/8', 100, 54),
  ('daikin', 3.5, '3/8', '7/8', 20, 3),
  ('daikin', 3.5, '3/8', '7/8', 25, 6),
  ('daikin', 3.5, '3/8', '7/8', 30, 8),
  ('daikin', 3.5, '3/8', '7/8', 35, 11),
  ('daikin', 3.5, '3/8', '7/8', 40, 14),
  ('daikin', 3.5, '3/8', '7/8', 45, 17),
  ('daikin', 3.5, '3/8', '7/8', 50, 19),
  ('daikin', 3.5, '3/8', '7/8', 55, 22),
  ('daikin', 3.5, '3/8', '7/8', 60, 25),
  ('daikin', 3.5, '3/8', '7/8', 65, 28),
  ('daikin', 3.5, '3/8', '7/8', 70, 31),
  ('daikin', 3.5, '3/8', '7/8', 75, 33),
  ('daikin', 3.5, '3/8', '7/8', 80, 36),
  ('daikin', 3.5, '3/8', '7/8', 85, 39),
  ('daikin', 3.5, '3/8', '7/8', 90, 42),
  ('daikin', 3.5, '3/8', '7/8', 95, 45),
  ('daikin', 3.5, '3/8', '7/8', 100, 47),
  ('daikin', 3.5, '3/8', '1-1/8', 15, 0),
  ('daikin', 3.5, '3/8', '1-1/8', 20, 4),
  ('daikin', 3.5, '3/8', '1-1/8', 25, 7),
  ('daikin', 3.5, '3/8', '1-1/8', 30, 11),
  ('daikin', 3.5, '3/8', '1-1/8', 35, 13),
  ('daikin', 3.5, '3/8', '1-1/8', 40, 17),
  ('daikin', 3.5, '3/8', '1-1/8', 45, 20),
  ('daikin', 3.5, '3/8', '1-1/8', 50, 23),
  ('daikin', 3.5, '3/8', '1-1/8', 55, 26),
  ('daikin', 3.5, '3/8', '1-1/8', 60, 30),
  ('daikin', 3.5, '3/8', '1-1/8', 65, 33),
  ('daikin', 3.5, '3/8', '1-1/8', 70, 36),
  ('daikin', 3.5, '3/8', '1-1/8', 75, 40),
  ('daikin', 3.5, '3/8', '1-1/8', 80, 43),
  ('daikin', 3.5, '3/8', '1-1/8', 85, 46),
  ('daikin', 3.5, '3/8', '1-1/8', 90, 50),
  ('daikin', 3.5, '3/8', '1-1/8', 95, 53),
  ('daikin', 3.5, '3/8', '1-1/8', 100, 56),
  ('daikin', 4, '3/8', '7/8', 20, 3),
  ('daikin', 4, '3/8', '7/8', 25, 6),
  ('daikin', 4, '3/8', '7/8', 30, 8),
  ('daikin', 4, '3/8', '7/8', 35, 11),
  ('daikin', 4, '3/8', '7/8', 40, 14),
  ('daikin', 4, '3/8', '7/8', 45, 17),
  ('daikin', 4, '3/8', '7/8', 50, 19),
  ('daikin', 4, '3/8', '7/8', 55, 22),
  ('daikin', 4, '3/8', '7/8', 60, 25),
  ('daikin', 4, '3/8', '7/8', 65, 28),
  ('daikin', 4, '3/8', '7/8', 70, 31),
  ('daikin', 4, '3/8', '7/8', 75, 33),
  ('daikin', 4, '3/8', '7/8', 80, 36),
  ('daikin', 4, '3/8', '7/8', 85, 39),
  ('daikin', 4, '3/8', '7/8', 90, 42),
  ('daikin', 4, '3/8', '7/8', 95, 45),
  ('daikin', 4, '3/8', '7/8', 100, 47),
  ('daikin', 4, '3/8', '1-1/8', 15, 0),
  ('daikin', 4, '3/8', '1-1/8', 20, 4),
  ('daikin', 4, '3/8', '1-1/8', 25, 7),
  ('daikin', 4, '3/8', '1-1/8', 30, 11),
  ('daikin', 4, '3/8', '1-1/8', 35, 13),
  ('daikin', 4, '3/8', '1-1/8', 40, 17),
  ('daikin', 4, '3/8', '1-1/8', 45, 20),
  ('daikin', 4, '3/8', '1-1/8', 50, 23),
  ('daikin', 4, '3/8', '1-1/8', 55, 26),
  ('daikin', 4, '3/8', '1-1/8', 60, 30),
  ('daikin', 4, '3/8', '1-1/8', 65, 33),
  ('daikin', 4, '3/8', '1-1/8', 70, 36),
  ('daikin', 4, '3/8', '1-1/8', 75, 40),
  ('daikin', 4, '3/8', '1-1/8', 80, 43),
  ('daikin', 4, '3/8', '1-1/8', 85, 46),
  ('daikin', 4, '3/8', '1-1/8', 90, 50),
  ('daikin', 4, '3/8', '1-1/8', 95, 53),
  ('daikin', 4, '3/8', '1-1/8', 100, 56),
  ('daikin', 5, '3/8', '7/8', 20, 3),
  ('daikin', 5, '3/8', '7/8', 25, 6),
  ('daikin', 5, '3/8', '7/8', 30, 9),
  ('daikin', 5, '3/8', '7/8', 35, 12),
  ('daikin', 5, '3/8', '7/8', 40, 14),
  ('daikin', 5, '3/8', '7/8', 45, 17),
  ('daikin', 5, '3/8', '7/8', 50, 20),
  ('daikin', 5, '3/8', '7/8', 55, 23),
  ('daikin', 5, '3/8', '7/8', 60, 26),
  ('daikin', 5, '3/8', '7/8', 65, 29),
  ('daikin', 5, '3/8', '7/8', 70, 32),
  ('daikin', 5, '3/8', '7/8', 75, 35),
  ('daikin', 5, '3/8', '7/8', 80, 38),
  ('daikin', 5, '3/8', '7/8', 85, 40),
  ('daikin', 5, '3/8', '7/8', 90, 43),
  ('daikin', 5, '3/8', '7/8', 95, 46),
  ('daikin', 5, '3/8', '7/8', 100, 49),
  ('daikin', 5, '3/8', '1-1/8', 15, 0),
  ('daikin', 5, '3/8', '1-1/8', 20, 4),
  ('daikin', 5, '3/8', '1-1/8', 25, 6),
  ('daikin', 5, '3/8', '1-1/8', 30, 12),
  ('daikin', 5, '3/8', '1-1/8', 35, 17),
  ('daikin', 5, '3/8', '1-1/8', 40, 21),
  ('daikin', 5, '3/8', '1-1/8', 45, 25),
  ('daikin', 5, '3/8', '1-1/8', 50, 29),
  ('daikin', 5, '3/8', '1-1/8', 55, 32),
  ('daikin', 5, '3/8', '1-1/8', 60, 36),
  ('daikin', 5, '3/8', '1-1/8', 65, 40),
  ('daikin', 5, '3/8', '1-1/8', 70, 43),
  ('daikin', 5, '3/8', '1-1/8', 75, 47),
  ('daikin', 5, '3/8', '1-1/8', 80, 51),
  ('daikin', 5, '3/8', '1-1/8', 85, 55),
  ('daikin', 5, '3/8', '1-1/8', 90, 59),
  ('daikin', 5, '3/8', '1-1/8', 95, 63),
  ('daikin', 5, '3/8', '1-1/8', 100, 67)
ON CONFLICT DO NOTHING;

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
