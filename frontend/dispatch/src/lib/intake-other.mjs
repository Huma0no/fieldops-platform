// "Other" at intake (shared/CATALOG.md, "Other"): never sent plain; it carries
// the name (required) and price (blank = $0) typed under Accessories.
const names = csv => (csv ?? '').split(',').map(s => s.trim()).filter(Boolean)

export function hasOther (csv) {
  return names(csv).includes('Other')
}

export function otherNameError (csv, name) {
  return hasOther(csv) && !(name ?? '').trim() ? 'Other needs a name' : null
}

export function intakeAccessories (csv, { name = '', price = '' } = {}) {
  return names(csv).map(itemName => (itemName === 'Other'
    ? { itemName, description: (name ?? '').trim(), price: price === '' || price == null ? 0 : Number(price) }
    : itemName))
}
