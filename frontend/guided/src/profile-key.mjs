// Wiring profile key of a catalog equipment row, derived and never stored.
// null when the row lacks an input: it has no profile. Coils have no stages.

export function equipmentProfileKey ({ brand, unit_type: unitType, control, stages }) {
  const parts = [brand, unitType, control]
  if (unitType !== 'coil') parts.push(stages)
  return parts.every(Boolean) ? parts.join('.').toLowerCase() : null
}

// Inverse of equipmentProfileKey; null for item and implied profile keys.
export function parseProfileKey (key) {
  const [brand, unitType, control, stages = null] = key.split('.')
  return control ? { brand, unitType, control, stages } : null
}
