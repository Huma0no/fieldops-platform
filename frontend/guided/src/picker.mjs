// Equipment picker logic (docs/fieldops/GUIDED-SPEC.md, Context): selection
// rules and the three lists of each tab. Pure, no DOM.
//
// Each tab lists, top to bottom: the call items, the entries compatible with
// the current selection, then the rest of the catalog (Show all). Equipment rows
// are families. A row is { entry, selected, selectable, fromCall, model?, reason? }:
// model = the call's exact model of a call row; reason = noDiagram | chargeOnly.

import { boardOf, composerSelection, kindOf, zoneLimit } from './catalog.mjs'
import { composeSystem } from './compose.mjs'

// One of each at a time; other accessories are multi-select.
export const SINGLE_KINDS = new Set(['thermostat', 'zone-control', 'fresh-air'])

export const emptySelection = () => ({ indoor: null, coil: null, outdoor: null, accessories: [], zones: 1 })

export function isSelected (selection, entry) {
  return entry.slot === 'accessory' ? selection.accessories.includes(entry.name) : selection[entry.slot] === entry.name
}

// Adds an entry, replacing the one of the same slot (equipment) or single kind (accessory).
export function addEntry (selection, entry, catalog) {
  if (entry.slot !== 'accessory') return { ...selection, [entry.slot]: entry.name }
  const kind = kindOf(catalog, entry)
  const others = SINGLE_KINDS.has(kind)
    ? selection.accessories.filter(name => kindOf(catalog, catalog.byName.get(name)) !== kind)
    : selection.accessories
  return { ...selection, accessories: [...others, entry.name] }
}

// Tap on a row. Entries without a diagram are not selectable. Zones: 1 without a
// zone board; a newly selected board takes the call's thermostats (all of its
// zones when picked by hand), capped at its limit.
export function toggleEntry (selection, entry, catalog, { thermostats = 0 } = {}) {
  if (!entry?.profile) return selection
  const next = isSelected(selection, entry)
    ? entry.slot === 'accessory'
      ? { ...selection, accessories: selection.accessories.filter(name => name !== entry.name) }
      : { ...selection, [entry.slot]: null }
    : addEntry(selection, entry, catalog)
  const before = boardOf(selection, catalog)
  const board = boardOf(next, catalog)
  if (board === before) return next
  const limit = zoneLimit(board, catalog.rules)
  return { ...next, zones: board ? Math.min(thermostats > 0 ? thermostats : limit, limit) : 1 }
}

// The zones row, shown only with a zone board: { limit, value, from } (from = the
// call's thermostat count, null by hand).
export function zonesRow (selection, catalog, { thermostats = 0 } = {}) {
  const board = boardOf(selection, catalog)
  if (!board) return null
  return { limit: zoneLimit(board, catalog.rules), value: selection.zones, from: thermostats > 0 ? thermostats : null }
}

// Equipment: every family of the tab with a diagram, of the call equipment's
// brands when known. Accessory: selecting it (or keeping it) gives a composition
// in which it is wired.
function compatible (selection, entry, catalog, brands) {
  if (!entry.profile) return false
  if (entry.slot !== 'accessory') return !brands.size || brands.has(entry.brand)
  const next = isSelected(selection, entry) ? selection : addEntry(selection, entry, catalog)
  const result = composeSystem(composerSelection(next, catalog), catalog.profiles, catalog.rules)
  if (result.supported) return true
  return !result.missing.length && !result.conflicts.length && !result.unmatched.includes(entry.profile)
}

export function pickerLists (tab, selection, catalog, { fromCall = [], callModels = {} } = {}) {
  const row = (entry, onCall) => ({
    entry,
    selected: isSelected(selection, entry),
    selectable: Boolean(entry.profile),
    fromCall: onCall,
    ...(onCall && callModels[entry.name] && { model: callModels[entry.name] }),
    ...(!entry.profile && { reason: entry.chargeOnly ? 'chargeOnly' : 'noDiagram' }),
  })
  const inTab = catalog.entries.filter(entry => entry.tab === tab)
  const call = fromCall.map(name => catalog.byName.get(name)).filter(entry => entry?.tab === tab).map(entry => row(entry, true))
  const brands = new Set(Object.keys(callModels).map(name => catalog.byName.get(name)?.brand).filter(Boolean))
  const lists = { call, compatible: [], rest: [] }
  for (const entry of inTab.filter(entry => !fromCall.includes(entry.name))) {
    lists[compatible(selection, entry, catalog, brands) ? 'compatible' : 'rest'].push(row(entry, false))
  }
  return lists
}
