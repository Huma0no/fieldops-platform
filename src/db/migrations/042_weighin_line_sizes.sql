-- Quick Charge Calc v3 Step 2: per-system line sizes on weigh_in_data.
-- Spec: docs/fieldops/workspace/WEIGHIN-SPEC.md (v2.1), docs/shared/DATA_MODEL.md.
-- Migration numbering: 040 = feat/calc-v3, 041 = main, 038-039 & 050-059 = Guided.

ALTER TABLE weigh_in_data ADD COLUMN IF NOT EXISTS liquid_od text;
ALTER TABLE weigh_in_data ADD COLUMN IF NOT EXISTS suction_od text;
