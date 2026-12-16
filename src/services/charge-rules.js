// Quick Charge Calc v3 rules (docs/shared/CATALOG.md, Charge rules), each with
// its series, oz/ft rates and table rows. Used by GET /catalog/charge-rules,
// the standalone page's snapshot, and server-side Weigh-In adjustment (Step 2).
const CHARGE_RULES_SELECT = `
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
FROM catalog_charge_rules r`;

const CHARGE_RULES_SQL = `${CHARGE_RULES_SELECT} ORDER BY r.manufacturer`;

const LIQUID_ODS = ['1/4', '5/16', '3/8', '1/2'];
const SUCTION_ODS = ['5/8', '3/4', '7/8', '1-1/8'];
const DEFAULT_LIQUID_OD = '3/8';

let linesetModule;
function sharedLineset() {
  linesetModule ??= import('../../frontend/pwa/src/lib/lineset.mjs');
  return linesetModule;
}

function normalizeLineSize(value, allowed, fieldName) {
  if (value == null || value === '') return { value: null };
  if (typeof value !== 'string') {
    return { error: `${fieldName} must be one of: ${allowed.join(', ')}` };
  }
  const trimmed = value.trim();
  if (!trimmed) return { value: null };
  if (!allowed.includes(trimmed)) {
    return { error: `${fieldName} must be one of: ${allowed.join(', ')}` };
  }
  return { value: trimmed };
}

async function loadChargeRule(db, manufacturer) {
  if (!manufacturer || typeof manufacturer !== 'string' || !manufacturer.trim()) return null;
  const res = await db.query(
    `${CHARGE_RULES_SELECT} WHERE LOWER(r.manufacturer) = LOWER($1) LIMIT 1`,
    [manufacturer.trim()]
  );
  return res.rows[0] ?? null;
}

async function outdoorTonnage(db, outdoorModel) {
  if (!outdoorModel || typeof outdoorModel !== 'string' || !outdoorModel.trim()) return null;
  const res = await db.query('SELECT btu FROM catalog_equipment WHERE model = $1', [outdoorModel.trim()]);
  const btu = Number(res.rows[0]?.btu);
  return Number.isFinite(btu) && btu > 0 ? btu / 12000 : null;
}

// Server-side Weigh-In adjustment aligned with frontend/pwa/src/lib/lineset.mjs
// chargeAdjust. Preserves backwards compatibility when no charge rule exists
// (+ New manufacturer, legacy lineset config, or manufacturers without a rule)
// or when legacy callers omit liquidOd (defaults to 3/8 for catalog rules).
async function computeWeighInAdjust(db, {
  manufacturer = null,
  linesetLength = null,
  factoryLengthFt = null,
  liquidOd = null,
  suctionOd = null,
  ozPerFt = null,
  outdoorModel = null,
  factoryLineConfig = null,
} = {}) {
  const { chargeAdjust } = await sharedLineset();
  const rule = await loadChargeRule(db, manufacturer);

  if (rule) {
    const effectiveFactoryLengthFt = rule.factory_length_selectable
      ? (factoryLengthFt ?? Number(rule.default_factory_length_ft))
      : Number(rule.default_factory_length_ft);
    const tonnage = rule.method === 'table' ? await outdoorTonnage(db, outdoorModel) : null;
    const result = chargeAdjust({
      rule,
      totalFt: linesetLength,
      factoryLengthFt: effectiveFactoryLengthFt,
      liquidOd: liquidOd ?? DEFAULT_LIQUID_OD,
      suctionOd,
      tonnage,
    });
    const approxAdjustOz = result.status === 'ok' ? result.oz : null;
    const effectiveOzPerFt = result.status === 'ok' && result.rate != null
      ? result.rate
      : (ozPerFt ?? null);
    return {
      rule,
      result,
      approxAdjustOz,
      factoryLengthFt: effectiveFactoryLengthFt,
      ozPerFt: effectiveOzPerFt,
    };
  }

  let baseline = factoryLengthFt ?? null;
  let rate = ozPerFt ?? null;
  if (rate == null && manufacturer) {
    const maker = await db.query('SELECT oz_per_ft FROM catalog_manufacturers WHERE name = $1', [manufacturer]);
    rate = maker.rows[0]?.oz_per_ft ?? null;
  }
  if (factoryLineConfig) {
    const config = await db.query(
      'SELECT reference_length_ft, adjust_rate_oz_per_ft FROM catalog_lineset_configs WHERE config_key = $1',
      [factoryLineConfig]
    );
    if (!config.rows[0]) return { error: 'Lineset config not found' };
    baseline = baseline ?? Number(config.rows[0].reference_length_ft);
    rate = rate ?? Number(config.rows[0].adjust_rate_oz_per_ft);
  }
  const result = chargeAdjust({
    rule: null,
    totalFt: linesetLength,
    factoryLengthFt: baseline,
    ozPerFt: rate,
  });
  return {
    rule: null,
    result,
    approxAdjustOz: result.status === 'ok' ? result.oz : null,
    factoryLengthFt: baseline,
    ozPerFt: rate,
  };
}

module.exports = {
  CHARGE_RULES_SQL,
  LIQUID_ODS,
  SUCTION_ODS,
  DEFAULT_LIQUID_OD,
  normalizeLineSize,
  loadChargeRule,
  outdoorTonnage,
  computeWeighInAdjust,
};
