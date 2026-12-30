/**
 * Dispatch Call Intake Screen (PDF Batch Review & Manual Entry)
 *
 * Role: Drives PDF route-sheet upload/review (`PdfFlow` / `PdfReviewStage`) and
 * manual call creation (`ManualFlow`) before releasing visits to the Lobby.
 *
 * Guardrails: Uses backend `/api/addresses/search`, `confirm`,
 * `resolve-comparison`, and `GET /api/dispatch/addresses/:addressId/hub` as
 * sources of truth (never duplicates street suffix maps locally). Both PDF
 * review and `ManualFlow` render existing-address matches inline with
 * `Add Visit` / `Create New` actions; `ManualFlow` also shows read-only,
 * price-free History Accordion Chips and auto-fills empty `systems` and
 * `companyNotes` from `/hub` without overwriting dispatcher input.
 */

import { useState, useRef, useCallback, useEffect } from 'react'
import { api } from '@shared/api.js'
import { emptySystem, notInCatalog, reviewSystems } from '../lib/review-systems.mjs'
import { confirmErrorText } from '../lib/confirm-error.mjs'
import { hasOther, intakeAccessories, otherNameError } from '../lib/intake-other.mjs'

// ── Stage constants (PDF flow) ─────────────────────────────
const STAGE = { UPLOAD: 'upload', REVIEW: 'review', DONE: 'done' }

const PDF_FIELD_LABELS = {
  scheduledTime:           'Scheduled time',
  address:                 'Address',
  city:                    'City',
  state:                   'State',
  zip:                     'ZIP',
  subdivision:             'Subdivision',
  orderNumber:             'Order #',
  builder:                 'Builder',
  builderContactName:      'Contact name',
  builderContactPhone:     'Contact phone',
  workType:                'Work type',
  preSpecifiedThermostat:  'Thermostat',
  companyNotes:            'Company notes',
}

// ── Manual session persistence ─────────────────────────────
const STORAGE_KEY = 'fieldops_manual_batch'

function emptyDraft() {
  return {
    address: '', subdivision: '', builder: '',
    systems: [{ indoorModel: '', outdoorModel: '', coilModel: '' }],
    thermostat: '', thermostatQty: 1, accessories: '', otherName: '', otherPrice: '', notes: '', companyNotes: '',
    scheduledTime: '', orderNumber: '', contactName: '', contactPhone: '',
    workType: '', isPriority: false,
  }
}

function emptySession() {
  return { batchId: null, confirmedCalls: [] }
}

// Only the unconfirmed form stays in the browser. An unreleased batch comes
// back from the server through the Unfinished review banner (Day 3).
function loadStoredDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return (raw && JSON.parse(raw).draft) || emptyDraft()
  } catch {
    return emptyDraft()
  }
}

function saveToStorage(draft) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ draft }))
  } catch {}
}

// ── Catalog-driven pickers ──────────────────────────────────
// GET /catalog/items and /catalog/equipment return the full table with no
// filtering support — fetched once per flow mount and filtered client-side.

function normalizeUnitType(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, '_')
}

function useCatalogLists() {
  const [items, setItems]         = useState([])
  const [equipment, setEquipment] = useState([])

  useEffect(() => {
    const load = () => {
      api.get('/catalog/items').then(setItems).catch(() => setItems([]))
      api.get('/catalog/equipment').then(setEquipment).catch(() => setEquipment([]))
    }
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])

  return {
    thermostats:     items.filter(i => i.category === 'thermostat'),
    accessories:     items.filter(i => i.category === 'accessory'),
    // catalog_equipment has no indoor/outdoor field — derived from normalized unit_type
    indoorEquipment:  equipment.filter(e => {
      const type = normalizeUnitType(e.unit_type)
      return type === 'furnace' || type === 'air_handler'
    }),
    outdoorEquipment: equipment.filter(e => {
      const type = normalizeUnitType(e.unit_type)
      return type === 'condenser' || type === 'heat_pump'
    }),
  }
}

function itemOptions(list) {
  return list.map(i => ({ value: i.item_name, label: i.item_name }))
}

function equipmentOptions(list) {
  return list.map(e => ({ value: e.model, label: `${e.brand} ${e.model}` }))
}

// Single-value typeahead. With free text (equipment models), a typed value
// that matches no option is kept as typed and shown as "Not in catalog";
// otherwise only options can be chosen. `options`: [{ value, label }].
// `classes`: CSS class names from dispatch.css (.vd-select-*).
function SearchableSelect({ value, onChange, options, placeholder, classes, allowFreeText = true }) {
  const [query, setQuery] = useState(value || '')
  const [open, setOpen]   = useState(false)
  // The blur after picking an option must not replace it with the typed text.
  const queryRef  = useRef(query)
  const pickedRef = useRef(false)

  useEffect(() => { if (!open) { setQuery(value || ''); queryRef.current = value || '' } }, [value, open])

  const filtered    = query ? options.filter(o => o.label.toLowerCase().includes(query.toLowerCase())) : options

  function commit(val) {
    pickedRef.current = true
    queryRef.current = val
    onChange(val)
    setQuery(val)
    setOpen(false)
  }

  function leave() {
    setOpen(false)
    if (pickedRef.current) { pickedRef.current = false; return }
    const typed = queryRef.current.trim()
    if (allowFreeText) {
      const match = options.find(o => o.value.toLowerCase() === typed.toLowerCase())
      const kept = match ? match.value : typed
      if (kept !== (value || '')) onChange(kept)
    }
    else setQuery(value || '')
  }

  return (
    <div className="vd-select">
      <input
        className={classes.input}
        value={query}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={e => { setQuery(e.target.value); queryRef.current = e.target.value; setOpen(true) }}
        onBlur={() => setTimeout(leave, 150)}
      />
      {open && filtered.length > 0 && (
        <div className={classes.dropdown}>
          {filtered.map(o => (
            <div key={o.value} className={classes.dropdownItem} onMouseDown={() => commit(o.value)}>{o.label}</div>
          ))}
        </div>
      )}
      {open && filtered.length === 0 && !allowFreeText && (
        <div className={classes.dropdown}><div className={classes.empty}>No matches</div></div>
      )}
      {allowFreeText && !open && notInCatalog(value, options) && <p className="vd-hint">Not in catalog</p>}
    </div>
  )
}

// Multi-select chip picker over a comma-separated string value; catalog
// options only. `options`: [{ value, label }].
function MultiSelectChips({ value, onChange, options, placeholder, classes }) {
  const selected = value ? value.split(',').map(s => s.trim()).filter(Boolean) : []
  const [query, setQuery] = useState('')
  const [open, setOpen]   = useState(false)

  const filtered  = options.filter(o => !selected.includes(o.value) && o.label.toLowerCase().includes(query.toLowerCase()))

  function addChip(name) {
    if (selected.includes(name)) return
    onChange([...selected, name].join(', '))
    setQuery('')
  }

  function removeChip(name) {
    onChange(selected.filter(s => s !== name).join(', '))
  }

  return (
    <div>
      {selected.length > 0 && (
        <div className={classes.chipsWrap}>
          {selected.map(name => (
            <span key={name} className={classes.chip}>
              {name}
              <span className={classes.chipRemove} onMouseDown={() => removeChip(name)}>×</span>
            </span>
          ))}
        </div>
      )}
      <div className="vd-select">
        <input
          className={classes.input}
          value={query}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onChange={e => { setQuery(e.target.value); setOpen(true) }}
          onBlur={() => setTimeout(() => { setOpen(false); setQuery('') }, 150)}
        />
        {open && (
          <div className={classes.dropdown}>
            {filtered.map(o => (
              <div key={o.value} className={classes.dropdownItem} onMouseDown={() => addChip(o.value)}>{o.label}</div>
            ))}
            {filtered.length === 0 && <div className={classes.empty}>No matches</div>}
          </div>
        )}
      </div>
    </div>
  )
}

// "Other" is never saved plain (shared/CATALOG.md): name (required) and
// price (blank = $0), shown while "Other" is among the accessories.
function OtherFields({ accessories, name, price, onName, onPrice }) {
  if (!hasOther(accessories)) return null
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
      <input className="vd-input" style={{ flex: 1 }} aria-label="Other name" placeholder="Other — name (required)"
        value={name ?? ''} onChange={e => onName(e.target.value)} />
      <input className="vd-input data" style={{ width: 96 }} type="number" min="0" step="0.01" aria-label="Other price"
        placeholder="$ (blank = 0)" value={price ?? ''} onChange={e => onPrice(e.target.value)} />
    </div>
  )
}

// ── Root ───────────────────────────────────────────────────

export default function CallIntake() {
  const [mode, setMode] = useState('pdf')
  const [openBatches, setOpenBatches] = useState([])
  const [resume, setResume] = useState(null)   // { ...batch } being resumed

  // Day 3: an unreleased batch (an interrupted review) is offered on every
  // visit to Call Intake: Resume where it stopped, or Discard it.
  useEffect(() => {
    api.get('/dispatch/batches/open').then(setOpenBatches).catch(() => setOpenBatches([]))
  }, [])

  function resumeBatch(batch) {
    setOpenBatches(list => list.filter(b => b.batchId !== batch.batchId))
    setResume(batch)
    setMode(batch.origin === 'manual' ? 'manual' : 'pdf')
  }

  async function discardBatch(batch) {
    const n = batch.confirmedCalls.length
    if (!window.confirm(`Discard this unfinished review? ${n} confirmed call${n !== 1 ? 's are' : ' is'} deleted; nothing is released.`)) return
    try {
      await api.delete(`/dispatch/batch/${batch.batchId}`)
      setOpenBatches(list => list.filter(b => b.batchId !== batch.batchId))
    } catch (err) {
      console.error('discard failed:', err)
    }
  }

  return (
    <div style={s.page}>
      {openBatches.map(batch => (
        <div key={batch.batchId} className="vd-unit" style={s.resumeBanner} role="status">
          <p className="vd-hint" style={s.flush}>
            Unfinished {batch.origin === 'manual' ? 'manual' : 'PDF'} review from {formatBatchTime(batch.createdAt)}: {batch.confirmedCalls.length} of {batch.totalCalls} confirmed{batch.resumable ? '' : ' — its PDF calls were lost in a server restart'}.
          </p>
          <div style={s.resumeActions}>
            {batch.resumable && <button type="button" className="vd-key dark" onClick={() => resumeBatch(batch)}>Resume</button>}
            <button type="button" className="vd-key" onClick={() => discardBatch(batch)}>Discard</button>
          </div>
        </div>
      ))}
      <div style={s.modeBar}>
        <div className="vd-rocker" role="group" aria-label="Intake mode">
          <button type="button" className={mode === 'pdf' ? 'on' : ''} aria-pressed={mode === 'pdf'} onClick={() => setMode('pdf')}>
            PDF Upload
          </button>
          <button type="button" className={mode === 'manual' ? 'on' : ''} aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>
            Manual Entry
          </button>
        </div>
      </div>
      {mode === 'pdf'
        ? <PdfFlow onManualEntry={() => setMode('manual')} resume={resume?.origin === 'pdf' ? resume : null} />
        : <ManualFlow resume={resume?.origin === 'manual' ? resume : null} />}
    </div>
  )
}

// ── PDF flow (existing logic, unchanged) ───────────────────

function PdfFlow({ onManualEntry, resume }) {
  const [stage, setStage]             = useState(STAGE.UPLOAD)
  const [uploading, setUploading]     = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [batch, setBatch]             = useState(null)
  const [callIndex, setCallIndex]     = useState(1)
  const [call, setCall]               = useState(null)
  const [loadingCall, setLoadingCall] = useState(false)
  const [confirming, setConfirming]   = useState(false)
  const [confirmError, setConfirmError] = useState('')
  const [skipping, setSkipping]       = useState(false)
  const [releasing, setReleasing]     = useState(false)
  const [releaseResult, setReleaseResult] = useState(null)
  const [matchedAddress, setMatchedAddress] = useState(null)
  const [pendingVisitBody, setPendingVisitBody] = useState(null)
  const [fields, setFields]           = useState({})
  const [editedSystems, setEditedSystems] = useState([])
  const [pdfUrl, setPdfUrl]           = useState(null)
  const [unreadable, setUnreadable]   = useState(false)
  const fileInputRef = useRef(null)
  const dropRef      = useRef(null)
  const searchTimer  = useRef(null)
  const catalog = useCatalogLists()
  const thermostatOptions = itemOptions(catalog.thermostats)
  const accessoryOptions  = itemOptions(catalog.accessories)
  const indoorOptions     = equipmentOptions(catalog.indoorEquipment)
  const outdoorOptions    = equipmentOptions(catalog.outdoorEquipment)

  useEffect(() => {
    return () => { if (pdfUrl?.startsWith('blob:')) URL.revokeObjectURL(pdfUrl) }
  }, [pdfUrl])

  // Resume an interrupted PDF review at its first unhandled call (Day 3).
  useEffect(() => {
    if (!resume) return
    setBatch({ batchId: resume.batchId, totalCalls: resume.totalCalls })
    // The original PDF, kept by the server while the batch is unreleased.
    setPdfUrl(resume.pdfAvailable ? `/api/dispatch/batch/${resume.batchId}/pdf?app=dispatch` : null)
    if (resume.nextIndex > resume.totalCalls) {
      setStage(STAGE.DONE)
    } else {
      setStage(STAGE.REVIEW)
      setCallIndex(resume.nextIndex)
      loadCall(resume.batchId, resume.nextIndex)
    }
  }, [resume])

  const handleFile = useCallback(async (file) => {
    if (!file || file.type !== 'application/pdf') {
      setUploadError('Please select a PDF file.')
      return
    }
    setUploading(true)
    setUploadError('')
    setUnreadable(false)
    const objectUrl = URL.createObjectURL(file)
    setPdfUrl(objectUrl)
    const form = new FormData()
    form.append('pdf', file)
    form.append('filename', file.name)
    try {
      const data = await api.upload('/dispatch/parse-pdf', form)
      setBatch({ batchId: data.batchId, totalCalls: data.totalCalls })
      setStage(STAGE.REVIEW)
      loadCall(data.batchId, 1)
    } catch (err) {
      setUploadError(err.status === 422
        ? "Couldn't read this PDF. Enter the calls by hand instead."
        : 'Extraction failed. Check your connection and try again.')
      setUnreadable(err.status === 422)
      console.error('parse-pdf failed:', err)
    } finally {
      setUploading(false)
    }
  }, [])

  const onDrop     = useCallback((e) => { e.preventDefault(); handleFile(e.dataTransfer.files[0]) }, [handleFile])
  const onDragOver = (e) => e.preventDefault()

  // Eagerly check existing addresses during PDF review so duplicates show inline.
  useEffect(() => {
    clearTimeout(searchTimer.current)
    if (stage !== STAGE.REVIEW || loadingCall) return
    const query = (fields.address ?? '').trim()
    if (query.length < 3) {
      setMatchedAddress(null)
      setPendingVisitBody(null)
      return
    }
    let active = true
    searchTimer.current = setTimeout(async () => {
      try {
        const results = await api.get(`/addresses/search?q=${encodeURIComponent(query)}`)
        if (!active) return
        const exact = (results ?? []).find(r => r.street?.toUpperCase() === query.toUpperCase())
        const match = exact ?? (results?.length === 1 ? results[0] : null)
        setMatchedAddress(match ?? null)
      } catch {
        if (active) setMatchedAddress(null)
      }
    }, 250)
    return () => { active = false; clearTimeout(searchTimer.current) }
  }, [stage, loadingCall, fields.address])

  async function loadCall(batchId, index) {
    setLoadingCall(true)
    setCall(null)
    setConfirmError('')
    setMatchedAddress(null)
    setPendingVisitBody(null)
    try {
      const data = await api.get(`/dispatch/batch/${batchId}/call/${index}`)
      setCall(data.call)
      setFields(flattenCall(data.call))
      setEditedSystems(reviewSystems(data.call?.systems))
    } catch (err) {
      console.error('load call failed:', err)
    } finally {
      setLoadingCall(false)
    }
  }

  function updateEditedSystem(i, key, val) {
    setEditedSystems(systems => {
      const next = [...systems]
      next[i] = { ...next[i], [key]: val }
      return next
    })
  }

  function addEditedSystem() {
    setEditedSystems(systems => [...systems, emptySystem()])
  }

  function removeEditedSystem(i) {
    setEditedSystems(systems => systems.filter((_, idx) => idx !== i))
  }

  function flattenCall(extracted) {
    if (!extracted) return {}
    return {
      scheduledTime:            extracted.scheduledTime            ?? '',
      address:                  extracted.address                  ?? '',
      city:                     extracted.city                     ?? '',
      state:                    extracted.state                    ?? '',
      zip:                      extracted.zip                      ?? '',
      subdivision:              extracted.subdivision              ?? '',
      orderNumber:              extracted.orderNumber              ?? '',
      builder:                  extracted.builder                  ?? '',
      builderContactName:       extracted.builderContactName       ?? '',
      builderContactPhone:      extracted.builderContactPhone      ?? '',
      workType:                 extracted.workType                 ?? '',
      preSpecifiedThermostat:   extracted.preSpecifiedThermostat   ?? '',
      preSpecifiedThermostatQty: 1,
      preIdentifiedAccessories: (extracted.preIdentifiedAccessories ?? []).join(', '),
      companyNotes:             extracted.companyNotes             ?? '',
    }
  }

  function buildConfirmBody() {
    const { otherName, otherPrice, ...reviewed } = fields
    return {
      ...reviewed,
      preIdentifiedAccessories: intakeAccessories(fields.preIdentifiedAccessories, { name: otherName, price: otherPrice }),
      preSpecifiedThermostatQty: parseInt(fields.preSpecifiedThermostatQty, 10) || 1,
      systems: editedSystems,
    }
  }

  async function resolveMatchedAddress(action) {
    if (!matchedAddress) return
    const missingName = otherNameError(fields.preIdentifiedAccessories, fields.otherName)
    if (missingName) { setConfirmError(confirmErrorText({ message: missingName })); return }
    setConfirming(true)
    setConfirmError('')
    try {
      const body = pendingVisitBody ?? buildConfirmBody()
      await api.post(`/addresses/${matchedAddress.id}/resolve-comparison`, {
        action,
        incomingData: body,
        pendingVisitData: { ...body, batchId: body.batchId ?? batch?.batchId },
      })
      setMatchedAddress(null)
      setPendingVisitBody(null)
      advanceCall()
    } catch (err) {
      console.error('resolve-comparison failed:', err)
      setConfirmError(confirmErrorText(err))
    } finally {
      setConfirming(false)
    }
  }

  async function handleConfirm() {
    if (matchedAddress) {
      await resolveMatchedAddress('merge_keep_existing')
      return
    }
    const missingName = otherNameError(fields.preIdentifiedAccessories, fields.otherName)
    if (missingName) { setConfirmError(confirmErrorText({ message: missingName })); return }
    setConfirming(true)
    setConfirmError('')
    try {
      const body = buildConfirmBody()
      const result = await api.post(`/dispatch/batch/${batch.batchId}/call/${callIndex}/confirm`, body)
      if (result.comparisonRequired) {
        setMatchedAddress(result.existingAddress)
        setPendingVisitBody(body)
        return
      }
      setMatchedAddress(null)
      setPendingVisitBody(null)
      advanceCall()
    } catch (err) {
      console.error('confirm failed:', err)
      setConfirmError(confirmErrorText(err))
    } finally {
      setConfirming(false)
    }
  }

  async function handleSkip() {
    setSkipping(true)
    setMatchedAddress(null)
    setPendingVisitBody(null)
    try {
      await api.post(`/dispatch/batch/${batch.batchId}/call/${callIndex}/skip`)
      advanceCall()
    } catch (err) {
      console.error('skip failed:', err)
    } finally {
      setSkipping(false)
    }
  }

  function advanceCall() {
    const next = callIndex + 1
    if (next > batch.totalCalls) {
      setStage(STAGE.DONE)
    } else {
      setCallIndex(next)
      loadCall(batch.batchId, next)
    }
  }

  async function handleRelease() {
    setReleasing(true)
    try {
      const result = await api.post(`/dispatch/batch/${batch.batchId}/release-to-lobby`)
      if (result.mismatch) {
        setReleaseResult({ mismatch: true, expected: result.expected, actual: result.actual })
      } else {
        setReleaseResult({ success: true, count: result.releasedCount })
      }
    } catch (err) {
      console.error('release failed:', err)
    } finally {
      setReleasing(false)
    }
  }

  function handleFieldChange(k, v) {
    setFields(f => ({ ...f, [k]: v }))
    if (k === 'address') {
      setPendingVisitBody(null)
    }
  }

  return (
    <>
      {stage === STAGE.UPLOAD && (
        <PdfUploadStage
          uploading={uploading} error={uploadError} unreadable={unreadable} onManualEntry={onManualEntry}
          dropRef={dropRef} fileInputRef={fileInputRef}
          onDrop={onDrop} onDragOver={onDragOver} onFile={handleFile}
        />
      )}
      {stage === STAGE.REVIEW && (
        <PdfReviewStage
          batch={batch} callIndex={callIndex} call={call} loading={loadingCall}
          fields={fields} onFieldChange={handleFieldChange}
          editedSystems={editedSystems} onSystemChange={updateEditedSystem} onAddSystem={addEditedSystem} onRemoveSystem={removeEditedSystem} flags={call?.flags ?? {}} ocr={call?.ocr ?? {}}
          thermostatOptions={thermostatOptions} accessoryOptions={accessoryOptions}
          indoorOptions={indoorOptions} outdoorOptions={outdoorOptions}
          matchedAddress={matchedAddress}
          onConfirm={handleConfirm} onCreateNew={() => resolveMatchedAddress('create_new')} onSkip={handleSkip}
          confirming={confirming} skipping={skipping} pdfUrl={pdfUrl} confirmError={confirmError}
        />
      )}
      {stage === STAGE.DONE && (
        <PdfDoneStage batch={batch} onRelease={handleRelease} releasing={releasing} result={releaseResult} />
      )}
    </>
  )
}

function PdfUploadStage({ uploading, error, unreadable, onManualEntry, dropRef, fileInputRef, onDrop, onDragOver, onFile }) {
  return (
    <div style={s.center}>
      <div className="vd-unit" style={s.uploadCard}>
        <div className="vd-unit-head"><span className="vd-unit-id">PDF</span><span className="vd-unit-name">PDF Intake</span></div>
        <div className="vd-knurl" />
        <div className="vd-unit-body" style={s.stack}>
          <p className="vd-hint" style={s.flush}>Upload today's route sheet to extract service calls.</p>
          <div
            ref={dropRef} className="vd-placeholder" role="button" tabIndex={0}
            onDrop={onDrop} onDragOver={onDragOver}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click() } }}
          >
            {uploading ? (
              <div style={s.uploadProgress}>
                <div style={s.spinner} />
                <p className="vd-stencil" style={s.flush}>Reading the route sheet…</p>
                <p className="vd-hint" style={s.flush}>About 5–10 seconds per page.</p>
              </div>
            ) : (
              <>
                <p className="vd-stencil" style={{ ...s.flush, color: 'var(--vd-ink)' }}>Drop PDF here or click to browse</p>
                <p className="vd-hint" style={s.flush}>PDF files only</p>
              </>
            )}
          </div>
          {error && <p className="vd-error">{error}</p>}
          {unreadable && <button type="button" className="vd-key" style={{ alignSelf: 'flex-start' }} onClick={onManualEntry}>Manual Entry</button>}
          <input ref={fileInputRef} type="file" accept="application/pdf" style={{ display: 'none' }} onChange={e => onFile(e.target.files[0])} />
        </div>
      </div>
    </div>
  )
}

function PdfReviewStage({ batch, callIndex, call, loading, fields, flags, ocr, onFieldChange, editedSystems, onSystemChange, onAddSystem, onRemoveSystem, thermostatOptions, accessoryOptions, indoorOptions, outdoorOptions, matchedAddress, onConfirm, onCreateNew, onSkip, confirming, skipping, pdfUrl, confirmError }) {
  const pct = Math.round(((callIndex - 1) / batch.totalCalls) * 100)
  return (
    <div style={s.reviewLayout}>
      <div className="vd-unit" style={s.pdfPane}>
        <div className="vd-unit-head"><span className="vd-unit-id">PDF</span><span className="vd-unit-name">Original PDF</span></div>
        {pdfUrl ? <iframe src={pdfUrl} style={s.pdfFrame} title="Route sheet PDF" /> : <div className="vd-hint" style={s.pdfPlaceholder}>PDF preview unavailable</div>}
      </div>
      <div className="vd-unit" style={s.formPane}>
        <div className="vd-unit-head">
          <span className="vd-unit-id">REV</span><span className="vd-unit-name">Review extraction</span>
          <span className="vd-unit-note vd-data">Call {callIndex} / {batch.totalCalls}</span>
        </div>
        <div className="vd-knurl" />
        <div style={s.formBody}>
        <div style={s.progressWrap}>
          <div className="vd-progress"><i style={{ width: `${pct}%` }} /></div>
          <p className="vd-hint" style={s.flush}>Reviewing call {callIndex} of {batch.totalCalls}</p>
        </div>
        {loading ? (
          <div className="vd-hint" style={s.loadingCall}>Loading call…</div>
        ) : (
          <>
            <div style={s.fieldsGrid}>
              {Object.entries(PDF_FIELD_LABELS).filter(([key]) => key !== 'preSpecifiedThermostat').map(([key, label]) => (
                <div key={key} style={s.fieldRow}>
                  <label className="vd-label">{label}</label>
                  {key === 'address' && matchedAddress && (
                    <p style={s.existingAddrNotice} role="status">
                      EXISTING ADDRESS FOUND: {matchedAddress.street}{matchedAddress.subdivision ? ` (${matchedAddress.subdivision})` : ''}
                    </p>
                  )}
                  {key === 'companyNotes' ? (
                    <textarea className={`vd-input${flags[key] ? ' flag' : ''}`} value={fields[key] ?? ''} onChange={e => onFieldChange(key, e.target.value)} rows={6} />
                  ) : (
                    <input className={`vd-input${flags[key] ? ' flag' : ''}`} value={fields[key] ?? ''} onChange={e => onFieldChange(key, e.target.value)} />
                  )}
                  <FlagNote flag={flags[key]} />
                </div>
              ))}
              {/* Systems last, just before Thermostat and Accessories (FT-01). Always
                  shown: with none read, one empty system (D9-01). */}
              <FlagNote flag={flags.systems} />
              <div style={s.systemsBox}>
                {editedSystems.map((sys, i) => (
                  <div key={i} style={s.sysRow}>
                    {editedSystems.length > 1 && (
                      <h4 className="vd-sub">
                        System {i + 1}
                        {/* Only systems added in review; read ones keep their flags. */}
                        {i >= Math.max(1, call?.systems?.length ?? 0) && (
                          <button type="button" className="vd-key sm off" onClick={() => onRemoveSystem(i)}>Remove</button>
                        )}
                      </h4>
                    )}
                    <FlagNote flag={flags[`systems.${i}`]} />
                    <SearchableSelect
                      value={sys.indoorModel ?? ''} onChange={v => onSystemChange(i, 'indoorModel', v)}
                      options={indoorOptions} placeholder="Indoor model" classes={flagged(s.selectClasses, flags[`systems.${i}.indoorModel`])}
                    />
                    <FlagNote flag={flags[`systems.${i}.indoorModel`]} raw={ocr[`systems.${i}.indoorModel`]} />
                    <SearchableSelect
                      value={sys.outdoorModel ?? ''} onChange={v => onSystemChange(i, 'outdoorModel', v)}
                      options={outdoorOptions} placeholder="Outdoor model" classes={flagged(s.selectClasses, flags[`systems.${i}.outdoorModel`])}
                    />
                    <FlagNote flag={flags[`systems.${i}.outdoorModel`]} raw={ocr[`systems.${i}.outdoorModel`]} />
                    <input className={`vd-input${flags[`systems.${i}.coilModel`] ? ' flag' : ''}`} value={sys.coilModel ?? ''} onChange={e => onSystemChange(i, 'coilModel', e.target.value)} placeholder="Coil model" />
                    <FlagNote flag={flags[`systems.${i}.coilModel`]} />
                  </div>
                ))}
                <button type="button" className="vd-key sm" style={s.addSystem} onClick={onAddSystem}>+ Add system</button>
              </div>
              <div style={s.fieldRow}>
                <label className="vd-label">{PDF_FIELD_LABELS.preSpecifiedThermostat}</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <div style={{ flex: 1 }}>
                    <SearchableSelect
                      value={fields.preSpecifiedThermostat ?? ''} onChange={v => onFieldChange('preSpecifiedThermostat', v)}
                      options={thermostatOptions} placeholder="Model or N/A" classes={s.selectClasses} allowFreeText={false}
                    />
                  </div>
                  <input className="vd-input data" style={{ width: 64 }} type="number" min="1" aria-label="Thermostat quantity" value={fields.preSpecifiedThermostatQty ?? 1} onChange={e => onFieldChange('preSpecifiedThermostatQty', e.target.value)} />
                </div>
              </div>
              <div style={s.fieldRow}>
                <label className="vd-label">Accessories</label>
                <MultiSelectChips
                  value={fields.preIdentifiedAccessories ?? ''} onChange={v => onFieldChange('preIdentifiedAccessories', v)}
                  options={accessoryOptions} placeholder="Search accessories…" classes={s.selectClasses}
                />
                <OtherFields accessories={fields.preIdentifiedAccessories} name={fields.otherName} price={fields.otherPrice}
                  onName={v => onFieldChange('otherName', v)} onPrice={v => onFieldChange('otherPrice', v)} />
                <FlagNote flag={flags.preIdentifiedAccessories} />
              </div>
            </div>
            {confirmError && <p className="vd-error" role="alert">{confirmError}</p>}
            <div style={s.reviewActions}>
              {matchedAddress && (
                <button type="button" className="vd-key" style={s.createNewBtn} onClick={onCreateNew} disabled={confirming || skipping}>
                  Create New
                </button>
              )}
              <button type="button" className="vd-key off" onClick={onSkip} disabled={skipping || confirming}>{skipping ? 'Skipping…' : 'Skip'}</button>
              <button type="button" className="vd-key dark" onClick={onConfirm} disabled={confirming || skipping}>
                {confirming ? (matchedAddress ? 'Adding…' : 'Confirming…') : (matchedAddress ? 'Add Visit' : 'Confirm')}
              </button>
            </div>
          </>
        )}
        </div>
      </div>
    </div>
  )
}

// Route sheet OCR: fields Dispatch must check before Confirm.
function FlagNote({ flag, raw }) {
  if (flag) return <p className="vd-flag-note">Check: {flag}</p>
  return raw ? <p className="vd-hint" style={{ margin: '4px 0 0' }}>Catalog match · OCR read "{raw}"</p> : null
}

function flagged(classes, flag) {
  return flag ? { ...classes, input: `${classes.input} flag` } : classes
}

function PdfDoneStage({ batch, onRelease, releasing, result }) {
  const card = (mark, title, sub, action) => (
    <div style={s.center}>
      <div className="vd-unit" style={s.doneCard}>
        <div className="vd-unit-head"><span className="vd-unit-id">PDF</span><span className="vd-unit-name">{title}</span></div>
        <div className="vd-unit-body" style={s.doneBody}>
          {mark && <div className="vd-readout inline"><span className="num">{mark}</span></div>}
          <p className="vd-hint" style={s.flush}>{sub}</p>
          {action}
        </div>
      </div>
    </div>
  )
  if (result?.success) {
    return card('✓', `${result.count} visit${result.count !== 1 ? 's' : ''} released to Lobby`, 'Technicians can now claim their calls.')
  }
  if (result?.mismatch) {
    return card('⚠', 'Count mismatch — not released', `Expected ${result.expected} visits, found ${result.actual}. Contact support.`)
  }
  return card(null, 'All calls reviewed', 'Ready to release confirmed calls to the Lobby.',
    <button type="button" className="vd-key dark" onClick={onRelease} disabled={releasing}>
      {releasing ? 'Releasing…' : 'Release to Lobby'}
    </button>)
}

// ── Manual flow ────────────────────────────────────────────

function formatHistoryDate(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' })
  } catch {
    return '—'
  }
}

function historyEntryLabel(entry) {
  if (typeof entry === 'string') return entry
  return entry?.label || entry?.name || entry?.key || ''
}

function isMutedHistoryEntry(visit) {
  const status = String(visit?.status || '').toLowerCase()
  if (status === 'cancelled' || status === 'cancel') return true
  const labels = (visit?.services || []).map(historyEntryLabel).map(l => l.toLowerCase())
  if (labels.length > 0 && labels.every(l => l.includes('drive run') || l === 'cancel' || l === 'cancelled')) return true
  return false
}

function HistoryAccordion({ visits }) {
  const [openId, setOpenId]   = useState(null)
  const [showAll, setShowAll] = useState(false)

  useEffect(() => {
    setOpenId(null)
    setShowAll(false)
  }, [visits])

  if (!visits || visits.length === 0) return null

  const visible = showAll ? visits : visits.slice(0, 2)
  const hiddenCount = visits.length - 2
  const openVisit = openId ? visits.find(v => v.id === openId) : null

  return (
    <div style={m.histWrap} aria-label="Address history">
      <div style={m.histRow}>
        {visible.map(v => {
          const muted = isMutedHistoryEntry(v)
          const active = openId === v.id
          return (
            <button
              key={v.id}
              type="button"
              className={`vd-key sm${active ? ' dark' : ''}`}
              style={{ ...m.histChip, ...(muted && !active ? m.histChipMuted : null) }}
              aria-expanded={active}
              onClick={() => setOpenId(prev => (prev === v.id ? null : v.id))}
            >
              {formatHistoryDate(v.completedAt || v.createdAt)}
            </button>
          )
        })}
        {hiddenCount > 0 && (
          <button
            type="button"
            className="vd-key sm"
            style={m.histToggle}
            onClick={() => setShowAll(prev => !prev)}
          >
            {showAll ? 'Show less' : `+${hiddenCount} more`}
          </button>
        )}
      </div>
      {openVisit && (
        <div style={m.histDetail}>
          <div style={m.histSubChips}>
            {(openVisit.services || []).map((svc, idx) => {
              const label = historyEntryLabel(svc)
              return label ? <span key={`s-${idx}`} className="vd-chip" style={m.histSubChip}>{label}</span> : null
            })}
            {(openVisit.items || []).map((item, idx) => {
              const label = historyEntryLabel(item)
              return label ? <span key={`i-${idx}`} className="vd-chip" style={m.histSubChip}>{label}</span> : null
            })}
            {(openVisit.services || []).length === 0 && (openVisit.items || []).length === 0 && !openVisit.notes && (
              <span className="vd-hint" style={s.flush}>No recorded items.</span>
            )}
          </div>
          {openVisit.notes && (
            <p className="vd-hint" style={m.histNotes}>{openVisit.notes}</p>
          )}
        </div>
      )}
    </div>
  )
}

function ManualFlow({ resume }) {
  const [session, setSession]           = useState(emptySession)
  const [draft, setDraft]               = useState(loadStoredDraft)
  const [suggestions, setSuggestions]   = useState([])
  const [showSuggest, setShowSuggest]   = useState(false)
  const [detailsOpen, setDetailsOpen]   = useState(false)
  const [matchedAddress, setMatchedAddress] = useState(null)
  const [pendingMatch, setPendingMatch]     = useState(null)
  const [addressHistory, setAddressHistory] = useState([])
  const [saving, setSaving]             = useState(false)
  const [confirmError, setConfirmError] = useState('')
  const [releasing, setReleasing]       = useState(false)
  const [releaseResult, setReleaseResult] = useState(null)
  const searchTimer = useRef(null)
  const addressRef  = useRef(null)
  const catalog = useCatalogLists()
  const thermostatOptions = itemOptions(catalog.thermostats)
  const accessoryOptions  = itemOptions(catalog.accessories)
  const indoorOptions     = equipmentOptions(catalog.indoorEquipment)
  const outdoorOptions    = equipmentOptions(catalog.outdoorEquipment)

  useEffect(() => {
    saveToStorage(draft)
  }, [draft])

  // Resume an unreleased manual batch with its confirmed calls (Day 3).
  useEffect(() => {
    if (resume) setSession({ batchId: resume.batchId, confirmedCalls: resume.confirmedCalls })
  }, [resume])

  // Load read-only visit history for the matched address (newest-first, prices ignored).
  // Auto-fill systems and companyNotes ONLY when the form fields are still empty.
  useEffect(() => {
    const addressId = matchedAddress?.id
    if (!addressId) {
      setAddressHistory([])
      return
    }
    let active = true
    api.get(`/dispatch/addresses/${addressId}/hub`)
      .then(data => {
        if (!active) return
        const visits = Array.isArray(data?.visits) ? data.visits : []
        setAddressHistory(visits)

        const hubSystems = Array.isArray(data?.systems) ? data.systems : []
        const latestCompanyNotes = visits.find(v => !isMutedHistoryEntry(v) && typeof v.companyNotes === 'string' && v.companyNotes.trim())?.companyNotes?.trim() || ''

        if (hubSystems.length > 0 || latestCompanyNotes) {
          setDraft(d => {
            let next = d
            const systemsEmpty = (d.systems ?? []).every(sys => !sys.indoorModel?.trim() && !sys.outdoorModel?.trim() && !sys.coilModel?.trim())
            if (hubSystems.length > 0 && systemsEmpty) {
              const prefilled = [...hubSystems]
                .sort((a, b) => (Number(a.systemNumber) || 0) - (Number(b.systemNumber) || 0))
                .map(s => ({
                  indoorModel: s.indoorModel ?? '',
                  outdoorModel: s.outdoorModel ?? '',
                  coilModel: s.coilModel ?? '',
                }))
              next = { ...next, systems: prefilled }
            }
            if (latestCompanyNotes && !String(d.companyNotes ?? '').trim()) {
              next = { ...next, companyNotes: latestCompanyNotes }
            }
            return next
          })
        }
      })
      .catch(() => {
        if (active) setAddressHistory([])
      })
    return () => { active = false }
  }, [matchedAddress?.id])

  function setDraftField(key, val) {
    setDraft(d => ({ ...d, [key]: val }))
  }

  function updateSystem(i, key, val) {
    setDraft(d => {
      const systems = [...d.systems]
      systems[i] = { ...systems[i], [key]: val }
      return { ...d, systems }
    })
  }

  function addSystem() {
    setDraft(d => ({ ...d, systems: [...d.systems, { indoorModel: '', outdoorModel: '', coilModel: '' }] }))
  }

  function removeSystem(i) {
    setDraft(d => ({ ...d, systems: d.systems.filter((_, idx) => idx !== i) }))
  }

  function clearMatchedAddress() {
    setMatchedAddress(null)
    setPendingMatch(null)
    setAddressHistory([])
  }

  function handleAddressInput(val) {
    setDraftField('address', val)
    const trimmed = val.trim()
    if (matchedAddress && matchedAddress.street?.trim().toUpperCase() !== trimmed.toUpperCase()) {
      clearMatchedAddress()
    }
    clearTimeout(searchTimer.current)
    if (trimmed.length < 3) {
      setSuggestions([])
      setShowSuggest(false)
      clearMatchedAddress()
      return
    }
    searchTimer.current = setTimeout(async () => {
      try {
        const results = await api.get(`/addresses/search?q=${encodeURIComponent(trimmed)}`)
        const list = Array.isArray(results) ? results : []
        setSuggestions(list)
        setShowSuggest(list.length > 0)
        const exact = list.find(r => r.street?.trim().toUpperCase() === trimmed.toUpperCase())
        if (exact) {
          setMatchedAddress(exact)
          setPendingMatch(null)
        } else {
          clearMatchedAddress()
        }
      } catch {
        setSuggestions([])
        clearMatchedAddress()
      }
    }, 300)
  }

  // A pending address search must not reopen the list after the draft moves on.
  function closeSuggestions() {
    clearTimeout(searchTimer.current)
    setSuggestions([])
    setShowSuggest(false)
  }

  function resetDraft() {
    closeSuggestions()
    clearMatchedAddress()
    setDraft(emptyDraft())
    setConfirmError('')
  }

  function selectSuggestion(sug) {
    clearTimeout(searchTimer.current)
    setDraft(d => ({
      ...d,
      address:     sug.street,
      subdivision: sug.subdivision || d.subdivision,
      builder:     sug.builder     || d.builder,
    }))
    setMatchedAddress(sug)
    setPendingMatch(null)
    setSuggestions([])
    setShowSuggest(false)
  }

  async function handleConfirm() {
    if (matchedAddress) {
      await handleResolve('merge_keep_existing')
      return
    }
    if (!draft.address.trim()) { addressRef.current?.focus(); return }
    const missingName = otherNameError(draft.accessories, draft.otherName)
    if (missingName) { setConfirmError(confirmErrorText({ message: missingName })); return }
    closeSuggestions()
    setSaving(true)
    setConfirmError('')
    try {
      const body = buildBody(draft, session.batchId)
      const result = await api.post('/dispatch/visits/create-manual', body)

      if (result.comparisonRequired) {
        if (!session.batchId) setSession(sess => ({ ...sess, batchId: result.batchId }))
        setMatchedAddress(result.existingAddress)
        setPendingMatch({ batchId: result.batchId, body })
        return
      }

      const call = { visitId: result.visitId, street: draft.address.trim(), subdivision: draft.subdivision.trim() }
      setSession(sess => ({ batchId: result.batchId, confirmedCalls: [...sess.confirmedCalls, call] }))
      resetDraft()
    } catch (err) {
      console.error('create-manual failed:', err)
      setConfirmError(confirmErrorText(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleResolve(action) {
    if (!matchedAddress) return
    const missingName = otherNameError(draft.accessories, draft.otherName)
    if (missingName) { setConfirmError(confirmErrorText({ message: missingName })); return }
    const body = pendingMatch?.body ?? buildBody(draft, session.batchId)
    const batchId = pendingMatch?.batchId ?? session.batchId
    setSaving(true)
    setConfirmError('')
    try {
      const result = await api.post(`/addresses/${matchedAddress.id}/resolve-comparison`, {
        action,
        incomingData: { address: body.address, city: body.city, state: body.state, zip: body.zip, subdivision: body.subdivision, builder: body.builder },
        pendingVisitData: body,
      })
      const call = { visitId: result.visitId, street: body.address, subdivision: body.subdivision || '' }
      setSession(sess => ({ batchId: result.batchId ?? batchId ?? sess.batchId, confirmedCalls: [...sess.confirmedCalls, call] }))
      resetDraft()
    } catch (err) {
      console.error('resolve-comparison failed:', err)
      setConfirmError(confirmErrorText(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteCall(visitId) {
    if (!session.batchId) return
    // Final: the unreleased call is deleted, not cancelled (2026-11-29).
    const call = session.confirmedCalls.find(c => c.visitId === visitId)
    if (!window.confirm(`Delete ${call?.street || 'this call'}? It is removed for good and never reaches the Lobby.`)) return
    try {
      await api.delete(`/dispatch/batch/${session.batchId}/visits/${visitId}`)
    } catch (err) {
      console.error('delete call failed:', err)
    }
    setSession(sess => ({ ...sess, confirmedCalls: sess.confirmedCalls.filter(c => c.visitId !== visitId) }))
  }

  async function handleDeleteBatch() {
    if (!window.confirm('Delete the entire batch? All confirmed calls will be cancelled.')) return
    if (session.batchId) {
      try { await api.delete(`/dispatch/batch/${session.batchId}`) } catch {}
    }
    setSession(emptySession())
    resetDraft()
    localStorage.removeItem(STORAGE_KEY)
  }

  function handleDiscard() {
    resetDraft()
  }

  async function handleRelease() {
    if (!session.batchId || session.confirmedCalls.length === 0) return
    setReleasing(true)
    try {
      const result = await api.post(`/dispatch/batch/${session.batchId}/release-to-lobby`)
      if (result.mismatch) {
        setReleaseResult({ mismatch: true, expected: result.expected, actual: result.actual })
      } else {
        setReleaseResult({ success: true, count: result.releasedCount })
        setSession(emptySession())
        resetDraft()
        localStorage.removeItem(STORAGE_KEY)
      }
    } catch (err) {
      console.error('release failed:', err)
    } finally {
      setReleasing(false)
    }
  }

  if (releaseResult?.success) {
    return (
      <div style={m.successMsg}>
        <p className="vd-stencil" style={{ color: 'var(--vd-ink)' }}>✓ {releaseResult.count} visit{releaseResult.count !== 1 ? 's' : ''} released to Lobby.</p>
        <button type="button" className="vd-key dark" onClick={() => setReleaseResult(null)}>Start new session</button>
      </div>
    )
  }
  if (releaseResult?.mismatch) {
    return (
      <div style={m.successMsg}>
        <p className="vd-stencil" style={{ color: 'var(--vd-ink)' }}>⚠ Count mismatch — not released. Expected {releaseResult.expected}, found {releaseResult.actual}.</p>
        <button type="button" className="vd-key" onClick={() => setReleaseResult(null)}>Back</button>
      </div>
    )
  }

  return (
    <div className="vd-cols" style={m.layout}>
      {/* Left: batch list */}
      <div className="vd-unit">
        <div className="vd-unit-head"><span className="vd-unit-id">BATCH</span><span className="vd-unit-name">Batch</span></div>
        <div className="vd-unit-body">
        <div className="vd-readout" style={{ marginBottom: 14 }}>
          <div className="num">{String(session.confirmedCalls.length).padStart(2, '0')}</div>
          <div className="cap">calls held</div>
        </div>

        {session.confirmedCalls.length === 0 && (
          <p className="vd-hint" style={m.emptyBatch}>No calls confirmed yet.</p>
        )}

        {session.confirmedCalls.map(c => (
          <div key={c.visitId} style={m.batchItem}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <span>{c.street}</span>
              <button type="button" className="vd-key sm off" onClick={() => handleDeleteCall(c.visitId)} title="Remove call" aria-label={`Remove ${c.street}`}>×</button>
            </div>
            {c.subdivision && <div className="vd-hint">{c.subdivision}</div>}
          </div>
        ))}

        <button type="button" className="vd-key sm wide" style={{ marginTop: 14 }} onClick={() => addressRef.current?.focus()}>
          + Add another call
        </button>

        {session.confirmedCalls.length > 0 && (
          <button type="button" className="vd-key dark wide" style={{ marginTop: 12 }} onClick={handleRelease} disabled={releasing}>
            {releasing ? 'Releasing…' : 'Release to lobby'}
          </button>
        )}

        {session.batchId && (
          <button type="button" className="vd-key sm off wide" style={{ marginTop: 12 }} onClick={handleDeleteBatch}>Delete entire batch</button>
        )}
        </div>
      </div>

      {/* Right: entry form */}
      <div className="vd-unit">
        <div className="vd-unit-head"><span className="vd-unit-id">MAN</span><span className="vd-unit-name">New call — manual entry</span></div>
        <div className="vd-unit-body">

        {/* Address */}
        <div className="vd-select" style={{ marginBottom: 14 }}>
          <label className="vd-label">Address *</label>
          {matchedAddress && (
            <p style={s.existingAddrNotice} role="status">
              EXISTING ADDRESS FOUND: {matchedAddress.street}{matchedAddress.subdivision ? ` (${matchedAddress.subdivision})` : ''}
            </p>
          )}
          <HistoryAccordion visits={addressHistory} />
          <input
            ref={addressRef}
            className="vd-input"
            value={draft.address}
            onChange={e => handleAddressInput(e.target.value)}
            onBlur={() => { clearTimeout(searchTimer.current); setTimeout(() => setShowSuggest(false), 150) }}
            onFocus={() => suggestions.length > 0 && setShowSuggest(true)}
            placeholder="Street address"
          />
          {showSuggest && suggestions.length > 0 && (
            <div className="vd-select-dropdown">
              {suggestions.map(sug => (
                <div key={sug.id} className="vd-select-item" onMouseDown={() => selectSuggestion(sug)}>
                  {sug.street}
                  {sug.city && ` — ${sug.city}`}
                  {sug.subdivision && <span className="vd-stencil"> ({sug.subdivision})</span>}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Subdivision + Builder (recommended) */}
        <div className="vd-cols-2" style={m.row2}>
          <div>
            <label className="vd-label rec">Subdivision (recommended)</label>
            <input className="vd-input rec" value={draft.subdivision} onChange={e => setDraftField('subdivision', e.target.value)} />
          </div>
          <div>
            <label className="vd-label rec">Builder (recommended)</label>
            <input className="vd-input rec" value={draft.builder} onChange={e => setDraftField('builder', e.target.value)} />
          </div>
        </div>

        {/* Systems */}
        {draft.systems.map((sys, i) => (
          <div key={i}>
            <h4 className="vd-sub">
              {draft.systems.length > 1 ? `System ${i + 1}` : 'System'}
              {draft.systems.length > 1 && i > 0 && (
                <button type="button" className="vd-key sm off" onClick={() => removeSystem(i)}>Remove</button>
              )}
            </h4>
            <div className="vd-cols-3" style={m.sysRow}>
              <SearchableSelect
                value={sys.indoorModel} onChange={v => updateSystem(i, 'indoorModel', v)}
                options={indoorOptions} placeholder="Indoor model" classes={m.selectClassesSm}
              />
              <SearchableSelect
                value={sys.outdoorModel} onChange={v => updateSystem(i, 'outdoorModel', v)}
                options={outdoorOptions} placeholder="Outdoor model" classes={m.selectClassesSm}
              />
              <input className="vd-input sm" placeholder="Coil model" value={sys.coilModel} onChange={e => updateSystem(i, 'coilModel', e.target.value)} />
            </div>
          </div>
        ))}
        <button type="button" className="vd-key sm" style={m.addSystem} onClick={addSystem}>+ Add system</button>

        {/* Thermostat + Accessories */}
        <div className="vd-cols-2" style={m.row2}>
          <div>
            <label className="vd-label">Thermostat</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <div style={{ flex: 1 }}>
                <SearchableSelect
                  value={draft.thermostat} onChange={v => setDraftField('thermostat', v)}
                  options={thermostatOptions} placeholder="Model or N/A" classes={m.selectClasses} allowFreeText={false}
                />
              </div>
              <input className="vd-input data" style={{ width: 64 }} type="number" min="1" aria-label="Thermostat quantity" value={draft.thermostatQty} onChange={e => setDraftField('thermostatQty', e.target.value)} />
            </div>
          </div>
          <div>
            <label className="vd-label">Accessories</label>
            <MultiSelectChips
              value={draft.accessories} onChange={v => setDraftField('accessories', v)}
              options={accessoryOptions} placeholder="Search accessories…" classes={m.selectClasses}
            />
            <OtherFields accessories={draft.accessories} name={draft.otherName} price={draft.otherPrice}
              onName={v => setDraftField('otherName', v)} onPrice={v => setDraftField('otherPrice', v)} />
          </div>
        </div>

        {/* Company notes */}
        <div style={{ marginBottom: 10 }}>
          <label className="vd-label">Company notes</label>
          <textarea className="vd-input" style={{ resize: 'none' }} rows={2} value={draft.companyNotes ?? ''} onChange={e => setDraftField('companyNotes', e.target.value)} />
        </div>

        {/* Notes */}
        <div style={{ marginBottom: 10 }}>
          <label className="vd-label">Notes</label>
          <textarea className="vd-input" style={{ resize: 'none' }} rows={2} value={draft.notes} onChange={e => setDraftField('notes', e.target.value)} />
        </div>

        {/* Collapsible details */}
        <button type="button" className="vd-key sm" style={m.expandLink} aria-expanded={detailsOpen} onClick={() => setDetailsOpen(v => !v)}>
          {detailsOpen ? '− Hide call details' : '+ Add call details (time, order #, contact, work type)'}
        </button>

        {detailsOpen && (
          <div style={{ marginBottom: 4 }}>
            <div className="vd-cols-2" style={m.row2}>
              <div>
                <label className="vd-label">Scheduled time</label>
                <input className="vd-input" type="time" value={draft.scheduledTime} onChange={e => setDraftField('scheduledTime', e.target.value)} />
              </div>
              <div>
                <label className="vd-label">Order #</label>
                <input className="vd-input" value={draft.orderNumber} onChange={e => setDraftField('orderNumber', e.target.value)} />
              </div>
            </div>
            <div className="vd-cols-2" style={m.row2}>
              <div>
                <label className="vd-label">Contact name</label>
                <input className="vd-input" value={draft.contactName} onChange={e => setDraftField('contactName', e.target.value)} />
              </div>
              <div>
                <label className="vd-label">Contact phone</label>
                <input className="vd-input" value={draft.contactPhone} onChange={e => setDraftField('contactPhone', e.target.value)} />
              </div>
            </div>
            <div style={{ marginBottom: 14 }}>
              <label className="vd-label">Work type</label>
              <input className="vd-input" value={draft.workType} onChange={e => setDraftField('workType', e.target.value)} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <input
                type="checkbox"
                id="isPriority"
                checked={draft.isPriority}
                onChange={e => setDraftField('isPriority', e.target.checked)}
                style={{ width: 'auto', margin: 0 }}
              />
              <label htmlFor="isPriority" className="vd-label" style={{ marginBottom: 0 }}>Prioritario</label>
            </div>
          </div>
        )}

        {confirmError && <p className="vd-error" role="alert">{confirmError}</p>}
        {/* Actions */}
        <div style={m.actions}>
          {matchedAddress && (
            <button type="button" className="vd-key" style={s.createNewBtn} onClick={() => handleResolve('create_new')} disabled={saving}>
              Create New
            </button>
          )}
          <button type="button" className="vd-key off" onClick={handleDiscard} disabled={saving}>Discard</button>
          <button
            type="button"
            className="vd-key dark"
            onClick={handleConfirm}
            disabled={saving || !draft.address.trim()}
          >
            {saving ? (matchedAddress ? 'Adding…' : 'Saving…') : (matchedAddress ? 'Add Visit' : 'Confirm')}
          </button>
        </div>
        </div>
      </div>
    </div>
  )
}

function buildBody(draft, batchId) {
  return {
    batchId: batchId || undefined,
    address:      draft.address.trim(),
    subdivision:  draft.subdivision.trim() || undefined,
    builder:      draft.builder.trim()     || undefined,
    systems:      draft.systems.map(sys => ({
      indoorModel:  sys.indoorModel.trim()  || undefined,
      outdoorModel: sys.outdoorModel.trim() || undefined,
      coilModel:    sys.coilModel.trim()    || undefined,
    })),
    thermostat:    draft.thermostat.trim()                   || undefined,
    thermostatQty: parseInt(draft.thermostatQty, 10)         || 1,
    accessories:   intakeAccessories(draft.accessories, { name: draft.otherName, price: draft.otherPrice }),
    notes:        draft.notes.trim()        || undefined,
    companyNotes: draft.companyNotes?.trim() || undefined,
    scheduledTime: draft.scheduledTime      || undefined,
    orderNumber:  draft.orderNumber.trim()  || undefined,
    contactName:  draft.contactName.trim()  || undefined,
    contactPhone: draft.contactPhone.trim() || undefined,
    workType:     draft.workType.trim()     || undefined,
    isPriority:   draft.isPriority,
  }
}

// ── Styles: layout only. Look comes from dispatch.css (vd-*) ─

function formatBatchTime(iso) {
  try {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  } catch {
    return iso
  }
}

const s = {
  resumeBanner: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', marginBottom: 12, flexWrap: 'wrap' },
  resumeActions: { display: 'flex', gap: 8 },
  page: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  modeBar: { display: 'flex', alignItems: 'center', gap: 16, padding: '16px 18px 0', flexShrink: 0 },
  center: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', overflowY: 'auto' },
  uploadCard: { width: '100%', maxWidth: '520px' },
  stack: { display: 'flex', flexDirection: 'column', gap: '14px' },
  flush: { margin: 0 },
  uploadProgress: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' },
  spinner: { width: '24px', height: '24px', border: '3px solid var(--vd-line)', borderTopColor: 'var(--vd-ink)', borderRadius: '50%', animation: 'spin 0.7s linear infinite' },
  reviewLayout: { flex: 1, display: 'flex', gap: '18px', padding: '16px 18px 18px', overflow: 'hidden', minHeight: 0 },
  pdfPane: { flex: '1 1 50%', display: 'flex', flexDirection: 'column', minWidth: 0 },
  pdfFrame: { flex: 1, border: 'none', background: 'var(--vd-plate)' },
  pdfPlaceholder: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  formPane: { flex: '1 1 50%', display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' },
  formBody: { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', padding: '14px 18px 18px' },
  progressWrap: { display: 'flex', flexDirection: 'column', gap: '6px', flexShrink: 0 },
  loadingCall: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  systemsBox: { display: 'flex', flexDirection: 'column', gap: '10px', flexShrink: 0 },
  sysRow: { display: 'flex', flexDirection: 'column', gap: '6px' },
  addSystem: { alignSelf: 'flex-start' },
  fieldsGrid: { display: 'flex', flexDirection: 'column', gap: '12px' },
  fieldRow: { display: 'flex', flexDirection: 'column' },
  reviewActions: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '12px', flexShrink: 0, paddingTop: '4px', paddingBottom: '4px' },
  createNewBtn:  { marginRight: 'auto' },
  existingAddrNotice: { margin: '0 0 6px', padding: '6px 10px', border: '1px solid var(--vd-ink)', background: 'var(--vd-well, rgba(0,0,0,0.05))', fontFamily: 'var(--vd-mono, monospace)', fontSize: '11px', fontWeight: 700, letterSpacing: '0.03em' },
  doneCard: { width: '100%', maxWidth: '440px' },
  doneBody: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '14px' },
}

// Typeahead and chips (dispatch.css .vd-select-*), shared by both flows.
s.selectClasses = {
  input:        'vd-input',
  dropdown:     'vd-select-dropdown',
  dropdownItem: 'vd-select-item',
  empty:        'vd-select-empty',
  chipsWrap:    'vd-chips',
  chip:         'vd-chip',
  chipRemove:   'vd-chip-remove',
}

const m = {
  layout:     { flex: 1, padding: '16px 18px 18px', overflowY: 'auto', alignContent: 'start' },
  successMsg: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 },
  emptyBatch: { margin: '0 0 12px' },
  batchItem:  { fontSize: '12px', padding: '8px 0', borderBottom: '1px solid var(--vd-line)' },
  sysRow:     { marginBottom: 8 },
  addSystem:  { marginBottom: 18 },
  row2:       { marginBottom: 18 },
  expandLink: { marginBottom: 18 },
  actions:    { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, paddingTop: 4 },
  histWrap:     { margin: '0 0 8px' },
  histRow:      { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  histChip:     { padding: '3px 8px', fontSize: '11px' },
  histChipMuted:{ opacity: 0.6 },
  histToggle:   { padding: '3px 8px', fontSize: '11px' },
  histDetail:   { marginTop: 6, padding: '8px 10px', border: '1px solid var(--vd-line)', background: 'var(--vd-well, rgba(0,0,0,0.03))' },
  histSubChips: { display: 'flex', flexWrap: 'wrap', gap: 4 },
  histSubChip:  { fontSize: '10px', padding: '2px 6px' },
  histNotes:    { margin: '6px 0 0', whiteSpace: 'pre-wrap' },
}

m.selectClasses = s.selectClasses
m.selectClassesSm = { ...s.selectClasses, input: 'vd-input sm' }
