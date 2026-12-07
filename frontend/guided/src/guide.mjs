// Resolves a guide (data) into the step list for one model. Pure: no DOM.
// Step 0 (system map) is not part of the list; steps are numbered 1..M.

import { matches } from './model.mjs'

// A guide is offered only when every node and wire pair it references is in the model.
export function guideAvailable (guide, model) {
  return expandSteps(guide, model).every(step =>
    step.frame.every(id => model.nodes.has(id)) &&
    [...(step.wires ?? []), ...(step.contextWires ?? [])].every(pair => wiresBetween(model, pair).length))
}

export function buildSteps (guide, model) {
  return expandSteps(guide, model).map(step => resolveStep(step, model))
}

function expandSteps (guide, model) {
  const ctx = model.context
  const raw = []
  for (const entry of guide.steps) {
    if (!entry.perZone) { raw.push(entry); continue }
    for (let n = 1; n <= ctx.zones; n++) {
      for (const step of entry.perZone) raw.push(JSON.parse(JSON.stringify(step).replaceAll('{n}', n)))
    }
  }
  return raw.filter(step => matches(step.when, ctx))
}

// "a~b": every wire between nodes a and b, in either direction. "a~a": the jumpers on
// a and the open wires of a.
function wiresBetween (model, pair) {
  const [a, b] = pair.split('~')
  return model.wires.filter(w => {
    const to = w.to?.node ?? w.from.node
    return (w.from.node === a && to === b) || (w.from.node === b && to === a)
  })
}

function resolveStep (step, model) {
  for (const id of step.frame) {
    if (!model.nodes.has(id)) throw new Error(`Guided guide: step "${step.id}" frames unknown node "${id}"`)
  }
  const pick = pairs => {
    const ids = new Set()
    for (const pair of pairs ?? []) {
      const found = wiresBetween(model, pair)
      if (!found.length) throw new Error(`Guided guide: step "${step.id}" wire filter "${pair}" matches no wire`)
      for (const w of found) ids.add(w.id)
    }
    return ids
  }
  return {
    id: step.id,
    title: step.title,
    cable: step.cable ?? null,
    voltage: step.voltage ?? null,
    phase: step.phase ?? null,
    notes: (step.notes ?? []).filter(note => matches(note.when, model.context)),
    facts: (step.facts ?? [])
      .filter(fact => matches(fact.when, model.context))
      .map(fact => ({ label: fact.label, ...resolveRef(model.library, fact.ref) })),
    nodes: new Set(step.frame),
    wires: pick(step.wires),
    // Shown at full opacity but not part of the step (e.g. the rest of a DAPC damper chain).
    contextWires: pick(step.contextWires),
  }
}

// "component.path.to.value" into library.components. Array segments match by `id`.
// The component is the longest key the ref starts with (profile keys contain dots).
// The source is the nearest `src` on the way down.
export function resolveRef (library, ref) {
  const component = Object.keys(library.components).filter(key => ref.startsWith(`${key}.`)).sort((a, b) => b.length - a.length)[0]
  let value = component ? library.components[component] : library.components
  let src = value?.src ?? null
  for (const key of (component ? ref.slice(component.length + 1) : ref).split('.')) {
    value = Array.isArray(value) && !/^\d+$/.test(key) ? value.find(item => item.id === key) : value?.[key]
    if (value === undefined) throw new Error(`Guided guide: reference "${ref}" not found in the library`)
    if (value && typeof value === 'object' && value.src) src = value.src
  }
  return { value, src }
}

// Index (0-based) of the first step that frames this node, or -1.
export function stepForNode (steps, nodeId) {
  return steps.findIndex(step => step.nodes.has(nodeId))
}

// Data text is a plain string (same in every language) or { en, es }.
export function localized (text, language) {
  if (typeof text === 'string') return text
  return text?.[language] ?? text?.en ?? ''
}
