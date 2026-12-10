// Builds the SVG drawing from a resolved model and its layout.
// Text shown in the drawing comes from the data, except UI labels passed through `t`.

import { pinKey } from './layout.mjs'
import { localized } from './guide.mjs'

const NS = 'http://www.w3.org/2000/svg'

export const WIRE_COLORS = {
  white: '#f4f4f1',
  yellow: '#e0b50c',
  green: '#2f9a4c',
  red: '#d23a2e',
  black: '#1f2023',
  blue: '#2f6bd6',
  gray: '#6b7178', // dark enough to read as gray, not white, beside black
  purple: '#7b4fb3',
  brown: '#7a4a24',
  orange: '#e07a1f',
}

// A striped wire ("white/black"): its base color, with a thin stripe of the second.
const stripeOf = color => (typeof color === 'string' && color.includes('/') ? color.split('/') : [color, null])

// A wirenut: open end at (x, y), tip `length` further along `dir` (±1).
function wirenut (parent, x, y, dir, length) {
  const at = (dx, dy) => `${x + dir * dx},${y + dy}`
  el('polygon', { class: 'gd-wirenut', points: [at(0, -3.6), at(length * 0.7, -3), at(length, -1.6), at(length, 1.6), at(length * 0.7, 3), at(0, 3.6)].join(' ') }, parent)
  el('line', { class: 'gd-wirenut-rib', x1: x + dir * length * 0.4, y1: y - 3.3, x2: x + dir * length * 0.4, y2: y + 3.3 }, parent)
}

function el (tag, attrs = {}, parent = null, text = null) {
  const node = document.createElementNS(NS, tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== null && value !== undefined) node.setAttribute(key, String(value))
  }
  if (text !== null) node.textContent = text
  if (parent) parent.appendChild(node)
  return node
}

export function nodeSubtitle (node, t) {
  const parts = []
  if (node.zone) parts.push(t('guided.zone', { n: node.zone }))
  if (node.section) parts.push(t(`guided.section.${node.section}`))
  if (node.status === 'pending') parts.push(t('guided.pending'))
  return parts.join(' · ')
}

export function terminalLabel (node, terminal, t) {
  if (terminal.id === '_') return node.unusedInSetup ? t('guided.notUsedShort') : terminal.fact.fn
  if (node.silk?.[terminal.id]) return `${terminal.id} · ${node.silk[terminal.id]}`
  return terminal.label
}

export function renderDrawing (model, layout, { t, metrics, language = 'en' }) {
  const margin = 40
  const svg = el('svg', {
    class: 'gd-svg',
    xmlns: NS,
    viewBox: `${-margin} ${-margin} ${layout.width + 2 * margin} ${layout.height + 2 * margin}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
  })
  el('rect', {
    class: 'gd-bg',
    x: -2000, y: -2000, width: layout.width + 4000, height: layout.height + 4000,
  }, svg)

  const board = layout.board
  const boardComponent = model.library.components[model.system.board.component]
  el('rect', { class: 'gd-board', x: board.x, y: board.y, width: board.w, height: board.h, rx: 10 }, svg)
  const boardTitle = el('g', { class: 'gd-ficha-hit', 'data-ficha': model.system.board.component }, svg)
  el('rect', { class: 'gd-hit', x: board.x, y: board.y, width: board.w, height: metrics.boardTitle - 4 }, boardTitle)
  el('text', { class: 'gd-board-title', x: board.x + board.w / 2, y: board.y + 22, 'text-anchor': 'middle' }, boardTitle, boardComponent.name)

  const nodeEls = new Map()
  const termEls = new Map()
  const nodesLayer = el('g', { class: 'gd-nodes' }, svg)

  const spliceNodes = [...model.nodes.values()].filter(node => node.kind === 'splice')
  for (const node of model.nodes.values()) {
    if (node.kind === 'splice') continue
    const rect = layout.rects.get(node.id)
    const classes = ['gd-node', `gd-node--${node.kind}`]
    if (node.kind === 'device' && node.column === 'mid') classes.push('gd-node--mid')
    if (node.inactive) classes.push('gd-inactive')
    if (node.unusedInSetup || node.idle) classes.push('gd-unused')
    const g = el('g', { class: classes.join(' '), 'data-node': node.id }, nodesLayer)
    el('rect', { class: 'gd-box', x: rect.x, y: rect.y, width: rect.w, height: rect.h, rx: node.kind === 'block' ? 4 : 8 }, g)
    // The title area opens the component's ficha (blocks open the board's).
    const headH = node.kind === 'block' ? metrics.blockHead : metrics.deviceHead
    el('rect', { class: 'gd-hit', 'data-ficha': node.component, x: rect.x, y: rect.y, width: rect.w, height: headH }, g)

    if (node.kind === 'block') {
      el('text', { class: 'gd-block-title', x: rect.x + 6, y: rect.y + 15 }, g, node.title)
    } else {
      el('text', { class: 'gd-device-title', x: rect.x + 8, y: rect.y + 14 }, g, node.title)
      const subtitle = nodeSubtitle(node, t)
      if (subtitle) el('text', { class: 'gd-device-sub', x: rect.x + 8, y: rect.y + 26 }, g, subtitle)
    }

    const split = node.terminals.some(term => term.face === 'out') && node.terminals.some(term => term.face === 'in')
    for (const terminal of node.terminals) {
      const pin = layout.pins.get(pinKey(node.id, terminal.id))
      const atRightEdge = pin.x >= rect.x + rect.w - 0.5
      const termClasses = ['gd-term']
      if (terminal.unused) termClasses.push('gd-unused')
      const tg = el('g', { class: termClasses.join(' '), 'data-node': node.id, 'data-terminal': terminal.id }, g)
      const hitW = split ? rect.w / 2 : rect.w
      const hitX = split && atRightEdge ? rect.x + rect.w / 2 : rect.x
      el('rect', { class: 'gd-hit', x: hitX, y: pin.y - metrics.row / 2, width: hitW, height: metrics.row }, tg)
      const label = el('text', {
        class: terminal.id === '_' ? 'gd-term-label gd-term-label--wide' : 'gd-term-label',
        x: atRightEdge ? pin.x - 8 : pin.x + 8,
        y: pin.y + 3,
        'text-anchor': atRightEdge ? 'end' : 'start',
      }, tg, node.silkFirst && node.silk[terminal.id] ? null : terminalLabel(node, terminal, t))
      if (node.silkFirst && node.silk[terminal.id]) {
        el('tspan', { class: 'gd-term-dim' }, label, terminal.id)
        label.appendChild(document.createTextNode(` · ${node.silk[terminal.id]}`))
      }
      el('circle', { class: 'gd-pin', cx: pin.x, cy: pin.y, r: 3.2 }, tg)
      termEls.set(pinKey(node.id, terminal.id), tg)
    }
    nodeEls.set(node.id, g)
  }

  const itemEls = new Map()
  const itemsLayer = el('g', { class: 'gd-bitems' }, svg)
  for (const item of model.boardItems) {
    const r = layout.itemRects.get(item.key)
    const g = el('g', { class: `gd-bitem${item.inactive ? ' gd-inactive' : ''}`, 'data-board-item': item.key }, itemsLayer)
    el('rect', { class: 'gd-bitem-box', x: r.x, y: r.y, width: r.w, height: r.h, rx: 3 }, g)
    if (item.kind === 'led') {
      el('circle', { class: 'gd-led', cx: r.x + 6, cy: r.y + r.h / 2, r: 2.8, fill: WIRE_COLORS[item.data.color] ?? '#9aa0a6' }, g)
    } else if (item.data.type === 'info') {
      // A setting worth knowing, behind a small info icon (its sheet shows the setting).
      el('circle', { class: 'gd-info', cx: r.x + 6, cy: r.y + r.h / 2, r: 3.6 }, g)
      el('text', { class: 'gd-info-i', x: r.x + 6, y: r.y + r.h / 2 + 2.2 }, g, 'i')
    } else {
      el('rect', { class: 'gd-part', x: r.x + 3.5, y: r.y + r.h / 2 - 2.5, width: 5, height: 5 }, g)
    }
    el('text', { class: 'gd-bitem-label', x: r.x + 12, y: r.y + r.h / 2 + 2.4 }, g, localized(item.label, language))
    itemEls.set(item.key, g)
  }

  const wireEls = new Map()
  const wiresLayer = el('g', { class: 'gd-wires' }, svg)
  for (const wire of model.wires) {
    const points = layout.wirePaths.get(wire.id).map(p => `${p.x},${p.y}`).join(' ')
    const classes = ['gd-wire', ['tube', 'line', 'cable', 'jumper'].includes(wire.type) ? `gd-wire--${wire.type}` : '', wire.to ? '' : 'gd-wire--open']
    if (wire.inactive) classes.push('gd-inactive')
    const g = el('g', { class: classes.join(' ').trim(), 'data-wire': wire.id }, wiresLayer)
    if (wire.type === 'tube') {
      el('polyline', { class: 'gd-tube-outer', points }, g)
      el('polyline', { class: 'gd-tube-inner', points }, g)
    } else {
      // The halo cuts a gap where a later wire crosses an earlier one, so crossings never read as junctions.
      el('polyline', { class: 'gd-wire-halo', points }, g)
      el('polyline', { class: 'gd-wire-outline', points }, g)
      const [base, stripe] = stripeOf(wire.color)
      el('polyline', { class: 'gd-wire-core', points, stroke: WIRE_COLORS[base] ?? '#888' }, g)
      if (stripe) el('polyline', { class: 'gd-wire-stripe', points, stroke: WIRE_COLORS[stripe] ?? '#888' }, g)
    }
    // An open wire ends in a wirenut cap: connected at its device, capped, not landed.
    if (!wire.to) {
      const path = layout.wirePaths.get(wire.id)
      const end = path[path.length - 1]
      const dir = Math.sign(end.x - path[path.length - 2].x)
      wirenut(g, end.x - dir * metrics.wirenut, end.y, dir, metrics.wirenut)
    }
    // A lead joined to the field wire with a wirenut: the splice is drawn on purpose.
    // (A splice node is one wirenut for all its wires, drawn below.)
    for (const end of [wire.from, wire.to].filter(end => end && model.nodes.get(end.node).kind !== 'splice')) {
      const pin = layout.pins.get(pinKey(end.node, end.terminal))
      if (!(layout.splices ?? []).includes(pin)) continue
      const rect = layout.rects.get(end.node)
      const dir = pin.x >= rect.x + rect.w - 0.5 ? 1 : -1
      wirenut(g, pin.x + dir * 3, pin.y, -dir, metrics.wirenut)
    }
    // A piggyback (stacked) quick-connect adapter: two offset spades where the wire meets the terminal.
    if (wire.adapter === 'piggyback') {
      const path = layout.wirePaths.get(wire.id)
      const pin = layout.pins.get(pinKey(wire.to.node, wire.to.terminal))
      const next = path[0].x === pin.x && path[0].y === pin.y ? path[1] : path[path.length - 2]
      const x = pin.x + Math.sign(next.x - pin.x) * 9
      el('rect', { class: 'gd-piggyback', x: x - 4, y: pin.y - 4.5, width: 8, height: 5, rx: 1 }, g)
      el('rect', { class: 'gd-piggyback', x: x - 2, y: pin.y - 1.5, width: 8, height: 5, rx: 1 }, g)
    }
    wireEls.set(wire.id, g)
  }

  // A splice node: one wirenut where its leads and the field wire join, over the wires.
  const splicesLayer = el('g', { class: 'gd-splices' }, svg)
  for (const node of spliceNodes) {
    const terminal = node.terminals[0]
    const pin = layout.pins.get(pinKey(node.id, terminal.id))
    const lead = layout.pins.get(pinKey(node.leads[0].node, node.leads[0].terminal))
    const out = Math.sign(pin.x - lead.x) || 1
    const g = el('g', { class: 'gd-node gd-node--splice', 'data-node': node.id }, splicesLayer)
    const tg = el('g', { class: 'gd-term', 'data-node': node.id, 'data-terminal': terminal.id }, g)
    el('rect', { class: 'gd-hit', x: pin.x - metrics.wirenut, y: pin.y - metrics.row / 2, width: 2 * metrics.wirenut, height: metrics.row }, tg)
    wirenut(tg, pin.x - out * metrics.wirenut / 2, pin.y, out, metrics.wirenut)
    termEls.set(pinKey(node.id, terminal.id), tg)
    nodeEls.set(node.id, g)
  }

  return { svg, nodeEls, termEls, wireEls, itemEls }
}
