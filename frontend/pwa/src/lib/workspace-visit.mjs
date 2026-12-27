/**
 * Local Workspace Visit Draft Model & Helpers
 *
 * Role: Owns the mutable IndexedDB visit draft (`createLocalVisitDraft`),
 * per-system service/item/equipment/checklist mutations, Weigh-In warnings,
 * and follow-up `_prev` baseline comparison (`prevBadgeState`).
 *
 * Guardrails: Preloads live house state (`_prev.weighIn`, `_prev.systems`,
 * `_prev.checklist`) only; `_prev.services` and `_prev.items` stay read-only
 * reference and must never be copied into billable `_service` or `_items`.
 */

export const LOCAL_VISIT_DRAFT_SCHEMA_VERSION = 1

const CANCEL_CONFIRMED_VISIT_KEY = 'workspace:cancelConfirmedVisitId'
const LEGACY_CANCEL_CONFIRMED_KEY = 'workspace:cancelConfirmed'

// A pending My Calls confirmation belongs to exactly one visit. Never allow a
// session flag from visit A to turn visit B into Cancel mode, and clear stale
// mismatched keys so abandoned cancel intents never linger in sessionStorage.
export function consumeConfirmedCancelForVisit (storage, visitId) {
  if (storage.getItem(LEGACY_CANCEL_CONFIRMED_KEY) === 'true') {
    storage.removeItem(LEGACY_CANCEL_CONFIRMED_KEY)
  }
  const confirmedId = storage.getItem(CANCEL_CONFIRMED_VISIT_KEY)
  if (!confirmedId) return false
  storage.removeItem(CANCEL_CONFIRMED_VISIT_KEY)
  return confirmedId === visitId
}

// ── Service (per system) ────────────────────────────────────
// docs/fieldops/workspace/SERVICE-TSTAT-SPEC.md. `_service` holds a default
// selection that applies to every system, per-system overrides keyed by system
// number, call-wide Drive Run, and the rows (with prices) last confirmed by the
// server. A system's selection is { ac, heat, prestart, finish, temporarily }.

const SYSTEM_SERVICE_KEYS = ['ac', 'heat', 'prestart', 'finish', 'temporarily']

export function emptySystemService () {
  return { ac: false, heat: false, prestart: false, finish: false, temporarily: false }
}

function emptyServiceState () {
  return { default: emptySystemService(), overrides: {}, driveRun: false, cancel: false, rows: [] }
}

export function systemNumbersOf (visit) {
  const numbers = (visit?.systems ?? [])
    .map(system => Number(system?.systemNumber ?? system?.system_number))
    .filter(Number.isInteger)
  return numbers.length ? [...new Set(numbers)].sort((a, b) => a - b) : [1]
}

function systemServiceFromRow (row) {
  const name = row?.serviceName
  return {
    ac: name === 'AC' || name === 'AC & Heat',
    heat: name === 'Heat' || name === 'AC & Heat',
    prestart: name === 'Prestart',
    finish: name === 'Finish' || row?.isFinish === true,
    temporarily: row?.isTemporarily === true,
  }
}

function sameSystemService (a, b) {
  return SYSTEM_SERVICE_KEYS.every(key => Boolean(a?.[key]) === Boolean(b?.[key]))
}

// Builds the state from server rows (GET /visits/:id or PATCH /services). A
// system without a row stays empty instead of inheriting the default.
export function serviceStateFromRows (rows = [], systemNumbers = []) {
  const state = emptyServiceState()
  if (rows.some(row => row.serviceName === 'Cancel')) { state.cancel = true; return state }
  state.rows = rows.map(row => ({ ...row, systemNumber: row.systemNumber ?? null }))
  if (rows.some(row => row.serviceName === 'Drive Run')) { state.driveRun = true; return state }
  const perSystem = state.rows.filter(row => row.systemNumber != null)
    .sort((a, b) => a.systemNumber - b.systemNumber)
  if (!perSystem.length) {
    if (rows[0]) state.default = systemServiceFromRow(rows[0])
    return state
  }
  state.default = systemServiceFromRow(perSystem[0])
  for (const row of perSystem.slice(1)) {
    const selection = systemServiceFromRow(row)
    if (!sameSystemService(selection, state.default)) state.overrides[row.systemNumber] = selection
  }
  for (const number of systemNumbers) {
    if (!perSystem.some(row => row.systemNumber === number)) state.overrides[number] = emptySystemService()
  }
  return state
}

// Accepts the current shape or the single-service shape stored by earlier drafts.
export function normalizeServiceState (service) {
  if (service?.default) {
    return { ...emptyServiceState(), ...service, overrides: { ...(service.overrides ?? {}) }, rows: service.rows ?? [] }
  }
  const state = emptyServiceState()
  if (!service) return state
  state.cancel = service.cancel === true
  state.driveRun = service.driveRun === true
  if (!state.driveRun) {
    for (const key of SYSTEM_SERVICE_KEYS) state.default[key] = service[key] === true
  }
  return state
}

export function effectiveSystemService (service, systemNumber) {
  return service.overrides?.[systemNumber] ?? service.default
}

export function isCustomSystemService (service, systemNumber) {
  return Boolean(service.overrides?.[systemNumber])
}

export function systemServiceName (selection) {
  if (selection.ac && selection.heat) return 'AC & Heat'
  if (selection.ac) return 'AC'
  if (selection.heat) return 'Heat'
  if (selection.prestart) return 'Prestart'
  if (selection.finish) return 'Finish'
  return null
}

// AC and Heat combine; Prestart is exclusive; Temporarily needs AC or Heat;
// Finish combines with AC/Heat or stands alone.
function toggleSystemServiceKey (selection, key) {
  if (key === 'temporarily' && !selection.ac && !selection.heat) return selection
  const on = !selection[key]
  if (key === 'prestart') return Object.assign(selection, emptySystemService(), { prestart: on })
  selection[key] = on
  if (on) selection.prestart = false
  if (!selection.ac && !selection.heat) selection.temporarily = false
  return selection
}

// systemNumber null edits the default; a number edits (or creates) that
// system's override. Any service tap turns Drive Run off.
export function tapService (service, systemNumber, key) {
  service.driveRun = false
  if (systemNumber == null) {
    toggleSystemServiceKey(service.default, key)
  } else {
    const selection = { ...effectiveSystemService(service, systemNumber) }
    service.overrides[systemNumber] = toggleSystemServiceKey(selection, key)
  }
  return service
}

export function resetSystemService (service, systemNumber) {
  delete service.overrides[systemNumber]
  return service
}

export function setDriveRun (service, on) {
  if (on) {
    service.default = emptySystemService()
    service.overrides = {}
  }
  service.driveRun = on
  return service
}

export function hasServiceSelection (service, systemNumbers = [1]) {
  const state = normalizeServiceState(service)
  if (state.cancel || state.driveRun) return true
  return systemNumbers.some(number => systemServiceName(effectiveSystemService(state, number)))
}

export function missingServiceSystems (service, systemNumbers) {
  const state = normalizeServiceState(service)
  if (state.cancel || state.driveRun) return []
  return systemNumbers.filter(number => !systemServiceName(effectiveSystemService(state, number)))
}

// Rows for PATCH /services and the completion snapshot (prices added there).
export function serviceRowsFromState (service, systemNumbers) {
  const state = normalizeServiceState(service)
  if (state.driveRun) return [{ systemNumber: null, serviceName: 'Drive Run', isFinish: false, isTemporarily: false }]
  return systemNumbers.flatMap((number) => {
    const selection = effectiveSystemService(state, number)
    const serviceName = systemServiceName(selection)
    if (!serviceName) return []
    return [{
      systemNumber: number,
      serviceName,
      isFinish: selection.finish === true && serviceName !== 'Prestart',
      isTemporarily: selection.temporarily === true && (selection.ac || selection.heat),
    }]
  })
}

function markSelectionChanged (draft) {
  draft.dirty = true
  draft.localUpdatedAt = new Date().toISOString()
  draft.pricingStatus = 'pending'
  return draft
}

function localItemId () {
  if (globalThis.crypto?.randomUUID) return `local-${globalThis.crypto.randomUUID()}`
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function localItemFromCatalog (item, { quantity = 1, price, description = null } = {}) {
  return {
    id: localItemId(),
    item_name: item.item_name ?? item.itemName,
    category: item.category,
    description: description ?? null,
    quantity,
    price: price ?? item.default_price ?? 0,
    tech_supplied: item.tech_supplied ?? item.techSupplied ?? false,
  }
}

const REPEATABLE_ITEM_NAMES = new Set(['Other', 'Other Fix'])

// A new line starts at quantity 1, or at the call's system count for items
// that multiply by systems (W2); the technician can change it freely.
export function initialItemQuantity (item, systemCount = 1) {
  return (item.multiplies_by_system_count ?? item.multipliesBySystemCount) ? Math.max(1, systemCount) : 1
}

export function addLocalVisitDraftItem (draft, item, {
  quantity,
  price,
  description = null,
  catalogItems = [],
  itemRelations = [],
  systemCount = 1,
} = {}) {
  const itemName = item.item_name ?? item.itemName
  const existing = draft._items ?? []
  const companions = itemRelations
    .filter(relation => relation.item_name === itemName && relation.relation_type === 'companion')
    .map(relation => relation.related_item_name)
  const excludedGroups = new Set(itemRelations
    .filter(relation => relation.item_name === itemName && relation.relation_type === 'exclusion_group')
    .map(relation => relation.exclusion_group_id)
    .filter(Boolean))
  const excludedNames = new Set(itemRelations
    .filter(relation => relation.relation_type === 'exclusion_group' && excludedGroups.has(relation.exclusion_group_id))
    .map(relation => relation.item_name))
  const excludedCompanions = new Set(itemRelations
    .filter(relation => excludedNames.has(relation.item_name) && relation.relation_type === 'companion')
    .map(relation => relation.related_item_name))
  const removedNames = new Set([...excludedNames, ...excludedCompanions])
  for (const companion of companions) removedNames.delete(companion)

  let retained = existing.filter(entry => !removedNames.has(entry.item_name))
  // One line per item, except "Other" / "Other Fix": each is a new line (W2).
  const selected = REPEATABLE_ITEM_NAMES.has(itemName) ? null : existing.find(entry => entry.item_name === itemName)
  if (selected) retained = retained.filter(entry => entry.item_name !== itemName)
  const newItems = [localItemFromCatalog(item, { quantity: quantity ?? initialItemQuantity(item, systemCount), price, description })]
  for (const companionName of companions) {
    if (retained.some(entry => entry.item_name === companionName)) continue
    const companionItem = catalogItems.find(entry => entry.item_name === companionName)
    if (companionItem) newItems.push(localItemFromCatalog(companionItem, { quantity: initialItemQuantity(companionItem, systemCount) }))
  }
  draft._items = [...retained, ...newItems]
  markSelectionChanged(draft)
  return { addedItems: newItems.map(entry => entry.item_name), removedItems: [...removedNames] }
}

export function removeLocalVisitDraftItem (draft, itemId, itemRelations = []) {
  const selected = (draft._items ?? []).find(item => item.id === itemId)
  if (!selected) return { removedItems: [] }
  const removedNames = new Set([
    selected.item_name,
    ...itemRelations
      .filter(relation => relation.item_name === selected.item_name && relation.relation_type === 'companion')
      .map(relation => relation.related_item_name),
  ])
  const removedItems = [...removedNames]
  // "Other" / "Other Fix" lines are separate lines (W2): remove this one only.
  if (REPEATABLE_ITEM_NAMES.has(selected.item_name)) removedNames.delete(selected.item_name)
  draft._items = (draft._items ?? []).filter(item => item.id !== selected.id && !removedNames.has(item.item_name))
  markSelectionChanged(draft)
  return { removedItems }
}

export function setLocalVisitDraftItemQuantity (draft, itemId, quantity) {
  const selected = (draft._items ?? []).find(item => item.id === itemId)
  const resolvedQuantity = Math.max(1, Math.floor(Number(quantity) || 1))
  if (!selected || selected.quantity === resolvedQuantity) return false
  selected.quantity = resolvedQuantity
  markSelectionChanged(draft)
  return true
}

// An "Other" always has a name (shared/CATALOG.md, "Other"); a line created
// before 2026-12-10 may have none and is named in the field (ACC-SPEC).
export function isNamelessOther (item) {
  return item?.item_name === 'Other' && !item.description
}

const NAMED_ITEMS = new Set(['Other', 'Other Fix'])

// The name + $ form: "Other" / "Other Fix" need a name and take a blank price
// as $0; any other custom-price item needs its price. Null when not valid.
export function readCustomPriceForm ({ itemName, name, price }) {
  const named = NAMED_ITEMS.has(itemName)
  const description = named ? (name ?? '').trim() : undefined
  const text = (price ?? '').trim()
  const value = text === '' && named ? 0 : parseFloat(text)
  if (Number.isNaN(value) || value < 0 || (named && !description)) return null
  return { price: value, description }
}

// Replaces one line's price and description in place: the same line, same
// quantity. Other lines with the same name are untouched.
export function setLocalVisitDraftItemPrice (draft, itemId, { price, description = null }) {
  const selected = (draft._items ?? []).find(item => item.id === itemId)
  if (!selected) return false
  selected.price = price
  selected.description = description
  markSelectionChanged(draft)
  return true
}

// Cancel is a local draft mode until Generate Report is delivered. It clears
// work that cannot accompany a cancelled visit, while retaining the separate
// Notes and Checklist justification records.
export function enterLocalVisitDraftCancelMode (draft, now = new Date().toISOString()) {
  draft._service = { ...emptyServiceState(), cancel: true }
  draft._items = []
  draft._weighInData = []
  draft._weighInPhotos = {}
  draft._weighinDone = false
  draft.totalPrice = 0
  draft._cancelMode = { confirmed: true, confirmedAt: now }
  delete draft._cancelOriginated
  draft._activeStep = 'notes'
  return markLocalVisitDraftDirty(draft, now)
}

// This is the sole canonical Cancel marker. Empty work, a $0 total, and an
// empty Service selection are all valid non-Cancel draft states.
export function isConfirmedLocalVisitDraftCancelMode (draft) {
  return draft?._cancelMode?.confirmed === true
}

// My Calls derives this local-only state from durable drafts. It is deliberately
// keyed by visit ID so a pending Cancel for one visit cannot affect another.
export function confirmedLocalCancelVisitIds (drafts = []) {
  return new Set(
    drafts
      .filter(isConfirmedLocalVisitDraftCancelMode)
      .map(draft => draft.id)
  )
}

// Drafts created during the brief pre-marker implementation may have both the
// old origin flag and a local Cancel service. That pair is the only legacy
// state that can be migrated without treating an empty ordinary draft as
// Cancel. A lone _cancelOriginated flag is intentionally ignored.
export function migrateLegacyConfirmedCancelMode (draft) {
  if (isConfirmedLocalVisitDraftCancelMode(draft)) return false
  if (draft?._cancelOriginated === true && draft?._service?.cancel === true) {
    draft._cancelMode = { confirmed: true, confirmedAt: draft.localUpdatedAt ?? null, legacy: true }
    delete draft._cancelOriginated
    return true
  }
  return false
}

// Before the explicit confirmation marker, entering from My Calls wrote this
// origin flag before any confirmation. Discard that unconfirmed legacy signal
// so it cannot force a normal draft into Notes or Cancel mode on reopen.
export function discardLegacyUnconfirmedCancelOrigin (draft) {
  if (!isConfirmedLocalVisitDraftCancelMode(draft) &&
      draft?._cancelOriginated === true &&
      draft?._service?.cancel !== true) {
    delete draft._cancelOriginated
    draft._activeStep = 'service'
    return true
  }
  return false
}

function itemsFromDetail (items = []) {
  return items.map((item) => ({
    id: item.id,
    item_name: item.itemName,
    category: item.category,
    description: item.description ?? null,
    quantity: item.quantity ?? 1,
    price: item.category === 'thermostat' ? (item.price ?? null) : (item.price ?? 0),
    tech_supplied: item.techSupplied ?? false,
  }))
}

function evidenceFromDetail (photos = []) {
  const weighInPhotos = {}
  photos.forEach((photo) => {
    if ((photo.tag === 'SCALE' || photo.tag === 'FAN') && photo.systemNumber != null) {
      weighInPhotos[`${photo.systemNumber}-${photo.tag}`] = true
    }
  })
  return { refs: photos, weighInPhotos }
}

export function isLocalVisitDraft (record) {
  return record?.draftSchemaVersion === LOCAL_VISIT_DRAFT_SCHEMA_VERSION &&
    record.lifecycle === 'draft' &&
    typeof record.id === 'string' &&
    Array.isArray(record._items) &&
    record._items.every(item => typeof item?.id === 'string' && item.id.length > 0)
}

// Converts one server detail response into the single mutable Workspace model.
// Field names intentionally match existing Workspace consumers; no parallel view
// model is maintained alongside this draft.
// Call data comes from the office. Correct report (after a rejection) takes
// it from the server so a Report rejected for changed call details can be
// resent; the technician's work in the draft is kept.
// ── W1b: systems the technician adds or corrects ─────────────
// Local-first: the draft holds the call's systems as the technician leaves
// them; the Report carries them and the server logs each change for Dispatch.

export function addTechSystem (draft, { outdoorModel, refrigerant = null }) {
  const systemNumber = Math.max(0, ...(draft.systems ?? []).map(system => Number(system.systemNumber))) + 1
  draft.systems = [...(draft.systems ?? []), {
    systemNumber, indoorModel: null, outdoorModel, coilModel: null, refrigerant, addedByTechnician: true,
  }]
  draft.hasMultipleSystems = draft.systems.length > 1
  return systemNumber
}

export function setSystemEquipment (draft, systemNumber, { outdoorModel, refrigerant = null }) {
  draft.systems = (draft.systems ?? []).map(system => (Number(system.systemNumber) === systemNumber
    ? { ...system, outdoorModel, refrigerant }
    : system))
}

// Only a system the technician added, and only the last one (numbers stay
// contiguous for services, Weigh-In and photo names).
export function canRemoveSystem (draft, systemNumber) {
  const systems = draft.systems ?? []
  const last = systems[systems.length - 1]
  return Boolean(last && last.addedByTechnician === true && Number(last.systemNumber) === systemNumber)
}

// Drops the system with its service, Weigh-In and photo references. Returns
// the removed photo references (their local copies are discarded by the caller).
export function removeTechSystem (draft, systemNumber) {
  if (!canRemoveSystem(draft, systemNumber)) return null
  draft.systems = draft.systems.filter(system => Number(system.systemNumber) !== systemNumber)
  draft.hasMultipleSystems = draft.systems.length > 1
  if (draft._service?.overrides) delete draft._service.overrides[systemNumber]
  draft._weighInData = (draft._weighInData ?? []).filter(row => Number(row.systemNumber) !== systemNumber)
  const removed = (draft.evidenceRefs ?? []).filter(ref => ref.systemNumber === systemNumber)
  draft.evidenceRefs = (draft.evidenceRefs ?? []).filter(ref => ref.systemNumber !== systemNumber)
  draft._photoCount = draft.evidenceRefs.length
  for (const key of Object.keys(draft._weighInPhotos ?? {})) {
    if (key.startsWith(`${systemNumber}-`)) delete draft._weighInPhotos[key]
  }
  return removed
}

// ── Weigh-In warnings (never block the Report) ───────────────
// Weigh-In is expected for a system when the call bills Weight-In-Data or the
// system has any Weigh-In entry (a reading or a SCALE/FAN photo). Missing
// readings or photos, and SCALE/FAN photos without a location, become
// warnings the Report carries; the technician decides whether to send.
const WEIGH_IN_ESSENTIALS = [
  ['linesetLength', 'Lineset ft'],
  ['adjustedOz', 'Adjusted oz'],
  ['liquidLineTemp', 'Liquid temp'],
  ['condenserSatTemp', 'Condenser sat'],
]
const WEIGH_IN_ENTRY_FIELDS = [...WEIGH_IN_ESSENTIALS.map(([field]) => field), 'fanSpeedCfm', 'suctionLineTemp']
const WEIGH_IN_COMPARE_FIELDS = [
  ...WEIGH_IN_ENTRY_FIELDS,
  'factoryChargeOz', 'oemSubcoolingGoal', 'manufacturer',
  'factoryLengthFt', 'liquidOd', 'suctionOd', 'ozPerFt', 'refrigerant',
]
const filled = value => value != null && value !== ''

function sameValue (a, b) {
  const emptyA = a == null || a === ''
  const emptyB = b == null || b === ''
  if (emptyA && emptyB) return true
  if (emptyA || emptyB) return false
  const numA = Number(a)
  const numB = Number(b)
  if (Number.isFinite(numA) && Number.isFinite(numB)) return numA === numB
  return String(a).trim() === String(b).trim()
}

export function prevBadgeState (prevVal, curVal) {
  if (prevVal == null || prevVal === '') return null
  return sameValue(prevVal, curVal) ? 'prev' : 'edited'
}

function weighInUnchangedFromPrev (prevRow, curRow) {
  if (!prevRow) return false
  return WEIGH_IN_COMPARE_FIELDS.every(field => sameValue(prevRow[field], curRow[field]))
}

function hasChecklistAnswer (checklist) {
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) return false
  return Object.values(checklist).some(val => val === 'yes' || val === 'no')
}

function checklistMapFromDetail (checklistAnswers, fallbackChecklist) {
  const map = {}
  if (Array.isArray(checklistAnswers) && checklistAnswers.length > 0) {
    for (const entry of checklistAnswers) {
      if (!entry?.item) continue
      const ans = typeof entry.answer === 'string' ? entry.answer.trim().toLowerCase() : null
      if (ans === 'yes' || ans === 'no') map[entry.item] = ans
    }
    return map
  }
  if (fallbackChecklist && typeof fallbackChecklist === 'object' && !Array.isArray(fallbackChecklist)) {
    for (const [key, val] of Object.entries(fallbackChecklist)) {
      const ans = typeof val === 'string' ? val.trim().toLowerCase() : null
      if (ans === 'yes' || ans === 'no') map[key] = ans
    }
  }
  return map
}

// When an existing cached draft predates `_prev` (created before follow-up
// preloading existed), backfill `_prev` and inherit prior checklist answers if
// the draft has no saved checklist answers yet so items show `Prev`, not a
// false-positive `Edited`.
export function applyFollowUpBaseline (draft, detailDraft) {
  if (!draft || !detailDraft?._prev) return draft
  if (draft._prev === undefined) {
    draft._prev = detailDraft._prev
    if (!hasChecklistAnswer(draft._checklist) && hasChecklistAnswer(detailDraft._checklist)) {
      draft._checklist = { ...detailDraft._checklist }
    }
    return draft
  }
  if (draft._prev && draft._prev.photos === undefined) {
    draft._prev.photos = detailDraft._prev.photos ?? []
  }
  return draft
}

// The Weigh-In switcher's dot: Lineset ft, Adjusted oz, Liquid temp and
// Condenser sat are filled for the system (W3).
export function weighInEssentialsFilled (draft, systemNumber) {
  const row = (draft?._weighInData ?? []).find(data => Number(data.systemNumber) === systemNumber) ?? {}
  return WEIGH_IN_ESSENTIALS.every(([field]) => filled(row[field]))
}

export function weighInWarnings (draft) {
  if (draft?._cancelMode?.confirmed || draft?._service?.cancel || draft?._service?.driveRun) return []
  const billed = (draft._items ?? []).some(item => (item.item_name ?? item.itemName) === 'Weight-In-Data')
  const warnings = []
  for (const systemNumber of systemNumbersOf(draft)) {
    const row = (draft._weighInData ?? []).find(data => Number(data.systemNumber ?? data.system_number) === systemNumber) ?? {}
    const prevRow = (draft._prev?.weighIn ?? []).find(data => Number(data.systemNumber ?? data.system_number) === systemNumber) ?? null
    const photos = (draft.evidenceRefs ?? []).filter(ref => ref.systemNumber === systemNumber && (ref.tag === 'SCALE' || ref.tag === 'FAN'))
    if (!billed && photos.length === 0 && weighInUnchangedFromPrev(prevRow, row)) continue
    const hasEntry = WEIGH_IN_ENTRY_FIELDS.some(field => filled(row[field])) || photos.length > 0
    if (!billed && !hasEntry) continue
    const missing = WEIGH_IN_ESSENTIALS.filter(([field]) => !filled(row[field])).map(([, label]) => label)
    for (const tag of ['SCALE', 'FAN']) {
      const tagged = photos.filter(ref => ref.tag === tag)
      if (!tagged.length) missing.push(`${tag} photo`)
      else if (tagged.every(ref => ref.noLocation === true)) missing.push(`${tag} photo without location`)
    }
    if (missing.length) warnings.push(`System ${systemNumber}: ${missing.join(', ')}`)
  }
  return warnings
}

export const REFRESH_CALL_DATA_KEY = 'workspace:refreshCallData'
export const CALL_DATA_FIELDS = ['address', 'orderNumber', 'scheduledDate', 'scheduledTime', 'workType', 'propertyId']

export function refreshCallData (draft, detail) {
  const refreshed = { ...draft }
  for (const field of CALL_DATA_FIELDS) {
    if (detail?.[field] !== undefined) refreshed[field] = detail[field]
  }
  return refreshed
}

export function createLocalVisitDraft (detail, { catalogVersion = null, now = new Date().toISOString() } = {}) {
  const evidence = evidenceFromDetail(detail.photos ?? [])
  const prior = detail.previousVisit ?? null
  const prevSystems = (prior?.systems ?? []).map(s => ({ ...s }))
  const prevChecklist = checklistMapFromDetail(prior?.checklistAnswers)
  const ownChecklist = checklistMapFromDetail(detail.checklistAnswers, detail.checklist)
  const checklist = Object.keys(ownChecklist).length > 0 ? ownChecklist : { ...prevChecklist }
  const systems = (detail.systems ?? []).map((sys) => {
    const match = prevSystems.find(p => Number(p.systemNumber) === Number(sys.systemNumber))
    if (!match) return { ...sys }
    return {
      ...sys,
      indoorModel: sys.indoorModel || match.indoorModel || null,
      outdoorModel: sys.outdoorModel || match.outdoorModel || null,
      coilModel: sys.coilModel || match.coilModel || null,
      refrigerant: sys.refrigerant || match.refrigerant || null,
    }
  })
  const weighInRows = (detail.weighInData ?? []).map(row => ({ ...row }))
  const prev = prior ? {
    visitId: prior.id ?? null,
    status: prior.status ?? null,
    completedAt: prior.completedAt ?? null,
    weighIn: weighInRows.map(row => ({ ...row })),
    systems: prevSystems,
    checklist: prevChecklist,
    services: (prior.services ?? []).map(s => ({ ...s })),
    items: (prior.items ?? []).map(i => ({ ...i })),
    photos: (prior.photos ?? []).map(p => ({ ...p })),
  } : null

  return {
    id: detail.id,
    propertyId: detail.propertyId ?? null,
    draftSchemaVersion: LOCAL_VISIT_DRAFT_SCHEMA_VERSION,
    lifecycle: 'draft',
    localUpdatedAt: now,
    downloadedAt: now,
    serverUpdatedAt: detail.updatedAt ?? null,
    serverStatus: detail.status ?? null,
    catalogVersion,
    dirty: false,

    address: detail.address ?? {},
    orderNumber: detail.orderNumber ?? null,
    scheduledDate: detail.scheduledDate ?? null,
    scheduledTime: detail.scheduledTime ?? null,
    workType: detail.workType ?? null,
    companyNotes: detail.companyNotes ?? null,
    contacts: {
      name: detail.contactName ?? null,
      phone: detail.contactPhone ?? null,
      channel: detail.contactChannel ?? null,
    },
    status: detail.status ?? null,
    technicianId: detail.technicianId ?? null,
    hasMultipleSystems: detail.hasMultipleSystems ?? false,
    isDeferred: detail.isDeferred ?? false,
    systems,
    location: detail.location ?? null,

    _service: serviceStateFromRows(detail.services ?? [], systemNumbersOf({ systems })),
    _items: itemsFromDetail(detail.items),
    _weighInData: weighInRows,
    notes: detail.notes ?? '',
    _checklist: checklist,
    _prev: prev,
    _history: Array.isArray(detail.visitHistory)
      ? detail.visitHistory.map(entry => ({
          id: entry.id,
          status: entry.status ?? null,
          completedAt: entry.completedAt ?? null,
          services: (entry.services ?? []).map(s => ({ ...s })),
          items: (entry.items ?? []).map(i => ({ ...i })),
          notes: entry.notes ?? null,
        }))
      : [],
    evidenceRefs: evidence.refs,
    _checklistPhotoCounts: detail.checklistPhotoCounts ?? {},
    _weighInPhotos: evidence.weighInPhotos,
    _photoCount: evidence.refs.length,
    _cancelMode: null,
    _completedSteps: [],
    _activeStep: 'service',
    _weighinDone: false,
    totalPrice: detail.totalPrice ?? 0,
    pricingStatus: 'current',
  }
}

export function seedLocalVisitDraft (existingDraft, detail, options) {
  if (isLocalVisitDraft(existingDraft) && existingDraft.dirty) return existingDraft
  return createLocalVisitDraft(detail, options)
}

export function markLocalVisitDraftDirty (draft, now = new Date().toISOString()) {
  draft.dirty = true
  draft.localUpdatedAt = now
  return draft
}

export function updateLocalVisitDraftNotes (draft, notes, now) {
  draft.notes = notes
  return markLocalVisitDraftDirty(draft, now)
}

export function toggleLocalVisitDraftChecklist (draft, key, value, now) {
  draft._checklist = draft._checklist ?? {}
  draft._checklist[key] = draft._checklist[key] === value ? null : value
  return markLocalVisitDraftDirty(draft, now)
}
