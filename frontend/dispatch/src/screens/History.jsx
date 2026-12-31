/**
 * Dispatch History & Property Address Hub Screen
 *
 * Role: Renders the Dispatch History feed, VisitDetail audit view, and the
 * read-only Property / Address Hub (`AddressHub`) showing live house state
 * (metadata, latest operational equipment, live Weigh-In, latest SCALE/FAN
 * photos) alongside the property's chronological visit timeline. Also exposes
 * read-only `Company Form` prefilled Google Form links in both `VisitDetail`
 * and `AddressHub`.
 *
 * Guardrails: Read-only inspection view — edits to finalized visits must still
 * route through Corrections (`onCorrectReport`). Reuses Dispatch's `.vd-*`
 * styles and the shared `companyFormLinks` builder without introducing nested
 * routing, backend changes, or polling.
 */

import { useState, useEffect, useRef } from 'react'
import { api } from '@shared/api.js'
import { formatMoney } from '@shared/money.mjs'
import { companyFormLinks } from '../../../shared/company-form.mjs'

const CHECKLIST_ITEMS = [
  ['pdrain_ecoil', 'P-drain [eCoil]'],
  ['pdrain_disch', 'P-drain [Discharge]'],
  ['tstat_locked', 'Tstat Locked?'],
  ['media_filter', 'Media Filter'],
  ['electric_meter', 'Electric Meter'],
  ['breaker_cond', 'Breaker — Condenser'],
  ['breaker_ah', 'Breaker — Air Handler'],
  ['disconnect_box', 'Disconnect box'],
  ['whip_220v', 'Whip 220v'],
  ['furnace_switch', 'Furnace disconnect switch'],
  ['cable_110v', '110v cable'],
  ['gas_meter', 'Gas Meter'],
  ['gas_pipes', 'Gas Pipes/Tubing at Furnace'],
  ['gas_valve', 'Gas Valve'],
]

export default function History ({ onCorrectReport }) {
  const [visits, setVisits]       = useState([])
  const [loading, setLoading]     = useState(true)
  const [selected, setSelected]   = useState(null)   // full visit detail
  const [selectedAddressId, setSelectedAddressId] = useState(null) // Property / Address Hub
  const [editLog, setEditLog]     = useState([])
  const [companyFormEvents, setCompanyFormEvents] = useState([])
  const [filters, setFilters]     = useState({ dateFrom: '', dateTo: '', technician: '', builder: '' })
  const [propertyHistory, setPropertyHistory] = useState([])

  useEffect(() => { loadHistory() }, [])

  async function loadHistory () {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (filters.dateFrom)    params.set('dateFrom', filters.dateFrom)
      if (filters.dateTo)      params.set('dateTo', filters.dateTo)
      if (filters.technician)  params.set('technician', filters.technician)
      if (filters.builder)     params.set('builder', filters.builder)
      const data = await api.get(`/dispatch/history?${params}`)
      setVisits(data ?? [])
    } catch (err) {
      console.error('history load failed:', err)
    } finally {
      setLoading(false)
    }
  }

  function openAddressHub (addressId) {
    if (!addressId) return
    setSelected(null)
    setSelectedAddressId(addressId)
  }

  async function openVisit (visit) {
    setPropertyHistory([])
    setCompanyFormEvents([])
    setSelectedAddressId(null)
    try {
      const addrId = visit.addressId ?? visit.propertyId ?? null
      const [detail, log, report, propHist, cfData] = await Promise.all([
        api.get(`/visits/${visit.id}`),
        api.get(`/dispatch/visits/${visit.id}/edit-log`),
        api.get(`/visits/${visit.id}/download`),
        addrId ? api.get(`/dispatch/history/address/${addrId}`) : Promise.resolve([]),
        api.get(`/visits/${visit.id}/company-form-events`).catch(() => ({ events: [] })),
      ])
      const merged = { ...detail, weighInData: report?.weighInData ?? [], priceDiscrepancies: report?.priceDiscrepancies ?? [], weighInWarnings: report?.weighInWarnings ?? [], weighInDiscrepancies: report?.weighInDiscrepancies ?? [] }
      setSelected(merged)
      setEditLog(log ?? [])
      setCompanyFormEvents(cfData?.events ?? [])
      setPropertyHistory(propHist ?? [])
    } catch (err) {
      console.error('visit load failed:', err)
    }
  }

  if (selectedAddressId) {
    return (
      <AddressHub
        addressId={selectedAddressId}
        onBack={() => setSelectedAddressId(null)}
        onOpenVisit={openVisit}
      />
    )
  }

  if (selected) {
    return (
      <VisitDetail
        visit={selected}
        editLog={editLog}
        companyFormEvents={companyFormEvents}
        onCompanyFormEvent={ev => setCompanyFormEvents(prev => [ev, ...prev])}
        propertyHistory={propertyHistory}
        onBack={() => setSelected(null)}
        onOpenVisit={openVisit}
        onOpenAddress={openAddressHub}
        onCorrectReport={onCorrectReport}
      />
    )
  }

  return (
    <div style={styles.page}>
      <div className="vd-unit">
        <div className="vd-unit-head"><span className="vd-unit-id">HST</span><span className="vd-unit-name">History</span><span className="vd-unit-note">All technicians · one feed</span></div>
        <div className="vd-knurl" />
        <div className="vd-unit-body">
          <div style={styles.filters}>
            <input className="vd-input sm" style={styles.filterInput} aria-label="From date" placeholder="From date" type="date" value={filters.dateFrom} onChange={e => setFilters(f => ({ ...f, dateFrom: e.target.value }))} />
            <input className="vd-input sm" style={styles.filterInput} aria-label="To date" placeholder="To date" type="date" value={filters.dateTo} onChange={e => setFilters(f => ({ ...f, dateTo: e.target.value }))} />
            <input className="vd-input sm" style={styles.filterInput} placeholder="Technician" value={filters.technician} onChange={e => setFilters(f => ({ ...f, technician: e.target.value }))} />
            <input className="vd-input sm" style={styles.filterInput} placeholder="Builder" value={filters.builder} onChange={e => setFilters(f => ({ ...f, builder: e.target.value }))} />
            <button type="button" className="vd-key sm dark" onClick={loadHistory}>Search</button>
            {!loading && (
              <div className="vd-readout inline" style={styles.count}>
                <span className="num">{String(visits.length).padStart(2, '0')}</span><span className="cap">loaded</span>
              </div>
            )}
          </div>

          {loading ? (
            <p className="vd-hint">Loading…</p>
          ) : visits.length === 0 ? (
            <p className="vd-hint">No visits found for the selected filters.</p>
          ) : (
            <div style={styles.tableScroll}>
            <table className="vd-table">
              <thead>
                <tr>
                  {['Order #','Address','Date','Technician','Service','Total','Status',''].map(h => <th key={h}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {visits.map(v => (
                  <tr key={v.id}>
                    <td className="num">{v.orderNumber ?? '—'}</td>
                    <td style={styles.addr}>
                      {v.addressId ? (
                        <button type="button" style={styles.addrLink} onClick={() => openAddressHub(v.addressId)}>
                          {v.address?.street ?? '—'}
                        </button>
                      ) : (v.address?.street ?? '—')}
                    </td>
                    <td className="num" style={styles.nowrap}>{formatDate(v.completedAt)}</td>
                    <td>{v.technicianName ?? '—'}</td>
                    <td>{v.workType ?? '—'}</td>
                    <td className="num" style={styles.nowrap}>
                      {formatPrice(v.totalPrice)}
                      {v.has_price_anomaly && <span style={styles.anomalyIcon} title="Price outside catalog range">⚠</span>}
                    </td>
                    <td><span className="vd-badge">{v.status}</span></td>
                    <td style={styles.acts}>
                      <button type="button" className="vd-key sm" onClick={() => openVisit(v)}>Details</button>
                      <button type="button" className="vd-key sm off" style={styles.gap} onClick={() => onCorrectReport?.(v.id)}>Correct</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const WEIGH_IN_LABELS = {
  linesetLength: 'Lineset length', manufacturer: 'Manufacturer',
  factoryLengthFt: 'Factory length ft', liquidOd: 'Liquid OD', suctionOd: 'Suction OD',
  factoryChargeOz: 'Factory charge oz', factoryLineConfig: 'Factory line config',
  approxAdjustOz: 'Approx adjust oz', adjustedOz: 'Adjusted oz',
  fanSpeedCfm: 'Fan speed CFM', liquidLineTemp: 'Liquid line temp',
  suctionLineTemp: 'Suction line temp', condenserSatTemp: 'Condenser sat temp',
  subcoolingValue: 'Subcooling', oemSubcoolingGoal: 'OEM subcooling goal',
  subcoolingDeviation: 'Subcooling deviation',
}

function WeighInSection ({ data }) {
  const [open, setOpen] = useState(false)
  const entries = Object.entries(WEIGH_IN_LABELS).filter(([k]) => data[k] != null)
  if (entries.length === 0) return null
  return (
    <div>
      <button type="button" className={`vd-fold${open ? ' open' : ''}`} aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span className="mark">{open ? '−' : '+'}</span>
        <span>System {data.systemNumber}</span>
      </button>
      {open && (
        <div className="vd-fold-body">
          <div className="vd-wi-grid">
            {entries.map(([k, label]) => (
              <div key={k}><span className="vd-stencil">{label}</span><span className="vd-data">{data[k]}</span></div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ChecklistSection ({ answers }) {
  const byItem = new Map((answers ?? []).map(answer => [answer.item, answer.answer]))
  return (
    <section className="vd-section">
      <h4 className="vd-sub">Checklist</h4>
      <table className="vd-table">
        <tbody>
          {CHECKLIST_ITEMS.map(([key, label]) => {
            const answer = byItem.get(key)
            return (
              <tr key={key}>
                <td>{label}</td>
                <td style={styles.right}>
                  {answer === 'yes' ? <span className="vd-badge">Yes</span>
                    : answer === 'no' ? <span className="vd-badge solid">No</span>
                    : <span className="vd-hint">Unanswered</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

const DISCREPANCY_FIELDS = {
  totalPrice: 'Total',
  'service.price': 'Service price',
  'services.price': 'Service price',
  'items.price': 'Price',
  'items.techSupplied': 'Tech supplied',
}

function equipmentText (equipment) {
  const parts = [
    equipment?.outdoorModel ?? '—',
    equipment?.indoorModel && `indoor ${equipment.indoorModel}`,
    equipment?.coilModel && `coil ${equipment.coilModel}`,
    equipment?.refrigerant,
  ].filter(Boolean)
  return parts.join(' · ')
}

function formatChangeTime (iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function discrepancyLabel (d) {
  const field = DISCREPANCY_FIELDS[d.field] ?? d.field
  return d.row ? `${d.row} · ${field}` : field
}

function discrepancyValue (value) {
  if (typeof value === 'number') return `$${value.toFixed(2)}`
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return value ?? '—'
}

const PENDING_CF_KEY = 'vd_pending_company_form'

function readPendingCf () {
  try {
    const raw = sessionStorage.getItem(PENDING_CF_KEY)
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

function writePendingCf (data) {
  try {
    if (data) sessionStorage.setItem(PENDING_CF_KEY, JSON.stringify(data))
    else sessionStorage.removeItem(PENDING_CF_KEY)
  } catch {}
}

function cfStatusLabel (status) {
  if (status === 'confirmed') return 'Confirmed sent'
  if (status === 'opened') return 'Opened'
  return null
}

function CompanyFormButton ({ report, visitId, onEventLogged }) {
  const [open, setOpen] = useState(false)
  const [statusBySystem, setStatusBySystem] = useState({})
  const [pendingConfirm, setPendingConfirm] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const wrapRef = useRef(null)
  const links = companyFormLinks(report)
  const effectiveVisitId = visitId ?? report?.id ?? null

  useEffect(() => {
    if (!effectiveVisitId) return
    let active = true
    api.get(`/visits/${effectiveVisitId}/company-form-events`)
      .then(data => { if (active) setStatusBySystem(data?.statusBySystem ?? {}) })
      .catch(() => {})
    return () => { active = false }
  }, [effectiveVisitId])

  useEffect(() => {
    if (!effectiveVisitId) return
    function checkReturn () {
      if (document.visibilityState === 'hidden') return
      const pending = readPendingCf()
      if (pending && pending.visitId === effectiveVisitId) {
        setPendingConfirm(pending)
      }
    }
    window.addEventListener('focus', checkReturn)
    document.addEventListener('visibilitychange', checkReturn)
    return () => {
      window.removeEventListener('focus', checkReturn)
      document.removeEventListener('visibilitychange', checkReturn)
    }
  }, [effectiveVisitId])

  useEffect(() => {
    if (!open) return
    function onDocClick (e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false)
    }
    function onKeyDown (e) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (links.length === 0) return null

  function openLink (link) {
    if (effectiveVisitId) {
      const pending = { visitId: effectiveVisitId, systemNumber: link.systemNumber }
      writePendingCf(pending)
      api.post(`/visits/${effectiveVisitId}/company-form-events`, {
        system_number: Number(link.systemNumber),
        event_type: 'company_form_opened',
        app: 'dispatch',
      }).then((created) => {
        if (created && onEventLogged) onEventLogged(created)
        setStatusBySystem(prev => {
          const key = String(link.systemNumber)
          if (prev[key]?.status === 'confirmed') return prev
          return { ...prev, [key]: { status: 'opened', openedAt: new Date().toISOString() } }
        })
      }).catch(() => {})
    }
    window.open(link.url, '_blank', 'noopener')
    setOpen(false)
  }

  async function confirmSubmitted () {
    if (!pendingConfirm) return
    setConfirming(true)
    try {
      const created = await api.post(`/visits/${pendingConfirm.visitId}/company-form-events`, {
        system_number: Number(pendingConfirm.systemNumber),
        event_type: 'company_form_confirmed',
        app: 'dispatch',
      })
      if (created && onEventLogged) onEventLogged(created)
      setStatusBySystem(prev => ({
        ...prev,
        [String(pendingConfirm.systemNumber)]: { status: 'confirmed', confirmedAt: new Date().toISOString() },
      }))
      writePendingCf(null)
      setPendingConfirm(null)
    } catch {
      // keep prompt visible on failure so user can retry
    } finally {
      setConfirming(false)
    }
  }

  const singleStatus = links.length === 1 ? cfStatusLabel(statusBySystem[String(links[0].systemNumber)]?.status) : null

  return (
    <div ref={wrapRef} style={styles.cfWrap}>
      <div style={styles.cfRow}>
        <button
          type="button"
          className="vd-key sm"
          aria-expanded={links.length > 1 ? open : undefined}
          onClick={() => {
            if (links.length === 1) openLink(links[0])
            else setOpen(prev => !prev)
          }}
        >
          Company Form{links.length > 1 ? ' ▾' : ''}
        </button>
        {singleStatus && <span className="vd-badge">{singleStatus}</span>}
      </div>
      {pendingConfirm && (
        <div style={styles.cfConfirm} role="status">
          <span style={styles.cfConfirmText}>Was the Company Form (Sys {pendingConfirm.systemNumber}) submitted?</span>
          <button type="button" className="vd-key sm dark" onClick={confirmSubmitted} disabled={confirming}>
            Mark as submitted
          </button>
          <button type="button" className="vd-key sm" onClick={() => { writePendingCf(null); setPendingConfirm(null) }}>
            Not yet
          </button>
        </div>
      )}
      {open && links.length > 1 && (
        <div style={styles.cfMenu} role="menu">
          {links.map(link => {
            const label = cfStatusLabel(statusBySystem[String(link.systemNumber)]?.status)
            return (
              <button
                key={link.systemNumber}
                type="button"
                role="menuitem"
                style={styles.cfItem}
                onClick={() => openLink(link)}
              >
                <span>System {link.systemNumber}{label ? ` · ${label}` : ''}</span>
                {link.missing.length > 0 && (
                  <span className="vd-hint" style={styles.cfMissing}>
                    Missing: {link.missing.join(', ')}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function VisitDetail ({ visit, editLog, companyFormEvents = [], onCompanyFormEvent, propertyHistory, onBack, onOpenVisit, onOpenAddress, onCorrectReport }) {
  const FIELDS = [
    { label: 'Address',        value: visit.address?.street },
    { label: 'Order #',        value: visit.orderNumber },
    { label: 'Technician',     value: visit.technician?.name },
    { label: 'Builder',        value: visit.address?.builder },
    { label: 'Subdivision',    value: visit.address?.subdivision },
    { label: 'Work type',      value: visit.workType },
    { label: 'Scheduled date', value: formatDate(visit.scheduledDate) },
    { label: 'Scheduled time', value: visit.scheduledTime },
    { label: 'Completed',      value: formatDate(visit.completedAt) },
    { label: 'Status',         value: visit.status },
    { label: 'Company notes',  value: visit.companyNotes },
    { label: 'Notes',          value: visit.notes },
  ]

  return (
    <div style={styles.page}>
      <div style={styles.detailHeader}>
        <button type="button" className="vd-key sm" onClick={onBack}>← History</button>
        <h2 className="vd-unit-name" style={styles.detailTitle}>{visit.address?.street ?? 'Visit'}</h2>
        {visit.propertyId && (
          <button type="button" className="vd-key sm" onClick={() => onOpenAddress?.(visit.propertyId)}>Property Hub</button>
        )}
        <CompanyFormButton report={visit} visitId={visit.id} onEventLogged={onCompanyFormEvent} />
        <button type="button" className="vd-key sm dark" onClick={() => onCorrectReport?.(visit.id)}>Correct Report</button>
        {visit.has_price_anomaly && <span className="vd-badge hatch">⚠ Price outside catalog range</span>}
        {(visit.priceDiscrepancies ?? []).length > 0 && <span className="vd-badge hatch">⚠ Device prices differ from catalog</span>}
        {(visit.systemChanges ?? []).length > 0 && <span className="vd-badge hatch">Changed by tech</span>}
        {(visit.weighInWarnings ?? []).length > 0 && <span className="vd-badge solid">Incomplete</span>}
        {(visit.weighInDiscrepancies ?? []).length > 0 && <span className="vd-badge hatch">Weigh-In changed</span>}
      </div>

      <div className="vd-detail-cols">
        {/* Left — finalized source visit data. */}
        <div className="vd-unit" style={styles.detailCol}>
          <div className="vd-unit-head"><span className="vd-unit-id">RPT</span><span className="vd-unit-name">Visit record</span><span className="vd-unit-note">{visit.technician?.name ?? ''}</span></div>
          <div className="vd-knurl" />
          <div className="vd-unit-body" style={styles.scroll}>
          <section className="vd-section">
            <h4 className="vd-sub">Visit details</h4>
            <dl className="vd-kv">
              {FIELDS.map(({ label, value }) => (
                <div key={label} style={{ display: 'contents' }}>
                  <dt>{label}</dt>
                  <dd>{value || '—'}</dd>
                </div>
              ))}
            </dl>
          </section>

          {(visit.systems ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Systems and equipment</h4>
            <div className="vd-cols-2">
              {visit.systems.map(system => (
                <div key={system.systemNumber} className="vd-readout">
                  <div className="vd-stencil">System {system.systemNumber}{system.addedByTechnician && <span className="vd-badge" style={{ marginLeft: '8px' }}>Added by tech</span>}</div>
                  <div className="vd-data" style={styles.model}>{system.indoorModel ?? '—'}</div>
                  <div className="vd-data" style={styles.model}>{system.outdoorModel ?? '—'}</div>
                  {system.coilModel && <div className="vd-data" style={styles.model}>{system.coilModel}</div>}
                  <div className="cap">indoor · outdoor{system.coilModel ? ' · coil' : ''}{system.refrigerant ? ` · ${system.refrigerant}` : ''}</div>
                </div>
              ))}
            </div>
          </section>}

          {/* Weigh-In sent incomplete: the technician's device listed what was missing. */}
          {(visit.weighInWarnings ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Incomplete Weigh-In</h4>
            <table className="vd-table"><tbody>
              {visit.weighInWarnings.map((text, i) => <tr key={i}><td>{text}</td></tr>)}
            </tbody></table>
          </section>}

          {/* The phone's Weigh-In is stored as sent; earlier readings at this
              address that it replaced are listed here (never a rejection). */}
          {(visit.weighInDiscrepancies ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Weigh-In changed</h4>
            <table className="vd-table">
              <thead><tr><th>System</th><th>Reading</th><th style={styles.right}>Previous</th><th style={styles.right}>Reported</th></tr></thead>
              <tbody>
                {visit.weighInDiscrepancies.map((d, i) => (
                  <tr key={i}>
                    <td className="num">{d.systemNumber}</td>
                    <td>{WEIGH_IN_LABELS[d.field] ?? d.field}</td>
                    <td className="num" style={styles.right}>{d.previous ?? '—'}</td>
                    <td className="num" style={styles.right}>{d.reported ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>}

          {/* W1b: systems the technician added or whose equipment changed.
              The original order data is kept as "before". */}
          {(visit.systemChanges ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Changed by tech</h4>
            <div style={styles.tableScroll}>
            <table className="vd-table">
              <thead><tr><th>System</th><th>Change</th><th>Before → After</th><th>Who</th><th>When</th></tr></thead>
              <tbody>
                {visit.systemChanges.map((c, i) => (
                  <tr key={i}>
                    <td className="num">{c.systemNumber}</td>
                    <td>{c.change === 'added' ? 'System added' : 'Equipment modified'}</td>
                    <td>{c.before ? `${equipmentText(c.before)} → ` : ''}{equipmentText(c.after)}</td>
                    <td>{c.technicianName}</td>
                    <td className="num">{formatChangeTime(c.changedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>}

          <ChecklistSection answers={visit.checklistAnswers} />

          {/* PP-01: values the technician's device sent that differ from the catalog.
              The Report uses the catalog (server) value. */}
          {(visit.priceDiscrepancies ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Price check</h4>
            <table className="vd-table">
              <thead><tr><th>Line</th><th style={styles.right}>Device</th><th style={styles.right}>Catalog</th></tr></thead>
              <tbody>
                {visit.priceDiscrepancies.map((d, i) => (
                  <tr key={i}>
                    <td>{discrepancyLabel(d)}</td>
                    <td className="num" style={styles.right}>{discrepancyValue(d.submitted)}</td>
                    <td className="num" style={styles.right}>{discrepancyValue(d.accepted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>}

          {/* Services (B3) */}
          {(visit.services ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Services</h4>
            <table className="vd-table"><tbody>
              {visit.services.map((s, i) => (
                <tr key={i}>
                  <td>{s.systemNumber != null ? `System ${s.systemNumber} · ` : ''}{s.serviceName}{s.isFinish ? ' · Finish' : ''}{s.isTemporarily ? ' · Temporarily' : ''}</td>
                  <td className="num" style={styles.right}>{s.price != null ? `$${Number(s.price).toFixed(2)}` : ''}</td>
                </tr>
              ))}
            </tbody></table>
          </section>}

          {/* Items (B3) */}
          {(visit.items ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Items</h4>
            <table className="vd-table"><tbody>
              {visit.items.map((item, i) => (
                <tr key={i}>
                  <td>{item.itemName}{item.description ? ` — ${item.description}` : ''}</td>
                  <td className="num" style={styles.right}>{item.quantity} × ${Number(item.price ?? 0).toFixed(2)}</td>
                </tr>
              ))}
            </tbody></table>
          </section>}

          {/* Weigh-in (B3) */}
          {(visit.weighInData ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Weigh-in</h4>
            {visit.weighInData.map(w => <WeighInSection key={w.systemNumber} data={w} />)}
          </section>}

          {/* Photos (B3). A photo can reach the server after its Report; until
              then it shows as pending. */}
          {(visit.photos ?? []).length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Photos</h4>
            <div style={styles.photos}>
              {visit.photos.map(p => (
                <figure key={p.id} className="vd-photo">
                  {p.storedAt
                    ? <a href={`/api/visits/${visit.id}/photos/${p.id}?app=dispatch`} target="_blank" rel="noreferrer">
                        <img src={`/api/visits/${visit.id}/photos/${p.id}?app=dispatch`} alt={p.slug} />
                      </a>
                    : <div className="pending">Upload pending</div>}
                  <figcaption>
                    {p.label || p.tag || p.category || 'Evidence'}{p.systemNumber ? ` · System ${p.systemNumber}` : ''}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>}
          </div>
        </div>

        {/* Right — property history + edit log */}
        <div className="vd-unit" style={styles.detailCol}>
          <div className="vd-unit-head"><span className="vd-unit-id">LOG</span><span className="vd-unit-name">Property · Edit log</span></div>
          <div className="vd-unit-body" style={styles.scroll}>
          {/* Property history (B2) */}
          {propertyHistory.length > 0 && <section className="vd-section">
            <h4 className="vd-sub">Property history</h4>
            <table className="vd-table">
              <tbody>
                {propertyHistory.map(v => {
                  const isCurrent = v.id === visit.id
                  return (
                    <tr
                      key={v.id}
                      style={isCurrent ? styles.currentRow : styles.clickRow}
                      onClick={() => { if (!isCurrent) onOpenVisit?.({ id: v.id, addressId: visit.propertyId }) }}
                      title={isCurrent ? 'Currently open visit' : 'Open visit details'}
                    >
                      <td className="num" style={styles.nowrap}>{formatDate(v.completedAt ?? v.createdAt)}</td>
                      <td>{v.technicianName ?? '—'}</td>
                      <td><span className="vd-badge">{v.status}</span></td>
                      <td className="num" style={styles.right}>{v.totalPrice != null ? `$${Number(v.totalPrice).toFixed(2)}` : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>}

          <section className="vd-section">
            <h4 className="vd-sub">Edit log</h4>
            {editLog.length === 0 && companyFormEvents.length === 0 ? (
              <p className="vd-hint">No edits recorded.</p>
            ) : (
              <table className="vd-table">
                <tbody>
                  {companyFormEvents.map((ev, i) => (
                    <tr key={ev.id ?? `cf-${i}`}>
                      <td>
                        <div className="vd-data" style={styles.logMeta}>
                          {formatChangeTime(ev.created_at)} · {ev.app}{ev.actor_id ? ` · ${ev.actor_id}` : ''}
                        </div>
                        <div>
                          Company Form {ev.event_type === 'company_form_confirmed' ? 'marked submitted' : 'opened'} (Sys {ev.system_number})
                        </div>
                      </td>
                    </tr>
                  ))}
                  {editLog.map((entry, i) => (
                    <tr key={entry.id ?? i}>
                      <td>
                        <div className="vd-data" style={styles.logMeta}>{formatDate(entry.changedAt)} · {entry.source}</div>
                        <div>{entry.summary}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          </div>
        </div>
      </div>
    </div>
  )
}

function AddressHub ({ addressId, onBack, onOpenVisit }) {
  const [hub, setHub] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    api.get(`/dispatch/addresses/${addressId}/hub`)
      .then(data => { if (active) setHub(data) })
      .catch(err => { if (active) setError(err?.message ?? 'Could not load property hub.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [addressId])

  if (loading) {
    return (
      <div style={styles.page}>
        <div style={styles.detailHeader}>
          <button type="button" className="vd-key sm" onClick={onBack}>← Back</button>
          <h2 className="vd-unit-name" style={styles.detailTitle}>Property Hub</h2>
        </div>
        <p className="vd-hint">Loading…</p>
      </div>
    )
  }

  if (error || !hub) {
    return (
      <div style={styles.page}>
        <div style={styles.detailHeader}>
          <button type="button" className="vd-key sm" onClick={onBack}>← Back</button>
          <h2 className="vd-unit-name" style={styles.detailTitle}>Property Hub</h2>
        </div>
        <p className="vd-hint">{error || 'Property not found.'}</p>
      </div>
    )
  }

  const { address, systems = [], weighInData = [], photos = [], visits = [] } = hub
  const cityStateZip = [[address.city, address.state].filter(Boolean).join(', '), address.zip].filter(Boolean).join(' ')

  return (
    <div style={styles.page}>
      <div style={styles.detailHeader}>
        <button type="button" className="vd-key sm" onClick={onBack}>← Back</button>
        <h2 className="vd-unit-name" style={styles.detailTitle}>{address.street ?? 'Property'}</h2>
        <CompanyFormButton report={{ address, systems, weighInData }} visitId={visits[0]?.id ?? null} />
        <div className="vd-readout inline" style={styles.count}>
          <span className="num">{String(visits.length).padStart(2, '0')}</span><span className="cap">visits</span>
        </div>
      </div>

      <div className="vd-detail-cols">
        {/* Left — live house state */}
        <div className="vd-unit" style={styles.detailCol}>
          <div className="vd-unit-head"><span className="vd-unit-id">HUB</span><span className="vd-unit-name">Live house state</span><span className="vd-unit-note">{address.builder ?? ''}</span></div>
          <div className="vd-knurl" />
          <div className="vd-unit-body" style={styles.scroll}>
            <section className="vd-section">
              <h4 className="vd-sub">Property</h4>
              <dl className="vd-kv">
                <div style={{ display: 'contents' }}><dt>Street</dt><dd>{address.street || '—'}</dd></div>
                <div style={{ display: 'contents' }}><dt>City / State / ZIP</dt><dd>{cityStateZip || '—'}</dd></div>
                <div style={{ display: 'contents' }}><dt>Subdivision</dt><dd>{address.subdivision || '—'}</dd></div>
                <div style={{ display: 'contents' }}><dt>Builder</dt><dd>{address.builder || '—'}</dd></div>
              </dl>
            </section>

            <section className="vd-section">
              <h4 className="vd-sub">Latest operational equipment</h4>
              {systems.length === 0 ? (
                <p className="vd-hint">No operational equipment recorded yet.</p>
              ) : (
                <div className="vd-cols-2">
                  {systems.map(system => (
                    <div key={system.systemNumber} className="vd-readout">
                      <div className="vd-stencil">System {system.systemNumber}{system.addedByTechnician && <span className="vd-badge" style={{ marginLeft: '8px' }}>Added by tech</span>}</div>
                      <div className="vd-data" style={styles.model}>{system.indoorModel ?? '—'}</div>
                      <div className="vd-data" style={styles.model}>{system.outdoorModel ?? '—'}</div>
                      {system.coilModel && <div className="vd-data" style={styles.model}>{system.coilModel}</div>}
                      <div className="cap">indoor · outdoor{system.coilModel ? ' · coil' : ''}{system.refrigerant ? ` · ${system.refrigerant}` : ''}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="vd-section">
              <h4 className="vd-sub">Live Weigh-In</h4>
              {weighInData.length === 0 ? (
                <p className="vd-hint">No Weigh-In data recorded.</p>
              ) : (
                weighInData.map(w => <WeighInSection key={w.systemNumber} data={w} />)
              )}
            </section>

            <section className="vd-section">
              <h4 className="vd-sub">Latest SCALE / FAN photos</h4>
              {photos.length === 0 ? (
                <p className="vd-hint">No SCALE or FAN photos recorded.</p>
              ) : (
                <div style={styles.photos}>
                  {photos.map(p => (
                    <figure key={p.id} className="vd-photo">
                      {p.storedAt
                        ? <a href={`/api/visits/${p.visitId}/photos/${p.id}?app=dispatch`} target="_blank" rel="noreferrer">
                            <img src={`/api/visits/${p.visitId}/photos/${p.id}?app=dispatch`} alt={p.slug} />
                          </a>
                        : <div className="pending">Upload pending</div>}
                      <figcaption>
                        {p.label || p.tag || p.category || 'Evidence'}{p.systemNumber ? ` · System ${p.systemNumber}` : ''}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Right — chronological visit timeline */}
        <div className="vd-unit" style={styles.detailCol}>
          <div className="vd-unit-head"><span className="vd-unit-id">LOG</span><span className="vd-unit-name">Visit timeline</span><span className="vd-unit-note">Newest first</span></div>
          <div className="vd-knurl" />
          <div className="vd-unit-body" style={styles.scroll}>
            {visits.length === 0 ? (
              <p className="vd-hint">No released visits recorded for this property.</p>
            ) : (
              <table className="vd-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Technician</th>
                    <th>Summary</th>
                    <th style={styles.right}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {visits.map(v => {
                    const svcText = (v.services ?? []).map(s => {
                      const mods = [s.isFinish && s.serviceName !== 'Finish' ? 'Finish' : null, s.isTemporarily ? 'Temp' : null].filter(Boolean)
                      const label = mods.length ? `${s.serviceName} (${mods.join(', ')})` : s.serviceName
                      return s.systemNumber != null ? `Sys ${s.systemNumber}: ${label}` : label
                    }).join(', ')
                    const itemText = (v.items ?? []).map(i => {
                      const name = (i.itemName === 'Other' || i.itemName === 'Other Fix') && i.description ? `${i.itemName}: ${i.description}` : i.itemName
                      return i.quantity > 1 ? `${name} ×${i.quantity}` : name
                    }).join(', ')
                    const noteText = typeof v.notes === 'string' ? v.notes.trim() : ''
                    const companyNoteText = typeof v.companyNotes === 'string' ? v.companyNotes.trim() : ''
                    return (
                      <tr
                        key={v.id}
                        style={styles.clickRow}
                        onClick={() => onOpenVisit?.({ id: v.id, addressId: address.id })}
                        title="Open visit details"
                      >
                        <td className="num" style={styles.nowrap}>{formatDate(v.completedAt ?? v.createdAt)}</td>
                        <td><span className="vd-badge">{v.status}</span></td>
                        <td>{v.technicianName ?? '—'}</td>
                        <td>
                          {svcText && <div style={styles.hubLine}>{svcText}</div>}
                          {itemText && <div style={styles.hubSub}>{itemText}</div>}
                          {companyNoteText && <div style={styles.hubNote}>Company: {companyNoteText}</div>}
                          {noteText && <div style={styles.hubNote}>{noteText}</div>}
                          {!svcText && !itemText && !companyNoteText && !noteText && <span className="vd-hint">—</span>}
                        </td>
                        <td className="num" style={styles.right}>{formatPrice(v.totalPrice)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function formatDate (iso) {
  if (!iso) return '—'
  try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) }
  catch (_) { return '—' }
}

const formatPrice = formatMoney

// Layout only; the look comes from dispatch.css (vd-*).
const styles = {
  page:        { flex: 1, display: 'flex', flexDirection: 'column', overflowY: 'auto', padding: '16px 18px 18px', gap: '14px' },
  filters:     { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '16px' },
  filterInput: { width: 'auto', minWidth: '140px' },
  count:       { marginLeft: 'auto' },
  tableScroll: { overflowX: 'auto' },
  addr:        { fontWeight: 600 },
  addrLink:    { background: 'none', border: 'none', padding: 0, font: 'inherit', fontWeight: 600, color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '2px', cursor: 'pointer', textAlign: 'left' },
  clickRow:    { cursor: 'pointer' },
  currentRow:  { background: 'var(--vd-well, rgba(0,0,0,0.06))', fontWeight: 700 },
  hubLine:     { fontWeight: 600, fontSize: '12px' },
  hubSub:      { fontSize: '11px', opacity: 0.85, marginTop: '2px' },
  hubNote:     { fontSize: '11px', fontStyle: 'italic', opacity: 0.8, marginTop: '3px', whiteSpace: 'pre-wrap' },
  nowrap:      { whiteSpace: 'nowrap' },
  right:       { textAlign: 'right', whiteSpace: 'nowrap' },
  acts:        { textAlign: 'right', whiteSpace: 'nowrap' },
  gap:         { marginLeft: '8px' },
  anomalyIcon: { marginLeft: '6px' },
  detailHeader: { display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', flexShrink: 0 },
  detailTitle:  { margin: 0, fontSize: '15px' },
  detailCol:    { minWidth: 0 },
  scroll:       { overflowX: 'auto' },
  model:        { fontSize: '14px', marginTop: '6px' },
  photos:       { display: 'flex', flexWrap: 'wrap', gap: '12px' },
  logMeta:      { fontSize: '11px', marginBottom: '2px' },
  cfWrap:       { position: 'relative', display: 'inline-block' },
  cfRow:        { display: 'flex', alignItems: 'center', gap: '8px' },
  cfConfirm:    { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '6px', padding: '6px 10px', border: '1px solid var(--vd-ink)', background: 'var(--vd-plate)' },
  cfConfirmText:{ fontSize: '12px', fontWeight: 600 },
  cfMenu:       { position: 'absolute', top: 'calc(100% + 4px)', left: 0, minWidth: '180px', zIndex: 20, background: 'var(--vd-panel, #fff)', border: '1px solid var(--vd-ink)', display: 'flex', flexDirection: 'column' },
  cfItem:       { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', padding: '7px 10px', border: 'none', borderBottom: '1px solid var(--vd-line)', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: '12px', textAlign: 'left', cursor: 'pointer' },
  cfMissing:    { fontSize: '10px', lineHeight: 1.25 },
}
