// Quick Charge Calc v3 rules (docs/shared/CATALOG.md, Charge rules), each with
// its series, oz/ft rates and table rows. One query for GET /catalog/charge-rules
// and the standalone page's snapshot (scripts/calc-rules-snapshot.mjs).
const CHARGE_RULES_SQL = `
SELECT r.*,
  COALESCE((SELECT json_agg(s.series ORDER BY s.series)
            FROM catalog_charge_rule_series s WHERE s.rule_id = r.rule_id), '[]'::json) AS series,
  COALESCE((SELECT json_agg(json_build_object('liquid_od', c.liquid_od, 'suction_od', c.suction_od, 'oz_per_ft', c.oz_per_ft)
                     ORDER BY c.liquid_od, c.suction_od)
            FROM catalog_charge_rates c WHERE c.rule_id = r.rule_id), '[]'::json) AS rates,
  COALESCE((SELECT json_agg(json_build_object('tonnage', t.tonnage, 'liquid_od', t.liquid_od, 'suction_od', t.suction_od,
                                              'length_ft', t.length_ft, 'additional_oz', t.additional_oz)
                     ORDER BY t.tonnage, t.liquid_od, t.suction_od, t.length_ft)
            FROM catalog_charge_table_rows t WHERE t.rule_id = r.rule_id), '[]'::json) AS table_rows
FROM catalog_charge_rules r ORDER BY r.manufacturer`;

module.exports = { CHARGE_RULES_SQL };
