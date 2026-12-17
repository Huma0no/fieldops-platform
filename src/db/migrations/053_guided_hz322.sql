-- Guided v0.2: Honeywell HZ322 zone panel (Phase 1: Goodman conventional),
-- remaining Honeywell Pro thermostats, and Bypass marked charge-only
-- (docs/fieldops/GUIDED-SPEC.md). Same values as scripts/seed-catalog.sql.

-- Honeywell HZ322 zoning panel.
UPDATE catalog_items SET wiring_profile = 'honeywell-hz322'
WHERE item_name = 'HZ322';

-- Remaining Honeywell thermostats sharing the Pro wall plate profile.
UPDATE catalog_items SET wiring_profile = 'honeywell-pro-wallplate'
WHERE item_name IN ('T-10', 'T-4', 'T-8321', 'TH2110');

-- Barometric/mechanical Bypass damper: charge only, never drawn.
UPDATE catalog_items SET wiring_profile = 'none'
WHERE item_name = 'Bypass';
