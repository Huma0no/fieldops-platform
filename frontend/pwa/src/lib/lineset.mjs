/**
 * Weigh-In & Calc Lineset Math Helpers
 *
 * Role: Pure functions for charge rules per manufacturer + line diameters,
 * catalog charges, charge adjustments, subcooling, and breakdown formatting.
 *
 * Guardrails: Accepts an optional manual `tonnage` override in
 * `weighInCharge(...)` so dispatcher/tech overrides persist without mutating
 * catalog equipment data.
 */

export const STANDARD_LENGTHS = [10, 15, 25, 30]

const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value))
// One decimal, half away from zero (2.35 → 2.4, -2.35 → -2.4). toPrecision
// first absorbs binary error (1.45 * 10 = 14.499…). Shared by the Weigh-In
// screen and the Company form, so the form gets what the screen shows.
export function round1 (value) {
  const rounded = Math.sign(value) * Math.round(Number((Math.abs(value) * 10).toPrecision(12))) / 10
  return rounded === 0 ? 0 : rounded
}

// Typed Weigh-In readings keep at most one decimal: a second decimal is
// dropped as it is typed or pasted ("12.34" → "12.3"); anything else is kept.
export function oneDecimal (text) {
  const match = String(text).match(/^(-?\d*\.\d)\d+$/)
  return match ? match[1] : String(text)
}

// Factory length options: the standard lengths plus any other given length
// (a manufacturer's default, a saved value), ascending.
export function lengthOptions (...extra) {
  return [...new Set([...STANDARD_LENGTHS, ...extra.map(num).filter(value => value != null && value > 0)])].sort((a, b) => a - b)
}

export function findManufacturer (manufacturers, name) {
  const key = String(name ?? '').trim().toLowerCase()
  return key ? manufacturers.find(row => row.name.toLowerCase() === key) ?? null : null
}

export function findChargeRule (rules, name) {
  const key = String(name ?? '').trim().toLowerCase()
  return key ? (rules ?? []).find(rule => rule.manufacturer.toLowerCase() === key) ?? null : null
}

// Outdoor model tonnage from catalog_equipment.btu (BTU / 12000), or null.
export function equipmentTonnage (equipment, outdoorModel) {
  const unit = (equipment ?? []).find(row => row.model === outdoorModel) ?? null
  const btu = num(unit?.btu)
  return btu != null && btu > 0 ? btu / 12000 : null
}

// Defaults for a system: the outdoor unit's brand when it is a catalog
// manufacturer (preferring its Calc v3 charge rule when loaded), that
// manufacturer's default length, and the refrigerant from the outdoor unit's
// catalog row (else the system's own, else the rule's refrigerant).
export function linesetDefaults ({ manufacturers = [], chargeRules = [], equipment = [], outdoorModel = null, refrigerant = null } = {}) {
  const unit = equipment.find(row => row.model === outdoorModel) ?? null
  const rule = findChargeRule(chargeRules, unit?.brand)
  const maker = findManufacturer(manufacturers, unit?.brand)
  return {
    manufacturer: rule?.manufacturer ?? maker?.name ?? null,
    factoryLengthFt: rule ? Number(rule.default_factory_length_ft) : (maker ? Number(maker.default_length_ft) : null),
    ozPerFt: rule ? null : (maker ? Number(maker.oz_per_ft) : null),
    refrigerant: unit?.refrigerant ?? refrigerant ?? rule?.refrigerant ?? null,
  }
}

// Catalog factory charge of the outdoor model for manufacturer + length.
export function catalogCharge (equipment, outdoorModel, manufacturer, lengthFt) {
  const unit = equipment.find(row => row.model === outdoorModel)
  const length = num(lengthFt)
  if (!unit || !manufacturer || length == null) return null
  const match = (unit.charges ?? []).find(row => row.manufacturer === manufacturer && Number(row.length_ft) === length)
  return match ? Number(match.charge_oz) : null
}

// Condenser Sat − Liquid Temp.
export function subcooling (condenserSat, liquidTemp) {
  const [sat, liquid] = [num(condenserSat), num(liquidTemp)]
  return sat == null || liquid == null ? null : round1(sat - liquid)
}

export function scDeviation (subcoolingValue, goal) {
  const [measured, target] = [num(subcoolingValue), num(goal)]
  return measured == null || target == null ? null : round1(measured - target)
}

// Factory + Adjusted, or null.
export function newTotalOz (factoryOz, adjustedOz) {
  const [factory, adjusted] = [num(factoryOz), num(adjustedOz)]
  return factory == null || adjusted == null ? null : round1(factory + adjusted)
}

// "9 lb 4 oz" (rounded to the ounce).
export function formatLbOz (oz) {
  const rounded = Math.round(Math.abs(oz))
  return `${oz < 0 ? '−' : ''}${Math.floor(rounded / 16)} lb ${rounded % 16} oz`
}

export const signed = value => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}`
// A value with a true minus sign (−10), as money amounts are shown.
export const minus = value => String(value).replace('-', '−')

// Calc: FT1/FT2 marks (either order) or a typed total; marks win only when
// both are entered and no total is typed (the fields clear each other).
export function calcLength ({ ft1, ft2, total }) {
  const [a, b, typed] = [num(ft1), num(ft2), num(total)]
  const marks = a != null && b != null ? Math.abs(a - b) : null
  return { totalFt: typed ?? marks, fromMarks: typed == null && marks != null, marksFt: marks }
}

// Calc v3 line sizes and tonnages (docs/fieldops/CALC-SPEC.md, Inputs).
export const LIQUID_ODS = ['1/4', '5/16', '3/8', '1/2']
export const SUCTION_ODS = ['5/8', '3/4', '7/8', '1-1/8']
export const TONNAGES = [1.5, 2, 2.5, 3, 3.5, 4, 5]
export const DEFAULT_LIQUID_OD = '3/8'

// Which inputs a charge rule needs; null rule = + New (typed oz/ft).
export function ruleInputs (rule) {
  if (!rule) return { liquid: false, suction: false, tonnage: false, factoryLength: true }
  const table = rule.method === 'table'
  return {
    liquid: true,
    suction: table || (rule.rates ?? []).some(rate => rate.suction_od != null),
    tonnage: table,
    factoryLength: Boolean(rule.factory_length_selectable),
  }
}

// Charge adjustment for a lineset by the manufacturer's charge rule
// (docs/shared/CATALOG.md, Charge rules); null rule = + New with ozPerFt.
// status: 'pending' (an input missing), 'none' (reason: 'no-rate',
// 'not-in-table', 'beyond-table') or 'ok' (oz, one decimal; long line flag).
export function chargeAdjust ({ rule = null, totalFt, factoryLengthFt, liquidOd, suctionOd, tonnage, ozPerFt }) {
  const length = num(totalFt)
  const needs = ruleInputs(rule)
  const factory = needs.factoryLength ? num(factoryLengthFt) : num(rule.default_factory_length_ft)
  if (length == null || factory == null) return { status: 'pending' }
  if ((needs.liquid && !liquidOd) || (needs.suction && !suctionOd) || (needs.tonnage && num(tonnage) == null)) return { status: 'pending' }
  const longLine = rule?.long_line_warning_ft != null && length > Number(rule.long_line_warning_ft)
  const incremental = rate => {
    const extraFt = round1(length - factory)
    return { status: 'ok', method: 'incremental', rate, factoryFt: factory, extraFt, oz: extraFt > 0 ? round1(extraFt * rate) : 0, longLine }
  }

  if (!rule) return num(ozPerFt) == null ? { status: 'pending' } : incremental(num(ozPerFt))

  if (rule.method === 'table') {
    const tons = num(tonnage)
    const points = (rule.table_rows ?? [])
      .filter(row => Number(row.tonnage) === tons && row.liquid_od === liquidOd && row.suction_od === suctionOd)
      .map(row => [Number(row.length_ft), Number(row.additional_oz)])
      .sort((a, b) => a[0] - b[0])
    if (!points.length) return { status: 'none', reason: 'not-in-table' }
    const table = { tonnage: tons, liquidOd, suctionOd, lengthFt: length }
    if (length <= factory) return { status: 'ok', method: 'table', table, oz: 0, longLine }
    if (points[0][0] > factory) points.unshift([factory, 0])
    if (length > points[points.length - 1][0]) return { status: 'none', reason: 'beyond-table' }
    const upper = points.findIndex(([ft]) => ft >= length)
    const [[x0, y0], [x1, y1]] = [points[Math.max(upper - 1, 0)], points[upper]]
    const oz = x1 === length ? y1 : y0 + (y1 - y0) * (length - x0) / (x1 - x0)
    return { status: 'ok', method: 'table', table, oz: round1(oz), longLine }
  }

  const match = (rule.rates ?? []).find(rate => rate.liquid_od === liquidOd && (rate.suction_od == null || rate.suction_od === suctionOd))
  if (!match) return { status: 'none', reason: 'no-rate' }
  const rate = Number(match.oz_per_ft)
  if (rule.method === 'absolute') {
    const credit = Number(rule.factory_credit_oz_per_ft)
    return { status: 'ok', method: 'absolute', rate, credit, factoryFt: factory, lengthFt: length, oz: round1(rate * length - credit * factory), longLine }
  }
  return incremental(rate)
}

const NO_VALUE_WARNINGS = {
  'no-rate': 'No manufacturer rate for this line size.',
  'not-in-table': 'Line size not in Daikin table.',
  'beyond-table': 'Beyond manufacturer table.',
}

// Weigh-In Step 2 evaluation: delegates math to chargeAdjust, derives TABLE
// tonnage from the system's saved outdoor model, and returns Calc v3-aligned
// breakdown, removal label, and non-blocking warnings.
export function weighInCharge ({
  rule = null,
  equipment = [],
  outdoorModel = null,
  tonnageOverride = null,
  linesetLength = null,
  factoryLengthFt = null,
  liquidOd = null,
  suctionOd = null,
  ozPerFt = null,
  isNew = false,
  rulesLoaded = true,
} = {}) {
  if (!isNew && !rule && !rulesLoaded) {
    return {
      status: 'no-rules',
      approxAdjustOz: null,
      tonnage: null,
      rate: null,
      warning: 'Charge rules not loaded — connect once to update.',
      note: null,
      removalText: null,
      breakdown: null,
      result: null,
    }
  }
  const activeRule = isNew ? null : rule
  const needs = ruleInputs(activeRule)
  const manualTons = num(tonnageOverride)
  const tonnage = activeRule?.method === 'table'
    ? (manualTons != null && manualTons > 0 ? manualTons : equipmentTonnage(equipment, outdoorModel))
    : null
  if (activeRule?.method === 'table' && tonnage == null) {
    return {
      status: 'missing-tonnage',
      approxAdjustOz: null,
      tonnage: null,
      rate: null,
      warning: 'Outdoor model tonnage missing — enter Adjusted oz manually.',
      note: null,
      removalText: null,
      breakdown: null,
      result: null,
    }
  }
  const effectiveLiquid = needs.liquid ? (liquidOd || DEFAULT_LIQUID_OD) : null
  const result = chargeAdjust({
    rule: activeRule,
    totalFt: linesetLength,
    factoryLengthFt,
    liquidOd: effectiveLiquid,
    suctionOd,
    tonnage,
    ozPerFt,
  })
  if (result.status === 'pending') {
    return { status: 'pending', approxAdjustOz: null, tonnage, rate: null, warning: null, note: null, removalText: null, breakdown: null, result }
  }
  if (result.status === 'none') {
    return {
      status: 'none',
      approxAdjustOz: null,
      tonnage,
      rate: null,
      warning: NO_VALUE_WARNINGS[result.reason] ?? null,
      note: null,
      removalText: null,
      breakdown: null,
      result,
    }
  }
  let breakdown
  if (result.method === 'absolute') {
    breakdown = `${result.rate} oz/ft × ${result.lengthFt} ft − ${result.credit} oz/ft × ${result.factoryFt} ft = ${minus(result.oz)} oz`
  } else if (result.method === 'table') {
    const { tonnage: tons, liquidOd: liq, suctionOd: suc, lengthFt } = result.table
    breakdown = `${activeRule.manufacturer} table ${tons} ton ${liq}×${suc} @ ${lengthFt} ft = ${minus(result.oz)} oz`
  } else {
    const delta = `${num(linesetLength)} ft − ${result.factoryFt} ft = ${minus(result.extraFt)} ft ${result.extraFt < 0 ? 'short' : 'extra'}`
    breakdown = result.extraFt > 0
      ? `${delta} · ${result.rate} oz/ft × ${result.extraFt} ft = ${minus(result.oz)} oz`
      : delta
  }
  return {
    status: 'ok',
    approxAdjustOz: result.oz,
    tonnage,
    rate: result.rate ?? null,
    warning: result.longLine ? "Long line — check the manufacturer's long-line requirements." : null,
    note: result.oz === 0 ? 'Within factory length — no adjustment.' : null,
    removalText: result.oz < 0 ? `Remove ${Math.abs(result.oz)} oz` : null,
    breakdown,
    result,
  }
}
