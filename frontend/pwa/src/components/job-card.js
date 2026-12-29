/**
 * Expandable Job Card Component (My Calls)
 *
 * Role: Renders collapsed/expanded visit cards in My Calls with briefing info,
 * read-only History accordion chips, and the `⋯` context menu (`Transfer Visit`,
 * `Add photos`).
 *
 * Guardrails: `Add photos` reuses the shared `batchKeepPhotos` /
 * `uploadPendingPhotos` pipeline (sequential offline-first compression and
 * upload) with no modal overlay over the list. Clicking `Add photos` keeps the
 * menu open to display an inline progress bar and persistent `✓` indicator.
 */

import { api } from '../../../shared/api.js'
import { guidedContextFromVisit, saveGuidedContext } from '../lib/guided-context.mjs'
import { Badge, Tag } from './badge.js'
import { cancelConfirmationStyles, showCancelConfirmation } from '../lib/cancel-confirmation.mjs'
import { getJobCardActionState, openPendingCancelWorkspace, startJobAndOpenWorkspace } from '../lib/job-card-actions.mjs'
import { startVisitLocalFirst } from '../lib/pending-starts.mjs'
import { getActiveTechnicianId, getCatalog, getLocalVisitDraft, getPendingPhotos, saveLocalVisitDraft } from '../lib/db.js'
import { myCallsBriefing } from '../lib/my-calls-visit.mjs'
import { formatLbOz } from '../lib/lineset.mjs'
import { markCallLocation } from '../lib/call-location.mjs'
import { photoLocation, readPhonePosition } from '../lib/photo-location.mjs'
import { batchKeepPhotos, getVisitPhotoProgress, seedVisitPhotoProgress, uploadPendingPhotos } from '../lib/photo-upload.mjs'
import { LocationRow, locationRowStyles } from './location-row.js'

export function JobCard ({ visit, isCancelPending = false, expanded: startExpanded = false, onExpandedChange, onStart, onOpenWorkspace, onNavigate, onItemsLoaded }) {
  let expanded  = false
  let fullVisit = null   // loaded on first expand
  let loading   = false
  let guidedSource = null   // detail or Local Visit Draft behind fullVisit
  let openHistoryId = null
  let showAllHistory = false

  const el = document.createElement('div')
  el.className = `job-card ${visit.isDeferred ? 'job-card--deferred' : ''}`
  el.dataset.visitId = visit.id

  render()
  // A card rebuilt by a list refresh opens as it was (Day 2).
  if (startExpanded) toggleExpand()

  function render () {
    el.innerHTML = ''

    // ── Header (always visible) ──────────────────────────
    const header = document.createElement('div')
    header.className = 'jc-header'

    const left = document.createElement('div')
    left.className = 'jc-header-left'

    const badgeEl = Badge(visit.isDeferred ? 'deferred' : visit.status)
    left.appendChild(badgeEl)

    const addrRow = document.createElement('div')
    addrRow.className = 'jc-addr-row'
    const addr = document.createElement('p')
    addr.className   = 'jc-address'
    addr.textContent = visit.address?.street ?? '—'
    addrRow.appendChild(addr)
    addrRow.appendChild(LocationRow({
      visitId: visit.id,
      getLocation: () => visit.location,
      onLocation: location => { visit.location = location },
      compact: true,
    }))
    left.appendChild(addrRow)

    const meta = document.createElement('p')
    meta.className   = 'jc-meta'
    // Subdivision · Builder (MY-CALLS-SPEC); the work type is on the expanded card.
    meta.textContent = [visit.address?.subdivision, visit.address?.builder].filter(Boolean).join(' · ') || '—'
    left.appendChild(meta)

    const right = document.createElement('div')
    right.className = 'jc-header-right'

    const time = document.createElement('span')
    time.className   = 'jc-time'
    time.textContent = formatTime(visit.scheduledTime)
    right.appendChild(time)

    const iconRow = document.createElement('div')
    iconRow.className = 'jc-header-icons'

    // Navigate button — opens the device's default maps app
    const navBtn = document.createElement('button')
    navBtn.className = 'jc-nav-btn'
    navBtn.innerHTML  = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l19-9-9 19-2-8-8-2z"/></svg>'
    navBtn.setAttribute('aria-label', 'Navigate to address')
    navBtn.addEventListener('click', e => {
      e.stopPropagation()
      const addrParts = [visit.address?.street, visit.address?.city].filter(Boolean)
      window.open('https://maps.google.com/maps?q=' + encodeURIComponent(addrParts.join(', ')), '_blank')
    })
    iconRow.appendChild(navBtn)

    // Three-dot menu button — reserved for low-frequency actions
    const menuBtn = document.createElement('button')
    menuBtn.className   = 'jc-menu-btn'
    menuBtn.innerHTML   = '···'
    menuBtn.setAttribute('aria-label', 'More options')
    menuBtn.addEventListener('click', e => {
      e.stopPropagation()
      showContextMenu(menuBtn, visit)
    })
    iconRow.appendChild(menuBtn)

    right.appendChild(iconRow)

    header.appendChild(left)
    header.appendChild(right)

    el.appendChild(header)

    // ── Tags row ─────────────────────────────────────────
    const tags = buildTags(visit)
    if (tags.length) {
      const tagsRow = document.createElement('div')
      tagsRow.className = 'jc-tags'
      tags.forEach(t => tagsRow.appendChild(t))
      el.appendChild(tagsRow)
    }

    // ── Expanded content ──────────────────────────────────
    if (expanded) {
      const body = document.createElement('div')
      body.className = 'jc-body'

      if (loading) {
        const spinner = document.createElement('div')
        spinner.className   = 'jc-spinner'
        spinner.textContent = 'Loading…'
        body.appendChild(spinner)
      } else if (fullVisit) {
        body.appendChild(buildExpandedContent(fullVisit))
      } else {
        const offline = document.createElement('div')
        offline.className   = 'jc-spinner'
        offline.textContent = 'Details need a connection.'
        body.appendChild(offline)
      }

      el.appendChild(body)

      // ── Action buttons ────────────────────────────────
      const actions = document.createElement('div')
      actions.className = 'jc-actions'

      const actionState = getJobCardActionState(visit.status, isCancelPending)

      if (actionState === 'cancel_pending') {
        const pending = document.createElement('p')
        pending.className = 'jc-cancel-pending'
        pending.textContent = 'Cancel Pending'
        actions.appendChild(pending)

        const continueBtn = document.createElement('button')
        continueBtn.className = 'jc-btn jc-btn--primary'
        continueBtn.textContent = 'Continue Cancel'
        continueBtn.addEventListener('click', e => {
          e.stopPropagation()
          openPendingCancelWorkspace({
            visitId: visit.id,
            setWorkspaceVisitId: id => sessionStorage.setItem('workspace:visitId', id),
            openWorkspace: id => onOpenWorkspace?.(id),
          })
        })
        actions.appendChild(continueBtn)
      } else if (actionState === 'in_progress') {
        const cancelBtn = buildCancelButton()
        actions.appendChild(cancelBtn)
        const wsBtn = document.createElement('button')
        wsBtn.className   = 'jc-btn jc-btn--primary'
        wsBtn.textContent = 'Open Workspace'
        wsBtn.addEventListener('click', e => {
          e.stopPropagation()
          sessionStorage.setItem('workspace:visitId', visit.id)
          onOpenWorkspace?.(visit.id)
        })
        actions.appendChild(wsBtn)
      } else if (actionState === 'assigned') {
        actions.appendChild(buildCancelButton())

        const startBtn = document.createElement('button')
        startBtn.className   = 'jc-btn jc-btn--primary'
        startBtn.textContent = 'Start'
        startBtn.addEventListener('click', async e => {
          e.stopPropagation()
          startBtn.disabled    = true
          startBtn.textContent = 'Starting…'
          try {
            await startJobAndOpenWorkspace({
              visitId: visit.id,
              // The call location, only when the call has none: read while
              // Start runs (at most ~8 s), saved after Start saved the draft.
              startVisit: async () => {
                const reading = visit.location ? null : readPhonePosition()
                await startVisitLocalFirst(visit.id)
                if (reading) await markCallLocation(visit.id, { reading }).catch(err => console.error('Start location failed:', err))
              },
              setWorkspaceVisitId: id => sessionStorage.setItem('workspace:visitId', id),
              onStarted: onStart,
              openWorkspace: id => onOpenWorkspace?.(id),
            })
            visit.status = 'in_progress'
          } catch (err) {
            startBtn.disabled    = false
            startBtn.textContent = 'Start'
            console.error('Start failed:', err)
            // Day 3: the server refused (e.g. the call is already finished):
            // say why and refresh, so a stale card leaves the list.
            if (err?.status) {
              actions.querySelector('.jc-start-error')?.remove()
              const reason = document.createElement('p')
              reason.className = 'jc-cancel-pending jc-start-error'
              reason.textContent = err.message
              actions.prepend(reason)
              onStart?.()
            }
          }
        })
        actions.appendChild(startBtn)
      }

      el.appendChild(actions)
    }
  }

  function buildCancelButton () {
    const cancelBtn = document.createElement('button')
    cancelBtn.className = 'jc-btn jc-btn--secondary'
    cancelBtn.textContent = 'Cancel Visit'
    cancelBtn.addEventListener('click', async e => {
      e.stopPropagation()
      const confirmed = await showCancelConfirmation(document.body)
      if (!confirmed) return
      sessionStorage.setItem('workspace:visitId', visit.id)
      sessionStorage.setItem('workspace:cancelConfirmedVisitId', visit.id)
      onOpenWorkspace?.(visit.id)
    })
    return cancelBtn
  }

  // FT-03: a tap anywhere on the card except its buttons and links toggles it.
  el.addEventListener('click', toggleExpand)

  async function toggleExpand (e) {
    if (e?.target.closest('button, a')) return

    expanded = !expanded
    onExpandedChange?.(visit.id, expanded)

    if (expanded && !fullVisit) {
      loading = true
      render()
      // Offline first: the downloaded Local Visit Draft and the cached catalog;
      // the server detail only refreshes it when reachable.
      const [catalog, draft] = await Promise.all([
        Promise.all(['equipment', 'manufacturers', 'items'].map(key => getCatalog(key).catch(() => null)))
          .then(([equipment, manufacturers, catalogItems]) => ({ equipment: equipment ?? [], manufacturers: manufacturers ?? [], catalogItems: catalogItems ?? [] })),
        getLocalVisitDraft(visit.id).catch(() => null),
      ])
      if (draft) {
        showDetail(draft, catalog)
        loading = false
        render()
      }
      try {
        showDetail(await api.get(`/visits/${visit.id}`), catalog)
      } catch (err) {
        console.error('Failed to load visit detail:', err)
      }
      loading = false
    }
    // The last expanded card is the active call for Guided.
    if (expanded && guidedSource) saveGuidedContext(localStorage, guidedContextFromVisit(guidedSource))

    render()
  }

  function showDetail (source, catalog) {
    guidedSource = { id: visit.id, ...source }
    fullVisit = {
      ...myCallsBriefing(source, catalog),
      orderNumber: source.orderNumber ?? null,
      contactName: source.contactName ?? source.contacts?.name ?? null,
      contactPhone: source.contactPhone ?? source.contacts?.phone ?? null,
      history: Array.isArray(source.visitHistory) ? source.visitHistory : (Array.isArray(source._history) ? source._history : []),
    }
    // Expose loaded items on the shared visit object so My Calls can
    // aggregate them into the Load Sheet Summary without a second fetch.
    visit.items = fullVisit.items
    onItemsLoaded?.()
  }

  // Spec order: work type → chips → intake notes → per-system briefing.
  function buildExpandedContent (v) {
    const wrap = document.createElement('div')
    wrap.className = 'jc-detail'

    if (v.workType) {
      const workType = document.createElement('p')
      workType.className   = 'jc-work-type'
      workType.textContent = formatWorkType(v.workType)
      wrap.appendChild(workType)
    }

    const chips = v.chips.map(chip => chip.quantity > 1 ? `${chip.label} ×${chip.quantity}` : chip.label)
    if (chips.length) {
      const row = document.createElement('div')
      row.className = 'jc-chips'
      chips.forEach(text => {
        const pill = document.createElement('span')
        pill.className = 'jc-chip-flat'
        pill.textContent = text
        row.appendChild(pill)
      })
      wrap.appendChild(row)
    }

    if (v.notes) {
      const notesSection = document.createElement('div')
      notesSection.className = 'jc-notes-ref'
      notesSection.textContent = v.notes
      wrap.appendChild(notesSection)
    }

    v.systems.forEach(sys => {
      const group = document.createElement('div')
      group.className = 'jc-detail-group'

      if (v.systems.length > 1) {
        const label = document.createElement('p')
        label.className   = 'jc-section-label'
        label.textContent = `System ${sys.systemNumber}`
        group.appendChild(label)
      }

      group.appendChild(detailRow('Indoor',  [sys.indoorModel ?? '—', sys.indoorType].filter(Boolean).join(' · '), 'jc-detail-value--chip'))
      group.appendChild(detailRow('Outdoor', [sys.outdoorModel ?? '—', sys.outdoorType].filter(Boolean).join(' · '), 'jc-detail-value--chip'))
      if (sys.tons != null)            group.appendChild(detailRow('Tonnage', `${sys.tons} ton`))
      if (sys.refrigerant)             group.appendChild(detailRow('Refrigerant', sys.refrigerant))
      if (sys.factoryChargeOz != null) group.appendChild(detailRow('Factory charge', `${sys.factoryChargeOz} oz · ${formatLbOz(sys.factoryChargeOz)}`))
      if (sys.esp != null)             group.appendChild(detailRow('ESP', `${sys.esp} in. w.c.`))
      wrap.appendChild(group)
    })

    if (v.orderNumber) {
      wrap.appendChild(detailRow('Order #', v.orderNumber))
    }

    if (v.contactName || v.contactPhone) {
      const contactRow = document.createElement('div')
      contactRow.className = 'jc-detail-row'

      const lbl = document.createElement('span')
      lbl.className   = 'jc-detail-label'
      lbl.textContent = 'Contact'

      const val = document.createElement('span')
      val.className = 'jc-detail-value'

      if (v.contactPhone) {
        const link = document.createElement('a')
        link.href        = `tel:${v.contactPhone}`
        link.className   = 'jc-contact-link'
        link.textContent = v.contactName ?? v.contactPhone
        val.appendChild(link)
      } else {
        val.textContent = v.contactName
      }

      contactRow.appendChild(lbl)
      contactRow.appendChild(val)
      wrap.appendChild(contactRow)
    }

    const historyEl = buildHistorySection(v.history)
    if (historyEl) wrap.appendChild(historyEl)

    return wrap
  }

  function buildHistorySection (history = []) {
    if (!Array.isArray(history) || !history.length) return null

    const wrap = document.createElement('div')
    wrap.className = 'jc-hist-wrap'

    const label = document.createElement('p')
    label.className = 'jc-section-label'
    label.textContent = 'History'
    wrap.appendChild(label)

    const visible = showAllHistory ? history : history.slice(0, 2)
    const row = document.createElement('div')
    row.className = 'jc-hist-row'

    visible.forEach((entry) => {
      const isOpen = openHistoryId === entry.id
      const muted = isMutedHistoryEntry(entry)
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.className = `jc-hist-chip${muted ? ' jc-hist-chip--muted' : ''}${isOpen ? ' jc-hist-chip--open' : ''}`
      chip.setAttribute('aria-expanded', String(isOpen))
      chip.textContent = formatHistoryDate(entry.completedAt)
      chip.addEventListener('click', (e) => {
        e.stopPropagation()
        openHistoryId = isOpen ? null : entry.id
        render()
      })
      row.appendChild(chip)
    })

    if (history.length > 2) {
      const moreBtn = document.createElement('button')
      moreBtn.type = 'button'
      moreBtn.className = 'jc-hist-chip jc-hist-chip--toggle'
      moreBtn.textContent = showAllHistory ? 'Show less' : `+${history.length - 2} more`
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        showAllHistory = !showAllHistory
        if (!showAllHistory && openHistoryId && !history.slice(0, 2).some(h => h.id === openHistoryId)) {
          openHistoryId = null
        }
        render()
      })
      row.appendChild(moreBtn)
    }

    wrap.appendChild(row)

    const openEntry = history.find(e => e.id === openHistoryId)
    if (openEntry) {
      const panel = document.createElement('div')
      panel.className = 'jc-hist-panel'

      const tags = document.createElement('div')
      tags.className = 'jc-hist-tags'
      for (const svc of openEntry.services ?? []) {
        const mods = [
          svc.isFinish && svc.serviceName !== 'Finish' ? 'Finish' : null,
          svc.isTemporarily ? 'Temp' : null,
        ].filter(Boolean)
        const text = mods.length ? `${svc.serviceName} (${mods.join(', ')})` : svc.serviceName
        const pill = document.createElement('span')
        pill.className = 'jc-hist-tag jc-hist-tag--svc'
        pill.textContent = svc.systemNumber != null ? `Sys ${svc.systemNumber}: ${text}` : text
        tags.appendChild(pill)
      }
      for (const item of openEntry.items ?? []) {
        const name = item.itemName ?? item.item_name
        const base = (name === 'Other' || name === 'Other Fix') && item.description ? `${name}: ${item.description}` : name
        const qty = Number(item.quantity ?? 1)
        const pill = document.createElement('span')
        pill.className = 'jc-hist-tag'
        pill.textContent = qty > 1 ? `${base} ×${qty}` : base
        tags.appendChild(pill)
      }
      if (tags.children.length) panel.appendChild(tags)

      const noteText = typeof openEntry.notes === 'string' ? openEntry.notes.trim() : ''
      if (noteText) {
        const note = document.createElement('p')
        note.className = 'jc-hist-note'
        note.textContent = noteText
        panel.appendChild(note)
      }

      if (!tags.children.length && !noteText) {
        const empty = document.createElement('p')
        empty.className = 'jc-hist-note jc-hist-note--empty'
        empty.textContent = 'No services, items, or notes recorded.'
        panel.appendChild(empty)
      }
      wrap.appendChild(panel)
    }

    return wrap
  }

  return el
}

// ── Context menu (··· button) ─────────────────────────────
// Empty at F1 — Transfer action added in F9.

function showContextMenu (anchorEl, visit) {
  document.querySelector('.jc-context-menu')?.remove()

  const menu = document.createElement('div')
  menu.className = 'jc-context-menu'

  // Transfer Visit & Add photos actions
  let cleanupUploadListener = null
  if (['assigned', 'in_progress'].includes(visit.status)) {
    const addPhotosWrap = document.createElement('div')
    addPhotosWrap.className = 'jc-context-upload'

    const addPhotosBtn = document.createElement('button')
    addPhotosBtn.className = 'jc-context-item jc-context-item--row'
    const labelSpan = document.createElement('span')
    labelSpan.textContent = 'Add photos'
    const statusSpan = document.createElement('span')
    statusSpan.className = 'jc-context-status'
    addPhotosBtn.append(labelSpan, statusSpan)

    const progressTrack = document.createElement('div')
    progressTrack.className = 'jc-context-progress'
    progressTrack.hidden = true
    const progressRail = document.createElement('div')
    progressRail.className = 'jc-context-progress-rail'
    const progressBar = document.createElement('div')
    progressBar.className = 'jc-context-progress-bar'
    progressRail.appendChild(progressBar)
    const progressText = document.createElement('span')
    progressText.className = 'jc-context-progress-text'
    progressTrack.append(progressRail, progressText)

    function renderUploadProgress (prog) {
      if (!prog || prog.total <= 0) {
        statusSpan.textContent = ''
        statusSpan.className = 'jc-context-status'
        progressTrack.hidden = true
        return
      }
      if (prog.done === prog.total && prog.failed === 0 && !prog.active) {
        statusSpan.textContent = '✓'
        statusSpan.className = 'jc-context-status jc-context-status--done'
        progressTrack.hidden = true
        return
      }
      const pct = Math.min(100, Math.round((prog.done / prog.total) * 100))
      progressBar.style.width = `${pct}%`
      progressText.textContent = prog.failed > 0
        ? `${prog.done}/${prog.total} (${prog.failed} failed)`
        : `${prog.done}/${prog.total}`
      progressTrack.hidden = false
      if (prog.failed > 0) {
        statusSpan.textContent = '!'
        statusSpan.className = 'jc-context-status jc-context-status--err'
      } else {
        statusSpan.textContent = ''
        statusSpan.className = 'jc-context-status'
      }
    }

    // Seed from any already-pending local photos so state survives menu close/reopen.
    renderUploadProgress(getVisitPhotoProgress(visit.id))
    void getPendingPhotos(getActiveTechnicianId()).then(records => {
      const pendingForVisit = records.filter(r => r.visitId === visit.id).length
      if (pendingForVisit > 0) {
        renderUploadProgress(seedVisitPhotoProgress(visit.id, pendingForVisit))
      }
    }).catch(() => {})

    const onUploadState = (e) => {
      if (e.detail?.visitId !== visit.id) return
      renderUploadProgress(e.detail?.progress ?? getVisitPhotoProgress(visit.id))
    }
    window.addEventListener('photo:upload-state', onUploadState)
    cleanupUploadListener = () => window.removeEventListener('photo:upload-state', onUploadState)

    addPhotosBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/*'
      input.multiple = true
      input.addEventListener('change', async () => {
        const files = Array.from(input.files ?? [])
        if (!files.length) return
        addPhotosBtn.disabled = true
        try {
          const techId = getActiveTechnicianId()
          const draft = await getLocalVisitDraft(visit.id, techId).catch(() => null)
          const coords = await photoLocation({
            callLocation: draft?.location ?? visit.location ?? null,
            phonePosition: readPhonePosition,
          })
          const existingCount = (draft?.evidenceRefs ?? []).filter(r => r.tag === 'NOTE_PHOTO').length
          const saved = await batchKeepPhotos({
            files,
            visitId: visit.id,
            street: visit.address?.street ?? draft?.address?.street ?? '',
            technicianId: techId,
            coords,
            startIndex: existingCount + 1,
          })
          if (draft && saved.length > 0) {
            draft.evidenceRefs = [...(draft.evidenceRefs ?? []), ...saved.map(s => s.ref)]
            draft._photoCount = (draft._photoCount ?? 0) + saved.length
            await saveLocalVisitDraft(draft, techId)
          }
          if (saved.length > 0) {
            renderUploadProgress(seedVisitPhotoProgress(visit.id, saved.length))
            void uploadPendingPhotos()
          }
        } catch (err) {
          console.error('Batch photo upload failed:', err)
        } finally {
          addPhotosBtn.disabled = false
        }
      })
      input.click()
    })
    addPhotosWrap.append(addPhotosBtn, progressTrack)
    menu.appendChild(addPhotosWrap)

    const transferBtn = document.createElement('button')
    transferBtn.className   = 'jc-context-item'
    transferBtn.textContent = 'Transfer Visit'
    transferBtn.addEventListener('click', () => {
      cleanupUploadListener?.()
      menu.remove()
      sessionStorage.setItem('transfer:preselectedVisitId', visit.id)
      window.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: '/transfers' } }))
    })
    menu.appendChild(transferBtn)
  } else {
    const empty = document.createElement('p')
    empty.className   = 'jc-context-empty'
    empty.textContent = 'No actions available'
    menu.appendChild(empty)
  }

  const rect = anchorEl.getBoundingClientRect()
  menu.style.top   = `${rect.bottom + 4}px`
  menu.style.right = `${window.innerWidth - rect.right}px`

  document.body.appendChild(menu)

  function close (e) {
    if (!menu.contains(e.target)) {
      cleanupUploadListener?.()
      menu.remove()
      document.removeEventListener('click', close)
    }
  }
  setTimeout(() => document.addEventListener('click', close), 0)
}

// ── Helpers ───────────────────────────────────────────────

function detailRow (label, value, valueClass) {
  const row = document.createElement('div')
  row.className = 'jc-detail-row'

  const lbl = document.createElement('span')
  lbl.className   = 'jc-detail-label'
  lbl.textContent = label

  const val = document.createElement('span')
  val.className   = `jc-detail-value${valueClass ? ' ' + valueClass : ''}`
  val.textContent = value

  row.appendChild(lbl)
  row.appendChild(val)
  return row
}

function buildTags (visit) {
  const tags = []
  if (visit.is_a2l)          tags.push(Tag('A2L', 'signal'))
  if (visit.is_urgent)       tags.push(Tag('Urgent', 'heat'))
  return tags
}

function formatWorkType (type) {
  const map = {
    ac_startup:   'AC Startup',
    heat_startup: 'Heat Startup',
    ac_heat:      'AC & Heat',
    prestart:     'Prestart',
    drive_run:    'Drive Run',
    cancel:       'Cancel',
  }
  return map[type] ?? type ?? '—'
}

function formatHistoryDate (iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function isMutedHistoryEntry (entry) {
  if (entry.status === 'cancelled') return true
  const names = (entry.services ?? []).map(s => s.serviceName)
  return names.length > 0 && names.every(n => n === 'Drive Run' || n === 'Cancel')
}

function formatTime (iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleTimeString('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true,
    })
  } catch (_) {
    return '—'
  }
}

// ── Styles ────────────────────────────────────────────────

export const jobCardStyles = locationRowStyles + `
  ${cancelConfirmationStyles}
  .job-card {
    background: var(--fo-panel);
    border-radius: var(--fo-radius);
    border: none;
    overflow: hidden;
    box-shadow: var(--fo-shadow-raised);
    transition: box-shadow var(--dur-fast) var(--ease-out);
  }

  .job-card--deferred {
    border: 1px solid var(--fo-accent);
  }

  .jc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding: var(--space-4);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    gap: var(--space-3);
  }

  .jc-header-left {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    flex: 1;
    min-width: 0;
  }

  .jc-header-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--space-1);
    flex-shrink: 0;
  }

  .jc-header-left .badge {
    font-family: var(--fo-font-mono);
    border-radius: 20px;
    background: var(--fo-panel);
    color: var(--fo-ink-soft);
    box-shadow: var(--fo-shadow-subtle);
  }

  .jc-addr-row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .jc-address {
    font-family: var(--fo-font-body);
    font-size: 16px;
    font-weight: 800;
    color: var(--fo-ink);
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .jc-meta {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    letter-spacing: 0.03em;
    color: var(--fo-ink-soft);
  }

  .jc-time {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    letter-spacing: 0.03em;
    color: var(--fo-ink-soft);
  }

  .jc-menu-btn {
    background: var(--fo-panel);
    border: none;
    color: var(--fo-ink-soft);
    font-size: 16px;
    cursor: pointer;
    width: 28px;
    height: 28px;
    border-radius: var(--fo-radius-sm);
    box-shadow: var(--fo-shadow-subtle);
    letter-spacing: 1px;
    line-height: 1;
    -webkit-tap-highlight-color: transparent;
  }

  .jc-header-icons {
    display: flex;
    gap: var(--space-1);
  }

  .jc-nav-btn {
    background: var(--fo-panel);
    border: none;
    color: var(--fo-accent-deep);
    cursor: pointer;
    width: 28px;
    height: 28px;
    border-radius: var(--fo-radius-sm);
    box-shadow: var(--fo-shadow-subtle);
    display: flex;
    align-items: center;
    justify-content: center;
    -webkit-tap-highlight-color: transparent;
  }

  .jc-tags {
    display: flex;
    gap: var(--space-2);
    padding: 0 var(--space-4) var(--space-3);
    flex-wrap: wrap;
  }

  .jc-tags .tag {
    font-family: var(--fo-font-mono);
    font-size: 8px;
    letter-spacing: 0.11em;
    padding: 2px 6px;
    border: none;
    border-radius: 20px;
    background: var(--fo-panel);
    color: var(--fo-ink-soft);
    box-shadow: var(--fo-shadow-subtle);
  }

  .jc-tags .tag--heat    { color: var(--fo-no); }
  .jc-tags .tag--signal  { color: var(--fo-ink-soft); }
  .jc-tags .tag--default { color: var(--fo-ink-soft); }

  .jc-body {
    padding: 0 var(--space-4) var(--space-3);
  }

  .jc-spinner {
    font-family: var(--fo-font-mono);
    font-size: 11px;
    color: var(--fo-ink-soft);
    padding: var(--space-3) 0;
    text-align: center;
  }

  .jc-detail {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    background: var(--fo-well);
    box-shadow: var(--fo-shadow-well);
    border-radius: var(--fo-radius-md);
    padding: var(--space-3) var(--space-3);
  }

  .jc-detail-group {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .jc-detail-group + .jc-detail-group {
    border-top: 0.5px solid var(--fo-panel-lo);
    padding-top: var(--space-2);
    margin-top: var(--space-1);
  }

  .jc-section-label {
    font-family: var(--fo-font-mono);
    font-size: 9px;
    font-weight: 600;
    color: var(--fo-ink-soft);
    text-transform: uppercase;
    letter-spacing: 0.1em;
    margin-bottom: var(--space-1);
  }

  .jc-detail-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-3);
  }

  .jc-detail-label {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    letter-spacing: 0.03em;
    color: var(--fo-ink-soft);
    flex-shrink: 0;
  }

  .jc-detail-value {
    font-family: var(--fo-font-body);
    font-size: 12.5px;
    font-weight: 600;
    color: var(--fo-ink);
    text-align: right;
  }

  .jc-detail-value--chip {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: var(--fo-ink-soft);
    background: var(--fo-tile);
    box-shadow: var(--fo-shadow-subtle);
    border-radius: var(--fo-radius-sm);
    padding: 3px 9px;
  }

  .jc-contact-link {
    color: var(--fo-accent-deep);
    text-decoration: none;
    font-family: var(--fo-font-body);
    font-size: 12.5px;
    font-weight: 600;
  }

  .jc-notes-ref {
    font-family: var(--fo-font-body);
    font-size: 12px;
    color: var(--fo-ink-soft);
    font-style: italic;
    line-height: 1.5;
    padding-top: var(--space-2);
    margin-top: var(--space-1);
  }

  .jc-work-type {
    font-family: var(--fo-font-body);
    font-size: 13px;
    font-weight: 700;
    color: var(--fo-ink);
  }

  .jc-chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    padding-bottom: var(--space-1);
  }

  .jc-chip-flat {
    display: inline-flex;
    align-items: center;
    padding: 3px 9px;
    border-radius: 9999px;
    background: var(--fo-well);
    color: var(--fo-ink-soft);
    font-family: var(--fo-font-mono);
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
  }

  .jc-chips .tag {
    font-family: var(--fo-font-mono);
    font-size: 9px;
    letter-spacing: 0.04em;
    padding: 2px 8px;
    border: none;
    border-radius: 20px;
    background: var(--fo-panel);
    color: var(--fo-ink-soft);
    box-shadow: var(--fo-shadow-subtle);
  }

  .jc-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4) var(--space-4);
  }

  .jc-cancel-pending {
    flex: 0 0 100%;
    margin: 0;
    color: var(--fo-warning, var(--fo-ink-soft));
    font-family: var(--fo-font-mono);
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .jc-btn {
    flex: 1;
    border: none;
    border-radius: var(--fo-radius-sm);
    font-family: var(--fo-font-body);
    font-weight: 800;
    font-size: 14px;
    letter-spacing: 0.02em;
    padding: var(--space-3) var(--space-4);
    cursor: pointer;
    transition: transform 0.08s ease, opacity var(--dur-fast) var(--ease-out);
    -webkit-tap-highlight-color: transparent;
  }

  .jc-btn:active {
    transform: translateY(1px);
  }

  .jc-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .jc-btn--primary {
    background: var(--fo-panel);
    color: var(--fo-accent-deep);
    box-shadow: var(--fo-shadow-raised);
  }

  .jc-btn--primary:active {
    box-shadow: var(--fo-shadow-inset);
  }

  .jc-btn--secondary {
    background: var(--fo-well);
    color: var(--fo-ink-soft);
    box-shadow: var(--fo-shadow-well);
  }

  /* Context menu */
  .jc-context-menu {
    position: fixed;
    background: var(--fo-panel);
    border: none;
    border-radius: var(--fo-radius-md);
    padding: var(--space-2) 0;
    min-width: 160px;
    z-index: 100;
    box-shadow: var(--fo-shadow-card);
  }

  .jc-context-empty {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    color: var(--fo-ink-soft);
    padding: var(--space-3) var(--space-4);
    text-align: center;
  }

  .jc-context-item {
    display: block;
    width: 100%;
    background: none;
    border: none;
    text-align: left;
    font-family: var(--fo-font-mono);
    font-size: 11px;
    color: var(--fo-ink);
    padding: var(--space-3) var(--space-4);
    cursor: pointer;
  }

  .jc-context-item:active {
    background: var(--fo-well);
    box-shadow: var(--fo-shadow-inset);
  }

  .jc-context-item--row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .jc-context-status {
    font-family: var(--fo-font-mono);
    font-size: 13px;
    font-weight: 800;
  }

  .jc-context-status--done { color: var(--fo-ok); }
  .jc-context-status--err  { color: var(--fo-no); }

  .jc-context-progress {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 var(--space-4) var(--space-2);
  }

  .jc-context-progress[hidden] { display: none; }

  .jc-context-progress-rail {
    flex: 1;
    height: 5px;
    border-radius: 9999px;
    background: var(--fo-well);
    box-shadow: var(--fo-shadow-inset);
    overflow: hidden;
  }

  .jc-context-progress-bar {
    height: 100%;
    width: 0%;
    border-radius: 9999px;
    background: var(--fo-accent);
    transition: width 0.2s ease;
  }

  .jc-context-progress-text {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    color: var(--fo-ink-soft);
    white-space: nowrap;
  }

  .jc-context-item--destructive {
    color: var(--fo-no);
  }

  .jc-hist-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: var(--space-2);
    border-top: 1px solid var(--fo-panel-lo);
  }

  .jc-hist-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .jc-hist-chip {
    border: none;
    border-radius: 999px;
    background: var(--fo-panel);
    box-shadow: var(--fo-shadow-raised);
    padding: 5px 10px;
    font-family: var(--fo-font-mono);
    font-size: 10px;
    font-weight: 700;
    color: var(--fo-ink);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .jc-hist-chip--muted {
    color: var(--fo-ink-soft);
    font-weight: 500;
    opacity: .78;
  }

  .jc-hist-chip--toggle {
    color: var(--fo-accent-deep);
    background: var(--fo-well);
    box-shadow: var(--fo-shadow-well);
  }

  .jc-hist-chip--open {
    box-shadow: var(--fo-shadow-inset);
    color: var(--fo-accent-deep);
    opacity: 1;
  }

  .jc-hist-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--fo-radius-sm);
    background: var(--fo-well);
    box-shadow: var(--fo-shadow-well);
  }

  .jc-hist-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .jc-hist-tag {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 6px;
    background: var(--fo-panel);
    font-family: var(--fo-font-mono);
    font-size: 10px;
    font-weight: 600;
    color: var(--fo-ink);
  }

  .jc-hist-tag--svc {
    color: var(--fo-accent-deep);
  }

  .jc-hist-note {
    margin: 0;
    font-size: var(--text-xs);
    line-height: 1.4;
    color: var(--fo-ink);
    white-space: pre-wrap;
  }

  .jc-hist-note--empty {
    color: var(--fo-ink-soft);
    font-style: italic;
  }
`
