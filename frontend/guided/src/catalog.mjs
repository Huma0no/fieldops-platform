// Guided's view of the FieldOps catalog (docs/fieldops/GUIDED-SPEC.md, Context):
// every model and accessory a technician can pick, with the wiring profile it
// resolves to. Pure, no DOM; the host passes the catalog rows in.
//
//   entry = { name, tab, slot, unitType?, brand?, category?, profile, chargeOnly }
//   tab   indoor | outdoor | accessories (thermostats and zone boards are accessories)
//   slot  indoor | coil | outdoor | accessory
//   profile  a profile key, or null when there is no diagram yet
//
// Equipment entries are families (brand + series): the profile is the same for
// every model of a family, so picking a family is enough. `byModel` finds the
// family of a call's model; `models` keeps the catalog rows (btu).
//
// A selection names catalog entries: { indoor, coil, outdoor, accessories: [], zones }.

import { equipmentProfileKey } from './profile-key.mjs'

export const CHARGE_ONLY = 'none'
const SLOTS = { furnace: 'indoor', air_handler: 'indoor', coil: 'coil', condenser: 'outdoor', heat_pump: 'outdoor' }
const ITEM_CATEGORIES = new Set(['thermostat', 'accessory'])

// "DR96TC/DD96TC SERIES" → "Daikin DR96TC/DD96TC"; a model without a series is its own family.
export function familyName ({ brand, series, model }) {
  const name = series ? series.replace(/\bSERIES\b/g, ' ').replace(/\s*\(/g, ' (').replace(/\s+/g, ' ').trim() : model
  return brand ? `${brand} ${name}` : name
}

export function guidedCatalog ({ equipment = [], items = [] } = {}, profiles, rules) {
  const known = key => (key && profiles[key] ? key : null)
  const families = new Map()
  const byModel = new Map()
  for (const row of equipment.filter(row => SLOTS[row.unit_type])) {
    const name = familyName(row)
    if (!families.has(name)) {
      families.set(name, {
        name,
        tab: SLOTS[row.unit_type] === 'outdoor' ? 'outdoor' : 'indoor',
        slot: SLOTS[row.unit_type],
        unitType: row.unit_type,
        brand: row.brand ?? null,
        profile: known(equipmentProfileKey(row)),
        chargeOnly: false,
      })
    }
    byModel.set(row.model, families.get(name))
  }
  const entries = [
    ...[...families.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ...items.filter(row => ITEM_CATEGORIES.has(row.category)).map(row => ({
      name: row.item_name,
      tab: 'accessories',
      slot: 'accessory',
      category: row.category,
      profile: row.wiring_profile === CHARGE_ONLY ? null : known(row.wiring_profile),
      chargeOnly: row.wiring_profile === CHARGE_ONLY,
    })),
  ]
  const models = new Map(equipment.map(row => [row.model, row]))
  return { entries, byName: new Map(entries.map(entry => [entry.name, entry])), byModel, models, profiles, rules }
}

const plain = value => String(value).replace(/\s+/g, '').toLowerCase()

// A call's model, matched exactly, then ignoring case and spaces: { family, model } or null.
export function findModel (catalog, model) {
  if (!model) return null
  const key = catalog.byModel.has(model) ? model : [...catalog.byModel.keys()].find(name => plain(name) === plain(model))
  return key ? { family: catalog.byModel.get(key), model: key } : null
}

// A call's item name, matched the same way.
export function findItem (catalog, name) {
  if (!name) return null
  const exact = catalog.byName.get(name)
  if (exact?.slot === 'accessory') return exact
  return catalog.entries.find(entry => entry.slot === 'accessory' && plain(entry.name) === plain(name)) ?? null
}

export const kindOf = (catalog, entry) => catalog.profiles[entry?.profile]?.kind ?? null

// The zone board of a selection, as a profile key.
export function boardOf (selection, catalog) {
  return selection.accessories.map(name => catalog.byName.get(name)?.profile)
    .find(key => catalog.profiles[key]?.kind === 'zone-control') ?? null
}

// Zones the board's rule draws; 1 without a board.
export function zoneLimit (boardKey, rules) {
  if (!boardKey) return 1
  return rules.find(rule => rule.requires?.zoneBoard?.key === boardKey && rule.contributes?.maxZones)?.contributes.maxZones ?? 1
}

// The composer's selection (profile keys). A name without a profile is passed
// through, so the composer names it as missing.
export function composerSelection (selection, catalog) {
  const key = name => (name ? catalog.byName.get(name)?.profile ?? name : null)
  const accessories = selection.accessories.map(key)
  const thermostat = accessories.find(k => catalog.profiles[k]?.kind === 'thermostat') ?? null
  return {
    indoor: key(selection.indoor),
    coil: key(selection.coil),
    outdoor: key(selection.outdoor),
    thermostat,
    accessories: accessories.filter(k => k !== thermostat),
    zones: selection.zones,
    options: { dapc: accessories.some(k => catalog.profiles[k]?.kind === 'static-pressure-controller') },
  }
}
