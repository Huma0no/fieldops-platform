// TEMP Phase 10: maps the v0.1 context and setup picker to a composer selection.
// The v0.1 context does not resolve the call's equipment to profiles, so Daikin
// communicating equipment (and the SBD2 with a DAPC) is assumed, as in v0.1.

const ITEM_PROFILES = { UT3000: 'ewc-ut3000', 'Daikin One': 'daikin-one' }
const EQUIPMENT = {
  indoor: 'daikin.furnace.communicating.2',
  coil: 'daikin.coil.communicating',
  outdoor: 'daikin.condenser.communicating.variable',
}
export const FRESH_AIR_CHOICES = [
  { value: 'fin180p', label: 'FIN180P' },
  { value: 'fin6-md', label: 'FIN6-MD' },
  { value: 'aprilaire-8145', label: 'Aprilaire 8145' },
]
export const ASSUMED_PROFILES = new Set([...Object.values(EQUIPMENT), 'ewc-sbd2'])

// No equipment means the setup was chosen by hand. A name without a profile is
// passed through, so the composer reports it as missing by that name.
// Zoning, fresh air and float switch come only from the picker, not from a call.
export function selectionFromContext ({ zones, dapc, equipment, zoning = true, freshAir = null, floatSwitch = false }) {
  if (!zoning) { zones = 1; dapc = false }
  const { board, thermostat } = equipment ?? { board: zoning ? 'UT3000' : null, thermostat: 'Daikin One' }
  return {
    ...EQUIPMENT,
    thermostat: ITEM_PROFILES[thermostat] ?? thermostat,
    accessories: [ITEM_PROFILES[board] ?? board, ...(dapc ? ['ewc-dapc', 'ewc-sbd2'] : []), freshAir, floatSwitch && 'float-switch'].filter(Boolean),
    zones,
    options: { dapc },
  }
}
