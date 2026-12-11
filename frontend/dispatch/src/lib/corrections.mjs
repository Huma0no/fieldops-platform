// Opens the Correction for a report: reuses the visit's open correction when
// there is one (the server allows only one open correction per visit),
// otherwise creates it. Returns the correction detail.
export async function openCorrectionFor (api, visitId) {
  const existing = await api.get(`/dispatch/corrections?visitId=${encodeURIComponent(visitId)}&status=open`)
  const correction = existing?.[0] ?? await api.post('/dispatch/corrections', { visitId })
  const id = correction.correctionId ?? correction.id
  return api.get(`/dispatch/corrections/${id}`)
}

// "Add item" (shared/CORRECTIONS.md): builds the new line for a catalog
// accessory or fix, or null when it cannot be added yet. "Other" and
// "Other Fix" need a name; a custom-price item takes the typed price
// (blank = catalog default, else $0).
export function correctionItemToAdd (entry, { name = '', price = '' } = {}) {
  if (!entry) return null
  const other = entry.item_name === 'Other' || entry.item_name === 'Other Fix'
  const description = String(name).trim()
  if (other && !description) return null
  let value = entry.default_price ?? 0
  if (entry.custom_price && String(price).trim() !== '') {
    value = Number(price)
    if (!Number.isFinite(value) || value < 0) return null
  }
  return { itemName: entry.item_name, category: entry.category, quantity: 1, price: value, description: other ? description : '' }
}
