// Adapter: maps per-profile files back to the component ids the v0.1 system and
// guide files reference. Order is the Fichas list order.

const COMPONENT_PROFILES = {
  ut3000: 'ewc-ut3000.json',
  dapc: 'ewc-dapc.json',
  sbd2: 'ewc-sbd2.json',
  damper: 'ewc-damper.json',
  tstat: 'daikin-one.json',
  furnace: 'daikin.furnace.communicating.2.json',
  coil: 'daikin.coil.communicating.json',
  outdoor: 'daikin.condenser.communicating.variable.json',
  sas: 'ewc-sas.json',
  xfmr: 'xfmr-dedicated.json',
  taps: 'pressure-taps.json',
}

// Profiles without a v0.1 id follow under their profile key.
export function libraryFromProfiles (profilesByFile) {
  const known = new Set(Object.values(COMPONENT_PROFILES))
  return {
    components: Object.fromEntries([
      ...Object.entries(COMPONENT_PROFILES).map(([id, file]) => [id, profilesByFile[file]]),
      ...Object.entries(profilesByFile).filter(([file]) => !known.has(file)).map(([file, profile]) => [file.replace(/\.json$/, ''), profile]),
    ]),
  }
}

// v0.1 view of a composed system: profile keys become the component ids the guide
// and the drawing use.
export function systemWithComponentIds (system) {
  const ids = Object.fromEntries(Object.entries(COMPONENT_PROFILES).map(([id, file]) => [file.replace(/\.json$/, ''), id]))
  const withId = entry => ({ ...entry, component: ids[entry.component] ?? entry.component })
  // A fact ref that starts with a profile key ("@device" refs) reads the v0.1 id.
  const keys = Object.keys(ids).sort((a, b) => b.length - a.length)
  const ref = value => { const key = keys.find(k => value.startsWith(`${k}.`)); return key ? ids[key] + value.slice(key.length) : value }
  const step = s => s.perZone ? { perZone: s.perZone.map(step) } : s.facts ? { ...s, facts: s.facts.map(f => ({ ...f, ref: ref(f.ref) })) } : s
  const guide = system.guide && { ...system.guide, steps: system.guide.steps.map(step) }
  return { ...system, board: withId(system.board), devices: system.devices.map(withId), ...(guide && { guide }) }
}

// The library with some components renamed: names by profile key (see callTitles).
export function libraryWithNames (library, names) {
  const ids = Object.fromEntries(Object.entries(COMPONENT_PROFILES).map(([id, file]) => [file.replace(/\.json$/, ''), id]))
  const renamed = Object.entries(names).map(([key, name]) => [ids[key] ?? key, name]).filter(([id]) => library.components[id])
  if (!renamed.length) return library
  const components = { ...library.components }
  for (const [id, name] of renamed) components[id] = { ...components[id], name }
  return { ...library, components }
}
