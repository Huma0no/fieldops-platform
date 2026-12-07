// Wiring profile key of a catalog equipment row, derived and never stored.
// null when the row lacks an input: it has no profile. Coils have no stages.
// `board` tells apart furnaces of one brand and stages whose boards differ (Lennox
// boards a–f, GUIDED-SPEC Lennox); rows without it keep their key.

export function equipmentProfileKey ({ brand, unit_type: unitType, control, stages, board }) {
  const parts = [brand, unitType, control]
  if (unitType !== 'coil') parts.push(stages)
  if (!parts.every(Boolean)) return null
  return [...parts, ...(board ? [board] : [])].join('.').toLowerCase()
}

// Inverse of equipmentProfileKey; null for item and implied profile keys.
export function parseProfileKey (key) {
  const [brand, unitType, control, stages = null] = key.split('.')
  return control ? { brand, unitType, control, stages } : null
}
