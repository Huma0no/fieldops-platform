// Computes drawing coordinates for a resolved model. Pure: no DOM.
// Columns per side, from the board outward: board (0) · mid (1, DAPC only) · outer (2).

export const METRICS = {
  row: 20,
  blockHead: 22,
  deviceHead: 32,
  boxPad: 6,
  gapY: 12,
  blockW: 112,
  boardCenter: 72,
  boardTitle: 34,
  boardPad: 8,
  deviceW: 150,
  midW: 112,
  lane: 8,
  gapMargin: 14,
  minGap: 28,
  itemRow: 16,
  footerCols: 4,
  itemText: 12, // board item label start (after its icon)
  itemChar: 3.9, // board item label: mono 6.5 px, about 0.6 em per character
  jumper: 7, // jumper offset from its strip's pins
  openStub: 12, // length of an open wire's stub before its wirenut
  wirenut: 7, // length of a wirenut cap or splice
  spliceDx: 12, // a splice node's wirenut: this far out from its leads' pins
  slot: 7, // vertical step between wires that leave one terminal
  clear: 6, // closest two different wires may run (centerlines)
}

// Footer items fill a grid of footerCols cells per row, in order; an item spans the
// cells its longest label (EN or ES) needs, so the drawing is the same in both languages.
function placeFooter (items, m) {
  const cellW = (2 * m.blockW + m.boardCenter) / m.footerCols
  const textOf = label => (typeof label === 'string' ? [label] : Object.values(label ?? {}))
  let col = 0
  let row = 0
  return items.map(item => {
    const longest = Math.max(0, ...textOf(item.label).map(text => text.length))
    const span = Math.min(m.footerCols, Math.ceil((m.itemText + longest * m.itemChar + 6) / cellW))
    if (col + span > m.footerCols) { col = 0; row += 1 }
    const cell = { col, row, span }
    col += span
    return cell
  })
}

// Horizontal reach of a terminal's fan by slot (0 = straight out). Each step
// turns about 45° from the last, so wires that share a terminal part at once.
const FAN_DX = [0, 7, 1, 1]
const fanDx = slot => FAN_DX[Math.min(Math.abs(slot), FAN_DX.length - 1)]

const SIDES = ['left', 'right']

// Drawing rule (GUIDED-SPEC, Drawing): two wires never share a run or touch, except
// at a terminal both land on, at a drawn splice, or as a clean crossing. Wires that
// share a terminal fan out into slots; rows grow to fit the fans; lanes are ordered
// so a wire never runs along or ends on another.
export function computeLayout (model, metrics = METRICS) {
  const first = layoutPass(model, metrics, null)
  return layoutPass(model, metrics, assignSlots(model, first.pins))
}

function layoutPass (model, m, slots) {
  const boxes = new Map()
  const blocks = [...model.nodes.values()].filter(n => n.kind === 'block')
  const devices = [...model.nodes.values()].filter(n => n.kind === 'device')
  const hasOuter = side => devices.some(d => d.side === side && d.column === 'outer')
  const hasMid = Object.fromEntries(SIDES.map(side => [side, devices.some(d => d.side === side && d.column === 'mid')]))
  const slotOf = (wire, end) => slots?.wires.get(`${wire.id}|${end}`) ?? 0

  // Pin offsets inside each node: rows grow where fans need room.
  const offsets = new Map()
  const spans = new Map()
  for (const node of model.nodes.values()) {
    const span = { in: -1, out: -1 }
    for (const face of ['in', 'out']) {
      let y = 0
      let prev = null
      for (const terminal of node.terminals.filter(t => t.face === face)) {
        const key = pinKey(node.id, terminal.id)
        if (prev) {
          const below = slots?.range.get(prev)?.hi ?? 0
          const above = slots?.range.get(key)?.lo ?? 0
          y += Math.max(m.row, (below - above) * m.slot + m.slot)
        }
        offsets.set(key, y)
        span[face] = y
        prev = key
      }
    }
    spans.set(node.id, Math.max(span.in, span.out))
  }
  const bodyOf = node => (spans.get(node.id) < 0 ? 0 : spans.get(node.id) + m.row)
  // Items anchored to a device (an info sheet of that device) are rows below its terminals.
  const itemsOf = id => (model.boardItems ?? []).filter(item => item.at === id)

  // ── Vertical placement ─────────────────────────────────
  let boardBottom = m.boardTitle
  for (const side of SIDES) {
    let y = m.boardTitle
    for (const block of blocks.filter(b => b.side === side)) {
      const h = m.blockHead + bodyOf(block) + m.boxPad
      boxes.set(block.id, { y, h, w: m.blockW })
      y += h + m.gapY
    }
    boardBottom = Math.max(boardBottom, y - m.gapY + m.boardPad)
  }
  // Board-level items without an anchor block (system LEDs, buttons) sit in a footer grid.
  const footerItems = (model.boardItems ?? []).filter(item => !item.at)
  const footerTop = boardBottom
  const footerCells = placeFooter(footerItems, m)
  const footerRows = footerCells.length ? Math.max(...footerCells.map(cell => cell.row)) + 1 : 0
  if (footerRows) boardBottom += footerRows * m.itemRow + m.boardPad

  for (const side of SIDES) {
    for (const column of ['mid', 'outer']) {
      let prevBottom = -Infinity
      for (const device of devices.filter(d => d.side === side && d.column === column)) {
        const h = m.deviceHead + bodyOf(device) + itemsOf(device.id).length * m.itemRow + m.boxPad
        let y = Math.max(boxes.get(device.anchor).y, prevBottom + m.gapY)
        if (column === 'outer' && hasMid[side] && connectsToBoard(model, device.id)) {
          y = clearOfMidBoxes(y, h, devices, boxes, side, m.gapY)
        }
        boxes.set(device.id, { y, h, w: column === 'mid' ? m.midW : m.deviceW })
        prevBottom = y + h
      }
    }
  }

  // ── Pins (y now, x after the columns are known) ────────
  const pins = new Map()
  const spliceNodes = [...model.nodes.values()].filter(n => n.kind === 'splice')
  for (const node of model.nodes.values()) {
    if (node.kind === 'splice') continue
    const box = boxes.get(node.id)
    for (const terminal of node.terminals) {
      const key = pinKey(node.id, terminal.id)
      pins.set(key, {
        node: node.id,
        terminal: terminal.id,
        face: terminal.face,
        y: box.y + (node.kind === 'block' ? m.blockHead : m.deviceHead) + m.row / 2 + offsets.get(key),
        x: 0,
      })
    }
  }

  const leadPins = node => node.leads.map(end => pins.get(pinKey(end.node, end.terminal)))
  for (const node of spliceNodes) {
    const leads = leadPins(node)
    const terminal = node.terminals[0]
    pins.set(pinKey(node.id, terminal.id), { node: node.id, terminal: terminal.id, face: terminal.face, y: leads.reduce((sum, p) => sum + p.y, 0) / leads.length, x: 0 })
  }

  // ── Routing: one gap per wire, lanes inside each gap ───
  // Jumpers and open wires are not routed through a gap (see their paths below).
  const isLocal = wire => !wire.to || wire.type === 'jumper' || wire.type === 'lead'
  const routes = model.wires.filter(wire => !isLocal(wire)).map(wire => {
    const a = { ...endpoint(model, wire.from), end: 'from' }
    const b = { ...endpoint(model, wire.to), end: 'to' }
    const [inner, outer] = a.col <= b.col ? [a, b] : [b, a]
    const gap = gapFor(inner, hasMid[inner.side])
    const ends = [inner, outer].map(e => {
      const key = pinKey(e.node, e.terminal)
      const slot = slotOf(wire, e.end)
      return { key, slot, edge: edgeOf(gap, e), y: pins.get(key).y + slot * m.slot }
    })
    return { wire, inner, outer, gap, ends }
  })
  const lanes = assignLanes(routes, m)

  // Open wires end in a wirenut: the gap edge they sit on keeps its lanes clear of it.
  const margins = {}
  for (const side of SIDES) for (const k of [1, 2]) margins[`${side}:${k}`] = { near: m.gapMargin, far: m.gapMargin }
  // So does the edge a splice node's wirenut sits on.
  const keepClear = (end, width) => {
    const e = endpoint(model, end)
    const gap = gapFor(e, hasMid[e.side])
    const edge = edgeOf(gap, e)
    margins[gap][edge] = Math.max(margins[gap][edge], width + m.clear + m.lane)
  }
  for (const wire of model.wires.filter(w => !w.to)) {
    if (model.nodes.get(wire.from.node).kind === 'device') keepClear(wire.from, m.openStub + m.wirenut)
  }
  for (const node of spliceNodes) keepClear({ node: node.id, terminal: node.terminals[0].id }, m.spliceDx + m.wirenut)
  const gapWidth = {}
  for (const side of SIDES) {
    for (const k of [1, 2]) {
      const gap = `${side}:${k}`
      const count = lanes.counts.get(gap) ?? 0
      gapWidth[gap] = Math.max(m.minGap, margins[gap].near + margins[gap].far + Math.max(0, count - 1) * m.lane)
    }
  }

  // ── Horizontal placement, left to right ────────────────
  const columnX = {}
  const gapX = {}
  let x = 0
  columnX['left:2'] = x
  if (hasOuter('left')) x += m.deviceW
  if (hasMid.left) {
    gapX['left:2'] = x; x += gapWidth['left:2']
    columnX['left:1'] = x; x += m.midW
  }
  gapX['left:1'] = x
  if (hasMid.left || hasOuter('left')) x += gapWidth['left:1']
  const boardW = 2 * m.blockW + m.boardCenter
  const board = { x, y: 0, w: boardW, h: boardBottom }
  x += boardW
  gapX['right:1'] = x
  if (hasMid.right || hasOuter('right')) x += gapWidth['right:1']
  if (hasMid.right) {
    columnX['right:1'] = x; x += m.midW
    gapX['right:2'] = x; x += gapWidth['right:2']
  }
  columnX['right:2'] = x
  if (hasOuter('right')) x += m.deviceW
  const width = x

  const rects = new Map()
  for (const node of model.nodes.values()) {
    if (node.kind === 'splice') continue
    const box = boxes.get(node.id)
    let nx
    if (node.kind === 'block') nx = node.side === 'left' ? board.x : board.x + board.w - m.blockW
    else nx = columnX[`${node.side}:${node.column === 'mid' ? 1 : 2}`]
    rects.set(node.id, { x: nx, y: box.y, w: box.w, h: box.h })
  }

  for (const pin of pins.values()) {
    const node = model.nodes.get(pin.node)
    if (node.kind === 'splice') continue
    const rect = rects.get(pin.node)
    // Blocks face away from the board; device "in" faces the board, "out" faces away.
    if (node.kind === 'block') pin.x = node.side === 'left' ? rect.x : rect.x + rect.w
    else pin.x = (node.side === 'left') === (pin.face === 'in') ? rect.x + rect.w : rect.x
  }

  // A splice node's wirenut sits just outside the box its leads leave from.
  for (const node of spliceNodes) {
    const lead = leadPins(node)[0]
    const rect = rects.get(lead.node)
    const out = lead.x >= rect.x + rect.w - 0.5 ? 1 : -1
    const pin = pins.get(pinKey(node.id, node.terminals[0].id))
    pin.x = lead.x + out * m.spliceDx
    rects.set(node.id, { x: pin.x - m.wirenut, y: pin.y - m.wirenut, w: 2 * m.wirenut, h: 2 * m.wirenut })
  }

  // Anchored items stack in the board's center column, in the half next to their block;
  // items anchored to a device are rows inside its box, below its terminals.
  const itemRects = new Map()
  const stacked = new Map()
  const half = m.boardCenter / 2
  const cellW = boardW / m.footerCols
  const inDevice = new Map()
  for (const item of model.boardItems ?? []) {
    if (item.at && model.nodes.get(item.at).kind === 'device') {
      const rect = rects.get(item.at)
      const i = inDevice.get(item.at) ?? 0
      inDevice.set(item.at, i + 1)
      itemRects.set(item.key, { x: rect.x + 2, y: rect.y + m.deviceHead + bodyOf(model.nodes.get(item.at)) + i * m.itemRow, w: rect.w - 4, h: m.itemRow - 2 })
    } else if (item.at) {
      const block = rects.get(item.at)
      const i = stacked.get(item.at) ?? 0
      stacked.set(item.at, i + 1)
      const x = board.x + m.blockW + (item.side === 'left' ? 0 : half)
      itemRects.set(item.key, { x: x + 2, y: block.y + m.blockHead + i * m.itemRow, w: half - 4, h: m.itemRow - 2 })
    } else {
      const { col, row, span } = footerCells[footerItems.indexOf(item)]
      itemRects.set(item.key, {
        x: board.x + col * cellW + 2,
        y: footerTop + row * m.itemRow,
        w: span * cellW - 4,
        h: m.itemRow - 2,
      })
    }
  }
  const footer = footerRows
    ? { x: board.x, y: footerTop - 4, w: boardW, h: footerRows * m.itemRow + 8 }
    : null

  // A wire leaves its terminal straight (slot 0) or on a short diagonal to its slot row.
  const leave = (pin, slot, dir) => (slot ? [{ x: pin.x, y: pin.y }, { x: pin.x + dir * fanDx(slot), y: pin.y + slot * m.slot }] : [{ x: pin.x, y: pin.y }])

  const wirePaths = new Map()
  for (const route of routes) {
    const [e1, e2] = route.ends
    const p1 = pins.get(e1.key)
    const p2 = pins.get(e2.key)
    const lane = lanes.byWire.get(route.wire.id)
    const gx = gapX[route.gap]
    // Lanes are counted from the board side of the gap.
    const laneX = route.inner.side === 'left'
      ? gx + gapWidth[route.gap] - margins[route.gap].near - lane * m.lane
      : gx + margins[route.gap].near + lane * m.lane
    // A swapped pair runs diagonally across two lanes, crossing as an X.
    const farX = lanes.crossing.has(route.wire.id) ? laneX + (route.inner.side === 'left' ? -2 : 2) * m.lane : laneX
    wirePaths.set(route.wire.id, [
      ...leave(p1, e1.slot, Math.sign(laneX - p1.x)),
      { x: laneX, y: e1.y },
      { x: farX, y: e2.y },
      ...leave(p2, e2.slot, Math.sign(farX - p2.x)).reverse(),
    ])
  }

  // A jumper hugs its strip: out from both pins, joined just beside them. An open
  // wire is a short stub from its pin toward the board ending in a wirenut cap,
  // well clear of every lane, so it reads as capped, not landed.
  for (const wire of model.wires.filter(isLocal)) {
    const p1 = pins.get(pinKey(wire.from.node, wire.from.terminal))
    const node = model.nodes.get(wire.from.node)
    // A harness lead runs straight from its pin into the splice node's wirenut.
    if (wire.type === 'lead') {
      const p2 = pins.get(pinKey(wire.to.node, wire.to.terminal))
      wirePaths.set(wire.id, [{ x: p1.x, y: p1.y }, { x: p2.x, y: p2.y }])
      continue
    }
    const outward = (node.side === 'left') === (node.kind === 'block') ? -1 : 1
    const s1 = slotOf(wire, 'from')
    if (wire.to) {
      const p2 = pins.get(pinKey(wire.to.node, wire.to.terminal))
      const s2 = slotOf(wire, 'to')
      const jx = outward * Math.min(s1 ? fanDx(s1) : m.jumper, s2 ? fanDx(s2) : m.jumper)
      wirePaths.set(wire.id, [{ x: p1.x, y: p1.y }, { x: p1.x + jx, y: p1.y + s1 * m.slot }, { x: p1.x + jx, y: p2.y + s2 * m.slot }, { x: p2.x, y: p2.y }])
    } else {
      // Away from the box edge the pin is on (for a device's board face: toward the board).
      const rect = rects.get(node.id)
      const away = p1.x >= rect.x + rect.w - 0.5 ? 1 : -1
      const start = leave(p1, s1, away)
      const y = p1.y + s1 * m.slot
      wirePaths.set(wire.id, [...start, { x: p1.x + away * (m.openStub + m.wirenut), y }])
    }
  }

  // Terminals that are leads joined to the field wire with a wirenut.
  const splices = []
  for (const node of model.nodes.values()) {
    for (const terminal of node.terminals) {
      if (terminal.fact?.splice || node.kind === 'splice') splices.push(pins.get(pinKey(node.id, terminal.id)))
    }
  }

  let height = board.h
  for (const rect of rects.values()) height = Math.max(height, rect.y + rect.h)

  return { width, height, board, rects, pins, wirePaths, itemRects, footer, splices }
}

// Slots of the wires that share a terminal: those heading up fan above, those heading
// down below, jumpers outermost; one stays straight. Keys are `${wire.id}|from|to`.
function assignSlots (model, pins) {
  const at = new Map()
  for (const wire of model.wires.filter(w => w.type !== 'lead')) {
    const ends = [['from', wire.from], ['to', wire.to]].filter(([, end]) => end)
    for (const [i, [name, end]] of ends.entries()) {
      const key = pinKey(end.node, end.terminal)
      const other = ends[1 - i]?.[1]
      const dy = other ? pins.get(pinKey(other.node, other.terminal)).y - pins.get(key).y : 0
      const kind = !wire.to ? 'open' : wire.type === 'jumper' ? 'jumper' : 'routed'
      if (!at.has(key)) at.set(key, [])
      at.get(key).push({ id: `${wire.id}|${name}`, kind, dy })
    }
  }
  const wires = new Map()
  const range = new Map()
  for (const [key, list] of at) {
    if (list.length < 2) continue
    const rank = a => (a.kind === 'jumper' ? 1 : 0)
    const ups = list.filter(a => a.dy < -0.5).sort((a, b) => rank(b) - rank(a) || a.dy - b.dy)
    const flats = list.filter(a => Math.abs(a.dy) <= 0.5).sort((a, b) => (b.kind === 'open') - (a.kind === 'open'))
    const downs = list.filter(a => a.dy > 0.5).sort((a, b) => rank(a) - rank(b) || a.dy - b.dy)
    const ordered = [...ups, ...flats, ...downs]
    const base = ups.length < ordered.length ? ups.length : ups.length - 1
    ordered.forEach((a, i) => wires.set(a.id, i - base))
    range.set(key, { lo: -base, hi: ordered.length - 1 - base })
  }
  return { wires, range }
}

export function pinKey (nodeId, terminalId) {
  return `${nodeId}.${terminalId}`
}

function connectsToBoard (model, deviceId) {
  return model.wires.some(w => w.to && (
    (w.from.node === deviceId && model.nodes.get(w.to.node).kind === 'block') ||
    (w.to.node === deviceId && model.nodes.get(w.from.node).kind === 'block')
  ))
}

function clearOfMidBoxes (y, h, devices, boxes, side, gapY) {
  const mids = devices.filter(d => d.side === side && d.column === 'mid').map(d => boxes.get(d.id))
  let moved = true
  while (moved) {
    moved = false
    for (const box of mids) {
      if (y < box.y + box.h + 4 && y + h > box.y - 4) {
        y = box.y + box.h + gapY
        moved = true
      }
    }
  }
  return y
}

function endpoint (model, end) {
  const node = model.nodes.get(end.node)
  const terminal = node.terminals.find(t => t.id === end.terminal)
  const col = node.kind === 'block' ? 0 : node.column === 'mid' ? 1 : 2
  return { ...end, side: node.side, col, face: terminal.face }
}

// The lane runs in the gap next to the inner endpoint's face.
function gapFor (inner, sideHasMid) {
  if (inner.col === 0) return `${inner.side}:1`
  if (inner.col === 1) return inner.face === 'out' ? `${inner.side}:2` : `${inner.side}:1`
  return sideHasMid ? `${inner.side}:2` : `${inner.side}:1`
}

// Which edge of its gap an endpoint sits on: the board side ("near") or the far side.
function edgeOf (gap, end) {
  return gap.endsWith(':1') ? (end.col === 0 ? 'near' : 'far') : (end.col === 1 ? 'near' : 'far')
}

// Lanes per gap, counted from the board side. Wires whose vertical runs come within a
// slot of each other take different lanes. Order rules, so no wire runs along or ends
// on another: a wire leaving the near edge on a row turns before one arriving at the far
// edge on that row; of the wires that share a terminal, the outer slot turns first.
function assignLanes (routes, m) {
  const byGap = new Map()
  for (const route of routes) {
    const ys = route.ends.map(e => e.y)
    if (!byGap.has(route.gap)) byGap.set(route.gap, [])
    byGap.get(route.gap).push({ route, start: Math.min(...ys), end: Math.max(...ys) })
  }
  const byWire = new Map()
  const counts = new Map()
  const crossing = new Set()
  for (const [gap, spans] of byGap) {
    spans.sort((a, b) => a.start - b.start || a.end - b.end)
    const nearer = new Map(spans.map(span => [span, new Set()])) // span → spans that must be nearer the board
    for (const a of spans) {
      for (const b of spans) {
        if (a === b) continue
        for (const ea of a.route.ends) {
          for (const eb of b.route.ends) {
            if (ea.edge === 'near' && eb.edge === 'far' && Math.abs(ea.y - eb.y) < m.slot) nearer.get(b).add(a)
            if (ea.key === eb.key && ea.slot * eb.slot >= 0 && Math.abs(ea.slot) > Math.abs(eb.slot)) {
              nearer.get(ea.edge === 'near' ? b : a).add(ea.edge === 'near' ? a : b)
            }
          }
        }
      }
    }
    // Two wires that swap rows (each must turn before the other) cross as an X,
    // two lanes wide so the crossing is close to square.
    const partner = new Map()
    for (const a of spans) {
      for (const b of nearer.get(a)) {
        if (nearer.get(b).has(a) && !partner.has(a) && !partner.has(b)) {
          partner.set(a, b); partner.set(b, a)
          nearer.get(a).delete(b); nearer.get(b).delete(a)
        }
      }
    }
    // Topological order (ties: the earlier span first); a cycle falls back to span order.
    const order = []
    const left = new Set(spans)
    while (left.size) {
      const ready = spans.find(span => left.has(span) && [...nearer.get(span)].every(p => !left.has(p))) ?? spans.find(span => left.has(span))
      order.push(ready)
      left.delete(ready)
    }
    const pos = new Map()
    const used = [] // { start, end, lane }
    const free = (l, start, end) => !used.some(u => u.lane === l && !(u.end + m.slot <= start || end + m.slot <= u.start))
    for (const span of order) {
      if (pos.has(span)) continue
      const pair = partner.has(span) ? [span, partner.get(span)] : [span]
      const start = Math.min(...pair.map(s => s.start))
      const end = Math.max(...pair.map(s => s.end))
      let lane = Math.max(-1, ...pair.flatMap(s => [...nearer.get(s)]).filter(p => pos.has(p)).map(p => pos.get(p) + (partner.has(p) ? 2 : 0))) + 1
      while ([0, 1, 2].slice(0, pair.length > 1 ? 3 : 1).some(k => !free(lane + k, start, end))) lane++
      for (const s of pair) {
        pos.set(s, lane)
        byWire.set(s.route.wire.id, lane)
        if (pair.length > 1) crossing.add(s.route.wire.id)
      }
      used.push({ start, end, lane })
      if (pair.length > 1) used.push({ start, end, lane: lane + 1 }, { start, end, lane: lane + 2 })
    }
    counts.set(gap, Math.max(0, ...used.map(u => u.lane)) + 1)
  }
  return { byWire, counts, crossing }
}

export function boundsOf (layout, nodeIds, wireIds = [], extraRects = []) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const r of [...[...nodeIds].map(id => layout.rects.get(id)), ...extraRects]) {
    if (!r) continue
    x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y)
    x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h)
  }
  for (const id of wireIds) {
    for (const p of layout.wirePaths.get(id) ?? []) {
      x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y)
      x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y)
    }
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}
