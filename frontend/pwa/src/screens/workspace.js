/**
 * FieldOps Workspace Screen
 *
 * Role: Core field execution screen for Service, Thermostat, Accessories,
 * Fixes, Weigh-In, Startup Checklist, Notes, and Report review/submission.
 * Exported as default(appEl) per app.js routing contract; reads visitId from
 * sessionStorage key 'workspace:visitId'.
 *
 * Guardrails: Preserves `visit._prev` across draft refreshes; preloads live
 * house state (Weigh-In, Equipment, Checklist) with `Prev` / amber `Edited`
 * cues; never pre-selects billable `Service`, `T-stat`, `Acc`, or `Fix` items
 * from `_prev` (read-only `Prev` reference only). Shows the visit address once
 * in the compact header and keeps the live total only in the bottom sticky bar.
 * Notes batch photos render inline (no upload modal) via the shared sequential
 * pipeline, sync edited `label`/`slug` via `PATCH /visits/:id/photos/:photoId`
 * and removals via `DELETE /visits/:id/photos/:photoId`, flush pending metadata
 * patches and deletes before report submission, and revoke created object URLs
 * on removal or unmount.
 */

import { api }        from '../../../shared/api.js'
import { priceVisit } from '../../../shared/pricing.mjs'
import {
  batchKeepPhotos,
  flushPendingPhotoDeletes,
  getPhotoUploadState,
  keepPhoto,
  photoLabelSlug,
  queuePhotoDelete,
  uploadPendingPhotos,
} from '../lib/photo-upload.mjs'
import { isImageFile, mapsUrl, photoLocation, photoLocationNote, readPhonePosition } from '../lib/photo-location.mjs'
import {
  deleteLocalPhotos,
  getActiveTechnicianId,
  getCatalog,
  getLocalVisitDraft,
  getPhotosForVisit,
  saveLocalVisitDraft,
  updateLocalPhotoMeta,
} from '../lib/db.js'
import { createCompletionSnapshot, createPendingCompletionSubmission, deliverWithoutBlocking } from '../lib/completion-submission.mjs'
import { isCancelJustificationMissing } from '../lib/cancel-justification.mjs'
import { cancelConfirmationStyles, showCancelConfirmation } from '../lib/cancel-confirmation.mjs'
import { CalcPanel, calcPanelStyles } from '../components/calc-panel.js'
import { Receipt, receiptStyles } from '../components/receipt.js'
import { LocationRow, locationRowStyles } from '../components/location-row.js'
import { receiptModel } from '../lib/receipt.mjs'
import { GUIDED_RETURN_KEY, guidedContextFromVisit, saveGuidedContext } from '../lib/guided-context.mjs'
import { OTHER_ITEM, buildTiles, sheetTiles, templateFor, tilePriceLabel, tileUsage, visibleTiles } from '../lib/acc-fix.mjs'
import {
  addLocalVisitDraftItem,
  createLocalVisitDraft,
  consumeConfirmedCancelForVisit,
  discardLegacyUnconfirmedCancelOrigin,
  effectiveSystemService,
  enterLocalVisitDraftCancelMode,
  hasServiceSelection,
  isConfirmedLocalVisitDraftCancelMode,
  isCustomSystemService,
  markLocalVisitDraftDirty,
  migrateLegacyConfirmedCancelMode,
  missingServiceSystems,
  normalizeServiceState,
  isNamelessOther,
  removeLocalVisitDraftItem,
  resetSystemService,
  serviceRowsFromState,
  serviceStateFromRows,
  setDriveRun,
  readCustomPriceForm,
  setLocalVisitDraftItemPrice,
  setLocalVisitDraftItemQuantity,
  systemNumbersOf,
  systemServiceName,
  tapService,
  toggleLocalVisitDraftChecklist,
  updateLocalVisitDraftNotes,
  REFRESH_CALL_DATA_KEY,
  refreshCallData,
  applyFollowUpBaseline,
  prevBadgeState,
  weighInWarnings,
  weighInEssentialsFilled,
  addTechSystem,
  canRemoveSystem,
  removeTechSystem,
  setSystemEquipment,
} from '../lib/workspace-visit.mjs'
import {
  DEFAULT_LIQUID_OD,
  LIQUID_ODS,
  SUCTION_ODS,
  catalogCharge,
  equipmentTonnage,
  findChargeRule,
  findManufacturer,
  formatLbOz,
  lengthOptions,
  linesetDefaults,
  newTotalOz,
  ruleInputs,
  scDeviation,
  minus,
  oneDecimal,
  signed,
  subcooling,
  weighInCharge,
} from '../lib/lineset.mjs'

const CHECKLIST_ITEMS = [
  { key: 'pdrain_ecoil',   label: 'P-drain [eCoil]',            reportText: 'No/Incomplete pdrain at ecoil', reminder: 'Reviewing the P-drain is recommended before completing.' },
  { key: 'pdrain_disch',   label: 'P-drain [Discharge]',         reportText: 'No/Incomplete pdrain', reminder: 'Reviewing the P-drain is recommended before completing.' },
  { key: 'tstat_locked',   label: 'Tstat Locked?',                reportText: null, noPhoto: true },
  { key: 'media_filter',   label: 'Media Filter',                 reportText: 'Media filter missing' },
  { key: 'electric_meter', label: 'Electric Meter',               reportText: 'No electric meter' },
  { key: 'breaker_cond',   label: 'Breaker — Condenser',          reportText: 'Disconnect missing at Cond' },
  { key: 'breaker_ah',     label: 'Breaker — Air Handler',        reportText: 'No breakers in the main breaker panel' },
  { key: 'disconnect_box', label: 'Disconnect box',               reportText: 'Disconnect box missing' },
  { key: 'whip_220v',      label: 'Whip 220v',                    reportText: '220v not connected/Missing at cond' },
  { key: 'furnace_switch', label: 'Furnace disconnect switch',    reportText: 'Furnace disconnect switch missing' },
  { key: 'cable_110v',     label: '110v cable',                   reportText: '110v cable to furnace not connected' },
  { key: 'gas_meter',      label: 'Gas Meter',                    reportText: 'gas meter closed/missing' },
  { key: 'gas_pipes',      label: 'Gas Pipes/Tubing at Furnace',  reportText: 'Gas pipes/Tubing at furnace missing' },
  { key: 'gas_valve',      label: 'Gas Valve',                    reportText: null },
]

// 5-step linear rail. Quick Charge Calc is the bottom bar's floating panel
// (components/calc-panel.js), not a step.
const STEPS = [
  { id: 'service',     label: 'Srv+T', icon: '⚡' },
  { id: 'accessories', label: 'Acc',   icon: '🔧' },
  { id: 'fixes',       label: 'Fix',   icon: '🔩' },
  { id: 'weighin',     label: 'Wght',  icon: '⚖️' },
  { id: 'notes',       label: 'Notes', icon: '📝' },
]

// Maps the ids used internally by the (unchanged) content-builder functions —
// some of which pre-date the merge (e.g. 'thermostat', 'startup') — to the
// step they now live under, for refreshSection()'s targeted re-render.
const SECTION_TO_STEP = {
  service: 'service', thermostat: 'service',
  accessories: 'accessories',
  fixes: 'fixes',
  weighin: 'weighin',
  startup: 'notes', notes: 'notes', checklist: 'notes',
}

let visit           = null
let catalogItems    = []
let manufacturers   = []
let chargeRules     = []
let equipmentCatalog = []
let activeStep       = 'service'
let completedSections = new Set()
const GPS_STORAGE_KEY = 'fo_gps_state'
let gps = { lat: null, lon: null, source: null, denied: false }
let notesDraftTimer = null
// Cached catalog data for local pricing (docs/OFFLINE-FIRST-CONTRACT.md).
let catalogServices = []
let itemRelations = []
let priceOverrides = {}
// Service step: the system the switcher selected, or null for the default
// selection that applies to every system without its own override.
let selectedSystem = null
// Acc + Fix (W2): cached usage and pinned templates, and open group tiles.
let accFix = { usage: {}, templates: { accessory: null, fix: null }, pending: {} }
const openGroups = new Set()
let tstatPickerOpen = false
const notePhotoUrls = new Map()
const notePhotoLocalMeta = new Map()
const pendingPhotoMetaPatches = new Set()
const pendingPhotoDeleteRequests = new Set()
let notePhotoListenerAttached = false

function clearNotePhotoUrls () {
  for (const url of notePhotoUrls.values()) {
    try { URL.revokeObjectURL(url) } catch {}
  }
  notePhotoUrls.clear()
  notePhotoLocalMeta.clear()
}

function onNotePhotoUploadState (e) {
  const { photoId, status } = e.detail ?? {}
  if (!photoId) return
  const badge = document.querySelector(`[data-note-photo-status="${CSS.escape(photoId)}"]`)
  if (!badge) return
  badge.className = `ws-batch-status ws-batch-status--${status}`
  if (status === 'uploaded') {
    badge.textContent = '✓'
    badge.setAttribute('aria-label', 'Uploaded with server GPS')
    const meta = notePhotoLocalMeta.get(photoId)
    if (meta) meta.pendingUpload = false
  } else if (status === 'uploading') {
    badge.textContent = '↑'
    badge.setAttribute('aria-label', 'Uploading')
  } else if (status === 'error') {
    badge.textContent = '✕'
    badge.setAttribute('aria-label', 'Upload failed — tap to retry')
  } else {
    badge.textContent = '•'
    badge.setAttribute('aria-label', 'Pending upload')
  }
}

export default async function mount (appEl) {
  injectStyles()
  appEl.innerHTML = ''
  activeStep = 'service'
  selectedSystem = null
  tstatPickerOpen = false
  clearNotePhotoUrls()
  if (!notePhotoListenerAttached) {
    notePhotoListenerAttached = true
    window.addEventListener('photo:upload-state', onNotePhotoUploadState)
  }
  openGroups.clear()
  completedSections.clear()
  clearTimeout(notesDraftTimer)

  const visitId = sessionStorage.getItem('workspace:visitId')
  const activeTechnicianId = getActiveTechnicianId()
  if (!visitId || !activeTechnicianId) { navigateBack(); return }

  const loading = document.createElement('div')
  loading.className = 'ws-loading'
  loading.textContent = 'Loading…'
  appEl.appendChild(loading)

  try {
    const [localDraft, cachedItems, cachedManufacturers, cachedChargeRules, cachedEquipment, catalogVersion, cachedServices, cachedRelations, cachedOverrides] = await Promise.all([
      getLocalVisitDraft(visitId, activeTechnicianId),
      getCatalog('items').then(d => d ?? []),
      getCatalog('manufacturers').then(d => d ?? []),
      getCatalog('charge-rules').then(d => d ?? []),
      getCatalog('equipment').then(d => d ?? []),
      getCatalog('version'),
      getCatalog('services').then(d => d ?? []),
      getCatalog('item-relations').then(d => d ?? []),
      getCatalog(`price-overrides:${activeTechnicianId}`).then(d => d ?? []),
    ])

    catalogItems = cachedItems
    manufacturers = cachedManufacturers
    chargeRules = cachedChargeRules
    equipmentCatalog = cachedEquipment
    catalogServices = cachedServices
    itemRelations = cachedRelations
    priceOverrides = Object.fromEntries(cachedOverrides.map(row => [row.itemName, row.overridePrice]))

    if (localDraft) {
      visit = localDraft
      try {
        // The draft is enough to work: wait only a moment for the refresh,
        // unless Correct report asked for the office's call data (D5-01).
        const needsRefresh = sessionStorage.getItem(REFRESH_CALL_DATA_KEY) === visitId
        const detail = await api.get(`/visits/${visitId}`, needsRefresh ? {} : { timeoutMs: 3_000 })
        if (detail?.technicianId && detail.technicianId !== activeTechnicianId) {
          navigateBack()
          return
        }
        const detailDraft = detail?.previousVisit && (localDraft._prev === undefined || (localDraft._prev && localDraft._prev.photos === undefined))
          ? createLocalVisitDraft(detail, { catalogVersion })
          : null
        visit = {
          ...detail,
          ...localDraft,
          technicianId: localDraft.technicianId ?? detail?.technicianId ?? activeTechnicianId,
          propertyId: localDraft.propertyId ?? detail?.propertyId,
          orderNumber: localDraft.orderNumber ?? detail?.orderNumber,
          scheduledDate: localDraft.scheduledDate ?? detail?.scheduledDate,
          scheduledTime: localDraft.scheduledTime ?? detail?.scheduledTime,
          workType: localDraft.workType ?? detail?.workType,
          hasMultipleSystems: localDraft.hasMultipleSystems ?? detail?.hasMultipleSystems,
          address: localDraft.address ?? detail?.address,
          systems: localDraft.systems ?? detail?.systems,
          _history: Array.isArray(detail?.visitHistory) ? detail.visitHistory : (localDraft._history ?? []),
        }
        if (detailDraft) applyFollowUpBaseline(visit, detailDraft)
        else if (visit._prev === undefined) visit._prev = null
        if (needsRefresh) {
          visit = refreshCallData(visit, detail)
          sessionStorage.removeItem(REFRESH_CALL_DATA_KEY)
        }
        await saveLocalVisitDraft(visit, activeTechnicianId)
      } catch (_) {
        // Offline drafts remain available; a missing authoritative field will
        // be rejected by the server until the technician can review it online.
      }
    } else {
      const detail = await api.get(`/visits/${visitId}`)
      if (detail?.technicianId && detail.technicianId !== activeTechnicianId) {
        navigateBack()
        return
      }
      visit = createLocalVisitDraft(
        { ...detail, technicianId: detail?.technicianId ?? activeTechnicianId },
        { catalogVersion }
      )
      await saveLocalVisitDraft(visit, activeTechnicianId)
    }

    if (!catalogItems.length) catalogItems = await api.get('/catalog/items').catch(() => [])
    if (!manufacturers.length) manufacturers = await api.get('/catalog/manufacturers').catch(() => [])
    if (!chargeRules.length) chargeRules = await api.get('/catalog/charge-rules').catch(() => [])
    if (!equipmentCatalog.length) equipmentCatalog = await api.get('/catalog/equipment').catch(() => [])
    if (!catalogServices.length) catalogServices = await api.get('/catalog/services').catch(() => [])
    if (!itemRelations.length) itemRelations = await api.get('/catalog/item-relations').catch(() => [])

    visit._service = visit._service
      ? normalizeServiceState(visit._service)
      : serviceStateFromRows(visit.services ?? [], systemNumbersOf(visit))
    repriceVisit()
    if (!visit._checklist) visit._checklist = {}
    if (!visit._checklistPhotoCounts) visit._checklistPhotoCounts = {}

    activeStep = visit._activeStep ?? 'service'
    ;(visit._completedSteps ?? []).forEach(step => completedSections.add(step))

    // A My Calls confirmation has already happened before navigation. Apply
    // the Cancel mode only after the Workspace has loaded its durable draft.
    if (consumeConfirmedCancelForVisit(sessionStorage, visitId)) {
      enterLocalVisitDraftCancelMode(visit)
      activeStep = 'notes'
      await persistCurrentDraft({ touch: false })
    } else if (migrateLegacyConfirmedCancelMode(visit)) {
      activeStep = 'notes'
      await persistCurrentDraft({ touch: false })
    } else if (discardLegacyUnconfirmedCancelOrigin(visit)) {
      activeStep = 'service'
      await persistCurrentDraft({ touch: false })
    }
  } catch (err) {
    console.error('Workspace load failed:', err)
    navigateBack()
    return
  }

  loadAccFixCache()
  syncAccFix()
  appEl.innerHTML = ''
  gps = loadGpsState() ?? { lat: null, lon: null, source: null, denied: false }
  renderScreen(appEl)
  if (!(gps.lat && gps.lon)) requestGps()
}

function renderScreen (appEl) {
  const screen = document.createElement('div')
  screen.className = 'ws-screen'
  screen.id = 'ws-screen'
  screen.appendChild(buildHeader())
  screen.appendChild(buildActiveJobBanner())
  const body = document.createElement('div')
  body.className = 'ws-body'
  body.id = 'ws-body'
  screen.appendChild(body)
  screen.appendChild(buildPriceSummary())
  screen.appendChild(buildToolButtons())
  appEl.appendChild(screen)
  renderBody()
  // The open Workspace is the active call for Guided.
  saveGuidedContext(localStorage, guidedContextFromVisit(visit))
}

// The bottom bar is not mounted in Workspace; Guided and Calc float bottom-right.
function buildToolButtons () {
  const el = document.createElement('div')
  el.className = 'ws-tools'
  const guided = document.createElement('button')
  guided.className = 'ws-tool-btn'
  guided.setAttribute('aria-label', 'Guided')
  guided.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17" r="2.5"/><circle cx="18.5" cy="7" r="2.5"/><path d="M7.5 15.5C12 14 9 9 16.3 8.2"/><path d="M4 21h3M17 3h3"/></svg>'
  guided.addEventListener('click', async () => {
    await flushNotesDraftSave()
    saveGuidedContext(localStorage, guidedContextFromVisit(visit))
    sessionStorage.setItem(GUIDED_RETURN_KEY, '/workspace')
    window.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: '/guided' } }))
  })
  const calc = document.createElement('button')
  calc.className = 'ws-tool-btn'
  calc.setAttribute('aria-label', 'Calc')
  calc.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="12" x2="8" y2="12"/><line x1="12" y1="12" x2="12" y2="12"/><line x1="16" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="8" y2="16"/><line x1="12" y1="16" x2="12" y2="16"/><line x1="16" y1="16" x2="16" y2="16"/></svg>'
  calc.addEventListener('click', () => {
    const overlay = CalcPanel({ onClose: () => overlay.remove() })
    document.body.appendChild(overlay)
  })
  el.append(guided, calc)
  return el
}

function buildHeader () {
  const el = document.createElement('div')
  el.className = 'ws-header'

  const top = document.createElement('div')
  top.className = 'ws-header-top'

  const back = document.createElement('button')
  back.className = 'ws-back-btn'
  back.innerHTML = '←'
  back.setAttribute('aria-label', 'Back')
  back.addEventListener('click', navigateBack)
  top.appendChild(back)

  const info = document.createElement('div')
  info.className = 'ws-header-info'
  const addr = document.createElement('p')
  addr.className = 'ws-header-addr'
  const addrParts = [visit.address?.street, visit.address?.city].filter(Boolean)
  addr.textContent = addrParts.length ? addrParts.join(', ') : '—'
  if (addrParts.length) {
    addr.classList.add('ws-header-addr--nav')
    addr.addEventListener('click', () => {
      window.open('https://maps.google.com/maps?q=' + encodeURIComponent(addrParts.join(', ')), '_blank')
    })
  }
  info.appendChild(addr)
  // The call location, as on the My Calls card (WORKSPACE-SHELL, Header).
  info.appendChild(LocationRow({
    visitId: visit.id,
    getLocation: () => visit.location,
    onLocation: location => { visit.location = location; void persistCurrentDraft({ touch: false }) },
  }))
  top.appendChild(info)

  el.appendChild(top)
  return el
}

function buildActiveJobBanner () {
  const el = document.createElement('div')
  el.className = 'ws-active-job-banner'
  el.id = 'ws-active-job-banner'

  const info = document.createElement('div')
  info.className = 'ws-active-job-info'
  const meta = document.createElement('p')
  meta.className = 'ws-active-job-meta'
  const systemCount = visit.systems?.length ?? 0
  const metaParts = [
    visit.address?.subdivision,
    visit.address?.builder,
    `${systemCount} system${systemCount !== 1 ? 's' : ''}`,
  ].filter(Boolean)
  const switcher = buildSystemSwitcher()
  meta.textContent = metaParts.join(' · ')
  info.appendChild(meta)
  el.appendChild(info)

  const right = document.createElement('div')
  right.className = 'ws-active-job-actions'
  if (switcher) right.appendChild(switcher)
  const cancelBtn = document.createElement('button')
  cancelBtn.className = 'ws-active-job-cancel-btn'
  cancelBtn.innerHTML = '✕'
  cancelBtn.setAttribute('aria-label', 'Cancel visit')
  cancelBtn.addEventListener('click', beginCancel)
  right.appendChild(cancelBtn)
  el.appendChild(right)
  return el
}

// System switcher (Service and Weigh-In): All edits the Service default for
// every system; a number edits that system; + adds a system to the call
// (W1b). A dot marks systems with their own (custom) service, or in Weigh-In
// the systems with the essentials filled (W3; Weigh-In has no All).
// Single-system calls show 1 · +.
function buildSystemSwitcher () {
  const numbers = systemNumbersOf(visit)
  const weighIn = activeStep === 'weighin'
  if ((activeStep !== 'service' && !weighIn) || isCancelMode() || isDriveRunMode()) return null
  const el = document.createElement('div')
  el.className = 'ws-sys-switch'
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', 'Systems')
  const current = weighIn ? weighInTarget() : selectedSystem
  ;[...(numbers.length > 1 && !weighIn ? [null] : []), ...numbers].forEach((number) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    const on = current === number
    const marked = number != null && (weighIn ? weighInEssentialsFilled(visit, number) : isCustomSystemService(visit._service, number))
    const mark = weighIn ? 'essentials filled' : 'custom'
    btn.className = `ws-sys-btn${on ? ' ws-sys-btn--on' : ''}${marked ? ' ws-sys-btn--custom' : ''}`
    btn.textContent = number == null ? 'All' : String(number)
    btn.setAttribute('aria-pressed', String(on))
    btn.setAttribute('aria-label', number == null ? 'All systems' : `System ${number}${marked ? `, ${mark}` : ''}`)
    btn.addEventListener('click', () => {
      if (on) return
      selectedSystem = number
      renderBody()
    })
    el.appendChild(btn)
  })
  const add = document.createElement('button')
  add.type = 'button'
  add.className = 'ws-sys-btn'
  add.textContent = '+'
  add.setAttribute('aria-label', 'Add a system')
  add.addEventListener('click', () => openSystemEquipmentSheet(null))
  el.appendChild(add)
  return el
}

// W1b: outdoor equipment for a new system (systemNumber null) or a correction
// of an existing one. Catalog condensers and heat pumps, or free text.
function openSystemEquipmentSheet (systemNumber) {
  const overlay = makeOverlay()
  const adding = systemNumber == null
  const nextNumber = Math.max(0, ...systemNumbersOf(visit)) + 1
  const modal = makeModal(adding ? `Add System ${nextNumber}` : `System ${systemNumber} equipment`)
  const note = document.createElement('p'); note.className = 'ws-modal-note'
  note.textContent = 'Outdoor unit model. Dispatch sees this change.'
  const input = document.createElement('input')
  input.type = 'search'; input.className = 'ws-price-input'; input.placeholder = 'Search or type model'
  input.setAttribute('aria-label', 'Outdoor unit model')
  const list = document.createElement('div'); list.className = 'ws-equip-list'
  const outdoor = equipmentCatalog.filter(row => row.unit_type === 'condenser' || row.unit_type === 'heat_pump')

  const choose = (outdoorModel, refrigerant) => {
    if (adding) selectedSystem = addTechSystem(visit, { outdoorModel, refrigerant })
    else setSystemEquipment(visit, systemNumber, { outdoorModel, refrigerant })
    overlay.remove()
    afterSystemChange()
  }
  const renderList = () => {
    const query = input.value.trim().toLowerCase()
    list.innerHTML = ''
    const matches = outdoor
      .filter(row => !query || `${row.brand} ${row.model}`.toLowerCase().includes(query))
      .slice(0, 30)
    for (const row of matches) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ws-equip-row'
      btn.textContent = `${row.brand} · ${row.model}${row.refrigerant ? ` · ${row.refrigerant}` : ''}`
      btn.addEventListener('click', () => choose(row.model, row.refrigerant ?? null))
      list.appendChild(btn)
    }
    const typed = input.value.trim()
    if (typed && !outdoor.some(row => row.model.toLowerCase() === typed.toLowerCase())) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ws-equip-row ws-equip-row--free'
      btn.textContent = `Use "${typed}" (not in catalog)`
      btn.addEventListener('click', () => choose(typed, null))
      list.prepend(btn)
    }
  }
  input.addEventListener('input', renderList)
  renderList()
  const buttons = [{ label: 'Cancel', cls: 'secondary', fn: () => overlay.remove() }]
  if (!adding && canRemoveSystem(visit, systemNumber)) {
    buttons.push({ label: `Remove System ${systemNumber}`, cls: 'secondary', fn: () => { overlay.remove(); confirmRemoveSystem(systemNumber) } })
  }
  modal.appendChild(note); modal.appendChild(input); modal.appendChild(list); modal.appendChild(makeActions(buttons))
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
  setTimeout(() => input.focus(), 50)
}

function confirmRemoveSystem (systemNumber) {
  const overlay = makeOverlay()
  const modal = makeModal(`Remove System ${systemNumber}?`)
  const note = document.createElement('p'); note.className = 'ws-modal-note'
  note.textContent = 'Its service, Weigh-In and photos are discarded.'
  modal.appendChild(note)
  modal.appendChild(makeActions([
    { label: 'Keep', cls: 'secondary', fn: () => overlay.remove() },
    { label: 'Remove', cls: 'primary', fn: async () => {
      const removed = removeTechSystem(visit, systemNumber) ?? []
      overlay.remove()
      selectedSystem = null
      afterSystemChange()
      await deleteLocalPhotos(removed.map(ref => ref.id)).catch(err => console.error('Could not discard photos:', err))
    } },
  ]))
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function afterSystemChange () {
  repriceVisit()
  persistCurrentDraft()
  renderBody()
}

// ── Step rail + linear navigation ───────────────────────────
//
// Replaces the old vertical accordion. Only the active step's content is
// rendered into #ws-body; Back/Next move between STEPS, and the rail itself
// can jump to any step directly. Completion marks reuse the same
// completedSections Set / markSectionComplete() the accordion used.

function renderBody () {
  const body = document.getElementById('ws-body')
  if (!body) return
  document.getElementById('ws-active-job-banner')?.replaceWith(buildActiveJobBanner())
  body.innerHTML = ''
  body.appendChild(buildStepRail())
  const stepIndex = STEPS.findIndex(s => s.id === activeStep)
  const content = buildStepContent(activeStep)
  content.id = 'ws-step-content'
  body.appendChild(content)
  body.appendChild(buildStepFooter(stepIndex))
}

function goToStep (stepId, { weighInAcknowledged = false } = {}) {
  if (isCancelMode() && stepId !== 'notes') return
  if (stepId === activeStep) return
  if (activeStep === 'weighin' && !weighInAcknowledged) {
    const warnings = weighInWarnings(visit)
    if (warnings.length) { showWeighInLeaveDialog(warnings, stepId); return }
  }
  activeStep = stepId
  visit._activeStep = stepId
  persistCurrentDraft()
  renderBody()
  document.getElementById('ws-step-content')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function buildStepRail () {
  const wrap = document.createElement('div')
  wrap.className = 'ws-rail-wrap'
  const rail = document.createElement('div')
  rail.className = 'ws-rail'
  STEPS.forEach(step => {
    const isActive = step.id === activeStep
    const isDone   = completedSections.has(step.id)
    const btn = document.createElement('button')
    btn.className = `ws-rail-step${isActive ? ' ws-rail-step--active' : ''}${isDone ? ' ws-rail-step--done' : ''}`
    const icon = document.createElement('span')
    icon.className = 'ws-rail-icon'
    icon.textContent = step.icon
    const lbl = document.createElement('span')
    lbl.className = 'ws-rail-label'
    lbl.textContent = step.label
    btn.appendChild(icon)
    btn.appendChild(lbl)
    btn.disabled = isCancelMode() && step.id !== 'notes'
    btn.addEventListener('click', () => goToStep(step.id))
    rail.appendChild(btn)
  })
  wrap.appendChild(rail)
  return wrap
}

function buildStepFooter (stepIndex) {
  const footer = document.createElement('div')
  footer.className = 'ws-step-footer'

  const backBtn = document.createElement('button')
  backBtn.className = 'ws-step-back-btn'
  backBtn.textContent = '← Back'
  backBtn.disabled = stepIndex <= 0
  backBtn.addEventListener('click', () => goToStep(STEPS[stepIndex - 1].id))
  footer.appendChild(backBtn)

  const isLast = stepIndex === STEPS.length - 1
  const nextBtn = document.createElement('button')
  nextBtn.className = `ws-done-btn${isLast ? ' ws-done-btn--generate' : ''}`
  nextBtn.textContent = isLast ? 'Generate Report' : 'Next →'
  nextBtn.addEventListener('click', () => {
    if (isLast) {
      openGenerateModal()
    } else {
      markSectionComplete(STEPS[stepIndex].id)
      goToStep(STEPS[stepIndex + 1].id)
    }
  })
  footer.appendChild(nextBtn)

  return footer
}

function buildStepContent (stepId) {
  if (isCancelMode() && stepId !== 'notes') return buildCancelModeNotice()
  if (isDriveRunMode() && ['accessories', 'fixes', 'weighin'].includes(stepId)) return buildDriveRunNotice()
  switch (stepId) {
    case 'service':     return buildServiceStepContent()
    case 'accessories': return stripTrailingButton(buildItemsSection('accessory'))
    case 'fixes':       return stripTrailingButton(buildItemsSection('fix'))
    case 'weighin':     return stripTrailingButton(buildWeighInSection())
    case 'notes':       return buildNotesStepContent()
    default:            return document.createElement('div')
  }
}

function buildCancelModeNotice () {
  const notice = document.createElement('div')
  notice.className = 'ws-section-content ws-cancel-mode-notice'
  notice.textContent = 'Cancel mode keeps Notes and Checklist available for the required justification. Work selections are cleared until Generate Report.'
  return notice
}

// Drive Run active: every section is locked except Notes and the checklist
// (whose answers lead to its photos). Drive Run itself stays usable in Service.
function isDriveRunMode () {
  return visit?._service?.driveRun === true && !isCancelMode()
}

function buildDriveRunNotice () {
  const notice = document.createElement('div')
  notice.className = 'ws-section-content ws-cancel-mode-notice'
  notice.textContent = 'Drive Run active — this section is locked. Turn Drive Run off in Service to edit it.'
  return notice
}

function isCancelMode () {
  return isConfirmedLocalVisitDraftCancelMode(visit)
}

// Removes the trailing Done/Skip/Generate button a content-builder function
// appends for the old accordion flow — navigation is now handled by the
// step-level footer instead. The builder functions themselves are untouched;
// this only trims what they return.
function stripTrailingButton (el) {
  if (el.lastElementChild?.classList.contains('ws-done-btn')) {
    el.lastElementChild.remove()
  }
  return el
}

// Step 1: Service + Thermostat, merged into one content block.
function buildServiceStepContent () {
  const wrap = document.createElement('div')
  wrap.className = 'ws-section-content'
  const svcEl    = stripTrailingButton(buildServiceSection())
  const tstatEl  = stripTrailingButton(buildThermostatSection())
  ;[...svcEl.children].forEach(c => wrap.appendChild(c))
  ;[...tstatEl.children].forEach(c => wrap.appendChild(c))
  return wrap
}

// Step 5: Startup checklist (incl. compliance photos) at top, notes below.
function buildNotesStepContent () {
  const wrap = document.createElement('div')
  wrap.className = 'ws-section-content'
  const startupEl   = stripTrailingButton(buildStartupChecklistSection())
  const checklistEl = stripTrailingButton(buildChecklistSection())
  const notesEl      = stripTrailingButton(buildNotesSection())
  ;[...startupEl.children].forEach(c => wrap.appendChild(c))
  ;[...checklistEl.children].forEach(c => wrap.appendChild(c))
  ;[...notesEl.children].forEach(c => wrap.appendChild(c))
  return wrap
}

function getSectionSummary (sectionId) {
  switch (sectionId) {
    case 'service': {
      const service = visit._service
      if (!service) return '—'
      if (service.cancel) return 'Cancel'
      if (service.driveRun) return 'Drive Run'
      const numbers = systemNumbersOf(visit)
      const labels = numbers.map(n => serviceSelectionLabel(effectiveSystemService(service, n)) ?? '—')
      return numbers.length === 1 ? labels[0] : labels.map((label, i) => `S${numbers[i]}: ${label}`).join(' · ')
    }
    case 'thermostat': {
      const items = (visit._items ?? []).filter(i => i.category === 'thermostat')
      return items.length ? items.map(i => `${i.item_name} × ${i.quantity}`).join(', ') : '—'
    }
    case 'accessories': {
      const items = (visit._items ?? []).filter(i => i.category === 'accessory')
      if (!items.length) return '—'
      return `${items.length} item${items.length !== 1 ? 's' : ''}`
    }
    case 'fixes': {
      const items = (visit._items ?? []).filter(i => i.category === 'fix')
      return items.length ? `${items.length} fix${items.length !== 1 ? 'es' : ''}` : '—'
    }
    case 'startup': {
      const answered = CHECKLIST_ITEMS.filter(i => visit._checklist?.[i.key] != null).length
      return answered ? `${answered}/${CHECKLIST_ITEMS.length}` : '—'
    }
    case 'weighin':   return visit._weighinDone ? 'Done' : '—'
    case 'calc':      return '—'
    case 'notes':     return visit.notes ? visit.notes.slice(0, 30) + (visit.notes.length > 30 ? '…' : '') : '—'
    case 'checklist': return `${visit._photoCount ?? 0} photo${(visit._photoCount ?? 0) !== 1 ? 's' : ''}`
    default:          return '—'
  }
}

// Advancing to the next step is now the step-footer's job (see
// buildStepFooter) — this just records completion, same Set as before.
function markSectionComplete (sectionId) {
  completedSections.add(sectionId)
  visit._completedSteps = [...completedSections]
  persistCurrentDraft()
}

function buildPriceSummary () {
  const el = document.createElement('div')
  el.className = 'ws-price-bar'
  const left = document.createElement('div')
  const lbl = document.createElement('p')
  lbl.className = 'ws-price-label'
  lbl.textContent = 'Total'
  const amount = document.createElement('p')
  amount.className = 'ws-price-amount'
  amount.id = 'ws-price-amount'
  amount.textContent = formatPrice(visit.totalPrice)
  left.appendChild(lbl)
  left.appendChild(amount)
  el.appendChild(left)
  return el
}

function updatePrice (newTotal) {
  const el = document.getElementById('ws-price-amount')
  if (el) el.textContent = formatPrice(newTotal)
  if (visit) visit.totalPrice = newTotal
}

function formatPrice (val) {
  return `$${Number(val ?? 0).toFixed(2)}`
}

// Service: AC · HEAT · PRESTART tiles, Finish always below, Temporarily with
// AC or Heat, and the call-wide Drive Run. Taps edit the default for every
// system, or the system the banner switcher selected (its custom service).
function makePrevBadge (state, text) {
  if (!state) return null
  const badge = document.createElement('span')
  badge.className = `ws-prev-badge ws-prev-badge--${state}`
  badge.textContent = text ?? (state === 'edited' ? 'Edited' : 'Prev')
  return badge
}

function makePrevStrip (summaryText) {
  const strip = document.createElement('div')
  strip.className = 'ws-prev-strip'
  strip.appendChild(makePrevBadge('prev'))
  const text = document.createElement('span')
  text.textContent = summaryText
  strip.appendChild(text)
  return strip
}

function prevServiceKeysFor (services = [], targetSystem = null) {
  const keys = new Set()
  const rows = targetSystem == null
    ? services
    : services.filter(s => s.systemNumber == null || Number(s.systemNumber) === Number(targetSystem))
  for (const row of rows) {
    const name = row?.serviceName
    if (name === 'AC' || name === 'AC & Heat') keys.add('ac')
    if (name === 'Heat' || name === 'AC & Heat') keys.add('heat')
    if (name === 'Prestart') keys.add('prestart')
    if (name === 'Finish' || row?.isFinish === true) keys.add('finish')
    if (row?.isTemporarily === true) keys.add('temporarily')
  }
  return keys
}

function prevServiceSummary (services = []) {
  return services.map((s) => {
    const mods = [s.isFinish && s.serviceName !== 'Finish' ? 'Finish' : null, s.isTemporarily ? 'Temp' : null].filter(Boolean)
    const label = mods.length ? `${s.serviceName} (${mods.join(', ')})` : s.serviceName
    return s.systemNumber != null ? `Sys ${s.systemNumber}: ${label}` : label
  }).join(' · ')
}

function prevItemsSummary (items = []) {
  return items.map((item) => {
    const name = item.itemName ?? item.item_name
    const label = (name === 'Other' || name === 'Other Fix') && item.description ? `${name}: ${item.description}` : name
    const qty = Number(item.quantity ?? 1)
    return qty > 1 ? `${label} ×${qty}` : label
  }).join(' · ')
}

function buildServiceSection () {
  const wrap = document.createElement('div')
  wrap.className = 'ws-section-content'
  const service = visit._service
  const numbers = systemNumbersOf(visit)
  const target = numbers.includes(selectedSystem) ? selectedSystem : null
  const selection = target == null ? service.default : effectiveSystemService(service, target)
  const prevServices = visit._prev?.services ?? []
  const prevSvcKeys = prevServiceKeysFor(prevServices, target)

  const head = document.createElement('div')
  head.className = 'ws-panel-head'
  const title = document.createElement('span')
  title.className = 'ws-panel-title'
  title.textContent = 'Service'
  head.appendChild(title)
  if (numbers.length > 1) {
    const scope = document.createElement('span')
    scope.className = 'ws-panel-note'
    const customCount = numbers.filter(n => isCustomSystemService(service, n)).length
    if (target != null) {
      scope.textContent = isCustomSystemService(service, target) ? 'custom' : 'default'
    } else {
      scope.textContent = customCount
        ? `${numbers.length - customCount} use default · ${customCount} custom`
        : `applies to all ${numbers.length} systems`
    }
    head.appendChild(scope)
    if (target != null && isCustomSystemService(service, target)) {
      const reset = document.createElement('button')
      reset.type = 'button'
      reset.className = 'ws-svc-reset'
      reset.textContent = '↺'
      reset.setAttribute('aria-label', `Reset system ${target} to the default`)
      reset.addEventListener('click', () => {
        resetSystemService(service, target)
        afterServiceChange()
      })
      head.appendChild(reset)
    }
  }
  wrap.appendChild(head)
  // The selected system's equipment, editable (✎), sits in the Service
  // header (W2), next to its default/custom state.
  if (target != null) {
    const system = (visit.systems ?? []).find(s => Number(s.systemNumber) === target)
    const prevSys = (visit._prev?.systems ?? []).find(s => Number(s.systemNumber) === target)
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.className = 'ws-svc-system'
    edit.textContent = `System ${target} · ${system?.outdoorModel ?? '—'} ✎`
    edit.setAttribute('aria-label', `Edit System ${target} equipment`)
    const equipBadge = makePrevBadge(prevBadgeState(prevSys?.outdoorModel, system?.outdoorModel))
    if (equipBadge) edit.append(' ', equipBadge)
    edit.addEventListener('click', () => openSystemEquipmentSheet(target))
    title.after(edit)
  } else if (numbers.length === 1) {
    const sys1 = (visit.systems ?? []).find(s => Number(s.systemNumber) === numbers[0])
    const prevSys1 = (visit._prev?.systems ?? []).find(s => Number(s.systemNumber) === numbers[0])
    const equipBadge = makePrevBadge(prevBadgeState(prevSys1?.outdoorModel, sys1?.outdoorModel))
    if (equipBadge) title.after(equipBadge)
  }
  if (prevServices.length) {
    wrap.appendChild(makePrevStrip(prevServiceSummary(prevServices)))
  }

  const tap = key => () => {
    tapService(service, target, key)
    afterServiceChange()
  }
  const tiles = document.createElement('div')
  tiles.className = 'ws-btn-grid ws-btn-grid--3'
  ;[['ac', 'AC'], ['heat', 'HEAT'], ['prestart', 'PRESTART']].forEach(([key, label]) => {
    const btn = document.createElement('button')
    const on = selection[key] === true
    btn.className = `ws-item-btn${on ? (key === 'ac' ? ' ws-item-btn--ac' : key === 'heat' ? ' ws-item-btn--heat' : ' ws-item-btn--active') : ''}`
    btn.textContent = label
    if (!on && prevSvcKeys.has(key)) btn.appendChild(makePrevBadge('prev'))
    btn.setAttribute('aria-pressed', String(on))
    btn.disabled = service.driveRun
    btn.addEventListener('click', tap(key))
    tiles.appendChild(btn)
  })
  wrap.appendChild(tiles)

  const mods = document.createElement('div')
  mods.className = 'ws-btn-grid ws-btn-grid--modifiers'
  const modifiers = [['finish', 'Finish']]
  if (selection.ac || selection.heat) modifiers.push(['temporarily', 'Temporarily'])
  modifiers.forEach(([key, label]) => {
    const btn = document.createElement('button')
    const on = selection[key] === true
    btn.className = `ws-item-btn ws-btn--modifier${on ? ' ws-item-btn--active' : ''}`
    btn.textContent = label
    if (!on && prevSvcKeys.has(key)) btn.appendChild(makePrevBadge('prev'))
    btn.setAttribute('aria-pressed', String(on))
    btn.disabled = service.driveRun
    btn.addEventListener('click', tap(key))
    mods.appendChild(btn)
  })
  wrap.appendChild(mods)

  const hint = service.driveRun
    ? 'Drive Run active — services, T-stat, Accessories, Fixes and Weigh-In are locked. Tap Drive Run to turn it off.'
    : selection.prestart ? 'Prestart is exclusive — it can’t combine with other services.' : ''
  if (hint) {
    const hintEl = document.createElement('p')
    hintEl.className = 'ws-svc-hint'
    hintEl.textContent = hint
    wrap.appendChild(hintEl)
  }

  const drive = document.createElement('button')
  drive.className = `ws-item-btn ws-drive-btn${service.driveRun ? ' ws-item-btn--active' : ''}`
  drive.textContent = 'Drive Run'
  drive.setAttribute('aria-pressed', String(service.driveRun))
  drive.addEventListener('click', toggleDriveRun)
  wrap.appendChild(drive)
  return wrap
}

function serviceSelectionLabel (selection) {
  const name = systemServiceName(selection)
  if (!name) return null
  const extras = []
  if (selection.finish && name !== 'Finish') extras.push('Finish')
  if (selection.temporarily && (selection.ac || selection.heat)) extras.push('Temporarily')
  return [name, ...extras].join(' · ')
}

function afterServiceChange () {
  repriceVisit()
  refreshSection('service')
}

function afterItemChange (sectionId) {
  repriceVisit()
  refreshSection(sectionId)
}

// Local-first pricing (docs/OFFLINE-FIRST-CONTRACT.md): every edit reprices the
// draft on the device with the shared pricing module and the cached catalog.
// The server recomputes from its own catalog when the Report is submitted and
// records any difference (PP-01).
function repriceVisit () {
  if (!visit) return
  const service = visit._service
  const numbers = systemNumbersOf(visit)
  const customNames = new Set(catalogItems.filter(entry => entry.custom_price).map(entry => entry.item_name))
  const result = priceVisit({
    services: service.cancel ? [] : serviceRowsFromState(service, numbers),
    items: (visit._items ?? []).map(item => ({
      itemName: item.item_name,
      category: item.category,
      description: item.description ?? null,
      quantity: item.quantity ?? 1,
      price: customNames.has(item.item_name) ? item.price : undefined,
    })),
    systemCount: numbers.length,
    catalog: { services: catalogServices, items: catalogItems },
    overrides: priceOverrides,
  })
  service.rows = result.services
  visit._items = (visit._items ?? []).map((item, index) => ({
    ...item,
    price: result.items[index].price,
    tech_supplied: result.items[index].techSupplied,
  }))
  updatePrice(service.cancel || isCancelMode() ? 0 : result.total)
}

// Drive Run replaces every service on the call and clears the other work
// sections; Notes and photos stay. One confirmation, only when something
// would be cleared.
async function toggleDriveRun () {
  const service = visit._service
  if (service.driveRun) {
    setDriveRun(service, false)
    afterServiceChange()
    return
  }
  const hasWork = hasServiceSelection(service, systemNumbersOf(visit)) ||
    (visit._items ?? []).length > 0 ||
    (visit._weighInData ?? []).length > 0 ||
    Object.values(visit._checklist ?? {}).some(answer => answer != null)
  if (hasWork && !await confirmDriveRun()) return
  setDriveRun(service, true)
  selectedSystem = null
  await clearWorkForDriveRun()
  afterServiceChange()
}

function confirmDriveRun () {
  return new Promise((resolve) => {
    const overlay = makeOverlay(() => { overlay.remove(); resolve(false) })
    const modal = makeModal('Drive Run')
    const note = document.createElement('p'); note.className = 'ws-modal-note'
    note.textContent = 'Drive Run replaces every service on the call and clears T-stat, Accessories, Fixes, Weigh-In and the checklist. Notes and photos stay.'
    const actions = makeActions([
      { label: 'Keep working', cls: 'secondary', fn: () => { overlay.remove(); resolve(false) } },
      { label: 'Drive Run', cls: 'primary', fn: () => { overlay.remove(); resolve(true) } },
    ])
    modal.appendChild(note); modal.appendChild(actions)
    overlay.appendChild(modal)
    document.getElementById('ws-screen')?.appendChild(overlay)
  })
}

function clearWorkForDriveRun () {
  visit._items = []
  visit._weighInData = []
  visit._weighinDone = false
  visit._checklist = {}
  completedSections.clear()
  visit._completedSteps = []
}

async function beginCancel () {
  if (isCancelMode()) return
  const confirmed = await showCancelConfirmation(document.getElementById('ws-screen'))
  if (!confirmed) return
  enterLocalVisitDraftCancelMode(visit)
  activeStep = 'notes'
  completedSections.clear()
  updatePrice(0)
  await persistCurrentDraft({ touch: false })
  renderBody()
}

// T-stat: tapping a model toggles it; each selected model has its own
// Single-row pill/dropdown for thermostat model (~70%) and quantity (~30%).
// Expanding the model pill lists all catalog thermostats with inline PREV cues.
function buildThermostatSection () {
  const wrap = document.createElement('div')
  wrap.className = 'ws-section-content'
  const tstatItems = catalogItems.filter(i => i.category === 'thermostat')
  const selected   = (visit._items ?? []).filter(i => i.category === 'thermostat')
  const primary    = selected[0] ?? null
  const preSpec    = visit.pre_specified_thermostat
  const prevTstats = (visit._prev?.items ?? []).filter(i => i.category === 'thermostat')
  const prevTstatNames = new Set(prevTstats.map(i => i.itemName ?? i.item_name))

  const head = document.createElement('div')
  head.className = 'ws-panel-head'
  const title = document.createElement('span')
  title.className = 'ws-panel-title'
  title.textContent = 'T-stat'
  head.appendChild(title)
  wrap.appendChild(head)

  const row = document.createElement('div')
  row.className = 'ws-tstat-row'

  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = `ws-tstat-trigger${tstatPickerOpen ? ' ws-tstat-trigger--open' : ''}`
  trigger.setAttribute('aria-expanded', String(tstatPickerOpen))
  trigger.disabled = isDriveRunMode()

  const labelWrap = document.createElement('span')
  labelWrap.className = 'ws-tstat-trigger-label'
  const labelText = document.createElement('span')
  labelText.className = `ws-tstat-trigger-text${primary ? '' : ' ws-tstat-trigger-text--empty'}`
  labelText.textContent = selected.length ? selected.map(i => i.item_name).join(' · ') : 'Select T-stat'
  labelWrap.appendChild(labelText)
  if (primary && prevTstatNames.has(primary.item_name)) {
    labelWrap.appendChild(makePrevBadge('prev'))
  }
  const chevron = document.createElement('span')
  chevron.className = 'ws-tstat-chevron'
  chevron.textContent = '▾'
  trigger.append(labelWrap, chevron)
  trigger.addEventListener('click', () => {
    tstatPickerOpen = !tstatPickerOpen
    renderBody()
  })

  const qtySelect = document.createElement('select')
  qtySelect.className = 'ws-tstat-qty-select'
  qtySelect.setAttribute('aria-label', primary ? `${primary.item_name} quantity` : 'Thermostat quantity')
  qtySelect.disabled = isDriveRunMode() || !primary
  const qtyOptions = [1, 2, 3, 4]
  if (primary && primary.quantity > 4) qtyOptions.push(primary.quantity)
  qtyOptions.forEach((qty) => {
    const opt = document.createElement('option')
    opt.value = String(qty)
    opt.textContent = String(qty)
    if (primary && primary.quantity === qty) opt.selected = true
    qtySelect.appendChild(opt)
  })
  qtySelect.addEventListener('change', () => {
    if (!primary) return
    setThermostatQuantity(primary, Number(qtySelect.value))
  })

  row.append(trigger, qtySelect)
  wrap.appendChild(row)

  if (tstatPickerOpen) {
    const picker = document.createElement('div')
    picker.className = 'ws-tstat-picker'
    tstatItems.forEach((item) => {
      const isActive = selected.some(i => i.item_name === item.item_name)
      const optRow = document.createElement('button')
      optRow.type = 'button'
      optRow.className = `ws-tstat-opt${isActive ? ' ws-tstat-opt--on' : ''}`
      optRow.setAttribute('aria-pressed', String(isActive))
      optRow.disabled = isDriveRunMode()
      const name = document.createElement('span')
      name.textContent = item.item_name
      optRow.appendChild(name)
      if (!isActive && preSpec === item.item_name) {
        const pre = document.createElement('span'); pre.className = 'ws-pre-label'; pre.textContent = 'suggested'
        optRow.appendChild(pre)
      } else if (prevTstatNames.has(item.item_name)) {
        optRow.appendChild(makePrevBadge('prev'))
      }
      optRow.addEventListener('click', () => {
        tstatPickerOpen = false
        toggleThermostat(item)
      })
      picker.appendChild(optRow)
    })
    wrap.appendChild(picker)
  }

  return wrap
}

function toggleThermostat (item) {
  const existing = (visit._items ?? []).find(i => i.category === 'thermostat' && i.item_name === item.item_name)
  if (existing) removeLocalVisitDraftItem(visit, existing.id, itemRelations)
  else addLocalVisitDraftItem(visit, item, { quantity: 1, catalogItems, itemRelations })
  afterItemChange('thermostat')
}

function setThermostatQuantity (item, quantity) {
  if (!setLocalVisitDraftItemQuantity(visit, item.id, quantity)) return
  afterItemChange('thermostat')
}

// ── Acc + Fix: template layout (W2) ─────────────────────────────
// Tiles from the technician's template (pinned "yours", most-used
// "suggested", or the default), plus tiles added on this call, those
// pre-specified at Intake and anything selected. Group tiles reveal their
// sub-options; each chosen option is its own line. Selected lines show
// × N with − / +. "+ Add" opens the sheet (search, ★ pin, + Other).
const ACC_FIX_HINT = { 'Ext. Wire': 'choose location' }

function accFixCacheKey () { return `fo_accfix_${getActiveTechnicianId() ?? 'anon'}` }

function loadAccFixCache () {
  accFix = { usage: {}, templates: { accessory: null, fix: null }, pending: {} }
  try { Object.assign(accFix, JSON.parse(localStorage.getItem(accFixCacheKey()) ?? '{}')) } catch { /* fresh cache */ }
}

function saveAccFixCache () {
  try { localStorage.setItem(accFixCacheKey(), JSON.stringify(accFix)) } catch { /* storage full or blocked */ }
}

// Pins made offline are kept and sent when the API answers again.
async function syncAccFix () {
  for (const [category, keys] of Object.entries(accFix.pending ?? {})) {
    try {
      await api.put(`/workspace/acc-fix/templates/${category}`, { keys })
      delete accFix.pending[category]
      saveAccFixCache()
    } catch { return }
  }
  try {
    const data = await api.get('/workspace/acc-fix')
    accFix.usage = data?.usage ?? {}
    accFix.templates = { ...accFix.templates, ...(data?.templates ?? {}) }
    saveAccFixCache()
    if (activeStep === 'accessories' || activeStep === 'fixes') renderBody()
  } catch { /* offline: keep the cached template */ }
}

function setPinnedTemplate (category, keys) {
  accFix.templates = { ...accFix.templates, [category]: keys }
  accFix.pending = { ...accFix.pending, [category]: keys }
  saveAccFixCache()
  syncAccFix()
}

function accFixTemplate (category, tiles) {
  return templateFor(tiles, category, { usage: accFix.usage, pinned: accFix.templates?.[category] ?? null })
}

function buildItemsSection (category) {
  const wrap = document.createElement('div')
  wrap.className = 'ws-section-content'
  const sectionId = category === 'accessory' ? 'accessories' : 'fixes'
  const locked = isCancelMode() || isDriveRunMode()
  const tiles = buildTiles(catalogItems, category, itemRelations)
  const template = accFixTemplate(category, tiles)
  const active = (visit._items ?? []).filter(i => i.category === category)
  const preIds = category === 'accessory' ? (visit.pre_identified_accessories ?? []) : []
  const shown = visibleTiles(tiles, {
    templateKeys: template.keys,
    addedKeys: visit._accFixAdded?.[category] ?? [],
    selectedNames: active.map(i => i.item_name),
    preIdentified: preIds,
  })

  const bar = document.createElement('div')
  bar.className = 'ws-tpl-bar'
  const barText = document.createElement('span')
  barText.className = 'ws-tpl-text'
  const source = document.createElement('b')
  source.textContent = template.source
  barText.append('Template: ', source, template.source === 'suggested' ? ' · from your last 30 reports' : '')
  bar.appendChild(barText)
  if (template.source === 'yours') {
    const reset = document.createElement('button')
    reset.type = 'button'; reset.className = 'ws-tpl-link'; reset.textContent = 'reset'
    reset.setAttribute('aria-label', 'Reset the template to suggested')
    reset.addEventListener('click', () => { setPinnedTemplate(category, null); renderBody() })
    bar.appendChild(reset)
  }
  wrap.appendChild(bar)

  const prevCategoryItems = (visit._prev?.items ?? []).filter(i => i.category === category)
  const prevNames = new Set(prevCategoryItems.map(i => i.itemName ?? i.item_name))
  if (prevCategoryItems.length) wrap.appendChild(makePrevStrip(prevItemsSummary(prevCategoryItems)))

  const grid = document.createElement('div')
  grid.className = 'ws-tile-grid'
  for (const tile of shown) grid.appendChild(buildAccFixTile(tile, category, active, preIds, locked, prevNames))
  const add = document.createElement('button')
  add.type = 'button'; add.className = 'ws-tile ws-tile--add'; add.textContent = '+ Add'
  add.disabled = locked
  add.addEventListener('click', () => openAddSheet(category))
  grid.appendChild(add)
  wrap.appendChild(grid)

  // Free-text and custom-price lines ("Other", fees) are listed below the grid.
  const custom = active.filter(line => catalogItems.find(entry => entry.item_name === line.item_name)?.custom_price)
  if (custom.length) {
    const list = document.createElement('div')
    list.className = 'ws-items-list'
    custom.forEach(line => list.appendChild(buildCustomLine(line, locked)))
    wrap.appendChild(list)
  }

  const doneBtn = document.createElement('button')
  doneBtn.className = 'ws-done-btn'
  doneBtn.textContent = active.length ? 'Done' : 'Skip'
  doneBtn.addEventListener('click', () => markSectionComplete(sectionId))
  wrap.appendChild(doneBtn)
  return wrap
}

function buildAccFixTile (tile, category, active, preIds, locked, prevNames = new Set()) {
  const lines = active.filter(line => tile.items.some(item => item.item_name === line.item_name))
  const on = lines.length > 0 || (tile.group && openGroups.has(tile.key))
  const pre = !on && tile.items.some(item => preIds.includes(item.item_name))
  const prevRef = !on && tile.items.some(item => prevNames.has(item.item_name))
  const el = document.createElement('div')
  el.className = `ws-tile${tile.wide ? ' ws-tile--wide' : ''}${on ? ' ws-tile--on' : ''}${tile.companionOf ? ' ws-tile--comp' : ''}${pre ? ' ws-tile--pre' : ''}${locked ? ' ws-tile--locked' : ''}`
  el.setAttribute('role', 'button')
  el.tabIndex = locked ? -1 : 0
  el.setAttribute('aria-pressed', String(on))
  el.setAttribute('aria-disabled', String(locked))
  const name = document.createElement('span')
  name.className = 'ws-tile-name'
  name.textContent = tile.label
  el.appendChild(name)
  if (prevRef) el.appendChild(makePrevBadge('prev'))

  if (tile.group && on) {
    const options = document.createElement('div')
    options.className = 'ws-tile-opts'
    for (const item of tile.items) {
      const line = lines.find(entry => entry.item_name === item.item_name)
      const opt = document.createElement('div')
      opt.className = `ws-opt${line ? ' ws-opt--on' : ''}`
      const btn = document.createElement('button')
      btn.type = 'button'; btn.className = 'ws-opt-btn'; btn.disabled = locked
      btn.textContent = item.option_label ?? item.label ?? item.item_name
      btn.setAttribute('aria-pressed', String(Boolean(line)))
      btn.addEventListener('click', (event) => {
        event.stopPropagation()
        if (line) { removeLocalVisitDraftItem(visit, line.id, itemRelations); afterItemChange(sectionIdForCategory(category)) }
        else addItem(item, category)
      })
      opt.appendChild(btn)
      if (line) opt.appendChild(buildQuantityStepper(line, category, locked))
      options.appendChild(opt)
    }
    el.appendChild(options)
    if (!lines.length) {
      const need = document.createElement('span')
      need.className = 'ws-tile-need'
      need.textContent = ACC_FIX_HINT[tile.key] ?? 'choose an option'
      el.appendChild(need)
    }
  } else if (lines.length) {
    el.appendChild(buildQuantityStepper(lines[0], category, locked))
  } else {
    const price = document.createElement('span')
    price.className = 'ws-tile-price'
    price.textContent = pre ? 'suggested' : (tile.items[0].custom_price ? '$ —' : tilePriceLabel(tile))
    el.appendChild(price)
  }

  const toggle = () => {
    if (locked) return
    if (tile.group) {
      if (on) {
        lines.forEach(line => removeLocalVisitDraftItem(visit, line.id, itemRelations))
        openGroups.delete(tile.key)
        afterItemChange(sectionIdForCategory(category))
      } else {
        openGroups.add(tile.key)
        renderBody()
      }
      return
    }
    if (lines.length) {
      removeLocalVisitDraftItem(visit, lines[0].id, itemRelations)
      afterItemChange(sectionIdForCategory(category))
      return
    }
    const item = tile.items[0]
    if (item.custom_price) { showCustomPriceModal(item, ({ price, description }) => addItem(item, category, 1, price, description)); return }
    addItem(item, category)
  }
  el.addEventListener('click', toggle)
  el.addEventListener('keydown', (event) => {
    if (event.target === el && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); toggle() }
  })
  return el
}

function sectionIdForCategory (category) {
  return category === 'accessory' ? 'accessories' : 'fixes'
}

// × N with − / + (no upper limit; 1 is the lowest — tap the tile to remove).
function buildQuantityStepper (line, category, locked) {
  const row = document.createElement('div')
  row.className = 'ws-qty'
  const step = (delta, label) => {
    const btn = document.createElement('button')
    btn.type = 'button'; btn.className = 'ws-qty-btn'; btn.textContent = label
    btn.disabled = locked || (delta < 0 && line.quantity <= 1)
    btn.setAttribute('aria-label', `${delta < 0 ? 'Fewer' : 'More'} ${line.item_name}`)
    btn.addEventListener('click', (event) => {
      event.stopPropagation()
      if (setLocalVisitDraftItemQuantity(visit, line.id, line.quantity + delta)) afterItemChange(sectionIdForCategory(category))
    })
    return btn
  }
  const qty = document.createElement('span')
  qty.className = 'ws-qty-n'
  qty.textContent = `×${line.quantity}`
  row.append(step(-1, '−'), qty, step(1, '+'))
  return row
}

function buildCustomLine (line, locked) {
  const entry = catalogItems.find(item => item.item_name === line.item_name)
  const row = document.createElement('div')
  row.className = 'ws-item-chip'
  const name = document.createElement('span')
  name.className = 'ws-chip-name'
  name.textContent = line.description ? `Other · ${line.description}` : (entry?.label ?? line.item_name)
  if (line.tech_supplied) {
    const badge = document.createElement('em')
    badge.className = 'ws-ts-badge'
    badge.textContent = 'TECH SUPPLIED'
    name.append(' ', badge)
  }
  const right = document.createElement('div'); right.className = 'ws-chip-right'
  let price
  if (isNamelessOther(line)) {
    // A nameless Other (created before 2026-12-10): the technician names and
    // prices it here, replacing this line only (ACC-SPEC, Other without a name).
    price = document.createElement('button'); price.type = 'button'
    price.className = 'ws-chip-price ws-chip-price--set'
    price.textContent = 'Set name & price'
    price.disabled = locked
    price.addEventListener('click', () => openOtherPriceForm(line))
  } else {
    price = document.createElement('span'); price.className = 'ws-chip-price'
    price.textContent = formatPrice(Number(line.price ?? 0) * (line.quantity ?? 1))
  }
  const del = document.createElement('button'); del.className = 'ws-chip-del'; del.textContent = '×'
  del.disabled = locked
  del.setAttribute('aria-label', `Remove ${name.textContent}`)
  del.addEventListener('click', () => {
    removeLocalVisitDraftItem(visit, line.id, itemRelations)
    afterItemChange(sectionIdForCategory(line.category))
  })
  right.append(price, del)
  row.append(name, right)
  return row
}

// The name + $ form for a nameless Other; ✓ replaces that line only.
function openOtherPriceForm (line, then = () => {}) {
  const entry = catalogItems.find(item => item.item_name === line.item_name)
  showCustomPriceModal(entry ?? line, ({ price, description }) => {
    if (setLocalVisitDraftItemPrice(visit, line.id, { price, description })) afterItemChange(sectionIdForCategory(line.category))
    then()
  })
}

// +Add sheet: search, the full catalog with price and usage, Add (this call
// only), ★ (keep in my template) and + Other.
function openAddSheet (category) {
  const tiles = buildTiles(catalogItems, category, itemRelations)
  const counts = tileUsage(tiles, accFix.usage)
  const overlay = makeOverlay()
  const modal = makeModal('Add item')
  modal.classList.add('ws-sheet')
  const close = () => { overlay.remove(); renderBody() }
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close() })

  const search = document.createElement('input')
  search.type = 'search'; search.className = 'ws-price-input'; search.placeholder = 'Search…'
  search.setAttribute('aria-label', 'Search the catalog')

  const other = document.createElement('div')
  other.className = 'ws-other-row'
  const desc = document.createElement('input')
  desc.type = 'text'; desc.className = 'ws-price-input ws-other-desc'; desc.placeholder = '+ Other — description'
  desc.setAttribute('aria-label', 'Other description')
  const amount = document.createElement('input')
  amount.type = 'number'; amount.min = '0'; amount.step = '0.01'; amount.inputMode = 'decimal'
  amount.className = 'ws-price-input ws-other-amount'; amount.placeholder = '$'
  amount.setAttribute('aria-label', 'Other price')
  const ok = document.createElement('button')
  ok.type = 'button'; ok.className = 'ws-other-ok'; ok.textContent = '✓'
  ok.setAttribute('aria-label', 'Add Other')
  ok.addEventListener('click', () => {
    const description = desc.value.trim()
    const price = parseFloat(amount.value)
    const otherItem = catalogItems.find(item => item.item_name === OTHER_ITEM[category])
    if (!otherItem || !description || !Number.isFinite(price) || price < 0) return
    overlay.remove()
    addItem(otherItem, category, 1, price, description)
  })
  other.append(desc, amount, ok)
  const otherNote = document.createElement('p')
  otherNote.className = 'ws-modal-note'
  otherNote.textContent = category === 'accessory'
    ? 'Other accessories are Tech supplied and never enter the catalog.'
    : 'Other fixes are added to this report only.'

  const list = document.createElement('div')
  list.className = 'ws-sheet-list'
  const renderList = () => {
    list.innerHTML = ''
    const template = accFixTemplate(category, tiles)
    const active = (visit._items ?? []).filter(i => i.category === category)
    const shown = new Set(visibleTiles(tiles, {
      templateKeys: template.keys,
      addedKeys: visit._accFixAdded?.[category] ?? [],
      selectedNames: active.map(i => i.item_name),
    }).map(tile => tile.key))
    for (const tile of sheetTiles(tiles, search.value)) {
      const row = document.createElement('div')
      row.className = 'ws-sheet-row'
      const name = document.createElement('div')
      name.className = 'ws-sheet-name'
      name.textContent = tile.label
      const meta = document.createElement('small')
      meta.textContent = `${tile.items[0].custom_price ? '$ —' : tilePriceLabel(tile)}${counts[tile.key] ? ` · used ${counts[tile.key]}×` : ''}`
      name.appendChild(meta)
      const pinned = template.keys.includes(tile.key)
      const star = document.createElement('button')
      star.type = 'button'; star.className = `ws-star${pinned ? ' ws-star--on' : ''}`; star.textContent = '★'
      star.setAttribute('aria-pressed', String(pinned))
      star.setAttribute('aria-label', `${pinned ? 'Remove' : 'Keep'} ${tile.label} ${pinned ? 'from' : 'in'} my template`)
      star.addEventListener('click', () => {
        const keys = pinned ? template.keys.filter(key => key !== tile.key) : [...template.keys, tile.key]
        setPinnedTemplate(category, keys)
        renderList()
      })
      const addBtn = document.createElement('button')
      addBtn.type = 'button'; addBtn.className = 'ws-sheet-add'
      addBtn.textContent = shown.has(tile.key) ? 'Shown' : 'Add'
      addBtn.disabled = shown.has(tile.key)
      addBtn.addEventListener('click', () => {
        visit._accFixAdded = { ...(visit._accFixAdded ?? {}), [category]: [...new Set([...(visit._accFixAdded?.[category] ?? []), tile.key])] }
        overlay.remove()
        if (tile.group) { openGroups.add(tile.key); persistCurrentDraft(); renderBody(); return }
        const item = tile.items[0]
        if (item.custom_price) { showCustomPriceModal(item, ({ price, description }) => addItem(item, category, 1, price, description)); persistCurrentDraft(); renderBody(); return }
        addItem(item, category)
      })
      row.append(name, star, addBtn)
      list.appendChild(row)
    }
  }
  search.addEventListener('input', renderList)
  renderList()

  const done = makeActions([{ label: 'Done', cls: 'secondary', fn: close }])
  modal.append(search, other, otherNote, list, done)
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function addItem (item, category, quantity, customPrice, description) {
  addLocalVisitDraftItem(visit, item, { quantity, price: customPrice, description, catalogItems, itemRelations, systemCount: systemNumbersOf(visit).length })
  afterItemChange(category === 'accessory' ? 'accessories' : 'fixes')
}

function showCustomPriceModal (item, onConfirm) {
  const overlay = makeOverlay()
  const modal = makeModal(item.item_name)
  const requiresDescription = item.item_name === 'Other' || item.item_name === 'Other Fix'
  let descriptionInput
  if (requiresDescription) {
    descriptionInput = document.createElement('input')
    descriptionInput.type = 'text'; descriptionInput.placeholder = 'Name (required)'; descriptionInput.className = 'ws-price-input'
    modal.appendChild(descriptionInput)
  }
  const input = document.createElement('input')
  input.type = 'number'; input.min = '0'; input.step = '0.01'
  input.placeholder = requiresDescription ? 'Price (blank = $0)' : 'Enter price'; input.className = 'ws-price-input'
  modal.appendChild(input)
  const actions = makeActions([
    { label: 'Cancel', cls: 'secondary', fn: () => overlay.remove() },
    { label: 'Add', cls: 'primary', fn: () => {
      const entry = readCustomPriceForm({ itemName: item.item_name, name: descriptionInput?.value, price: input.value })
      if (!entry) return
      overlay.remove(); onConfirm(entry)
    }},
  ])
  modal.appendChild(actions)
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
  setTimeout(() => (descriptionInput ?? input).focus(), 50)
}

// Weigh-In (W3): one system at a time, picked with the banner switcher.
// Lineset (ft · manufacturer · factory length), Charge and Readings panels.
// Spec: docs/fieldops/workspace/WEIGHIN-SPEC.md.
function weighInTarget () {
  const numbers = systemNumbersOf(visit)
  return numbers.includes(selectedSystem) ? selectedSystem : numbers[0]
}

function buildWeighInSection () {
  const wrap = document.createElement('div')
  wrap.className = 'ws-section-content'
  const target = weighInTarget()
  if (target != null) wrap.appendChild(buildWeighInPanel(target))
  const doneBtn = document.createElement('button')
  doneBtn.className = 'ws-done-btn'; doneBtn.textContent = 'Done'
  doneBtn.addEventListener('click', () => { visit._weighinDone = true; markSectionComplete('weighin') })
  wrap.appendChild(doneBtn)
  return wrap
}

// "+ New" manufacturer and "+ Custom" length while their value is still empty.
const weighInTyping = { maker: new Set(), length: new Set() }

function buildWeighInPanel (systemNum) {
  const panel = document.createElement('div')
  panel.className = 'ws-weighin-panel'
  const system = (visit.systems ?? []).find(s => Number(s.systemNumber) === systemNum)
  const outdoorModel = system?.outdoorModel ?? null
  const defaults = linesetDefaults({ manufacturers, chargeRules, equipment: equipmentCatalog, outdoorModel, refrigerant: system?.refrigerant })
  const saved = (visit._weighInData ?? []).find(data => Number(data.systemNumber ?? data.system_number) === systemNum) ?? {}
  // Defaults show until the technician enters something; only then is the
  // row saved (an untouched system must not overwrite the address's reading).
  const initialMakerName = saved.manufacturer !== undefined ? saved.manufacturer : defaults.manufacturer
  const initialRule = weighInTyping.maker.has(systemNum) ? null : findChargeRule(chargeRules, initialMakerName)
  const initialNeeds = ruleInputs(initialRule)
  const state = {
    ...saved,
    manufacturer: initialMakerName,
    factoryLengthFt: initialRule && !initialNeeds.factoryLength
      ? Number(initialRule.default_factory_length_ft)
      : (saved.factoryLengthFt ?? defaults.factoryLengthFt),
    liquidOd: initialNeeds.liquid ? (saved.liquidOd ?? DEFAULT_LIQUID_OD) : (saved.liquidOd ?? null),
    suctionOd: initialNeeds.suction ? (saved.suctionOd ?? null) : null,
    ozPerFt: saved.ozPerFt ?? defaults.ozPerFt,
    refrigerant: saved.refrigerant ?? defaults.refrigerant,
    oemSubcoolingGoal: saved.oemSubcoolingGoal ?? 10,
  }
  const makerNames = [...new Set([...chargeRules.map(r => r.manufacturer), ...manufacturers.map(m => m.name)])]
  const rule = weighInTyping.maker.has(systemNum) ? null : findChargeRule(chargeRules, state.manufacturer)
  const maker = findManufacturer(manufacturers, state.manufacturer)
  const knownMaker = Boolean(rule || maker)
  const newMaker = weighInTyping.maker.has(systemNum) || (state.manufacturer != null && !knownMaker)
  const activeRule = newMaker ? null : rule
  const needs = ruleInputs(activeRule)
  const customLength = needs.factoryLength && weighInTyping.length.has(systemNum)
  const askRefrigerant = newMaker || defaults.refrigerant == null

  const prevWeighIn = (visit._prev?.weighIn ?? []).find(data => Number(data.systemNumber ?? data.system_number) === systemNum) ?? null
  const prevBadges = {}
  const refs = {}
  const cell = (label, control, cls = '', fieldKey = null) => {
    const el = document.createElement('label'); el.className = `ws-wi-cell${cls ? ` ${cls}` : ''}`
    const caption = document.createElement('span'); caption.className = 'ws-wi-cap'; caption.textContent = label
    if (fieldKey && prevWeighIn) {
      const badge = document.createElement('span')
      badge.className = 'ws-prev-badge'
      badge.hidden = true
      caption.append(' ', badge)
      prevBadges[fieldKey] = badge
    }
    el.appendChild(caption); el.appendChild(control)
    return el
  }
  const numberInput = (key, { placeholder = '—', readOnly = false } = {}) => {
    const input = document.createElement('input')
    input.type = readOnly ? 'text' : 'number'; input.inputMode = 'decimal'
    input.className = `ws-wi-input${readOnly ? ' ws-wi-input--calc' : ''}`
    input.id = `wi-${systemNum}-${key}`; input.placeholder = placeholder
    if (readOnly) { input.readOnly = true; input.tabIndex = -1 } else if (state[key] != null) input.value = state[key]
    // At most one decimal while typing; oz/ft is a manufacturer rate (0.47) and keeps two.
    if (!readOnly && key !== 'ozPerFt') {
      input.addEventListener('input', () => { const kept = oneDecimal(input.value); if (kept !== input.value) input.value = kept })
    }
    refs[key] = input
    return input
  }
  const grid = (...cells) => {
    const el = document.createElement('div'); el.className = 'ws-wi-grid'
    cells.forEach(c => el.appendChild(c))
    return el
  }
  const head = (title, note) => {
    const el = document.createElement('div'); el.className = 'ws-panel-head'
    const t = document.createElement('span'); t.className = 'ws-panel-title'; t.textContent = title
    el.appendChild(t)
    if (note) { const n = document.createElement('span'); n.className = 'ws-panel-note'; n.textContent = note; el.appendChild(n) }
    return el
  }

  // ── Lineset ──
  panel.appendChild(head('Lineset', `System ${systemNum} · ${outdoorModel ?? '—'}`))
  let makerControl
  if (newMaker) {
    makerControl = document.createElement('div'); makerControl.className = 'ws-wi-maker'
    const text = document.createElement('input')
    text.type = 'text'; text.className = 'ws-wi-input'; text.placeholder = 'Type brand…'
    text.id = `wi-${systemNum}-manufacturer`; text.value = state.manufacturer ?? ''
    text.addEventListener('input', () => { state.manufacturer = text.value.trim() || null; refresh() })
    text.addEventListener('change', save)
    const back = document.createElement('button')
    back.type = 'button'; back.className = 'ws-wi-back'; back.textContent = '▾'
    back.setAttribute('aria-label', 'Back to the manufacturer list')
    back.addEventListener('click', () => {
      weighInTyping.maker.delete(systemNum)
      chooseMaker(defaults.manufacturer)
    })
    makerControl.appendChild(text); makerControl.appendChild(back)
  } else {
    makerControl = document.createElement('select')
    makerControl.className = 'ws-wi-input'; makerControl.id = `wi-${systemNum}-manufacturer`
    const options = [...(knownMaker ? [] : [['', '—']]), ...makerNames.map(name => [name, name]), ['__new', '+ New']]
    options.forEach(([value, text]) => {
      const opt = document.createElement('option'); opt.value = value; opt.textContent = text
      makerControl.appendChild(opt)
    })
    makerControl.value = activeRule?.manufacturer ?? maker?.name ?? ''
    makerControl.addEventListener('change', () => {
      if (makerControl.value === '__new') {
        weighInTyping.maker.add(systemNum)
        Object.assign(state, { manufacturer: null, ozPerFt: null, liquidOd: null, suctionOd: null })
        save(); renderBody()
        document.getElementById(`wi-${systemNum}-manufacturer`)?.focus()
        return
      }
      chooseMaker(makerControl.value || null)
    })
  }
  function chooseMaker (name) {
    const nextRule = findChargeRule(chargeRules, name)
    const nextMaker = findManufacturer(manufacturers, name)
    const nextNeeds = ruleInputs(nextRule)
    weighInTyping.length.delete(systemNum)
    Object.assign(state, {
      manufacturer: nextRule?.manufacturer ?? nextMaker?.name ?? null,
      ozPerFt: nextRule ? null : (nextMaker ? Number(nextMaker.oz_per_ft) : null),
      factoryLengthFt: nextRule ? Number(nextRule.default_factory_length_ft) : (nextMaker ? Number(nextMaker.default_length_ft) : state.factoryLengthFt),
      liquidOd: nextNeeds.liquid ? DEFAULT_LIQUID_OD : null,
      suctionOd: null,
      refrigerant: defaults.refrigerant ?? nextRule?.refrigerant ?? state.refrigerant,
    })
    save(); renderBody()
  }

  let lengthControl
  if (needs.factoryLength) {
    const lengthSel = document.createElement('select')
    lengthSel.className = 'ws-wi-input'; lengthSel.id = `wi-${systemNum}-factoryLength`
    lengthOptions(activeRule?.default_factory_length_ft ?? maker?.default_length_ft, state.factoryLengthFt).forEach(ft => {
      const opt = document.createElement('option'); opt.value = String(ft); opt.textContent = `${ft} ft`
      lengthSel.appendChild(opt)
    })
    const customOpt = document.createElement('option'); customOpt.value = '__custom'; customOpt.textContent = '+ Custom'
    lengthSel.appendChild(customOpt)
    lengthSel.value = customLength ? '__custom' : state.factoryLengthFt != null ? String(state.factoryLengthFt) : '__custom'
    lengthSel.addEventListener('change', () => {
      if (lengthSel.value === '__custom') {
        weighInTyping.length.add(systemNum)
        state.factoryLengthFt = null
      } else {
        weighInTyping.length.delete(systemNum)
        state.factoryLengthFt = Number(lengthSel.value)
      }
      save(); renderBody()
      if (lengthSel.value === '__custom') document.getElementById(`wi-${systemNum}-factoryLengthFt`)?.focus()
    })
    lengthControl = lengthSel
  } else {
    const fixedLen = document.createElement('input')
    fixedLen.type = 'text'; fixedLen.readOnly = true; fixedLen.tabIndex = -1
    fixedLen.className = 'ws-wi-input ws-wi-input--calc'
    fixedLen.id = `wi-${systemNum}-factoryLength`
    fixedLen.value = `${state.factoryLengthFt ?? activeRule.default_factory_length_ft} ft`
    lengthControl = fixedLen
  }

  const linesetRow = grid(
    cell('Lineset ft', numberInput('linesetLength'), '', 'linesetLength'),
    cell('Manufacturer', makerControl, '', 'manufacturer'),
    cell('Factory len', lengthControl, '', 'factoryLengthFt'),
  )
  linesetRow.classList.add('ws-wi-grid--line')
  panel.appendChild(linesetRow)

  if (needs.liquid) {
    const sizeCells = []
    const liquidSel = document.createElement('select')
    liquidSel.className = 'ws-wi-input'; liquidSel.id = `wi-${systemNum}-liquidOd`
    LIQUID_ODS.forEach(od => {
      const opt = document.createElement('option'); opt.value = od; opt.textContent = od
      liquidSel.appendChild(opt)
    })
    liquidSel.value = state.liquidOd || DEFAULT_LIQUID_OD
    state.liquidOd = liquidSel.value
    liquidSel.addEventListener('change', () => { state.liquidOd = liquidSel.value; refresh(); save() })
    sizeCells.push(cell('Liquid OD', liquidSel, '', 'liquidOd'))

    if (needs.suction) {
      const suctionSel = document.createElement('select')
      suctionSel.className = 'ws-wi-input'; suctionSel.id = `wi-${systemNum}-suctionOd`
      ;[['', '—'], ...SUCTION_ODS.map(od => [od, od])].forEach(([value, text]) => {
        const opt = document.createElement('option'); opt.value = value; opt.textContent = text
        suctionSel.appendChild(opt)
      })
      suctionSel.value = state.suctionOd ?? ''
      suctionSel.addEventListener('change', () => { state.suctionOd = suctionSel.value || null; refresh(); save() })
      sizeCells.push(cell('Suction OD', suctionSel, '', 'suctionOd'))
    }

    if (needs.tonnage) {
      const tons = equipmentTonnage(equipmentCatalog, outdoorModel)
      const tonEl = document.createElement('input')
      tonEl.type = 'text'; tonEl.readOnly = true; tonEl.tabIndex = -1
      tonEl.className = 'ws-wi-input ws-wi-input--calc'
      tonEl.id = `wi-${systemNum}-tonnage`
      tonEl.value = tons != null ? `${tons} ton` : '—'
      sizeCells.push(cell('Tonnage', tonEl))
    }

    panel.appendChild(grid(...sizeCells))
  }
  const extra = []
  if (newMaker) extra.push(cell('oz / ft', numberInput('ozPerFt', { placeholder: '0.6' }), '', 'ozPerFt'))
  if (askRefrigerant) {
    const ref = document.createElement('input')
    ref.type = 'text'; ref.className = 'ws-wi-input'; ref.placeholder = 'R-…'
    ref.id = `wi-${systemNum}-refrigerant`; ref.value = state.refrigerant ?? ''
    ref.addEventListener('input', () => { state.refrigerant = ref.value.trim() || null; refresh() })
    ref.addEventListener('change', save)
    extra.push(cell('Refrigerant', ref, '', 'refrigerant'))
  }
  if (customLength) extra.push(cell('Length ft', numberInput('factoryLengthFt', { placeholder: 'ft' }), '', 'factoryLengthFt'))
  if (extra.length) panel.appendChild(grid(...extra))
  const derived = document.createElement('p'); derived.className = 'ws-wi-derived'
  panel.appendChild(derived)

  // ── Charge ──
  panel.appendChild(head('Charge', 'oz unless noted'))
  const factoryTag = document.createElement('span'); factoryTag.className = 'ws-wi-tag'
  const factoryInput = numberInput('factoryChargeOz')
  const factoryCell = cell('Factory', factoryInput, '', 'factoryChargeOz')
  factoryCell.querySelector('.ws-wi-cap').appendChild(factoryTag)
  panel.appendChild(grid(factoryCell, cell('Approx adj', numberInput('approxAdjustOz', { readOnly: true })), cell('Adjusted', numberInput('adjustedOz'), '', 'adjustedOz')))
  const total = document.createElement('div'); total.className = 'ws-wi-total'
  const totalMain = document.createElement('b'); const totalSub = document.createElement('span')
  total.appendChild(totalMain); total.appendChild(totalSub)
  panel.appendChild(total)

  // ── Readings ──
  panel.appendChild(head('Readings', '°F'))
  panel.appendChild(grid(cell('Liquid', numberInput('liquidLineTemp'), '', 'liquidLineTemp'), cell('Suction', numberInput('suctionLineTemp'), '', 'suctionLineTemp'), cell('Cond sat', numberInput('condenserSatTemp'), '', 'condenserSatTemp')))
  panel.appendChild(grid(cell('Subcooling', numberInput('subcoolingValue', { readOnly: true })), cell('OEM SC goal', numberInput('oemSubcoolingGoal'), '', 'oemSubcoolingGoal'), cell('SC deviation', numberInput('subcoolingDeviation', { readOnly: true }))))
  panel.appendChild(grid(cell('Fan CFM', numberInput('fanSpeedCfm'), '', 'fanSpeedCfm')))

  // Typed numbers update the state and the derived values as they change;
  // the row is saved when a field is left.
  ;['linesetLength', 'ozPerFt', 'factoryLengthFt', 'adjustedOz', 'liquidLineTemp', 'suctionLineTemp', 'condenserSatTemp', 'oemSubcoolingGoal', 'fanSpeedCfm'].forEach(key => {
    const input = refs[key]
    if (!input) return
    input.addEventListener('input', () => { state[key] = input.value === '' ? null : Number(input.value); refresh() })
    input.addEventListener('change', save)
  })
  // Typing a factory charge marks it edited; clearing it returns to the catalog value.
  factoryInput.addEventListener('input', () => {
    if (factoryInput.value === '') { state.factoryChargeSource = null; state.factoryChargeOz = null }
    else { state.factoryChargeSource = 'edited'; state.factoryChargeOz = Number(factoryInput.value) }
    refresh({ keepFactory: true })
  })
  factoryInput.addEventListener('change', () => { refresh(); save() })

  function refresh ({ keepFactory = false } = {}) {
    if (state.factoryChargeSource !== 'edited') {
      state.factoryChargeOz = catalogCharge(equipmentCatalog, outdoorModel, state.manufacturer, state.factoryLengthFt)
      state.factoryChargeSource = state.factoryChargeOz != null ? 'catalog' : null
      if (!keepFactory) factoryInput.value = state.factoryChargeOz ?? ''
    }
    factoryTag.textContent = state.factoryChargeSource ? ` · ${state.factoryChargeSource}` : ''
    const calc = weighInCharge({
      rule: activeRule,
      equipment: equipmentCatalog,
      outdoorModel,
      linesetLength: state.linesetLength,
      factoryLengthFt: state.factoryLengthFt,
      liquidOd: state.liquidOd,
      suctionOd: state.suctionOd,
      ozPerFt: state.ozPerFt,
      isNew: newMaker,
      rulesLoaded: chargeRules.length > 0,
    })
    state.approxAdjustOz = calc.approxAdjustOz
    if (activeRule) state.ozPerFt = calc.rate
    state.subcoolingValue = subcooling(state.condenserSatTemp, state.liquidLineTemp)
    state.subcoolingDeviation = scDeviation(state.subcoolingValue, state.oemSubcoolingGoal ?? 10)
    refs.approxAdjustOz.value = state.approxAdjustOz == null ? '—' : signed(state.approxAdjustOz)
    refs.subcoolingValue.value = state.subcoolingValue == null ? '—' : minus(state.subcoolingValue)
    refs.subcoolingDeviation.value = state.subcoolingDeviation == null ? '—' : signed(state.subcoolingDeviation)

    const parts = []
    if (needs.liquid && state.liquidOd) {
      parts.push(needs.suction && state.suctionOd ? `${state.liquidOd}×${state.suctionOd}` : state.liquidOd)
    }
    if (calc.tonnage != null) parts.push(`${calc.tonnage} ton`)
    if (calc.rate != null) parts.push(`${calc.rate} oz/ft`)
    else if (newMaker && state.ozPerFt != null) parts.push(`${state.ozPerFt} oz/ft`)
    parts.push(`baseline ${state.factoryLengthFt ?? '—'} ft`)
    derived.textContent = parts.join(' · ')
    if (state.refrigerant) {
      const badge = document.createElement('span'); badge.className = 'ws-wi-ref'; badge.textContent = state.refrigerant
      derived.appendChild(badge)
    }
    if (calc.breakdown) {
      const line = document.createElement('span'); line.className = 'ws-wi-derived-line'
      line.textContent = calc.breakdown
      derived.appendChild(line)
    }
    if (calc.removalText) {
      const rem = document.createElement('span'); rem.className = 'ws-wi-remove'
      rem.textContent = calc.removalText
      derived.appendChild(rem)
    }
    if (calc.note) {
      const noteEl = document.createElement('span'); noteEl.className = 'ws-wi-note'
      noteEl.textContent = calc.note
      derived.appendChild(noteEl)
    }
    if (calc.warning) {
      const warn = document.createElement('span'); warn.className = 'ws-wi-warn'
      warn.textContent = calc.warning
      derived.appendChild(warn)
    }

    const totalOz = newTotalOz(state.factoryChargeOz, state.adjustedOz)
    totalMain.textContent = totalOz == null ? '—' : formatLbOz(totalOz)
    totalSub.textContent = totalOz != null ? `${totalOz} oz · new total charge`
      : state.factoryChargeOz == null ? 'Enter factory charge' : 'New total charge (enter Adjusted)'

    for (const [key, badge] of Object.entries(prevBadges)) {
      const diff = prevBadgeState(prevWeighIn?.[key], state[key])
      badge.hidden = !diff
      if (diff) {
        badge.className = `ws-prev-badge ws-prev-badge--${diff}`
        badge.textContent = diff === 'edited' ? 'Edited' : 'Prev'
      }
    }
  }

  async function save () {
    const row = { ...state, factoryLineConfig: null, systemNumber: systemNum }
    delete row.system_number
    visit._weighInData = [
      ...(visit._weighInData ?? []).filter(data => Number(data.systemNumber ?? data.system_number) !== systemNum),
      row,
    ]
    document.getElementById('ws-active-job-banner')?.replaceWith(buildActiveJobBanner())
    await persistCurrentDraft()
  }

  refresh()

  // Scale/Fan photos — per-system, per WEIGHIN-SPEC.md
  const photoSep = document.createElement('p'); photoSep.className='ws-weighin-label'; photoSep.textContent='Compliance Photos'
  panel.appendChild(photoSep)
  const photoGrid = document.createElement('div'); photoGrid.className='ws-btn-grid'
  const prevPhotos = visit._prev?.photos ?? []
  ;['SCALE', 'FAN'].forEach(tag => {
    const cell = document.createElement('div'); cell.className='ws-photo-cell'
    const btn = document.createElement('button'); btn.className='ws-item-btn'; btn.textContent=tag
    const hasCurrent = Boolean(visit._weighInPhotos?.[`${systemNum}-${tag}`])
    const hasPrev = prevPhotos.some(p => p.tag === tag && Number(p.systemNumber) === Number(systemNum))
    if (hasCurrent) btn.classList.add('ws-item-btn--active')
    else if (hasPrev) btn.appendChild(makePrevBadge('prev'))
    btn.addEventListener('click', () => captureWeighInPhoto(tag, systemNum, btn))
    cell.append(btn, buildPhotoNote(lastPhotoRef(tag, systemNum)))
    photoGrid.appendChild(cell)
  })
  panel.appendChild(photoGrid)

  return panel
}

function captureWeighInPhoto (tag, systemNum, btn) {
  pickPhoto(`${tag} photo`, async (file) => {
    btn.classList.add('ws-item-btn--active')
    const coords = await locateNewPhoto()
    const compressed = await compressImage(file)
    const category = tag === 'SCALE' ? 'weigh_in_scale' : 'fan_speed'
    try {
      const ref = await keepPhoto({
        visitId: visit.id, technicianId: getActiveTechnicianId() ?? visit.technicianId,
        blob: compressed, fileName: file.name, tag, category, systemNumber: Number(systemNum),
        street: visit.address?.street, lat: coords?.lat ?? null, lon: coords?.lon ?? null,
      })
      const located = withPhotoLocation(ref, coords)
      visit.evidenceRefs = [...(visit.evidenceRefs ?? []), located]
      btn.querySelector('.ws-prev-badge')?.remove()
      btn.nextElementSibling?.replaceWith(buildPhotoNote(located))
      visit._photoCount = (visit._photoCount ?? 0) + 1
      visit._weighInPhotos = visit._weighInPhotos ?? {}
      visit._weighInPhotos[`${systemNum}-${tag}`] = true
      await persistCurrentDraft({ touch: false })
      void uploadPendingPhotos()
    } catch (err) { console.error('Weigh-in photo could not be saved:', err); btn.classList.remove('ws-item-btn--active') }
  })
}

// Photo location (PHOTOS-GPS-INTEGRATIONS.md, Call location): the call
// location, else the phone's location now, else none (a warning, never a block).
function locateNewPhoto () {
  return photoLocation({ callLocation: visit.location, phonePosition: () => (gps.denied ? null : readPhonePosition()) })
}

function withPhotoLocation (ref, location) {
  return location ? { ...ref, location } : { ...ref, noLocation: true }
}

function lastPhotoRef (tag, systemNum = null) {
  return [...(visit.evidenceRefs ?? [])].reverse()
    .find(ref => ref.tag === tag && (systemNum == null || Number(ref.systemNumber) === Number(systemNum)))
}

// Where the photo's location came from; a note with a point opens Maps.
function buildPhotoNote (ref) {
  const location = ref?.location ?? (ref?.noLocation ? { source: 'missing' } : null)
  const hasPoint = location?.lat != null && location?.lon != null
  const note = document.createElement(hasPoint ? 'button' : 'span')
  note.className = 'ws-photo-loc'
  note.textContent = photoLocationNote(location)
  if (hasPoint) {
    note.type = 'button'
    note.addEventListener('click', e => { e.stopPropagation(); window.open(mapsUrl(location), '_blank') })
  }
  return note
}

// Every photo button: Camera, or Choose file (the file picker keeps EXIF GPS,
// which Android's photo picker strips). Only images are kept.
function pickPhoto (title, onFile) {
  const overlay = makeOverlay()
  const modal = makeModal(title)
  const open = (fromFile) => {
    overlay.remove()
    const input = document.createElement('input')
    input.type = 'file'
    if (fromFile) input.accept = '*/*'
    else { input.accept = 'image/*'; input.capture = 'environment' }
    input.addEventListener('change', () => {
      const file = input.files[0]; if (!file) return
      if (!isImageFile(file)) { showNotAPhoto(file.name); return }
      onFile(file)
    })
    input.click()
  }
  modal.appendChild(makeActions([
    { label: 'Cancel', cls: 'secondary', fn: () => overlay.remove() },
    { label: 'Choose file', cls: 'secondary', fn: () => open(true) },
    { label: 'Camera', cls: 'primary', fn: () => open(false) },
  ]))
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function showNotAPhoto (fileName) {
  const overlay = makeOverlay()
  const modal = makeModal('Not a photo')
  const note = document.createElement('p'); note.className = 'ws-modal-note'
  note.textContent = `${fileName} is not an image. Choose a photo file.`
  modal.appendChild(note)
  modal.appendChild(makeActions([{ label: 'OK', cls: 'primary', fn: () => overlay.remove() }]))
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function buildStartupChecklistSection () {
  const wrap = document.createElement('div'); wrap.className='ws-section-content'
  CHECKLIST_ITEMS.forEach(item => wrap.appendChild(buildChecklistItemRow(item)))
  const doneBtn = document.createElement('button')
  doneBtn.className='ws-done-btn'; doneBtn.textContent='Done'
  doneBtn.addEventListener('click', () => markSectionComplete('startup'))
  wrap.appendChild(doneBtn)
  return wrap
}

function buildChecklistItemRow (item) {
  const answer = visit._checklist?.[item.key] ?? null
  const prevAnswer = visit._prev?.checklist?.[item.key] ?? null
  const badge = makePrevBadge(prevBadgeState(prevAnswer, answer))
  const wrap = document.createElement('div'); wrap.className='ws-check-item'
  const row = document.createElement('div'); row.className='ws-check-row'
  const lbl = document.createElement('span'); lbl.className='ws-check-label'; lbl.textContent=item.label
  if (badge) lbl.append(' ', badge)
  const btnGroup = document.createElement('div'); btnGroup.className='ws-check-btns'
  ;[['yes','Yes'],['no','No']].forEach(([val, txt]) => {
    const btn = document.createElement('button')
    btn.className = `ws-check-btn${answer === val ? ' ws-check-btn--active' : ''}`
    btn.textContent = txt
    btn.addEventListener('click', () => {
      toggleLocalVisitDraftChecklist(visit, item.key, val)
      persistCurrentDraft({ touch: false })
      refreshSection('startup')
    })
    btnGroup.appendChild(btn)
  })
  row.appendChild(lbl); row.appendChild(btnGroup); wrap.appendChild(row)
  if (item.reminder) {
    const reminder = document.createElement('p'); reminder.className='ws-check-reminder'; reminder.textContent=item.reminder
    wrap.appendChild(reminder)
  }
  if (answer === 'no' && !item.noPhoto) {
    const photoRow = document.createElement('div'); photoRow.className='ws-check-photo-row'
    const photoBtn = document.createElement('button'); photoBtn.className='ws-check-photo-btn'
    const count = visit._checklistPhotoCounts?.[item.key] ?? 0
    photoBtn.textContent = count > 0 ? `📷 ${count} photo${count !== 1 ? 's' : ''}` : '📷 Add photo'
    photoBtn.addEventListener('click', () => captureStartupItemPhoto(item.key, photoBtn))
    photoRow.append(photoBtn, buildPhotoNote(lastPhotoRef(item.key.toUpperCase()))); wrap.appendChild(photoRow)
  }
  return wrap
}

function captureStartupItemPhoto (itemKey, btn) {
  pickPhoto('Add photo', async (file) => {
    const coords = await locateNewPhoto()
    const compressed = await compressImage(file)
    try {
      const ref = await keepPhoto({
        visitId: visit.id, technicianId: getActiveTechnicianId() ?? visit.technicianId,
        blob: compressed, fileName: file.name, tag: itemKey.toUpperCase(), category: 'site_evidence',
        street: visit.address?.street, lat: coords?.lat ?? null, lon: coords?.lon ?? null,
      })
      const located = withPhotoLocation(ref, coords)
      visit.evidenceRefs = [...(visit.evidenceRefs ?? []), located]
      btn.querySelector('.ws-prev-badge')?.remove()
      btn.nextElementSibling?.replaceWith(buildPhotoNote(located))
      visit._checklistPhotoCounts = visit._checklistPhotoCounts ?? {}
      visit._checklistPhotoCounts[itemKey] = (visit._checklistPhotoCounts[itemKey] ?? 0) + 1
      visit._photoCount = (visit._photoCount ?? 0) + 1
      const count = visit._checklistPhotoCounts[itemKey]
      btn.textContent = `📷 ${count} photo${count !== 1 ? 's' : ''}`
      await persistCurrentDraft({ touch: false })
      void uploadPendingPhotos()
    } catch (err) { console.error('Checklist photo could not be saved:', err) }
  })
}

function buildNotesSection () {
  const wrap = document.createElement('div'); wrap.className = 'ws-section-content'
  const textarea = document.createElement('textarea')
  textarea.className = 'ws-notes-input'; textarea.placeholder = 'Field notes, observations…'
  textarea.value = visit.notes ?? ''; textarea.rows = 5
  textarea.addEventListener('input', () => {
    updateLocalVisitDraftNotes(visit, textarea.value)
    scheduleNotesDraftSave()
  })
  textarea.addEventListener('blur', async () => {
    updateLocalVisitDraftNotes(visit, textarea.value)
    await flushNotesDraftSave()
  })
  wrap.appendChild(textarea)

  const addBar = document.createElement('div')
  addBar.className = 'ws-batch-bar'
  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = 'image/*'
  fileInput.multiple = true
  fileInput.hidden = true

  const addBtn = document.createElement('button')
  addBtn.type = 'button'
  addBtn.className = 'ws-batch-add-btn'
  addBtn.textContent = '+ Add photos'
  addBtn.addEventListener('click', () => fileInput.click())

  const grid = document.createElement('div')
  grid.className = 'ws-batch-grid'
  grid.id = 'ws-batch-grid'

  fileInput.addEventListener('change', async () => {
    const files = Array.from(fileInput.files ?? [])
    fileInput.value = ''
    if (!files.length) return
    addBtn.disabled = true
    try {
      const coords = await locateNewPhoto()
      const startIndex = (visit.evidenceRefs ?? []).filter(r => r.tag === 'NOTE_PHOTO').length + 1
      await batchKeepPhotos({
        files,
        visitId: visit.id,
        street: visit.address?.street ?? '',
        technicianId: getActiveTechnicianId() ?? visit.technicianId,
        coords,
        startIndex,
        onSaved: (ref, blob) => {
          const located = withPhotoLocation(ref, coords)
          visit.evidenceRefs = [...(visit.evidenceRefs ?? []), located]
          visit._photoCount = (visit._photoCount ?? 0) + 1
          const url = URL.createObjectURL(blob)
          notePhotoUrls.set(ref.id, url)
          notePhotoLocalMeta.set(ref.id, { pendingUpload: true })
          grid.appendChild(buildBatchPhotoCard(located, url, true))
          void persistCurrentDraft({ touch: false })
        },
      })
      void uploadPendingPhotos()
    } catch (err) {
      console.error('Notes batch photos failed:', err)
    } finally {
      addBtn.disabled = false
    }
  })

  addBar.append(addBtn, fileInput)
  wrap.appendChild(addBar)
  wrap.appendChild(grid)

  // Hydrate existing NOTE_PHOTO entries from IndexedDB (with server fallback).
  const noteRefs = (visit.evidenceRefs ?? []).filter(r => r.tag === 'NOTE_PHOTO')
  if (noteRefs.length > 0) {
    void getPhotosForVisit(visit.id, getActiveTechnicianId() ?? visit.technicianId)
      .then(records => {
        if (!document.getElementById('ws-batch-grid')) return
        const byId = new Map(records.map(r => [r.photoId, r]))
        grid.innerHTML = ''
        noteRefs.forEach(ref => {
          const rec = byId.get(ref.id)
          let url = notePhotoUrls.get(ref.id) ?? null
          if (!url && rec?.blob) {
            url = URL.createObjectURL(rec.blob)
            notePhotoUrls.set(ref.id, url)
          }
          if (!url) url = `/api/visits/${visit.id}/photos/${ref.id}`
          const isPending = rec ? rec.pendingUpload === true : !ref.storedAt
          notePhotoLocalMeta.set(ref.id, { pendingUpload: isPending })
          grid.appendChild(buildBatchPhotoCard(ref, url, isPending))
        })
      })
      .catch(() => {})
  }

  const doneBtn = document.createElement('button')
  doneBtn.className = 'ws-done-btn'; doneBtn.textContent = 'Done'
  doneBtn.addEventListener('click', () => markSectionComplete('notes'))
  wrap.appendChild(doneBtn)
  return wrap
}

function buildBatchPhotoCard (ref, imgUrl, isPending) {
  const card = document.createElement('div')
  card.className = 'ws-batch-card'
  card.dataset.notePhotoCard = ref.id

  const thumbWrap = document.createElement('div')
  thumbWrap.className = 'ws-batch-thumb-wrap'

  const img = document.createElement('img')
  img.className = 'ws-batch-thumb'
  img.src = imgUrl
  img.alt = ref.label || ref.slug || 'Visit photo'
  img.addEventListener('click', () => openPhotoPreview(imgUrl, ref.label || ref.slug || 'Photo'))

  const liveState = getPhotoUploadState(ref.id)
  const initialStatus = liveState ?? (isPending ? 'pending' : 'uploaded')
  const statusBtn = document.createElement('button')
  statusBtn.type = 'button'
  statusBtn.className = `ws-batch-status ws-batch-status--${initialStatus}`
  statusBtn.dataset.notePhotoStatus = ref.id
  statusBtn.textContent = initialStatus === 'uploaded' ? '✓' : initialStatus === 'uploading' ? '↑' : initialStatus === 'error' ? '✕' : '•'
  statusBtn.setAttribute('aria-label',
    initialStatus === 'uploaded' ? 'Uploaded with server GPS'
      : initialStatus === 'uploading' ? 'Uploading'
        : initialStatus === 'error' ? 'Upload failed — tap to retry'
          : 'Pending upload')
  statusBtn.addEventListener('click', e => {
    e.stopPropagation()
    if (statusBtn.classList.contains('ws-batch-status--error') || statusBtn.classList.contains('ws-batch-status--pending')) {
      void uploadPendingPhotos()
    }
  })

  const removeBtn = document.createElement('button')
  removeBtn.type = 'button'
  removeBtn.className = 'ws-batch-remove'
  removeBtn.textContent = '×'
  removeBtn.setAttribute('aria-label', 'Remove photo')
  removeBtn.addEventListener('click', async e => {
    e.stopPropagation()
    const oldUrl = notePhotoUrls.get(ref.id)
    if (oldUrl) {
      try { URL.revokeObjectURL(oldUrl) } catch {}
      notePhotoUrls.delete(ref.id)
    }
    notePhotoLocalMeta.delete(ref.id)
    card.remove()
    visit.evidenceRefs = (visit.evidenceRefs ?? []).filter(r => r.id !== ref.id)
    visit._photoCount = Math.max(0, (visit._photoCount ?? 1) - 1)
    visit._pendingPhotoDeletes = [...new Set([...(visit._pendingPhotoDeletes ?? []), ref.id])]
    queuePhotoDelete(visit.id, ref.id)
    await deleteLocalPhotos([ref.id]).catch(() => {})
    await persistCurrentDraft({ touch: false })
    if (navigator.onLine !== false) {
      const delPromise = flushPendingPhotoDeletes(visit)
        .then(() => persistCurrentDraft({ touch: false }))
        .catch(() => {})
        .finally(() => { pendingPhotoDeleteRequests.delete(delPromise) })
      pendingPhotoDeleteRequests.add(delPromise)
    }
  })

  thumbWrap.append(img, statusBtn, removeBtn)
  card.appendChild(thumbWrap)

  // Compact label control: free-text input active by default + optional Sys1..N dropdown
  const labelRow = document.createElement('div')
  labelRow.className = 'ws-batch-label-row'
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'ws-batch-label-input'
  input.placeholder = 'Label…'
  input.value = ref.label ?? ''

  const commitLabel = async (nextLabel) => {
    const clean = String(nextLabel ?? '').trim()
    const index = Math.max(1, (visit.evidenceRefs ?? []).filter(r => r.tag === 'NOTE_PHOTO').findIndex(r => r.id === ref.id) + 1)
    const slug = photoLabelSlug(visit.address?.street ?? '', clean, index)
    ref.label = clean || null
    ref.slug = slug
    visit.evidenceRefs = (visit.evidenceRefs ?? []).map(r => (r.id === ref.id ? { ...r, label: ref.label, slug } : r))
    await updateLocalPhotoMeta(ref.id, { label: ref.label, slug }, getActiveTechnicianId() ?? visit.technicianId).catch(() => {})
    await persistCurrentDraft({ touch: false })
    if (navigator.onLine !== false) {
      const patchPromise = api.patch(`/visits/${visit.id}/photos/${ref.id}`, { label: ref.label, slug })
        .catch(() => {})
        .finally(() => { pendingPhotoMetaPatches.delete(patchPromise) })
      pendingPhotoMetaPatches.add(patchPromise)
    }
  }

  input.addEventListener('change', () => { void commitLabel(input.value) })
  input.addEventListener('blur', () => { void commitLabel(input.value) })
  labelRow.appendChild(input)

  const sysCount = Math.max(1, systemNumbersOf(visit).length)
  if (sysCount > 1) {
    const sysSelect = document.createElement('select')
    sysSelect.className = 'ws-batch-sys-select'
    sysSelect.setAttribute('aria-label', 'Select system label')
    const placeholder = document.createElement('option')
    placeholder.value = ''
    placeholder.textContent = '▾'
    sysSelect.appendChild(placeholder)
    systemNumbersOf(visit).forEach(num => {
      const opt = document.createElement('option')
      opt.value = `Sys${num}`
      opt.textContent = `Sys${num}`
      sysSelect.appendChild(opt)
    })
    sysSelect.addEventListener('change', () => {
      if (!sysSelect.value) return
      input.value = sysSelect.value
      sysSelect.value = ''
      void commitLabel(input.value)
    })
    labelRow.appendChild(sysSelect)
  }

  card.appendChild(labelRow)
  return card
}

function openPhotoPreview (url, alt) {
  const overlay = makeOverlay()
  overlay.className = 'ws-modal-overlay ws-photo-preview-overlay'
  const img = document.createElement('img')
  img.src = url
  img.alt = alt
  img.className = 'ws-photo-preview-img'
  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'ws-photo-preview-close'
  closeBtn.textContent = '×'
  closeBtn.setAttribute('aria-label', 'Close preview')
  closeBtn.addEventListener('click', () => overlay.remove())
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove() })
  overlay.append(img, closeBtn)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function buildChecklistSection () {
  const wrap = document.createElement('div'); wrap.className='ws-section-content'
  const genBtn = document.createElement('button')
  genBtn.className='ws-done-btn ws-done-btn--generate'; genBtn.textContent='Generate Report'
  genBtn.addEventListener('click', openGenerateModal)
  wrap.appendChild(genBtn)
  return wrap
}

async function compressImage (file, maxPx=1600, quality=0.8) {
  return new Promise(resolve => {
    const img = new Image(); const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = img.width * scale; canvas.height = img.height * scale
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(blob => resolve(blob ?? file), 'image/jpeg', quality)
    }
    img.onerror = () => resolve(file); img.src = url
  })
}

function loadGpsState () {
  try {
    const raw = sessionStorage.getItem(GPS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

function saveGpsState () {
  try { sessionStorage.setItem(GPS_STORAGE_KEY, JSON.stringify(gps)) } catch {}
}

function requestGps () {
  if (!navigator.geolocation || gps.denied) return
  showGpsPrompt()
}

function showGpsPrompt () {
  const overlay = makeOverlay()
  const modal = makeModal('Location Access')
  const note = document.createElement('p'); note.className = 'ws-modal-note'
  note.textContent = 'Location is used to embed GPS coordinates in SCALE and FAN photos for compliance records.'
  const actions = makeActions([
    { label: 'Skip',  cls: 'secondary', fn: () => { gps.denied = true; saveGpsState(); overlay.remove() } },
    { label: 'Allow', cls: 'primary',   fn: () => {
      overlay.remove()
      navigator.geolocation.getCurrentPosition(
        pos => {
          gps.lat    = pos.coords.latitude.toFixed(6)
          gps.lon    = pos.coords.longitude.toFixed(6)
          gps.source = 'device'
          saveGpsState()
        },
        () => { gps.denied = true; saveGpsState() },
        { enableHighAccuracy: true, timeout: 8000 }
      )
    }},
  ])
  modal.appendChild(note); modal.appendChild(actions)
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function buildChecklistAnswers () {
  return CHECKLIST_ITEMS
    .filter(item => visit._checklist?.[item.key] != null)
    .map(item => ({
      item: item.key,
      answer: visit._checklist[item.key],
      photoCount: visit._checklistPhotoCounts?.[item.key] ?? 0,
      reportText: visit._checklist[item.key] === 'no' ? item.reportText : null,
    }))
}

async function openGenerateModal () {
  const notesInput = document.querySelector('.ws-notes-input')
  if (notesInput && notesInput.value !== (visit.notes ?? '')) {
    updateLocalVisitDraftNotes(visit, notesInput.value)
  }
  await flushNotesDraftSave()
  if (isCancelMode() && isCancelJustificationMissing({ notes: visit.notes, checklist: visit._checklist })) {
    showCancelJustificationBlock()
    return
  }
  repriceVisit()
  await persistCurrentDraft({ touch: false })
  if (!isCancelMode()) {
    const numbers = systemNumbersOf(visit)
    const missing = missingServiceSystems(visit._service, numbers)
    if (missing.length) {
      showServiceMissingBlock(numbers.length > 1 ? `System ${missing.join(', ')}: no service selected` : 'No service selected')
      return
    }
  }
  const namelessOther = (visit._items ?? []).find(isNamelessOther)
  if (namelessOther) { showNamelessOtherPrompt(namelessOther); return }
  openGenerateModalDirect().catch(err => console.error('Could not open the report review:', err))
}

// INV-02: an Other from Dispatch still at $0 has no description, which the
// server rejects. Only Set name & price or Remove line; then Generate Report goes on.
function showNamelessOtherPrompt (line) {
  const overlay = makeOverlay()
  const modal = makeModal('Other without a name')
  const note = document.createElement('p'); note.className = 'ws-modal-note'
  note.textContent = 'An "Other" on this call has no name. Set its name and price, or remove the line, to generate this report.'
  const resume = () => { openGenerateModal().catch(err => console.error('Could not open the report review:', err)) }
  modal.appendChild(note)
  modal.appendChild(makeActions([
    { label: 'Remove line', cls: 'secondary', fn: () => {
      overlay.remove()
      removeLocalVisitDraftItem(visit, line.id, itemRelations)
      afterItemChange(sectionIdForCategory(line.category))
      resume()
    } },
    { label: 'Set name & price', cls: 'primary', fn: () => { overlay.remove(); openOtherPriceForm(line, resume) } },
  ]))
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

// Leaving Weigh-In with missing data: informational, never blocking.
function showWeighInLeaveDialog (warnings, stepId) {
  const overlay = makeOverlay()
  const modal = makeModal('Weigh-In incomplete')
  const note = document.createElement('p'); note.className = 'ws-modal-note'
  note.textContent = `Missing: ${warnings.join('; ')}. The report will be sent incomplete.`
  modal.appendChild(note)
  modal.appendChild(makeActions([
    { label: 'Back', cls: 'secondary', fn: () => overlay.remove() },
    { label: 'Continue anyway', cls: 'primary', fn: () => { overlay.remove(); goToStep(stepId, { weighInAcknowledged: true }) } },
  ]))
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function showServiceMissingBlock (message) {
  const overlay = makeOverlay()
  const modal = makeModal('Service missing')
  const note = document.createElement('p'); note.className = 'ws-modal-note'
  note.textContent = `${message}. Choose a service, or Drive Run, before generating this report.`
  const actions = makeActions([
    { label: 'Go to Service', cls: 'primary', fn: () => { overlay.remove(); goToStep('service') } },
  ])
  modal.appendChild(note); modal.appendChild(actions)
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function showCancelJustificationBlock () {
  const overlay = makeOverlay()
  const modal = makeModal('Add Notes or Checklist')
  const note = document.createElement('p'); note.className='ws-modal-note'
  note.textContent = 'Add a note or answer at least one checklist item before generating this report.'
  const actions = makeActions([
    { label: 'OK', cls: 'primary', fn: () => overlay.remove() },
  ])
  modal.appendChild(note); modal.appendChild(actions)
  overlay.appendChild(modal)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

// W4: Generate Report opens the receipt the Report will carry, stamped DRAFT,
// with Edit (back to the Workspace) and Confirm & send.
async function openGenerateModalDirect () {
  const activeTechnicianId = getActiveTechnicianId() ?? visit.technicianId
  await persistCurrentDraft({ touch: false })
  const draft = await getLocalVisitDraft(visit.id, activeTechnicianId) ?? visit
  const checklistAnswers = buildChecklistAnswers()
  const preview = createCompletionSnapshot(draft, { checklistAnswers, technicianId: activeTechnicianId })

  const overlay = document.createElement('div'); overlay.className = 'ws-review'
  const title = document.createElement('h2'); title.className = 'ws-review-title'; title.textContent = 'Review before sending'
  overlay.appendChild(title)
  overlay.appendChild(Receipt(receiptModel(preview, {
    catalog: { services: catalogServices, items: catalogItems },
    technicianName: technicianName(),
  }), { draft: true }))
  const actions = makeActions([
    { label: 'Edit', cls: 'secondary', fn: () => overlay.remove() },
    { label: 'Confirm & send', cls: 'primary', fn: async (btn) => {
      btn.disabled=true; btn.textContent='Saving report…'
      try {
        if (pendingPhotoMetaPatches.size > 0) {
          await Promise.allSettled([...pendingPhotoMetaPatches])
        }
        if (pendingPhotoDeleteRequests.size > 0) {
          await Promise.allSettled([...pendingPhotoDeleteRequests])
        }
        if ((visit._pendingPhotoDeletes ?? []).length > 0 && navigator.onLine !== false) {
          await flushPendingPhotoDeletes(visit).catch(() => {})
          await persistCurrentDraft({ touch: false })
        }
        // Persist the immutable submission before any transport attempt. A
        // retry will use this record, never the mutable Workspace draft.
        const submission = await createPendingCompletionSubmission(draft, { checklistAnswers, technicianId: activeTechnicianId })
        await deliverWithoutBlocking(submission, { activeTechnicianId })
        overlay.remove()
        sessionStorage.removeItem('workspace:visitId')
        window.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: '/reports' } }))
      } catch (err) {
        btn.disabled=false; btn.textContent='Confirm & send'
        console.error('Could not save report locally:', err)
      }
    }},
  ])
  overlay.appendChild(actions)
  const note = document.createElement('p'); note.className='ws-modal-note ws-review-note'
  note.textContent = 'Corrections require a request after sending.'
  overlay.appendChild(note)
  document.getElementById('ws-screen')?.appendChild(overlay)
}

function technicianName () {
  try { return JSON.parse(localStorage.getItem('technician') ?? 'null')?.name ?? null } catch { return null }
}

// Called by the (unchanged) content-builder functions after a data change.
// sectionId may be a pre-merge id (e.g. 'thermostat', 'startup') — map it to
// the step that now owns it and re-render if that step is the one showing.
function refreshSection (sectionId) {
  // Legacy mutation handlers update the same runtime draft before they
  // re-render. Persist that authoritative local state without recalculating.
  persistCurrentDraft({ touch: false })
  const stepId = SECTION_TO_STEP[sectionId] ?? sectionId
  if (stepId === activeStep) renderBody()
}

function persistCurrentDraft ({ touch = true } = {}) {
  if (!visit) return Promise.resolve()
  if (touch) markLocalVisitDraftDirty(visit)
  const activeTechnicianId = getActiveTechnicianId() ?? visit.technicianId
  return saveLocalVisitDraft(visit, activeTechnicianId).catch(err => console.error('Local draft save failed:', err))
}

function scheduleNotesDraftSave () {
  clearTimeout(notesDraftTimer)
  notesDraftTimer = setTimeout(() => { persistCurrentDraft({ touch: false }) }, 250)
}

async function flushNotesDraftSave () {
  clearTimeout(notesDraftTimer)
  await persistCurrentDraft({ touch: false })
}

async function navigateBack () {
  await flushNotesDraftSave()
  clearNotePhotoUrls()
  window.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: '/' } }))
}

function makeOverlay (onClickOutside) {
  const overlay = document.createElement('div'); overlay.className='ws-modal-overlay'
  if (onClickOutside) overlay.addEventListener('click', e => { if (e.target===overlay) onClickOutside() })
  else overlay.addEventListener('click', e => { if (e.target===overlay) overlay.remove() })
  return overlay
}

function makeModal (title) {
  const modal = document.createElement('div'); modal.className='ws-modal'
  const h2 = document.createElement('h2'); h2.className='ws-modal-title'; h2.textContent=title
  modal.appendChild(h2)
  return modal
}

function makeModalBtn (label, cls) {
  const btn = document.createElement('button')
  btn.className = `ws-modal-btn ws-modal-btn--${cls}`; btn.textContent=label
  return btn
}

function makeActions (items) {
  const actions = document.createElement('div'); actions.className='ws-modal-actions'
  items.forEach(({ label, cls, fn }) => {
    const btn = makeModalBtn(label, cls)
    btn.addEventListener('click', () => fn(btn))
    actions.appendChild(btn)
  })
  return actions
}

const STYLES_ID = 'styles-workspace'
function injectStyles () {
  if (document.getElementById(STYLES_ID)) return
  const style = document.createElement('style'); style.id=STYLES_ID
  style.textContent = calcPanelStyles + receiptStyles + locationRowStyles + `
  .ws-tools{position:absolute;right:var(--space-4);bottom:calc(10px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:8px;z-index:3;}
  .ws-tool-btn{width:44px;height:44px;border:none;border-radius:var(--fo-radius-md);background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);color:var(--fo-accent-deep);display:grid;place-items:center;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-screen{display:flex;flex-direction:column;height:100dvh;background:var(--fo-panel);overflow:hidden;position:relative;font-family:var(--fo-font-body);}
  .ws-loading{display:flex;align-items:center;justify-content:center;height:100dvh;font-size:var(--text-base);color:var(--fo-ink-soft);background:var(--fo-panel);}
  .ws-header{display:flex;flex-direction:column;padding:calc(var(--space-3) + env(safe-area-inset-top,0px)) var(--space-4) var(--space-1);background:var(--fo-panel);flex-shrink:0;}
  .ws-header-top{display:flex;align-items:center;gap:var(--space-2);}
  .ws-back-btn{background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);border:none;color:var(--fo-ink-soft);font-size:18px;cursor:pointer;padding:var(--space-2);border-radius:var(--fo-radius-sm);line-height:1;-webkit-tap-highlight-color:transparent;flex-shrink:0;}
  .ws-header-info{flex:1;min-width:0;}
  .ws-header-addr{font-size:var(--text-base);font-weight:700;color:var(--fo-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .ws-header-addr--nav{cursor:pointer;color:var(--fo-accent-deep);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;-webkit-tap-highlight-color:transparent;}
  .ws-active-job-banner{display:flex;align-items:center;gap:var(--space-2);margin:0 var(--space-3) var(--space-1);padding:6px 10px;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);border-radius:var(--fo-radius-sm);flex-shrink:0;}
  .ws-active-job-info{flex:1;min-width:0;}
  .ws-active-job-meta{font-size:var(--text-xs);color:var(--fo-ink-soft);font-family:var(--fo-font-mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .ws-active-job-actions{display:flex;align-items:center;gap:var(--space-2);flex-shrink:0;}
  .ws-active-job-cancel-btn{background:var(--fo-well);box-shadow:var(--fo-shadow-well);border:none;color:var(--fo-no);font-size:13px;font-weight:700;cursor:pointer;width:28px;height:28px;border-radius:50%;line-height:1;-webkit-tap-highlight-color:transparent;}
  .ws-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:var(--space-2) var(--space-3) calc(var(--space-4) + 60px);display:flex;flex-direction:column;gap:var(--space-2);}
  .ws-rail-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;flex-shrink:0;}
  .ws-rail{display:flex;padding:6px 2px;gap:8px;}
  .ws-rail-step{flex:0 0 auto;min-width:60px;display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 10px;border-radius:var(--fo-radius-sm);border:none;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);color:var(--fo-ink-soft);cursor:pointer;position:relative;-webkit-tap-highlight-color:transparent;}
  .ws-rail-icon{font-size:14px;}
  .ws-rail-label{font-size:9px;color:var(--fo-ink-soft);font-family:var(--fo-font-mono);font-weight:500;white-space:nowrap;}
  .ws-rail-step--done::after{content:'';position:absolute;top:4px;right:4px;width:6px;height:6px;border-radius:50%;background:var(--fo-ok);}
  .ws-rail-step--active{box-shadow:var(--fo-shadow-inset);}
  .ws-rail-step--active .ws-rail-label{color:var(--fo-accent-deep);}
  .ws-step-footer{display:flex;gap:var(--space-2);}
  .ws-step-back-btn{flex:0 0 auto;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);border:none;border-radius:var(--fo-radius-sm);color:var(--fo-ink-soft);font-size:var(--text-sm);font-weight:500;padding:var(--space-3) var(--space-4);cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-step-back-btn:disabled{opacity:.35;cursor:not-allowed;box-shadow:none;}
  .ws-section-content{background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);border-radius:var(--fo-radius);padding:16px 14px;display:flex;flex-direction:column;gap:var(--space-3);}
  .ws-btn-grid{display:flex;flex-wrap:wrap;gap:8px;}
  .ws-btn-grid--modifiers{margin-top:-4px;}
  .ws-item-btn{flex:1;min-width:72px;padding:10px;border-radius:var(--fo-radius-sm);border:none;background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);color:var(--fo-ink);font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:500;cursor:pointer;text-align:center;position:relative;overflow:hidden;-webkit-tap-highlight-color:transparent;display:flex;flex-direction:column;align-items:center;gap:2px;}
  .ws-photo-cell{flex:1;min-width:72px;display:flex;flex-direction:column;gap:4px;}
  .ws-photo-loc{padding:0;border:none;background:none;text-align:left;font-family:var(--fo-font-mono);font-size:var(--text-xs);font-weight:400;color:var(--fo-ink-soft);line-height:1.3;}
  .ws-photo-loc:empty{display:none;}
  button.ws-photo-loc{min-height:32px;text-decoration:underline;cursor:pointer;}
  .ws-item-btn:disabled{opacity:.35;cursor:not-allowed;}
  .ws-item-btn--active{box-shadow:var(--fo-shadow-inset);color:var(--fo-accent-deep);}
  .ws-item-btn--ac{box-shadow:var(--fo-shadow-inset),0 0 0 2px var(--fo-blue-glow);color:var(--fo-blue);}
  .ws-item-btn--heat{box-shadow:var(--fo-shadow-inset),0 0 0 2px var(--fo-red-glow);color:var(--fo-no);}
  .ws-item-btn--pre{color:var(--fo-accent);}
  .ws-pre-label{font-size:9px;color:var(--fo-accent);font-family:var(--fo-font-mono);font-weight:400;letter-spacing:.02em;}
  .ws-btn--modifier{font-size:var(--text-xs);}
  .ws-items-list{display:flex;flex-direction:column;gap:var(--space-2);}
  .ws-item-chip{display:flex;justify-content:space-between;align-items:center;background:var(--fo-panel);box-shadow:var(--fo-shadow-inset);border-radius:var(--fo-radius-sm);padding:var(--space-2) var(--space-3);}
  .ws-chip-name{font-size:var(--text-sm);font-weight:600;color:var(--fo-ink);}
  .ws-chip-right{display:flex;align-items:center;gap:var(--space-2);}
  .ws-chip-price{font-size:var(--text-sm);color:var(--fo-ink-soft);font-family:var(--fo-font-mono);}
  .ws-chip-price--set{border:1px dashed var(--fo-accent-deep);background:none;border-radius:6px;padding:4px 8px;color:var(--fo-accent-deep);font-weight:700;cursor:pointer;}
  /* Acc + Fix template layout (W2) */
  .ws-tpl-bar{display:flex;align-items:center;gap:8px;margin:0 2px;font-family:var(--fo-font-mono);font-size:var(--text-xs);color:var(--fo-ink-soft);}
  .ws-tpl-text{flex:1;}
  .ws-tpl-text b{color:var(--fo-accent-deep);}
  .ws-tpl-link{border:none;background:none;padding:4px;font-family:var(--fo-font-mono);font-size:var(--text-xs);font-weight:700;color:var(--fo-accent-deep);cursor:pointer;}
  .ws-tile-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;grid-auto-flow:dense;}
  .ws-tile{min-height:58px;border:none;border-radius:var(--fo-radius-sm);background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);color:var(--fo-ink-soft);font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:700;padding:8px 6px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;text-align:center;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-tile--wide{grid-column:span 2;}
  .ws-tile--on{box-shadow:var(--fo-shadow-inset);color:var(--fo-accent-deep);}
  .ws-tile--comp{outline:1.5px dashed var(--fo-accent);outline-offset:-4px;}
  .ws-tile--pre{color:var(--fo-accent);}
  .ws-tile--locked{opacity:.35;cursor:not-allowed;}
  .ws-tile--add{background:transparent;box-shadow:none;outline:1.5px dashed var(--fo-ink-soft);outline-offset:-2px;color:var(--fo-accent-deep);}
  .ws-tile--add:disabled{opacity:.35;}
  .ws-tile-price{font-size:10px;font-weight:600;color:var(--fo-ink-soft);}
  .ws-tile-need{font-size:10px;font-weight:700;color:var(--fo-no);}
  .ws-tile-opts{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;width:100%;}
  .ws-opt{display:flex;flex-direction:column;align-items:center;gap:4px;}
  .ws-opt-btn{height:32px;padding:0 10px;border:none;border-radius:9px;background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);font-family:var(--fo-font-mono);font-size:11px;font-weight:700;color:var(--fo-ink-soft);cursor:pointer;}
  .ws-opt--on .ws-opt-btn{box-shadow:var(--fo-shadow-inset);color:var(--fo-accent-deep);}
  .ws-qty{display:flex;align-items:center;gap:4px;}
  .ws-qty-btn{width:30px;height:30px;border:none;border-radius:8px;background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:700;color:var(--fo-accent-deep);cursor:pointer;}
  .ws-qty-btn:disabled{opacity:.35;cursor:default;}
  .ws-qty-n{min-width:30px;text-align:center;font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:700;color:var(--fo-accent-deep);}
  .ws-ts-badge{font-style:normal;font-family:var(--fo-font-mono);font-size:9px;font-weight:700;color:var(--fo-accent-deep);box-shadow:var(--fo-shadow-inset);padding:2px 6px;border-radius:6px;white-space:nowrap;}
  .ws-sheet{max-height:82%;}
  .ws-sheet-list{flex:1;min-height:120px;overflow-y:auto;}
  .ws-other-row{display:flex;gap:8px;align-items:center;}
  .ws-other-row .ws-price-input{width:auto;font-size:var(--text-base);text-align:left;}
  .ws-sheet input[type=search]{font-size:var(--text-base);text-align:left;}
  .ws-other-desc{flex:1;min-width:0;}
  .ws-other-row .ws-other-amount{width:84px;flex-shrink:0;}
  .ws-other-ok{width:44px;height:44px;flex-shrink:0;border:none;border-radius:var(--fo-radius-sm);background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);font-size:18px;font-weight:800;color:var(--fo-accent-deep);cursor:pointer;}
  .ws-sheet-row{display:flex;align-items:center;gap:10px;padding:10px 4px;border-bottom:1px solid var(--fo-panel-lo);}
  .ws-sheet-name{flex:1;min-width:0;font-weight:700;font-size:var(--text-base);color:var(--fo-ink);}
  .ws-sheet-name small{display:block;font-family:var(--fo-font-mono);font-size:var(--text-xs);font-weight:600;color:var(--fo-ink-soft);}
  .ws-star{width:36px;height:36px;border:none;border-radius:10px;background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);font-size:16px;color:var(--fo-panel-lo);cursor:pointer;}
  .ws-star--on{color:var(--fo-accent);}
  .ws-sheet-add{height:36px;padding:0 12px;border:none;border-radius:10px;background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);font-family:var(--fo-font-mono);font-size:var(--text-xs);font-weight:700;color:var(--fo-accent-deep);cursor:pointer;}
  .ws-sheet-add:disabled{box-shadow:var(--fo-shadow-inset);color:var(--fo-ink-soft);cursor:default;}
  .ws-chip-del{background:none;border:none;color:var(--fo-no);font-size:18px;cursor:pointer;padding:0 2px;line-height:1;-webkit-tap-highlight-color:transparent;}
  .ws-done-btn{flex:1;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);color:var(--fo-accent-deep);border:none;border-radius:var(--fo-radius-sm);font-family:var(--fo-font-body);font-size:var(--text-base);font-weight:800;padding:var(--space-3);cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-done-btn--generate{color:var(--fo-ok);}
  .ws-weighin-panel{display:flex;flex-direction:column;gap:var(--space-2);}
  .ws-wi-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--space-2);align-items:end;}
  .ws-wi-grid--line{grid-template-columns:72px minmax(0,1fr) 92px;}
  .ws-wi-cell{display:flex;flex-direction:column;gap:5px;min-width:0;}
  .ws-wi-cap{display:flex;align-items:center;flex-wrap:wrap;gap:4px;font-family:var(--fo-font-mono);font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--fo-ink-soft);}
  .ws-prev-badge{display:inline-flex;align-items:center;padding:1px 5px;border-radius:5px;font-family:var(--fo-font-mono);font-size:9px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;line-height:1.3;vertical-align:middle;}
  .ws-prev-badge--prev{background:rgba(120,120,128,.14);color:var(--fo-ink-soft);}
  .ws-prev-badge--edited{background:rgba(217,119,6,.18);color:#b45309;}
  .ws-prev-strip{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 10px;border-radius:var(--fo-radius-sm);background:var(--fo-well);box-shadow:var(--fo-shadow-well);font-family:var(--fo-font-mono);font-size:var(--text-xs);color:var(--fo-ink-soft);}
  .ws-wi-input{width:100%;min-width:0;height:42px;border:none;border-radius:var(--fo-radius-sm);background:var(--fo-well);box-shadow:var(--fo-shadow-well);padding:0 10px;font-family:var(--fo-font-mono);font-size:var(--text-base);font-weight:600;color:var(--fo-ink);outline:none;-webkit-appearance:none;appearance:none;}
  .ws-wi-input--calc{background:transparent;box-shadow:none;color:var(--fo-accent-deep);font-weight:800;padding-left:2px;}
  .ws-wi-maker{position:relative;}
  .ws-wi-maker .ws-wi-input{padding-right:34px;}
  .ws-wi-back{position:absolute;right:4px;top:4px;width:30px;height:34px;border:none;border-radius:9px;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);color:var(--fo-accent-deep);font-weight:800;cursor:pointer;}
  .ws-wi-tag{display:block;font-size:8px;text-transform:none;}
  .ws-wi-derived{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;padding:10px 12px;border-radius:var(--fo-radius-sm);background:var(--fo-well);box-shadow:var(--fo-shadow-well);font-family:var(--fo-font-mono);font-size:var(--text-xs);line-height:1.6;color:var(--fo-ink);}
  .ws-wi-derived-line{flex-basis:100%;}
  .ws-wi-remove{flex-basis:100%;color:var(--fo-no);font-weight:800;}
  .ws-wi-warn{flex-basis:100%;color:var(--fo-no);font-weight:600;}
  .ws-wi-note{flex-basis:100%;color:var(--fo-ink-soft);}
  .ws-wi-ref{display:inline-block;font-family:var(--fo-font-mono);font-size:10px;font-weight:700;padding:2px 7px;border-radius:7px;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);}
  .ws-wi-total{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px;}
  .ws-wi-total b{font-family:var(--fo-font-body);font-size:26px;font-weight:800;color:var(--fo-accent-deep);}
  .ws-wi-total span{font-family:var(--fo-font-mono);font-size:var(--text-xs);color:var(--fo-ink-soft);}
  .ws-weighin-label{font-size:var(--text-xs);color:var(--fo-ink-soft);font-family:var(--fo-font-mono);text-transform:uppercase;letter-spacing:.06em;font-weight:500;margin-bottom:var(--space-1);}
  .ws-field-row{display:flex;justify-content:space-between;align-items:center;gap:var(--space-3);}
  .ws-field-label{font-size:var(--text-sm);color:var(--fo-ink-soft);flex:1;}
  .ws-field-input{background:var(--fo-well);box-shadow:var(--fo-shadow-well);border:none;border-radius:var(--fo-radius-sm);color:var(--fo-ink);font-family:var(--fo-font-mono);font-size:var(--text-base);padding:var(--space-2) var(--space-3);width:100px;text-align:right;outline:none;appearance:none;}
  .ws-field-input:focus{color:var(--fo-accent-deep);}
  .ws-notes-input{width:100%;background:var(--fo-well);box-shadow:var(--fo-shadow-well);border:none;border-radius:var(--fo-radius-sm);color:var(--fo-ink);font-size:var(--text-base);font-family:var(--fo-font-body);padding:var(--space-3);resize:none;outline:none;line-height:1.5;}
  .ws-notes-input:focus{color:var(--fo-ink);}
  .ws-batch-bar{display:flex;align-items:center;gap:8px;}
  .ws-batch-add-btn{height:38px;padding:0 14px;border:1.5px dashed var(--fo-accent);border-radius:9999px;background:transparent;color:var(--fo-accent);font-family:var(--fo-font-mono);font-size:var(--text-xs);font-weight:700;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-batch-add-btn:disabled{opacity:.45;cursor:default;}
  .ws-batch-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}
  .ws-batch-grid:empty{display:none;}
  .ws-batch-card{background:var(--fo-tile);box-shadow:var(--fo-shadow-subtle);border-radius:var(--fo-radius-md);padding:6px;display:flex;flex-direction:column;gap:6px;min-width:0;}
  .ws-batch-thumb-wrap{position:relative;border-radius:var(--fo-radius-sm);overflow:hidden;background:var(--fo-well);aspect-ratio:1/1;}
  .ws-batch-thumb{width:100%;height:100%;object-fit:cover;display:block;cursor:pointer;}
  .ws-batch-status{position:absolute;top:6px;left:6px;width:24px;height:24px;border:none;border-radius:9999px;display:grid;place-items:center;font-family:var(--fo-font-mono);font-size:12px;font-weight:800;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.22);}
  .ws-batch-status--pending{background:#fff8e1;color:#b45309;}
  .ws-batch-status--uploading{background:#eff6ff;color:#1d4ed8;}
  .ws-batch-status--uploaded{background:#e8f5e9;color:var(--fo-ok);}
  .ws-batch-status--error{background:#fdecea;color:var(--fo-no);}
  .ws-batch-remove{position:absolute;top:6px;right:6px;width:24px;height:24px;border:none;border-radius:9999px;background:rgba(30,41,59,.72);color:#fff;font-size:15px;font-weight:700;line-height:1;display:grid;place-items:center;cursor:pointer;}
  .ws-batch-label-row{display:flex;align-items:center;gap:4px;min-width:0;}
  .ws-batch-label-input{flex:1;min-width:0;height:32px;padding:0 8px;border:none;border-radius:9999px;background:var(--fo-well);box-shadow:var(--fo-shadow-inset);font-family:var(--fo-font-mono);font-size:11px;font-weight:600;color:var(--fo-ink);outline:none;}
  .ws-batch-sys-select{flex:0 0 32px;width:32px;height:32px;padding:0;border:none;border-radius:9999px;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);font-family:var(--fo-font-mono);font-size:11px;font-weight:700;color:var(--fo-ink-soft);text-align:center;outline:none;cursor:pointer;-webkit-appearance:none;appearance:none;}
  .ws-photo-preview-overlay{align-items:center;justify-content:center;padding:16px;}
  .ws-photo-preview-img{max-width:100%;max-height:85dvh;border-radius:var(--fo-radius-md);box-shadow:0 12px 32px rgba(0,0,0,.45);object-fit:contain;}
  .ws-photo-preview-close{position:absolute;top:calc(16px + env(safe-area-inset-top,0px));right:16px;width:38px;height:38px;border:none;border-radius:9999px;background:var(--fo-tile);color:var(--fo-ink);font-size:22px;font-weight:700;line-height:1;cursor:pointer;box-shadow:var(--fo-shadow-raised);}
  .ws-price-bar{background:var(--fo-panel);box-shadow:var(--fo-shadow-card);padding:var(--space-3) var(--space-4);padding-bottom:calc(var(--space-3) + env(safe-area-inset-bottom,0px));display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);flex-shrink:0;position:relative;z-index:1;}
  .ws-price-label{font-size:var(--text-xs);color:var(--fo-ink-soft);font-family:var(--fo-font-mono);text-transform:uppercase;letter-spacing:.05em;}
  .ws-price-amount{font-size:20px;font-weight:800;font-family:var(--fo-font-mono);color:var(--fo-accent-deep);}
  .ws-review{position:absolute;inset:0;z-index:50;overflow-y:auto;background:var(--fo-panel);padding:calc(var(--space-5) + env(safe-area-inset-top,0px)) 14px calc(var(--space-6) + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:var(--space-3);}
  .ws-review-title{margin:4px 2px 0;font:800 18px var(--fo-font-body);color:var(--fo-ink);}
  .ws-review .ws-modal-actions{margin-top:var(--space-2);}
  .ws-review-note{text-align:center;}
  .ws-modal-overlay{position:absolute;inset:0;background:var(--fo-scrim);display:flex;align-items:flex-end;z-index:50;}
  .ws-modal{width:100%;background:var(--fo-panel);box-shadow:var(--fo-shadow-card);border-radius:var(--fo-radius) var(--fo-radius) 0 0;padding:var(--space-5);display:flex;flex-direction:column;gap:var(--space-3);padding-bottom:calc(var(--space-5) + env(safe-area-inset-bottom,0px));}
  .ws-modal-title{font-size:var(--text-md);font-weight:700;color:var(--fo-ink);}
  .ws-modal-summary{background:var(--fo-well);box-shadow:var(--fo-shadow-well);border-radius:var(--fo-radius-sm);padding:var(--space-3);display:flex;flex-direction:column;gap:var(--space-2);}
  .ws-sys-switch{display:flex;gap:2px;padding:3px;border-radius:999px;box-shadow:var(--fo-shadow-inset);}
  .ws-sys-btn{position:relative;min-width:36px;height:36px;border:none;border-radius:999px;background:none;color:var(--fo-ink-soft);font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:700;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-equip-list{display:flex;flex-direction:column;gap:6px;max-height:40dvh;overflow-y:auto;padding:2px;}
  .ws-equip-row{text-align:left;border:none;border-radius:var(--fo-radius-sm);background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);padding:10px 12px;font-family:var(--fo-font-mono);font-size:var(--text-sm);color:var(--fo-ink);cursor:pointer;}
  .ws-equip-row--free{color:var(--fo-accent-deep);font-weight:700;}
  .ws-svc-system{min-width:0;border:none;background:none;padding:4px 2px;font-family:var(--fo-font-mono);font-size:var(--text-xs);font-weight:700;color:var(--fo-accent-deep);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;}
  .ws-sys-btn--on{background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);color:var(--fo-accent-deep);}
  .ws-sys-btn--custom::after{content:'';position:absolute;top:5px;right:5px;width:6px;height:6px;border-radius:50%;background:var(--fo-accent);}
  .ws-panel-head{display:flex;align-items:center;gap:var(--space-2);min-height:28px;}
  .ws-panel-title{font-family:var(--fo-font-body);font-size:var(--text-sm);font-weight:800;color:var(--fo-ink);}
  .ws-panel-note{flex:1;text-align:right;font-family:var(--fo-font-mono);font-size:var(--text-xs);color:var(--fo-ink-soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .ws-svc-reset{width:36px;height:36px;border:none;border-radius:var(--fo-radius-sm);background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);color:var(--fo-accent-deep);font-size:16px;cursor:pointer;flex-shrink:0;}
  .ws-btn-grid--3{display:grid;grid-template-columns:repeat(3,1fr);}
  .ws-svc-hint{font-size:var(--text-xs);color:var(--fo-accent-deep);font-family:var(--fo-font-mono);}
  .ws-drive-btn{flex:none;width:100%;}
  .ws-tstat-row{display:flex;align-items:center;gap:8px;}
  .ws-tstat-trigger{flex:1 1 70%;min-width:0;height:44px;padding:0 14px;border:none;border-radius:9999px;background:var(--fo-well);box-shadow:var(--fo-shadow-well);display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--fo-ink);font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-tstat-trigger:disabled{opacity:.45;cursor:not-allowed;}
  .ws-tstat-trigger-label{display:flex;align-items:center;gap:6px;min-width:0;}
  .ws-tstat-trigger-text{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .ws-tstat-trigger-text--empty{color:var(--fo-ink-soft);font-weight:500;}
  .ws-tstat-chevron{flex-shrink:0;color:var(--fo-ink-soft);font-size:12px;transition:transform .15s ease;}
  .ws-tstat-trigger--open .ws-tstat-chevron{transform:rotate(180deg);}
  .ws-tstat-qty-select{flex:0 0 30%;max-width:104px;min-width:72px;height:44px;padding:0 14px;border:none;border-radius:9999px;background:var(--fo-well);box-shadow:var(--fo-shadow-well);color:var(--fo-ink);font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:700;text-align:center;outline:none;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-tstat-qty-select:disabled{opacity:.45;cursor:not-allowed;}
  .ws-tstat-picker{max-height:176px;overflow-y:auto;padding:4px;border-radius:var(--fo-radius-sm);box-shadow:var(--fo-shadow-well);display:flex;flex-direction:column;gap:2px;}
  .ws-tstat-opt{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;flex-shrink:0;padding:0 var(--space-3);border:none;border-radius:var(--fo-radius-sm);background:none;color:var(--fo-ink);font-family:var(--fo-font-mono);font-size:var(--text-sm);font-weight:600;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-tstat-opt:disabled{opacity:.35;cursor:not-allowed;}
  .ws-tstat-opt--on{background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);color:var(--fo-accent-deep);}
  .ws-modal-row{display:flex;justify-content:space-between;align-items:center;}
  .ws-modal-row-label{font-size:var(--text-sm);color:var(--fo-ink-soft);}
  .ws-modal-row-value{font-size:var(--text-sm);font-weight:600;color:var(--fo-ink);}
  .ws-modal-note{font-size:var(--text-sm);color:var(--fo-ink-soft);line-height:1.5;}
  .ws-modal-actions{display:flex;gap:var(--space-2);}
  .ws-modal-btn{flex:1;background:var(--fo-panel);box-shadow:var(--fo-shadow-raised);border-radius:var(--fo-radius-sm);font-size:var(--text-base);font-weight:600;padding:var(--space-3);cursor:pointer;border:none;-webkit-tap-highlight-color:transparent;}
  .ws-modal-btn--primary{color:var(--fo-accent-deep);}
  .ws-modal-btn--secondary{color:var(--fo-ink-soft);}
  .ws-modal-btn--heat{color:var(--fo-no);}
  .ws-price-input{width:100%;background:var(--fo-well);box-shadow:var(--fo-shadow-well);border:none;border-radius:var(--fo-radius-sm);color:var(--fo-ink);font-size:var(--text-lg);padding:var(--space-3);text-align:center;outline:none;}
  .ws-empty-note{font-size:var(--text-sm);color:var(--fo-ink-soft);text-align:center;padding:var(--space-4) 0;}
  .ws-calc-result{background:var(--fo-well);box-shadow:var(--fo-shadow-well);border-radius:var(--fo-radius-sm);padding:var(--space-3);text-align:center;font-size:var(--text-lg);font-weight:700;color:var(--fo-accent-deep);}
  .ws-check-item{display:flex;flex-direction:column;gap:6px;}
  .ws-check-row{display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);}
  .ws-check-label{font-size:var(--text-sm);color:var(--fo-ink);flex:1;line-height:1.3;}
  .ws-check-reminder{margin:0 0 0 2px;font-size:var(--text-xs);color:var(--fo-ink-soft);line-height:1.3;}
  .ws-check-btns{display:flex;gap:6px;flex-shrink:0;}
  .ws-check-btn{padding:5px 14px;border-radius:var(--fo-radius-sm);border:none;background:var(--fo-tile);box-shadow:var(--fo-shadow-raised);color:var(--fo-ink-soft);font-size:var(--text-sm);font-weight:500;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-check-btn--active{box-shadow:var(--fo-shadow-inset);}
  .ws-check-btns .ws-check-btn--active:first-child{color:var(--fo-ok);}
  .ws-check-btns .ws-check-btn--active:last-child{color:var(--fo-no);}
  .ws-check-photo-row{padding-left:2px;display:flex;flex-direction:column;align-items:flex-start;gap:4px;}
  .ws-check-photo-btn{background:var(--fo-well);box-shadow:var(--fo-shadow-well);border:none;border-radius:var(--fo-radius-sm);color:var(--fo-no);font-size:var(--text-sm);padding:4px 10px;cursor:pointer;-webkit-tap-highlight-color:transparent;}
  .ws-cancel-mode-notice{font-size:var(--text-sm);line-height:1.5;color:var(--fo-ink-soft);text-align:center;padding:var(--space-5) var(--space-2);}
  ${cancelConfirmationStyles}
  `
  document.head.appendChild(style)
}
