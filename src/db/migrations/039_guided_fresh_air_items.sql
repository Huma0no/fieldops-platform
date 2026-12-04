-- Guided v0.2 Phase 8: wiring profile keys of four existing items
-- (docs/fieldops/GUIDED-SPEC.md). Same values as scripts/seed-catalog.sql.
UPDATE catalog_items SET wiring_profile = 'fin180p'        WHERE item_name = 'FIN180P';
UPDATE catalog_items SET wiring_profile = 'fin6-md'        WHERE item_name = 'FIN6-MD';
UPDATE catalog_items SET wiring_profile = 'aprilaire-8145' WHERE item_name = 'AprilAir';
UPDATE catalog_items SET wiring_profile = 'float-switch'   WHERE item_name = 'Float Switch';
-- Phase 10: 'none' = charge only, never drawn and never reported as missing.
UPDATE catalog_items SET wiring_profile = 'none'           WHERE item_name = 'EEV Wire';
-- Charges, not wired devices (Kristo, 2026-12-03). F/A is an obsolete fresh-air damper.
-- RDS, Bypass and Trane Harness stay NULL: wired devices with no diagram yet.
UPDATE catalog_items SET wiring_profile = 'none'
  WHERE item_name IN ('Weight-In-Data', 'Out of town fee', 'Other', 'LP Kit Lennox 1stg', 'LP Kit Lennox 2stg', 'LP Kit Goodman', 'F/A');
