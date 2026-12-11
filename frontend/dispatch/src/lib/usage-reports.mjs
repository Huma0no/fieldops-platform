// Dispatch usage reports (docs/dispatch/REPORTS-SPEC.md): labels, summary and
// refrigerant totals over the checked rows.

const round1 = n => Math.round(n * 10) / 10
const num = n => String(round1(n))

// 23 -> "1 lb 7 oz"; 10.5 -> "10.5 oz"; null -> "—".
export function lbOz (oz) {
  if (oz == null || oz === '' || !Number.isFinite(Number(oz))) return '—'
  const total = round1(Math.abs(Number(oz)))
  const lb = Math.floor(total / 16)
  const rest = round1(total - lb * 16)
  const text = lb ? `${lb} lb ${num(rest)} oz` : `${num(rest)} oz`
  return Number(oz) < 0 && total > 0 ? `−${text}` : text
}

// The name a line is listed and summed under: an "Other" by its own name.
export function itemLabel (item) {
  return item.itemName === 'Other' && item.description ? `Other: ${item.description}` : item.itemName
}

// "T-6 ×2, Float Switch ×1"
export function restockLabel (items) {
  return items.map(item => `${itemLabel(item)} ×${item.quantity}`).join(', ')
}

// Total quantity per item over the given visit rows: thermostats first, then
// accessories, by name.
export function itemSummary (rows) {
  const totals = new Map()
  for (const row of rows) {
    for (const item of row.items) {
      const label = itemLabel(item)
      const entry = totals.get(label) ?? { label, category: item.category, quantity: 0 }
      entry.quantity += item.quantity
      totals.set(label, entry)
    }
  }
  const rank = category => category === 'thermostat' ? 0 : 1
  return [...totals.values()].sort((a, b) => rank(a.category) - rank(b.category) || a.label.localeCompare(b.label))
}

export const UNKNOWN_REFRIGERANT = 'Unknown'

export function refrigerantTypeOf (row) {
  return row.refrigerant ?? UNKNOWN_REFRIGERANT
}

// The types found, Unknown last.
export function refrigerantTypes (rows) {
  const types = [...new Set(rows.map(refrigerantTypeOf))]
  return types.sort((a, b) => (a === UNKNOWN_REFRIGERANT) - (b === UNKNOWN_REFRIGERANT) || a.localeCompare(b))
}

// Sum of Adjusted oz (missing = 0), as "2 lb 3 oz · 35 oz".
export function refrigerantTotal (rows) {
  const oz = round1(rows.reduce((sum, row) => sum + (Number.isFinite(Number(row.adjustedOz)) && row.adjustedOz != null ? Number(row.adjustedOz) : 0), 0))
  return { oz, label: `${lbOz(oz)} · ${num(oz)} oz` }
}
