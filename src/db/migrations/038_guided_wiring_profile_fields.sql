-- Guided v0.2 Phase 6: wiring profile inputs (docs/fieldops/GUIDED-SPEC.md).
-- Equipment profiles are derived from brand, unit_type, control and stages;
-- items carry their profile key. unit_type has no CHECK, so 'coil' needs none.
ALTER TABLE catalog_equipment
  ADD COLUMN IF NOT EXISTS control text CHECK (control IN ('communicating', 'conventional')),
  ADD COLUMN IF NOT EXISTS stages  text CHECK (stages IN ('1', '2', 'variable'));
ALTER TABLE catalog_items
  ADD COLUMN IF NOT EXISTS wiring_profile text;

-- Same values as scripts/seed-catalog.sql. Sources are files in docs/Manuals/ (not in git).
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
