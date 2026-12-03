// TEMP Phase 10: maps the v0.1 context and setup picker to a composer selection.
// The v0.1 context does not resolve the call's equipment to profiles, so Daikin
// communicating equipment (and the SBD2 with a DAPC) is assumed, as in v0.1.

const ITEM_PROFILES = { UT3000: 'ewc-ut3000', 'Daikin One': 'daikin-one' }
const EQUIPMENT = {
  indoor: 'daikin.furnace.communicating.2',
  coil: 'daikin.coil.communicating',
  outdoor: 'daikin.condenser.communicating.variable',
}
export const ASSUMED_PROFILES = new Set([...Object.values(EQUIPMENT), 'ewc-sbd2'])

// No equipment means the setup was chosen by hand. A name without a profile is
// passed through, so the composer reports it as missing by that name.
export function selectionFromContext ({ zones, dapc, equipment }) {
  const { board, thermostat } = equipment ?? { board: 'UT3000', thermostat: 'Daikin One' }
  return {
    ...EQUIPMENT,
    thermostat: ITEM_PROFILES[thermostat] ?? thermostat,
    accessories: [ITEM_PROFILES[board] ?? board, ...(dapc ? ['ewc-dapc', 'ewc-sbd2'] : [])].filter(Boolean),
    zones,
    options: { dapc },
  }
}
