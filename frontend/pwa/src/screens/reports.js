/**
 * FieldOps Reports Screen
 *
 * Role: Displays completed, pending, and correction-required visits grouped
 * inside daily Soft UI containers with a date + global daily Share header and
 * collapsible single-line report cards. Exported as default(appEl) per app.js
 * routing contract.
 *
 * Guardrails: Share stays strictly daily/global (`/visits/mine/report-lines`).
 * Inner cards omit service/price text and the "Sent" text label (green ✓ icon
 * only), and menu/action buttons call `stopPropagation()` so taps never toggle
 * the card accidentally.
 */

import { api }                  from '../../../shared/api.js'
import { NavBar, navBarStyles } from '../components/nav-bar.js'
import { HomeTabs, attachHomeSwipe, homeTabStyles } from '../components/home-tabs.js'
import {
  getActiveTechnicianId,
  getAllCompletionSubmissions,
  getCatalog,
  getPendingCompletionSubmissions,
} from '../lib/db.js'
import {
  deliverCompletionSubmission,
  describeReportMismatch,
  retryPendingCompletionSubmissions,
} from '../lib/completion-submission.mjs'
import { startSync }            from '../lib/sync.js'
import { buildPhotoZip }        from '../lib/report-download.mjs'
import { companyFormLinks }     from '../lib/company-form.mjs'
import { buildDayText, shareReportText } from '../lib/report-share.mjs'
import { receiptModel }         from '../lib/receipt.mjs'
import { REFRESH_CALL_DATA_KEY } from '../lib/workspace-visit.mjs'
import { Receipt, receiptStyles } from '../components/receipt.js'
import { CorrectionModal, correctionModalStyles } from '../components/correction-modal.js'

const STYLES_ID = 'styles-reports'
const TERMINAL_VISIT_STATUSES = new Set(['completed', 'temporarily', 'cancelled'])

function injectStyles () {
  if (document.getElementById(STYLES_ID)) return
  const style = document.createElement('style')
  style.id = STYLES_ID
  style.textContent = screenStyles + navBarStyles + correctionModalStyles + homeTabStyles + receiptStyles
  document.head.appendChild(style)
}

let completions  = []
let queuedIds    = new Set()
let pendingSubmissions = []
let correctionRequiredSubmissions = []
let downloadedIds = new Set()
let retryingIds  = new Set()
let retryErrors  = new Map()
let isLoading    = true
let openReceiptIds = new Set()
let expandedCardIds = new Set()
let serverReports = new Map()
let companyFormStatuses = new Map() // visitId -> { [sysNum]: { status, openedAt, confirmedAt } }
let dayTexts = new Map()
let receiptCatalog = { services: [], items: [] }

const PENDING_COMPANY_FORM_KEY = 'fo_pending_company_form'

function getPendingCompanyForm () {
  try {
    const raw = sessionStorage.getItem(PENDING_COMPANY_FORM_KEY)
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

function setPendingCompanyForm (data) {
  try {
    if (data) sessionStorage.setItem(PENDING_COMPANY_FORM_KEY, JSON.stringify(data))
    else sessionStorage.removeItem(PENDING_COMPANY_FORM_KEY)
  } catch {}
}

function statusLabelFor (status) {
  if (status === 'confirmed') return 'Confirmed sent'
  if (status === 'opened') return 'Opened'
  return ''
}

function summaryCompanyFormStatus (visitId) {
  const bySys = companyFormStatuses.get(visitId)
  if (!bySys) return null
  const vals = Object.values(bySys).map(s => s?.status).filter(Boolean)
  if (!vals.length) return null
  if (vals.every(s => s === 'confirmed')) return 'confirmed'
  if (vals.includes('confirmed')) return 'confirmed'
  if (vals.includes('opened')) return 'opened'
  return null
}

async function loadCompanyFormEvents (visitId) {
  if (!visitId || navigator.onLine === false) return
  try {
    const res = await api.get(`/visits/${visitId}/company-form-events`)
    companyFormStatuses.set(visitId, res?.statusBySystem ?? {})
  } catch {}
}

function maybeShowCompanyFormConfirm () {
  const pending = getPendingCompanyForm()
  if (!pending?.visitId || !pending?.systemNumber) return
  if (!document.getElementById('reports-list')) return
  if (document.getElementById('rc-cf-confirm-bar')) return

  const bar = document.createElement('div')
  bar.id = 'rc-cf-confirm-bar'
  bar.className = 'rc-cf-confirm'

  const text = document.createElement('span')
  text.className = 'rc-cf-confirm-text'
  text.textContent = `Was the Company Form (Sys ${pending.systemNumber}) submitted?`

  const btns = document.createElement('div')
  btns.className = 'rc-cf-confirm-actions'

  const yesBtn = document.createElement('button')
  yesBtn.type = 'button'
  yesBtn.className = 'rc-btn rc-btn--secondary'
  yesBtn.textContent = 'Mark as submitted'
  yesBtn.addEventListener('click', async () => {
    yesBtn.disabled = true
    try {
      await api.post(`/visits/${pending.visitId}/company-form-events`, {
        system_number: Number(pending.systemNumber),
        event_type: 'company_form_confirmed',
        app: 'fieldops',
      })
      const existing = companyFormStatuses.get(pending.visitId) ?? {}
      companyFormStatuses.set(pending.visitId, {
        ...existing,
        [String(pending.systemNumber)]: { status: 'confirmed', confirmedAt: new Date().toISOString() },
      })
      setPendingCompanyForm(null)
      bar.remove()
      renderList()
    } catch {
      yesBtn.disabled = false
    }
  })

  const noBtn = document.createElement('button')
  noBtn.type = 'button'
  noBtn.className = 'rc-btn rc-btn--ghost'
  noBtn.textContent = 'Not yet'
  noBtn.addEventListener('click', () => {
    setPendingCompanyForm(null)
    bar.remove()
  })

  btns.append(yesBtn, noBtn)
  bar.append(text, btns)

  const scrollArea = document.querySelector('.screen .scroll-area')
  if (scrollArea) scrollArea.prepend(bar)
}

function onReportsReturnFocus () {
  if (document.visibilityState === 'hidden') return
  maybeShowCompanyFormConfirm()
}

export default async function mount (appEl) {
  injectStyles()
  appEl.innerHTML = ''
  expandedCardIds.clear()
  openReceiptIds.clear()

  const screen = document.createElement('div')
  screen.className = 'screen'
  screen.appendChild(buildHeader())

  const scrollArea = document.createElement('div')
  scrollArea.className = 'scroll-area'
  const list = document.createElement('div')
  list.className = 'visit-list'
  list.id = 'reports-list'
  scrollArea.appendChild(list)
  screen.appendChild(scrollArea)
  attachHomeSwipe(scrollArea, { active: 'reports', onNavigate: navigate })

  screen.appendChild(NavBar({
    active: 'reports',
    onNavigate: route => navigate(route),
  }))

  appEl.appendChild(screen)

  window.removeEventListener('sync:update', onSyncUpdate)
  window.addEventListener('sync:update', onSyncUpdate)
  window.removeEventListener('completion:delivered', onQueueSent)
  window.addEventListener('completion:delivered', onQueueSent)
  window.removeEventListener('focus', onReportsReturnFocus)
  window.addEventListener('focus', onReportsReturnFocus)
  document.removeEventListener('visibilitychange', onReportsReturnFocus)
  document.addEventListener('visibilitychange', onReportsReturnFocus)

  await loadReports()
  maybeShowCompanyFormConfirm()
  startSync()
  if (navigator.onLine !== false && pendingSubmissions.length > 0) {
    void retryPendingCompletionSubmissions().catch(err => {
      console.error('Background completion retry failed:', err)
    })
  }
}

function completionFromSubmissionRecord (entry) {
  const snapshot = entry?.snapshot ?? {}
  return {
    id: entry.visitId,
    status: snapshot.terminalIntent ?? 'completed',
    address: snapshot.address ?? {},
    work_type: snapshot.workType ?? (snapshot.cancel ? 'cancel' : null),
    total_price: snapshot.totalPrice ?? 0,
    completed_at: entry.deliveredAt ?? snapshot.createdAt ?? entry.createdAt ?? null,
    snapshot,
  }
}

async function loadReports () {
  isLoading = true
  renderList()

  const activeTechnicianId = getActiveTechnicianId()
  let localPending = []
  let localAll = []
  try {
    ;[localPending, localAll] = await Promise.all([
      getPendingCompletionSubmissions(activeTechnicianId),
      getAllCompletionSubmissions(activeTechnicianId),
    ])
  } catch (err) {
    console.error('Failed to read local completion submissions:', err)
  }

  try {
    const [services, items] = await Promise.all([getCatalog('services'), getCatalog('items')])
    receiptCatalog = { services: services ?? [], items: items ?? [] }
  } catch (_) {}

  pendingSubmissions = localPending ?? []
  correctionRequiredSubmissions = (localAll ?? []).filter(entry => entry?.lifecycle === 'correction_required')
  queuedIds = new Set(pendingSubmissions.map(e => e.visitId))

  const localDeliveredMap = new Map()
  for (const entry of localAll ?? []) {
    if (entry?.lifecycle === 'delivered' && entry.visitId) {
      localDeliveredMap.set(entry.visitId, completionFromSubmissionRecord(entry))
    }
  }

  try {
    const visits = await api.get('/visits/mine?status=completed&today=true', { timeoutMs: 5_000 })
    const terminalVisits = (visits ?? []).filter(v =>
      !v?.status || TERMINAL_VISIT_STATUSES.has(v.status) || localDeliveredMap.has(v.id)
    ).map(v => {
      const localDelivered = localDeliveredMap.get(v.id)
      return {
        ...localDelivered,
        ...v,
        work_type: v.work_type ?? v.workType ?? localDelivered?.work_type ?? null,
        total_price: v.total_price ?? v.totalPrice ?? localDelivered?.total_price ?? 0,
        completed_at: v.completed_at ?? v.completedAt ?? localDelivered?.completed_at ?? null,
      }
    })
    const seenIds = new Set(terminalVisits.map(v => v.id))
    for (const [visitId, localComp] of localDeliveredMap.entries()) {
      if (!seenIds.has(visitId)) {
        terminalVisits.push(localComp)
      }
    }
    completions = terminalVisits
  } catch (err) {
    completions = Array.from(localDeliveredMap.values())
    console.error('Failed to load reports:', err)
  } finally {
    const deliveredSet = new Set(completions.map(c => c.id))
    pendingSubmissions = pendingSubmissions.filter(entry => !deliveredSet.has(entry.visitId))
    queuedIds = new Set(pendingSubmissions.map(e => e.visitId))
    isLoading = false
    renderList()
    updateHeaderRetryBtn()
  }
}

function onSyncUpdate (e) {
  if (!document.getElementById('reports-list')) return
  const { completedVisits } = e.detail ?? {}
  if (!completedVisits) return
  completedVisits.forEach(v => {
    const idx = completions.findIndex(c => c.id === v.id)
    if (idx >= 0) completions[idx] = { ...completions[idx], ...v }
    else completions.push(v)
  })
  renderList()
  updateHeaderRetryBtn()
}

function onQueueSent (e) {
  const { visitId, submissionId, record } = e.detail ?? {}
  const activeTechnicianId = getActiveTechnicianId()
  if (record?.technicianId && record.technicianId !== activeTechnicianId) return
  const matchingPending = pendingSubmissions.find(
    entry => (visitId && entry.visitId === visitId) || (submissionId && entry.submissionId === submissionId)
  )
  const resolvedVisitId = visitId ?? record?.visitId ?? matchingPending?.visitId
  if (resolvedVisitId) {
    queuedIds.delete(resolvedVisitId)
    retryingIds.delete(resolvedVisitId)
    retryErrors.delete(resolvedVisitId)
    pendingSubmissions = pendingSubmissions.filter(entry => entry.visitId !== resolvedVisitId)
    correctionRequiredSubmissions = correctionRequiredSubmissions.filter(entry => entry.visitId !== resolvedVisitId)
    const sourceRecord = record ?? matchingPending
    if (sourceRecord && !completions.some(c => c.id === resolvedVisitId)) {
      completions.unshift(completionFromSubmissionRecord({
        ...sourceRecord,
        deliveredAt: sourceRecord.deliveredAt ?? new Date().toISOString(),
      }))
    }
  }
  renderList()
  updateHeaderRetryBtn()
}

async function retrySingleSubmission (visit) {
  const visitId = visit.id
  if (!visitId || retryingIds.has(visitId)) return
  retryingIds.add(visitId)
  retryErrors.delete(visitId)
  renderList()
  updateHeaderRetryBtn()

  try {
    const entry = visit._submissionRecord
      ?? pendingSubmissions.find(item => item.visitId === visitId)
      ?? visitId
    await deliverCompletionSubmission(entry)
  } catch (err) {
    retryErrors.set(visitId, err?.message || 'Retry failed')
    console.error('Manual completion retry failed:', err)
  } finally {
    retryingIds.delete(visitId)
    renderList()
    updateHeaderRetryBtn()
  }
}

async function retryAllPending () {
  const uniqueVisitIds = Array.from(new Set(pendingSubmissions.map(e => e.visitId)))
  if (!uniqueVisitIds.length) return
  for (const visitId of uniqueVisitIds) {
    const entry = pendingSubmissions.find(e => e.visitId === visitId)
    if (entry) {
      await retrySingleSubmission({ id: visitId, _submissionRecord: entry })
    }
  }
}

function renderList () {
  const listEl = document.getElementById('reports-list')
  if (!listEl) return
  listEl.innerHTML = ''

  if (isLoading) {
    listEl.appendChild(buildSkeleton())
    return
  }

  const sorted = [...completions].sort(
    (a, b) => new Date(b.completed_at ?? 0) - new Date(a.completed_at ?? 0)
  )

  const deliveredIds = new Set(sorted.map(visit => visit.id))
  const seenPendingVisits = new Set()
  const pendingCards = []
  for (const entry of [...correctionRequiredSubmissions, ...pendingSubmissions]) {
    if (!entry?.visitId || deliveredIds.has(entry.visitId) || seenPendingVisits.has(entry.visitId)) {
      continue
    }
    seenPendingVisits.add(entry.visitId)
    pendingCards.push({
      id: entry.visitId,
      address: entry.snapshot?.address ?? {},
      work_type: entry.snapshot?.workType ?? (entry.snapshot?.cancel ? 'cancel' : null),
      total_price: entry.snapshot?.totalPrice ?? 0,
      snapshot: entry.snapshot,
      _submissionRecord: entry,
      _localPending: entry.lifecycle === 'pending',
      _correctionRequired: entry.lifecycle === 'correction_required',
    })
  }

  if (!sorted.length && !pendingCards.length) {
    listEl.appendChild(buildEmptyState())
    return
  }

  const days = new Map()
  for (const visit of [...pendingCards, ...sorted]) {
    const day = reportDay(visit)
    if (!days.has(day)) days.set(day, [])
    days.get(day).push(visit)
  }
  ;[...days.keys()].sort().reverse().forEach(day => {
    const group = document.createElement('section')
    group.className = 'rc-day-group'
    group.appendChild(buildDayHeader(day, days.get(day)))
    const cards = document.createElement('div')
    cards.className = 'rc-day-cards'
    days.get(day).forEach(visit => cards.appendChild(buildReportEntry(visit)))
    group.appendChild(cards)
    listEl.appendChild(group)
  })
}

// A Report's day (YYYY-MM-DD): the server's, in the company time zone, for a
// Sent Report; otherwise the phone's date of its generation.
function reportDay (visit) {
  if (visit.reportDate) return visit.reportDate
  const at = new Date(visit.snapshot?.createdAt ?? visit.completed_at ?? Date.now())
  return at.toLocaleDateString('en-CA')
}

// Day header: formatted date only and the global daily share button.
function buildDayHeader (day, visits) {
  const sentCount = visits.filter(isDelivered).length
  const header = document.createElement('div')
  header.className = 'rc-day'

  const date = document.createElement('p')
  date.className = 'rc-day-date'
  const [y, m, d] = day.split('-').map(Number)
  date.textContent = new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })

  const flashEl = document.createElement('span')
  flashEl.className = 'rc-day-flash'
  const flash = text => {
    flashEl.textContent = text
    setTimeout(() => { flashEl.textContent = '' }, 2000)
  }
  const btn = document.createElement('button')
  btn.className = 'rc-day-share'
  btn.disabled = sentCount === 0
  btn.setAttribute('aria-label', 'Share day')
  btn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
    <line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>`
  btn.addEventListener('click', async () => {
    // Fetched per tap; kept only after a refused share, for "Tap again".
    if (!dayTexts.has(day)) {
      try {
        dayTexts.set(day, buildDayText(await api.get(`/visits/mine/report-lines?date=${day}`)))
      } catch (_) { flash('Needs connection'); return }
    }
    const text = dayTexts.get(day)
    if (!text) { dayTexts.delete(day); flash('Nothing sent yet'); return }
    try {
      const result = await shareReportText(text)
      dayTexts.delete(day)
      if (result === 'copied') flash('Copied')
    } catch (_) { flash('Tap again') }
  })

  const right = document.createElement('div')
  right.className = 'rc-day-right'
  right.append(flashEl, btn)
  header.append(date, right)
  return header
}

// W4: the receipt slides out from behind its card; cards below move down.
// A delivered Report shows the server's version (PP-01 price corrections
// marked), fetched on open; until then, or offline, the phone's snapshot.
function isDelivered (visit) {
  return !(visit._localPending || queuedIds.has(visit.id)) && visit._correctionRequired !== true
}

function receiptContent (visit) {
  const server = isDelivered(visit) ? serverReports.get(visit.id) : null
  const source = server ?? visit.snapshot
  if (!source) {
    const note = document.createElement('p')
    note.className = 'rc-receipt-note'
    note.textContent = navigator.onLine === false ? 'Needs connection — this report is not on this phone.' : 'Loading report…'
    return note
  }
  return Receipt(receiptModel(source, {
    catalog: receiptCatalog,
    technicianName: server ? null : technicianName(),
  }))
}

async function loadServerReceipt (visit, paper) {
  if (!isDelivered(visit) || serverReports.has(visit.id)) return
  try {
    serverReports.set(visit.id, await api.get(`/visits/${visit.id}/download`))
  } catch (_) {
    if (visit.snapshot) return
  }
  paper.replaceChildren(receiptContent(visit))
}

function buildReportEntry (visit) {
  const wrap = document.createElement('div')
  wrap.className = 'rc-wrap'
  wrap.appendChild(buildReportCard(visit))
  const open = openReceiptIds.has(visit.id)
  const slot = document.createElement('div')
  slot.className = `rc-slot${open ? ' open' : ''}`
  slot.setAttribute('aria-hidden', String(!open))
  const clip = document.createElement('div')
  const paper = document.createElement('div')
  paper.className = 'rc-paper'
  paper.appendChild(receiptContent(visit))
  clip.appendChild(paper)
  slot.appendChild(clip)
  wrap.appendChild(slot)
  if (open) void loadServerReceipt(visit, paper)
  return wrap
}

function technicianName () {
  try { return JSON.parse(localStorage.getItem('technician') ?? 'null')?.name ?? null } catch { return null }
}

function buildViewButton (visit, { label, className }) {
  const btn = document.createElement('button')
  btn.className = className
  btn.textContent = openReceiptIds.has(visit.id) ? 'Hide report' : label
  btn.addEventListener('click', e => {
    e.stopPropagation()
    const slot = btn.closest('.rc-wrap')?.querySelector('.rc-slot')
    const open = !slot.classList.contains('open')
    slot.classList.toggle('open', open)
    slot.setAttribute('aria-hidden', String(!open))
    if (open) openReceiptIds.add(visit.id)
    else openReceiptIds.delete(visit.id)
    btn.textContent = open ? 'Hide report' : label
    if (open) void loadServerReceipt(visit, slot.querySelector('.rc-paper'))
  })
  return btn
}

function buildReportCard (visit) {
  const isPending          = visit._localPending || queuedIds.has(visit.id)
  const correctionRequired = visit._correctionRequired === true
  const isExpanded         = expandedCardIds.has(visit.id)

  const card = document.createElement('div')
  card.className = `report-card${isExpanded ? ' report-card--open' : ''}`
  card.setAttribute('aria-expanded', String(isExpanded))

  card.addEventListener('click', e => {
    if (e.target.closest('button, a')) return
    const nextOpen = !expandedCardIds.has(visit.id)
    if (nextOpen) {
      expandedCardIds.add(visit.id)
    } else {
      expandedCardIds.delete(visit.id)
      openReceiptIds.delete(visit.id)
    }
    card.classList.toggle('report-card--open', nextOpen)
    card.setAttribute('aria-expanded', String(nextOpen))
    const expandedEl = card.querySelector('.rc-expanded')
    if (expandedEl) expandedEl.hidden = !nextOpen
    if (!nextOpen) {
      const slot = card.closest('.rc-wrap')?.querySelector('.rc-slot')
      if (slot) {
        slot.classList.remove('open')
        slot.setAttribute('aria-hidden', 'true')
      }
      const viewBtn = card.querySelector('.rc-view-btn')
      if (viewBtn) viewBtn.textContent = correctionRequired ? 'Review saved submission' : 'View report'
    }
  })

  const top = document.createElement('div')
  top.className = 'rc-top'

  const addr = document.createElement('p')
  addr.className   = 'rc-address'
  addr.textContent = visit.address?.street ?? '—'

  const rightWrap = document.createElement('div')
  rightWrap.className = 'rc-card-right'

  const statusIcon = buildStatusIcon(isPending || correctionRequired)
  rightWrap.appendChild(statusIcon)

  if (!isPending && !correctionRequired) {
    // ··· menu — low-frequency actions are available only after delivery.
    const menuBtn = document.createElement('button')
    menuBtn.className   = 'rc-menu-btn'
    menuBtn.textContent = '···'
    menuBtn.setAttribute('aria-label', 'More options')
    menuBtn.addEventListener('click', e => {
      e.stopPropagation()
      showCardMenu(menuBtn, visit)
    })
    rightWrap.appendChild(menuBtn)
  }

  top.append(addr, rightWrap)
  card.appendChild(top)

  const expanded = document.createElement('div')
  expanded.className = 'rc-expanded'
  expanded.hidden = !isExpanded

  if (correctionRequired) {
    const statusLabel = document.createElement('p')
    statusLabel.textContent = describeReportMismatch(visit._submissionRecord?.mismatchFields)
    statusLabel.className = 'rc-status rc-status--pending'
    expanded.appendChild(statusLabel)
  } else if (isPending) {
    const isRetrying = retryingIds.has(visit.id)
    const errText = retryErrors.get(visit.id)
    const statusLabel = document.createElement('p')
    statusLabel.textContent = isRetrying
      ? 'Sending report…'
      : errText
        ? `Pending send — ${errText}`
        : 'Pending send — will retry when online'
    statusLabel.className = 'rc-status rc-status--pending'
    expanded.appendChild(statusLabel)
  }

  // Actions
  const actions = document.createElement('div')
  actions.className = 'rc-actions'

  if (correctionRequired) {
    const correctBtn = document.createElement('button')
    correctBtn.className = 'rc-btn rc-btn--secondary'
    correctBtn.textContent = 'Correct report'
    correctBtn.addEventListener('click', e => {
      e.stopPropagation()
      sessionStorage.setItem('workspace:visitId', visit.id)
      sessionStorage.setItem(REFRESH_CALL_DATA_KEY, visit.id)
      navigate('/workspace')
    })
    actions.appendChild(correctBtn)
    actions.appendChild(buildViewButton(visit, { label: 'Review saved submission', className: 'rc-btn rc-btn--ghost rc-view-btn' }))
  } else if (isPending) {
    const isRetrying = retryingIds.has(visit.id)
    const retryBtn = document.createElement('button')
    retryBtn.className   = 'rc-btn rc-btn--secondary'
    retryBtn.disabled    = isRetrying
    retryBtn.textContent = isRetrying ? 'Sending…' : 'Retry send'
    retryBtn.addEventListener('click', e => {
      e.stopPropagation()
      void retrySingleSubmission(visit)
    })
    actions.appendChild(retryBtn)
    actions.appendChild(buildViewButton(visit, { label: 'View report', className: 'rc-btn rc-btn--ghost rc-view-btn' }))
    actions.appendChild(buildDownloadButton(visit))
  } else {
    actions.appendChild(buildViewButton(visit, { label: 'View report', className: 'rc-btn rc-btn--secondary rc-view-btn' }))
    actions.appendChild(buildDownloadButton(visit))
    actions.appendChild(buildCompanyFormButton(visit))
  }

  expanded.appendChild(actions)
  card.appendChild(expanded)
  return card
}

// PP-03: the Company's Google Form, prefilled per system, from the server's
// Report when loaded (fetched on open), otherwise the phone's snapshot.
function buildCompanyFormButton (visit) {
  const btn = document.createElement('button')
  const st = summaryCompanyFormStatus(visit.id)
  btn.className   = 'rc-btn rc-btn--neutral'
  btn.textContent = st ? `Company form · ${statusLabelFor(st)}` : 'Company form'
  btn.addEventListener('click', async e => {
    e.stopPropagation()
    // The Google Form itself is online (QA-TRACKER offline rule).
    if (navigator.onLine === false) { alert('Needs connection — the Company form is online.'); return }
    if (!serverReports.has(visit.id)) {
      try { serverReports.set(visit.id, await api.get(`/visits/${visit.id}/download`)) } catch (_) {}
    }
    await loadCompanyFormEvents(visit.id)
    const updatedSt = summaryCompanyFormStatus(visit.id)
    btn.textContent = updatedSt ? `Company form · ${statusLabelFor(updatedSt)}` : 'Company form'
    const report = serverReports.get(visit.id) ?? visit.snapshot
    if (!report) { alert('Needs connection — this report is not on this phone.'); return }
    showCompanyFormMenu(btn, companyFormLinks(report), visit.id)
  })
  return btn
}

function showCompanyFormMenu (anchorEl, links, visitId) {
  document.querySelector('.rc-context-menu')?.remove()
  const menu = document.createElement('div')
  menu.className = 'rc-context-menu'
  const bySys = companyFormStatuses.get(visitId) ?? {}
  if (!links.length) {
    const none = document.createElement('p')
    none.className = 'rc-context-note'
    none.textContent = 'No systems on this report.'
    menu.appendChild(none)
  }
  for (const link of links) {
    const item = document.createElement('button')
    item.className = 'rc-context-item'
    const sysStatus = bySys[String(link.systemNumber)]?.status ?? null
    item.textContent = sysStatus
      ? `System ${link.systemNumber} · ${statusLabelFor(sysStatus)}`
      : `System ${link.systemNumber}`
    // Always opens (FT-05); what is missing stays empty on the form and is named here.
    item.addEventListener('click', () => {
      menu.remove()
      // Non-blocking event log + return confirmation tracking.
      setPendingCompanyForm({ visitId, systemNumber: link.systemNumber })
      void api.post(`/visits/${visitId}/company-form-events`, {
        system_number: Number(link.systemNumber),
        event_type: 'company_form_opened',
        app: 'fieldops',
      }).then(() => {
        const current = companyFormStatuses.get(visitId) ?? {}
        if (current[String(link.systemNumber)]?.status !== 'confirmed') {
          companyFormStatuses.set(visitId, {
            ...current,
            [String(link.systemNumber)]: { status: 'opened', openedAt: new Date().toISOString() },
          })
        }
      }).catch(() => {})
      window.open(link.url, '_blank', 'noopener')
    })
    if (link.missing.length) {
      const note = document.createElement('span')
      note.className = 'rc-context-note'
      note.textContent = `Missing: ${link.missing.join(', ')}`
      item.appendChild(note)
    }
    menu.appendChild(item)
  }
  const rect = anchorEl.getBoundingClientRect()
  menu.style.top   = `${rect.bottom + 4}px`
  menu.style.right = `${window.innerWidth - rect.right}px`
  document.body.appendChild(menu)

  function close (e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', close) } }
  setTimeout(() => document.addEventListener('click', close), 0)
}

// Download: the Report's photos as a ZIP.
function buildDownloadButton (visit) {
  const downloadBtn = document.createElement('button')
  downloadBtn.className   = 'rc-btn rc-btn--neutral'
  downloadBtn.textContent = 'Download'
  downloadBtn.addEventListener('click', e => {
    e.stopPropagation()
    void downloadReport(visit)
  })
  return downloadBtn
}

function showCardMenu (anchorEl, visit) {
  document.querySelector('.rc-context-menu')?.remove()

  const menu = document.createElement('div')
  menu.className = 'rc-context-menu'

  const corrBtn = document.createElement('button')
  corrBtn.className   = 'rc-context-item'
  corrBtn.textContent = 'Request correction'
  corrBtn.addEventListener('click', () => {
    menu.remove()
    openCorrectionModal(visit)
  })
  menu.appendChild(corrBtn)

  const rect = anchorEl.getBoundingClientRect()
  menu.style.top   = `${rect.bottom + 4}px`
  menu.style.right = `${window.innerWidth - rect.right}px`
  document.body.appendChild(menu)

  function close (e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', close) } }
  setTimeout(() => document.addEventListener('click', close), 0)
}

function openCorrectionModal (visit) {
  const modal = CorrectionModal({
    visitId: visit.id,
    onSubmit: async ({ visitId, message }) => {
      await api.post(`/visits/${visitId}/request-correction`, { message })
      modal.remove()
      alert('Correction request sent.')
    },
    onCancel: () => modal.remove(),
  })
  document.body.appendChild(modal)
}

function buildStatusIcon (isPending) {
  const wrap = document.createElement('div')
  wrap.className = 'rc-status-icon'
  if (isPending) {
    wrap.textContent = '⏳'
    wrap.title = 'Pending send'
  } else {
    wrap.textContent = '✓'
    wrap.classList.add('rc-status-icon--sent')
    wrap.title = 'Sent'
  }
  return wrap
}

async function downloadReport (visit) {
  try {
    const { fileName, blob, missing } = await buildPhotoZip(visit)
    if (blob) {
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = fileName
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      downloadedIds.add(visit.id)
      renderList()
    }
    if (missing.length) {
      const lines = missing.map(m => `${m.name} — ${m.waitingUpload ? 'still uploading (GPS is added on the server)' : m.needsConnection ? 'needs connection' : 'not available'}`)
      alert(`${blob ? 'Downloaded without' : 'Nothing to download'}:\n${lines.join('\n')}`)
    } else if (!blob) {
      alert('This report has no photos.')
    }
  } catch (err) {
    console.error('Download failed:', err)
    alert('Download failed.')
  }
}

function buildHeader () {
  const header = document.createElement('div')
  header.className = 'screen-header'
  header.appendChild(HomeTabs({ active: 'reports', onNavigate: navigate }))

  const retryAllBtn = document.createElement('button')
  retryAllBtn.id = 'reports-retry-all-btn'
  retryAllBtn.className = 'rc-btn rc-btn--secondary'
  retryAllBtn.style.display = 'none'
  retryAllBtn.textContent = 'Retry pending'
  retryAllBtn.addEventListener('click', () => {
    void retryAllPending()
  })
  header.appendChild(retryAllBtn)
  return header
}

function updateHeaderRetryBtn () {
  const btn = document.getElementById('reports-retry-all-btn')
  if (!btn) return
  const hasPending = pendingSubmissions.length > 0
  btn.style.display = hasPending ? '' : 'none'
  const anyRetrying = retryingIds.size > 0
  btn.disabled = anyRetrying
  btn.textContent = anyRetrying ? 'Sending…' : 'Retry pending'
}

function buildEmptyState () {
  const el = document.createElement('div')
  el.className = 'empty-state'
  el.innerHTML = `
    <svg width="48" height="48" viewBox="0 0 24 24" fill="none"
         stroke="var(--fo-ink-soft)" stroke-width="1.2" stroke-linecap="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
    </svg>
    <p class="empty-title">No reports today</p>
    <p class="empty-sub">Completed visits will appear here.</p>
  `
  return el
}

function buildSkeleton () {
  const wrap = document.createElement('div')
  wrap.className = 'skeleton-wrap'
  for (let i = 0; i < 3; i++) {
    const sk = document.createElement('div')
    sk.className = 'skeleton-card'
    wrap.appendChild(sk)
  }
  return wrap
}

function formatWorkType (type) {
  const map = { ac_startup:'AC Startup', heat_startup:'Heat Startup', ac_heat:'AC & Heat', prestart:'Prestart', drive_run:'Drive Run', cancel:'Cancel' }
  return map[type] ?? type ?? '—'
}

function formatPrice (val) {
  if (val === undefined || val === null) return ''
  return `$${Number(val).toFixed(2)}`
}

function navigate (route) {
  window.dispatchEvent(new CustomEvent('app:navigate', { detail: { route } }))
}

const screenStyles = `
  .screen { display:flex; flex-direction:column; height:100dvh; background:var(--fo-panel); overflow:hidden; font-family:var(--fo-font-body); }
  .screen-header { display:flex; justify-content:space-between; align-items:center; padding:calc(var(--space-5) + env(safe-area-inset-top,0px)) var(--space-5) var(--space-3); background:var(--fo-panel); box-shadow:var(--fo-shadow-raised); position:relative; z-index:2; flex-shrink:0; }
  .screen-title { font-size:var(--text-lg); font-weight:800; color:var(--fo-ink); letter-spacing:-0.01em; }
  .scroll-area { flex:1; overflow-y:auto; -webkit-overflow-scrolling:touch; overscroll-behavior:contain; }
  .visit-list { display:flex; flex-direction:column; gap:var(--space-3); padding:var(--space-3) var(--space-4) var(--space-6); }
  .rc-day-group { background:var(--fo-panel); box-shadow:var(--fo-shadow-card); border-radius:var(--fo-radius); padding:var(--space-3); display:flex; flex-direction:column; gap:var(--space-2); }
  .rc-day-cards { display:flex; flex-direction:column; gap:var(--space-2); }
  .rc-wrap .report-card { position:relative; z-index:2; }
  .rc-day { display:flex; justify-content:space-between; align-items:center; gap:var(--space-3); padding:2px var(--space-1); }
  .rc-day-date { font-size:var(--text-sm); font-weight:800; color:var(--fo-ink); }
  .rc-day-right { display:flex; align-items:center; gap:var(--space-2); }
  .rc-day-flash { font-size:var(--text-xs); font-family:var(--fo-font-mono); color:var(--fo-ok); }
  .rc-day-share { display:flex; align-items:center; justify-content:center; width:38px; height:38px; border:none; border-radius:9999px; background:var(--fo-tile); box-shadow:var(--fo-shadow-raised); color:var(--fo-accent-deep); cursor:pointer; -webkit-tap-highlight-color:transparent; }
  .rc-day-share:disabled { color:var(--fo-ink-soft); opacity:.5; cursor:default; }
  .rc-day-share:focus:not(:focus-visible) { outline:none; }
  .rc-day-share:focus-visible { outline:2px solid var(--fo-accent); outline-offset:2px; }
  .rc-receipt-note { margin:0; padding:26px 18px 18px; background:var(--fo-paper); color:var(--fo-ink-soft); font-size:var(--text-sm); text-align:center; }
  .rc-slot { display:grid; grid-template-rows:0fr; transition:grid-template-rows .55s cubic-bezier(.3,.7,.2,1), margin .55s cubic-bezier(.3,.7,.2,1); margin:0 10px; }
  .rc-slot.open { grid-template-rows:1fr; margin:-10px 10px var(--space-1); }
  .rc-slot > div { overflow:hidden; }
  .rc-paper { transform:translateY(-100%); transition:transform .55s cubic-bezier(.3,.7,.2,1); }
  .rc-slot.open .rc-paper { transform:none; }
  @media (prefers-reduced-motion: reduce) { .rc-slot, .rc-paper { transition:none; } }

  .report-card { background:var(--fo-tile); box-shadow:var(--fo-shadow-subtle); border-radius:var(--fo-radius-md); padding:12px 14px; display:flex; flex-direction:column; gap:var(--space-2); cursor:pointer; -webkit-tap-highlight-color:transparent; }
  .report-card--open { box-shadow:var(--fo-shadow-inset); }
  .rc-top { display:flex; justify-content:space-between; align-items:center; gap:var(--space-3); }
  .rc-address { flex:1; min-width:0; font-size:var(--text-base); font-weight:700; color:var(--fo-ink); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .rc-expanded { display:flex; flex-direction:column; gap:var(--space-2); }
  .rc-expanded[hidden] { display:none; }
  .rc-status-icon { font-size:18px; flex-shrink:0; }
  .rc-status-icon--sent { color: var(--fo-ok); }
  .rc-status { font-size:var(--text-sm); font-family:var(--fo-font-mono); }
  .rc-status--pending { color: var(--fo-accent); }
  .rc-card-right { display:flex; align-items:center; gap:8px; flex-shrink:0; }
  .rc-actions { display:flex; flex-wrap:wrap; gap:var(--space-2); }
  .rc-btn { border-radius:var(--fo-radius-sm); font-family:var(--fo-font-body); font-size:var(--text-sm); font-weight:700; padding:var(--space-2) var(--space-3); cursor:pointer; border:none; -webkit-tap-highlight-color:transparent; }
  .rc-btn--secondary { background:var(--fo-panel); box-shadow:var(--fo-shadow-raised); color:var(--fo-accent-deep); }
  .rc-btn--ghost { background:var(--fo-well); box-shadow:var(--fo-shadow-well); color:var(--fo-ink-soft); }
  /* Download and Company form: a normal raised button, neutral text (FT-06). Inset reads as pressed/on. */
  .rc-btn--neutral { background:var(--fo-panel); box-shadow:var(--fo-shadow-raised); color:var(--fo-ink); }
  .rc-btn:focus:not(:focus-visible) { outline:none; }
  .rc-btn:focus-visible { outline:2px solid var(--fo-accent); outline-offset:2px; }

  .empty-state { display:flex; flex-direction:column; align-items:center; gap:var(--space-3); padding:var(--space-8) var(--space-6); text-align:center; }
  .empty-title { font-size:var(--text-base); font-family:var(--fo-font-mono); font-weight:700; color:var(--fo-ink-soft); }
  .empty-sub { font-size:var(--text-sm); font-family:var(--fo-font-mono); color:var(--fo-ink-soft); }
  .skeleton-wrap { display:flex; flex-direction:column; gap:var(--space-2); padding:var(--space-3) var(--space-4); }
  .skeleton-card { height:110px; border-radius:var(--fo-radius); background:var(--fo-well); box-shadow:var(--fo-shadow-well); animation:shimmer 1.4s ease-in-out infinite; }
  @keyframes shimmer { 0%,100%{opacity:.5} 50%{opacity:1} }

  .rc-menu-btn { background:none; border:none; color:var(--fo-ink-soft); font-size:18px; cursor:pointer; padding:0 2px; letter-spacing:1px; line-height:1; -webkit-tap-highlight-color:transparent; }
  .rc-context-menu { position:fixed; background:var(--fo-panel); box-shadow:var(--fo-shadow-card); border-radius:var(--fo-radius-sm); padding:var(--space-2) 0; min-width:180px; z-index:100; }
  .rc-context-item { display:block; width:100%; background:none; border:none; text-align:left; font-size:var(--text-base); color:var(--fo-ink); padding:var(--space-3) var(--space-4); cursor:pointer; }
  .rc-context-item:active { background:var(--fo-well); box-shadow:var(--fo-shadow-inset); }
  .rc-context-item:disabled { color:var(--fo-ink-soft); cursor:default; }
  .rc-context-note { display:block; margin:2px 0 0; padding:0 var(--space-4); font-size:var(--text-xs); color:var(--fo-ink-soft); }
  .rc-context-item .rc-context-note { padding:0; }
  .rc-cf-confirm { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin:var(--space-3) var(--space-4) 0; padding:10px 12px; border-radius:var(--fo-radius-md); background:var(--fo-tile); box-shadow:var(--fo-shadow-raised); }
  .rc-cf-confirm-text { font-size:var(--text-sm); font-weight:700; color:var(--fo-ink); }
  .rc-cf-confirm-actions { display:flex; gap:8px; }
`
