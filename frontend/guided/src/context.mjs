// The diagram's starting point from a FieldOps call (docs/fieldops/GUIDED-SPEC.md,
// Context). Recomputed every time Guided opens: the host passes the call as it
// is now and the cached catalog. Pure, no DOM.
//
//   call = { label, systems: [{ indoor, outdoor, coil }], items: [{ name, category, quantity }] }
//
// Returns { systemIndex, systemCount, selection, fromCall, callModels, notices, thermostats, zoneLimit }:
//   fromCall    catalog names on the call (selected or not), in call order; equipment by family
//   callModels  family name → the call's exact model
//   notices     { type: notInCatalog | noDiagram | chargeOnly, name, tab }

import { boardOf, composerSelection, findItem, findModel, kindOf, zoneLimit } from './catalog.mjs'
import { composeSystem } from './compose.mjs'
import { SINGLE_KINDS, addEntry, emptySelection } from './picker.mjs'

const ITEM_CATEGORIES = new Set(['thermostat', 'accessory'])

export function contextFromCall (call, catalog, systemIndex = 0) {
  const systems = call?.systems ?? []
  const system = systems[systemIndex] ?? {}
  let selection = emptySelection()
  const fromCall = []
  const callModels = {}
  const notices = []
  let thermostats = 0

  const take = (name, tab, equipment = false) => {
    const found = equipment ? findModel(catalog, name) : null
    const entry = equipment ? found?.family : findItem(catalog, name)
    if (!entry) { notices.push({ type: 'notInCatalog', name, tab }); return }
    if (found) callModels[entry.name] = found.model
    if (entry.chargeOnly) { notices.push({ type: 'chargeOnly', name: entry.name, tab }); return }
    if (!fromCall.includes(entry.name)) fromCall.push(entry.name)
    if (!entry.profile) { notices.push({ type: 'noDiagram', name: entry.name, tab }); return }
    // The first entry of a single-select kind wins; later ones stay on the call list.
    const kind = kindOf(catalog, entry)
    const taken = entry.slot === 'accessory'
      ? SINGLE_KINDS.has(kind) && selection.accessories.some(name => kindOf(catalog, catalog.byName.get(name)) === kind)
      : Boolean(selection[entry.slot])
    if (!taken) selection = addEntry(selection, entry, catalog)
  }

  for (const slot of ['indoor', 'coil', 'outdoor']) {
    if (system[slot]) take(system[slot], slot === 'outdoor' ? 'outdoor' : 'indoor', true)
  }
  for (const item of call?.items ?? []) {
    if (!ITEM_CATEGORIES.has(item.category)) continue
    if (item.category === 'thermostat') thermostats += item.quantity > 0 ? item.quantity : 1
    take(item.name, 'accessories')
  }

  // A call's RDS is preselected only when the system draws it (Lennox furnace without a
  // sensor input); otherwise it stays on the call list and never blocks the drawing.
  const rds = selection.accessories.filter(name => kindOf(catalog, catalog.byName.get(name)) === 'refrigerant-detection')
  if (rds.length) {
    const { unmatched = [] } = composeSystem(composerSelection(selection, catalog), catalog.profiles, catalog.rules)
    selection.accessories = selection.accessories.filter(name => !rds.includes(name) || !unmatched.includes(catalog.byName.get(name).profile))
  }

  const limit = zoneLimit(boardOf(selection, catalog), catalog.rules)
  selection.zones = limit > 1 ? Math.min(Math.max(thermostats, 1), limit) : 1
  return { systemIndex, systemCount: systems.length, selection, fromCall, callModels, notices, thermostats, zoneLimit: limit }
}

// Selector labels: "{n} · {tons} ton" from the outdoor model's btu ("{n}" if
// unknown), and the system's models (outdoor · indoor · coil).
export function systemLabels (call, catalog) {
  return (call?.systems ?? []).map((system, i) => {
    const found = findModel(catalog, system.outdoor)
    const btu = Number(found && catalog.models.get(found.model)?.btu)
    const tons = btu > 0 ? Math.round(btu / 6000) / 2 : null
    return {
      label: tons ? `${i + 1} · ${tons} ton` : String(i + 1),
      models: [system.outdoor, system.indoor, system.coil].filter(Boolean).join(' · '),
    }
  })
}

// Drawing titles for the call's equipment: profile key → "{brand} {call model}"
// (brand and model, as on the nameplate). A family not on the call, or no call,
// keeps the profile's family name.
export function callTitles (selection, callModels, catalog) {
  const titles = {}
  for (const slot of ['indoor', 'coil', 'outdoor']) {
    const model = callModels[selection[slot]]
    const key = model && catalog.byName.get(selection[slot])?.profile
    if (key) titles[key] = [catalog.models.get(model)?.brand, model].filter(Boolean).join(' ')
  }
  return titles
}
