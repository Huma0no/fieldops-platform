// Guided's view of the FieldOps catalog (docs/fieldops/GUIDED-SPEC.md, Context):
// every model and accessory a technician can pick, with the wiring profile it
// resolves to. Pure, no DOM; the host passes the catalog rows in.
//
//   entry = { name, tab, slot, category?, btu?, profile, chargeOnly }
//   tab   indoor | outdoor | accessories (thermostats and zone boards are accessories)
//   slot  indoor | coil | outdoor | accessory
//   profile  a profile key, or null when there is no diagram yet
//
// A selection names catalog entries: { indoor, coil, outdoor, accessories: [], zones }.

import { equipmentProfileKey } from './profile-key.mjs'

export const CHARGE_ONLY = 'none'
const SLOTS = { furnace: 'indoor', air_handler: 'indoor', coil: 'coil', condenser: 'outdoor', heat_pump: 'outdoor' }
const ITEM_CATEGORIES = new Set(['thermostat', 'accessory'])

export function guidedCatalog ({ equipment = [], items = [] } = {}, profiles, rules) {
  const known = key => (key && profiles[key] ? key : null)
  const entries = [
    ...equipment.filter(row => SLOTS[row.unit_type]).map(row => ({
      name: row.model,
      tab: SLOTS[row.unit_type] === 'outdoor' ? 'outdoor' : 'indoor',
      slot: SLOTS[row.unit_type],
      btu: row.btu ?? null,
      profile: known(equipmentProfileKey(row)),
      chargeOnly: false,
    })),
    ...items.filter(row => ITEM_CATEGORIES.has(row.category)).map(row => ({
      name: row.item_name,
      tab: 'accessories',
      slot: 'accessory',
      category: row.category,
      profile: row.wiring_profile === CHARGE_ONLY ? null : known(row.wiring_profile),
      chargeOnly: row.wiring_profile === CHARGE_ONLY,
    })),
  ]
  return { entries, byName: new Map(entries.map(entry => [entry.name, entry])), profiles, rules }
}

// A call's model or item name; catalog names are matched exactly, then ignoring case and spaces.
export function findEntry (catalog, name) {
  if (!name) return null
  const exact = catalog.byName.get(name)
  if (exact) return exact
  const plain = value => String(value).replace(/\s+/g, '').toLowerCase()
  return catalog.entries.find(entry => plain(entry.name) === plain(name)) ?? null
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
