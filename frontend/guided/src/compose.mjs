// Composes a v0.1-shaped system definition from the selected wiring profiles and
// the connection rules (docs/fieldops/GUIDED-SPEC.md, Composition). Pure, no DOM.
//
//   selection = { indoor, coil?, outdoor, thermostat, accessories: [], zones, options: { dapc } }
//               (values are profile keys; the zone board is the accessory of kind "zone-control")
//
// A rule (data/rules/*.json):
//   id, order    identity; rules apply in ascending order
//   requires     { role: { attribute: value } }; attributes: key, kind, control, maker,
//                stages, sensorInput (the profile's refrigerantSensorInput), function
//                (the profile has a terminal of that function).
//                `null` means the role must be empty.
//                `accessory` is a list: each entry must be met by one selected accessory;
//                `noAccessory` a list of which no entry may be met.
//   when         context condition, same semantics as in the system file
//   implies      profile keys drawn without being selected
//   contributes  fragments of the system; `component` is { role }, { accessory: conditions }
//                or a profile key. `board.node` is the device the hub board stands for:
//                `node.block.terminal` then means that board block.
//                `order` on devices and wires is the drawing order across rules.
//                A wire end "device.@function" names a terminal by its function (the
//                profile terminal whose `function` matches, e.g. 24v-hot, common,
//                fan-call), so one rule fits every model of a kind; "@function#2" is the
//                second terminal of that function (a dry pair). The hub device's
//                functions are found on the board blocks.
//                `map` is the guide's system map (step 0).
//   voltage      "line" for 120 V rules: their steps come after every low-voltage step.
//   step/steps   guide step(s) for the wires the rule draws (docs/fieldops/GUIDED-SPEC.md,
//                Guided mode). Default frame: the nodes those wires touch; default wires:
//                all of them. An id with {n} is one step per zone. `phase: "power-on"`
//                steps come last. `stepWith` (a rule id) instead of a step: the wires are
//                drawn in that rule's step (same node pairs). A fact ref "@device.path"
//                reads the device's profile ("@furnace" the hub board's).

import { matches } from './model.mjs'
import { parseProfileKey } from './profile-key.mjs'

const SCALARS = ['title', 'setup', 'maxZones', 'map']

export function composeSystem (selection, profiles, rules) {
  const context = { dapc: false, ...selection.options, zones: selection.zones }
  const accessories = selection.accessories ?? []
  const selected = [selection.indoor, selection.coil, selection.outdoor, selection.thermostat, ...accessories].filter(Boolean)
  const roles = {
    indoor: selection.indoor,
    coil: selection.coil,
    outdoor: selection.outdoor,
    thermostat: selection.thermostat,
    zoneBoard: accessories.find(key => profiles[key]?.kind === 'zone-control'),
  }

  const meets = (key, conditions) => {
    if (conditions === null) return !key
    if (!key || !profiles[key]) return false
    const { kind, maker, control = parseProfileKey(key)?.control, stages = parseProfileKey(key)?.stages, refrigerantSensorInput: sensorInput } = profiles[key]
    const attributes = { key, kind, control, maker, stages, sensorInput }
    return Object.entries(conditions).every(([name, value]) => name === 'function'
      ? terminalsOf(profiles[key]).some(([, fact]) => fact.function === value)
      : attributes[name] === value)
  }
  const applied = [...rules]
    .sort((a, b) => a.order - b.order)
    .filter(rule => matches(rule.when, context) && Object.entries(rule.requires).every(([role, conditions]) =>
      role === 'accessory'
        ? conditions.every(entry => accessories.some(key => meets(key, entry)))
        : role === 'noAccessory'
          ? !conditions.some(entry => accessories.some(key => meets(key, entry)))
          : meets(roles[role], conditions)))

  const used = new Set([...selected, ...applied.flatMap(rule => rule.implies ?? [])])
  const missing = [...used].filter(key => !profiles[key])
  if (missing.length) return { supported: false, missing, conflicts: [], unmatched: [] }

  // ── Merge the fragments ────────────────────────────────
  const component = (ref, rule) => {
    const key = ref.role ? roles[ref.role] : ref.accessory ? accessories.find(entry => meets(entry, ref.accessory)) : ref
    if (!used.has(key)) throw new Error(`Guided rule "${rule.id}": component ${JSON.stringify(ref)} is neither selected nor implied`)
    return key
  }
  const system = { board: null, colors: {}, boardItems: [], blocks: [], devices: [], wireTemplates: { perZone: [] }, wires: [] }
  const conflicts = []
  const owners = new Map()
  // Records who wrote what; a second writer is a conflict unless it wrote the same value.
  const claim = (type, id, rule, value) => {
    const previous = owners.get(`${type}:${id}`)
    if (!previous) { owners.set(`${type}:${id}`, { rule, value }); return true }
    if (value === undefined || previous.value !== value) conflicts.push({ type, id, rules: [previous.rule.id, rule.id] })
    return false
  }
  // Same terminals written from either end are the same pair.
  const claimWire = (wire, rule) =>
    claim('wire', [wire.from, wire.to ?? 'open'].sort().join('~'), rule, `${wire.type ?? 'wire'}/${wire.color ?? ''}`)

  for (const rule of applied) {
    const part = rule.contributes
    for (const name of SCALARS) {
      if (name in part && claim('setting', name, rule, part[name])) system[name] = part[name]
    }
    for (const [name, color] of Object.entries(part.colors ?? {})) {
      if (claim('color', name, rule, color)) system.colors[name] = color
    }
    if (part.board && claim('setting', 'board', rule)) system.board = { ...part.board, component: component(part.board.component, rule) }
    for (const item of part.boardItems ?? []) {
      if (claim('boardItem', `${item.kind}:${item.id}`, rule)) system.boardItems.push(item)
    }
    for (const block of part.blocks ?? []) {
      if (claim('node', block.id, rule)) system.blocks.push(block)
    }
    for (const device of part.devices ?? []) {
      if (claim('node', device.id, rule)) system.devices.push({ ...device, component: component(device.component, rule) })
    }
  }
  // Wires need maxZones, so they merge after every rule has set it.
  const zoneNumbers = Array.from({ length: system.maxZones ?? 0 }, (_, i) => i + 1)
  const atZone = (wire, n) => ({
    ...wire,
    from: wire.from.replaceAll('{n}', n),
    ...(wire.to && { to: wire.to.replaceAll('{n}', n) }),
  })
  const hubPrefix = `${system.board?.node}.`
  const onHub = ref => ref.startsWith(hubPrefix) ? ref.slice(hubPrefix.length) : ref
  const byFunction = ref => {
    if (!ref) return ref
    const [node, wanted] = ref.split('.@')
    if (wanted === undefined) return ref
    const [name, nth = 1] = wanted.split('#')
    const lookup = node.replaceAll('{n}', '1')
    const block = system.blocks.find(entry => entry.id === lookup)
    let terminals
    if (block) {
      terminals = Object.entries(profiles[system.board?.component]?.blocks?.[block.type]?.terminals ?? {})
    } else {
      const component = lookup === system.board?.node ? system.board.component : system.devices.find(device => device.id === lookup)?.component
      if (!component) return ref // not a node of this composition: unsupported (no hub) or a dangling end, reported below
      terminals = terminalsOf(profiles[component])
    }
    const id = terminals.filter(([, fact]) => fact.function === name)[nth - 1]?.[0]
    if (!id) throw new Error(`Guided rules: ${node} has no terminal with function "${wanted}"`)
    return `${node}.${id}`
  }
  const resolveWire = raw => ({ ...raw, from: onHub(byFunction(raw.from)), ...(raw.to && { to: onHub(byFunction(raw.to)) }) })
  const drawn = []
  const drawnBy = new Map() // rule → its wires, zone templates unexpanded
  for (const rule of applied) {
    const own = []
    for (const raw of rule.contributes.wireTemplates?.perZone ?? []) {
      const wire = resolveWire(raw)
      if (!matches(wire.when, context)) continue
      const expanded = zoneNumbers.map(n => atZone(wire, n))
      if (expanded.map(w => claimWire(w, rule)).some(Boolean)) system.wireTemplates.perZone.push(wire)
      drawn.push(...expanded)
      own.push(wire)
    }
    for (const raw of rule.contributes.wires ?? []) {
      // An `open` wire has no `to`: connected at its device, not landed at the other end.
      const wire = resolveWire(raw)
      if (!matches(wire.when, context) || !claimWire(wire, rule)) continue
      system.wires.push(wire)
      drawn.push(wire)
      own.push(wire)
    }
    drawnBy.set(rule, own)
  }
  conflicts.push(...backFeeds(system, drawnBy, profiles))
  if (conflicts.length) return { supported: false, missing: [], conflicts, unmatched: [] }

  // ── Every profile must be reached by a wire ────────────
  const profileOf = new Map([
    ...system.blocks.map(block => [block.id, system.board?.component]),
    ...system.devices.map(device => [device.id, device.component]),
  ])
  const connected = new Set()
  const dangling = []
  for (const wire of drawn) {
    const ends = [wire.from, wire.to].filter(Boolean).map(ref => ref.split('.')[0])
    const unknown = ends.find(id => !profileOf.has(id))
    if (unknown) dangling.push(unknown)
    else for (const id of ends) connected.add(profileOf.get(id))
  }
  const unmatched = [...used].filter(key => !connected.has(key))
  if (unmatched.length || !system.board) return { supported: false, missing: [], conflicts: [], unmatched }
  if (dangling.length) throw new Error(`Guided rules: wire endpoint "${dangling[0]}" is not a node of the composed system`)

  const nodeById = new Map([...system.blocks, ...system.devices].map(node => [node.id, node]))
  system.devices = inDrawingOrder(system.devices.map(device => {
    const anchor = onHub(device.anchor).split('.')[0]
    const placed = { ...device, anchor, side: device.side ?? nodeById.get(anchor)?.side }
    return withTerminals(placed, profiles[device.component], drawn)
  }))
  system.wires = inDrawingOrder(system.wires)
  system.guide = { map: system.map, steps: guideSteps(applied, drawnBy, system.devices, system.board) }
  delete system.map
  return { supported: true, system }
}

// Low voltage in rule order, then 120 V, then power-on steps. A rule that draws no
// wire in this composition gives no step.
function guideSteps (applied, drawnBy, devices, board) {
  const unique = list => [...new Set(list)]
  const componentOf = new Map([[board.node, board.component], ...devices.map(device => [device.id, device.component])])
  const withDevice = ref => ref.replace(/^@([^.]+)/, (_, id) => componentOf.get(id))
  const entries = []
  for (const rule of applied) {
    const wires = drawnBy.get(rule)
    if (!wires.length) continue
    // An open wire is the pair of its own node.
    const pairs = unique(wires.map(wire => `${wire.from.split('.')[0]}~${(wire.to ?? wire.from).split('.')[0]}`))
    const frame = unique(pairs.flatMap(pair => pair.split('~')))
    for (const raw of rule.steps ?? (rule.step ? [rule.step] : [])) {
      const step = { frame, wires: pairs, ...raw, ...(rule.voltage && { voltage: rule.voltage }) }
      if (step.facts) step.facts = step.facts.map(fact => ({ ...fact, ref: withDevice(fact.ref) }))
      const rank = step.phase === 'power-on' ? 2 : step.voltage === 'line' ? 1 : 0
      entries.push({ rank, entry: step.id.includes('{n}') ? { perZone: [step] } : step })
    }
  }
  return entries.sort((a, b) => a.rank - b.rank).map(({ entry }) => entry)
}

// A device shows the terminals its rule lists, then every other terminal a rule
// wires, in profile order, plus the profile terminals marked `shown` (never wired);
// a block's `shown` terminals only when another terminal of that block is wired.
function withTerminals (device, profile, wires) {
  const listed = new Set([...(device.in ?? []), ...(device.out ?? [])])
  const wired = new Set(wires.flatMap(wire => [wire.from, wire.to]).filter(Boolean))
  const isWired = id => wired.has(`${device.id}.${id}`)
  const extra = [
    ...Object.entries(profile.terminals ?? {}).filter(([id, fact]) => fact.shown || isWired(id)).map(([id]) => id),
    ...Object.entries(profile.blocks ?? {}).flatMap(([block, { terminals = {} }]) => {
      const ids = Object.keys(terminals).map(id => `${block}.${id}`)
      return ids.some(isWired) ? ids.filter(id => isWired(id) || terminals[id.slice(block.length + 1)].shown) : []
    }),
  ].filter(id => !listed.has(id))
  return extra.length ? { ...device, in: [...(device.in ?? []), ...extra] } : device
}

// A wire from a terminal with `direction: "out"` must not land on a terminal that a
// jumper joins to the hub's cool-1 terminal: it would drive the cooling call
// (e.g. thermostat G on a furnace with the Y/Y1 → G jumper: Fan On would start the
// compressor). Jumpers join terminals transitively.
function backFeeds (system, drawnBy, profiles) {
  const factAt = ref => {
    const dot = ref.indexOf('.')
    const [node, id] = [ref.slice(0, dot), ref.slice(dot + 1)]
    const block = system.blocks.find(entry => entry.id === node)
    if (block) return profiles[system.board?.component]?.blocks?.[block.type]?.terminals?.[id]
    const device = system.devices.find(entry => entry.id === node)
    return device ? new Map(terminalsOf(profiles[device.component] ?? {})).get(id) : undefined
  }
  const owned = [...drawnBy].flatMap(([rule, wires]) => wires.map(wire => ({ rule, wire })))
  const group = new Map() // terminal → its jumper group (a Set shared by its members)
  for (const { wire } of owned.filter(({ wire }) => wire.type === 'jumper')) {
    const joined = new Set([...(group.get(wire.from) ?? [wire.from]), ...(group.get(wire.to) ?? [wire.to])])
    for (const ref of joined) group.set(ref, joined)
  }
  const conflicts = []
  for (const { rule, wire } of owned.filter(({ wire }) => wire.to && wire.type !== 'jumper')) {
    for (const [out, landing] of [[wire.from, wire.to], [wire.to, wire.from]]) {
      if (factAt(out)?.direction !== 'out') continue
      const cool = [...(group.get(landing) ?? [])].find(ref => ref !== landing && factAt(ref)?.function === 'cool-1')
      if (!cool) continue
      const label = ref => ref.slice(ref.indexOf('.') + 1)
      const jumper = owned.find(({ wire: w }) => w.type === 'jumper' && [w.from, w.to].includes(landing))
      conflicts.push({
        type: 'back-feed',
        id: landing,
        rules: [jumper.rule.id, rule.id],
        message: `${label(out)} would back-feed ${label(cool)} through the ${label(landing)} jumper`,
      })
    }
  }
  return conflicts
}

// Every terminal of a profile as [id, fact]; a block terminal's id is "block.terminal".
function terminalsOf (profile) {
  return [
    ...Object.entries(profile.terminals ?? {}),
    ...Object.entries(profile.blocks ?? {}).flatMap(([block, { terminals = {} }]) =>
      Object.entries(terminals).map(([id, fact]) => [`${block}.${id}`, fact])),
  ]
}

function inDrawingOrder (entries) {
  return [...entries]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map(({ order: _order, ...entry }) => entry)
}
