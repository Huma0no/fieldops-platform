-- Guided v0.2 Phase 12: Lennox conventional systems (docs/fieldops/GUIDED-SPEC.md, Lennox).
-- Each furnace model gets its board (a-f) and whether the board has a refrigerant sensor
-- input (K models only). K models are their own series, so no picker family mixes boards.
-- CK40HT coils and ML14KC1 outdoor units; no non-K coils or outdoor units.
-- Same values as scripts/seed-catalog.sql. Sources are files in docs/Manuals/ (not in git).
ALTER TABLE catalog_equipment
  ADD COLUMN IF NOT EXISTS board text CHECK (board IN ('a', 'b', 'c', 'd', 'e', 'f')),
  ADD COLUMN IF NOT EXISTS refrigerant_sensor_input boolean;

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
