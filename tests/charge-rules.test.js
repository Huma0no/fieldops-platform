// Quick Charge Calc v3 charge rules (frontend/pwa/src/lib/lineset.mjs, chargeAdjust).
// Worked examples: docs/fieldops/CALC-SPEC.md. Rules: docs/shared/CATALOG.md (Charge rules).
const fs = require('fs')
const path = require('path')

const CSV = path.join(__dirname, '..', 'docs', 'reference', 'daikin-dc6vs-charge-table.csv')

// The AC rows of the Daikin CSV, as the seed stores them.
function daikinAcRows () {
  const [, ...lines] = fs.readFileSync(CSV, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/)
  return lines.map(line => line.split(',')).filter(cells => cells[6] === 'false')
    .map(([tonnage, liquid, suction, length, , additional]) => ({
      tonnage: Number(tonnage), liquid_od: liquid, suction_od: suction, length_ft: Number(length), additional_oz: Number(additional),
    }))
}

const lennox = {
  manufacturer: 'Lennox', method: 'absolute', refrigerant: 'R-454B', default_factory_length_ft: 30, factory_length_selectable: true,
  factory_credit_oz_per_ft: 0.6, long_line_warning_ft: 50,
  rates: [{ liquid_od: '5/16', suction_od: null, oz_per_ft: 0.4 }, { liquid_od: '3/8', suction_od: null, oz_per_ft: 0.6 }, { liquid_od: '1/2', suction_od: null, oz_per_ft: 1 }],
}
const trane = {
  manufacturer: 'Trane', method: 'incremental', refrigerant: 'R-454B', default_factory_length_ft: 15, factory_length_selectable: true,
  factory_credit_oz_per_ft: null, long_line_warning_ft: 150,
  rates: [{ liquid_od: '5/16', suction_od: null, oz_per_ft: 0.3 }, { liquid_od: '3/8', suction_od: null, oz_per_ft: 0.47 }],
}
const goodman = {
  manufacturer: 'Goodman', method: 'incremental', refrigerant: 'R-32', default_factory_length_ft: 15, factory_length_selectable: false,
  factory_credit_oz_per_ft: null, long_line_warning_ft: 79,
  rates: [
    { liquid_od: '1/4', suction_od: '5/8', oz_per_ft: 0.23 }, { liquid_od: '3/8', suction_od: '5/8', oz_per_ft: 0.53 },
    { liquid_od: '3/8', suction_od: '3/4', oz_per_ft: 0.55 }, { liquid_od: '3/8', suction_od: '7/8', oz_per_ft: 0.58 },
    { liquid_od: '3/8', suction_od: '1-1/8', oz_per_ft: 0.64 },
  ],
}
const daikin = {
  manufacturer: 'Daikin', method: 'table', refrigerant: 'R-32', default_factory_length_ft: 15, factory_length_selectable: false,
  factory_credit_oz_per_ft: null, long_line_warning_ft: null, rates: [], table_rows: daikinAcRows(),
}

describe('Quick Charge Calc v3 charge rules', () => {
  let m
  beforeAll(async () => { m = await import('../frontend/pwa/src/lib/lineset.mjs') })

  const oz = args => {
    const result = m.chargeAdjust(args)
    expect(result.status).toBe('ok')
    return result.oz
  }

  it('reproduces the CALC-SPEC worked examples exactly', () => {
    expect(oz({ rule: lennox, totalFt: 40, factoryLengthFt: 30, liquidOd: '3/8' })).toBe(6)
    expect(oz({ rule: lennox, totalFt: 25, factoryLengthFt: 30, liquidOd: '3/8' })).toBe(-3)
    expect(oz({ rule: trane, totalFt: 40, factoryLengthFt: 15, liquidOd: '3/8' })).toBe(11.8)
    expect(oz({ rule: trane, totalFt: 10, factoryLengthFt: 15, liquidOd: '3/8' })).toBe(0)
    expect(oz({ rule: goodman, totalFt: 40, liquidOd: '3/8', suctionOd: '7/8' })).toBe(14.5)
    expect(oz({ rule: goodman, totalFt: 12, liquidOd: '3/8', suctionOd: '7/8' })).toBe(0)
    expect(oz({ rule: daikin, totalFt: 50, tonnage: 2, liquidOd: '3/8', suctionOd: '3/4' })).toBe(24)
    expect(oz({ rule: daikin, totalFt: 52, tonnage: 2, liquidOd: '3/8', suctionOd: '3/4' })).toBe(24.8)
    expect(oz({ rule: daikin, totalFt: 40, tonnage: 3, liquidOd: '3/8', suctionOd: '7/8' })).toBe(16)
  })

  it('names the inputs each rule needs', () => {
    expect(m.ruleInputs(lennox)).toEqual({ liquid: true, suction: false, tonnage: false, factoryLength: true })
    expect(m.ruleInputs(goodman)).toEqual({ liquid: true, suction: true, tonnage: false, factoryLength: false })
    expect(m.ruleInputs(daikin)).toEqual({ liquid: true, suction: true, tonnage: true, factoryLength: false })
    expect(m.ruleInputs(null)).toEqual({ liquid: false, suction: false, tonnage: false, factoryLength: true })
  })

  it('waits for a missing input instead of guessing', () => {
    expect(m.chargeAdjust({ rule: goodman, totalFt: 40, liquidOd: '3/8', suctionOd: '' }).status).toBe('pending')
    expect(m.chargeAdjust({ rule: daikin, totalFt: 40, tonnage: '', liquidOd: '3/8', suctionOd: '7/8' }).status).toBe('pending')
    expect(m.chargeAdjust({ rule: trane, totalFt: '', factoryLengthFt: 15, liquidOd: '3/8' }).status).toBe('pending')
    expect(m.chargeAdjust({ rule: null, totalFt: 40, factoryLengthFt: 15, ozPerFt: '' }).status).toBe('pending')
  })

  it('gives no value for a line size the rule does not cover', () => {
    expect(m.chargeAdjust({ rule: trane, totalFt: 40, factoryLengthFt: 15, liquidOd: '1/2' })).toEqual({ status: 'none', reason: 'no-rate' })
    expect(m.chargeAdjust({ rule: goodman, totalFt: 40, liquidOd: '1/4', suctionOd: '3/4' })).toEqual({ status: 'none', reason: 'no-rate' })
    expect(m.chargeAdjust({ rule: daikin, totalFt: 40, tonnage: 5, liquidOd: '5/16', suctionOd: '5/8' })).toEqual({ status: 'none', reason: 'not-in-table' })
    expect(m.chargeAdjust({ rule: daikin, totalFt: 10, tonnage: 5, liquidOd: '5/16', suctionOd: '5/8' })).toEqual({ status: 'none', reason: 'not-in-table' })
  })

  it('Daikin: 0 up to 15 ft, from 0 oz at 15 ft to the first AC row, beyond the last AC row no value', () => {
    expect(oz({ rule: daikin, totalFt: 15, tonnage: 2, liquidOd: '3/8', suctionOd: '3/4' })).toBe(0)
    // 3 ton 3/8 × 3/4 has no AC row at 15 ft (heat-pump only); its first AC row is 20 ft = 3 oz.
    expect(oz({ rule: daikin, totalFt: 17, tonnage: 3, liquidOd: '3/8', suctionOd: '3/4' })).toBe(1.2)
    // 1.5 ton 1/4 × 5/8 starts at 40 ft = 6 oz.
    expect(oz({ rule: daikin, totalFt: 25, tonnage: 1.5, liquidOd: '1/4', suctionOd: '5/8' })).toBe(2.4)
    expect(oz({ rule: daikin, totalFt: 100, tonnage: 2, liquidOd: '3/8', suctionOd: '3/4' })).toBeGreaterThan(0)
    expect(m.chargeAdjust({ rule: daikin, totalFt: 101, tonnage: 2, liquidOd: '3/8', suctionOd: '3/4' })).toEqual({ status: 'none', reason: 'beyond-table' })
    // 2 ton 5/16 × 3/4 AC rows end at 70 ft (75 ft is heat-pump only).
    expect(oz({ rule: daikin, totalFt: 70, tonnage: 2, liquidOd: '5/16', suctionOd: '3/4' })).toBeGreaterThan(0)
    expect(m.chargeAdjust({ rule: daikin, totalFt: 72, tonnage: 2, liquidOd: '5/16', suctionOd: '3/4' })).toEqual({ status: 'none', reason: 'beyond-table' })
  })

  it('flags a long line above the rule limit and keeps the value', () => {
    expect(m.chargeAdjust({ rule: lennox, totalFt: 50, factoryLengthFt: 30, liquidOd: '3/8' }).longLine).toBe(false)
    expect(m.chargeAdjust({ rule: lennox, totalFt: 55, factoryLengthFt: 30, liquidOd: '3/8' })).toMatchObject({ status: 'ok', oz: 15, longLine: true })
    expect(m.chargeAdjust({ rule: goodman, totalFt: 80, liquidOd: '3/8', suctionOd: '7/8' })).toMatchObject({ oz: 37.7, longLine: true })
    expect(m.chargeAdjust({ rule: trane, totalFt: 151, factoryLengthFt: 15, liquidOd: '3/8' }).longLine).toBe(true)
    expect(m.chargeAdjust({ rule: daikin, totalFt: 100, tonnage: 2, liquidOd: '3/8', suctionOd: '3/4' }).longLine).toBe(false)
  })

  it('uses the selected factory length only where the rule allows it', () => {
    expect(oz({ rule: lennox, totalFt: 40, factoryLengthFt: 15, liquidOd: '3/8' })).toBe(15)
    expect(oz({ rule: goodman, totalFt: 40, factoryLengthFt: 30, liquidOd: '3/8', suctionOd: '7/8' })).toBe(14.5)
  })

  it('+ New keeps the typed oz/ft over the typed factory length, diameter-agnostic', () => {
    expect(m.chargeAdjust({ rule: null, totalFt: 55, factoryLengthFt: 30, ozPerFt: 0.6 }))
      .toEqual({ status: 'ok', method: 'incremental', rate: 0.6, factoryFt: 30, extraFt: 25, oz: 15, longLine: false })
    expect(oz({ rule: null, totalFt: 20, factoryLengthFt: 30, ozPerFt: 0.6 })).toBe(0)
  })
})

// The migration and the fresh-setup seed carry the same charge rule rows, and
// their Daikin rows are exactly the CSV's AC rows.
describe('Charge rule seed', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const ruleBlock = sql => sql.slice(sql.indexOf('INSERT INTO catalog_charge_rules'), sql.indexOf('ON CONFLICT DO NOTHING;', sql.indexOf('INSERT INTO catalog_charge_table_rows')))
  const tableRows = sql => [...ruleBlock(sql).matchAll(/\('daikin', ([\d.]+), '([^']+)', '([^']+)', ([\d.]+), ([\d.]+)\)/g)]
    .map(([, tonnage, liquid, suction, length, additional]) => ({
      tonnage: Number(tonnage), liquid_od: liquid, suction_od: suction, length_ft: Number(length), additional_oz: Number(additional),
    }))

  it('seeds the same rows in migration 040 and seed-catalog.sql, matching the CSV', () => {
    const migration = read('src/db/migrations/040_charge_rules.sql')
    const seed = read('scripts/seed-catalog.sql')
    expect(ruleBlock(seed)).toBe(ruleBlock(migration))
    expect(tableRows(migration)).toEqual(daikinAcRows())
    expect(daikinAcRows()).toHaveLength(370)
  })
})
