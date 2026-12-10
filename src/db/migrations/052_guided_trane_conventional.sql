-- Guided v0.2 Phase 14: Trane conventional systems with the 5TXC MCB (docs/fieldops/GUIDED-SPEC.md, Trane).
-- S8X1 furnaces, 5TXC coils (each with its MCB and A2L sensor), 5TTR5 and 5TTR6 outdoor units.
-- 4TTR (R-410A, legacy) keeps no wiring profile.
-- Same values as scripts/seed-catalog.sql. Sources are files in docs/Manuals/ (not in git).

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
