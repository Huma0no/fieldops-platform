-- Guided v0.2 Phase 11: Goodman conventional systems (docs/fieldops/GUIDED-SPEC.md,
-- Conventional systems). control and stages per model; CHPTA coils (Goodman) and
-- GR9S96 upflow furnaces; S900B; thermostat and dehumidifier profile keys.
-- Same values as scripts/seed-catalog.sql. Sources are files in docs/Manuals/ (not in git).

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
