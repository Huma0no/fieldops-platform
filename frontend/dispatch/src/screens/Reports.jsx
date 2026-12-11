/**
 * src/screens/Reports.jsx
 * Dispatch — on-demand usage reports (docs/dispatch/REPORTS-SPEC.md):
 * Accessories & thermostats, and Refrigerant. Each generates and prints alone.
 */

import { useState, useEffect } from 'react'
import { api } from '@shared/api.js'
import { restockLabel, itemSummary, refrigerantTypes, refrigerantTotal, refrigerantAddressRows, refrigerantAmountLabel } from '../lib/usage-reports.mjs'

;(function injectPrintStyles () {
  if (document.getElementById('reports-print-style')) return
  const s = document.createElement('style')
  s.id = 'reports-print-style'
  s.textContent = `
    .report-excluded { opacity: 0.45; text-decoration: line-through; }
    .report-summary { margin-top: 16px; width: fit-content; min-width: 220px; max-width: 50%; border: 1px solid var(--vd-ink); padding: 6px 10px; font-size: 11px; }
    .report-summary h4 { margin: 0 0 4px; font-size: 10px; }
    .report-summary .vd-table { font-size: 11px; border: none !important; background: none !important; }
    .report-summary .vd-table th, .report-summary .vd-table td { padding: 2px 6px; }
    @media print {
      .no-print, .report-excluded { display: none !important; }
      .report-page { display: block !important; overflow: visible !important; padding: 0 !important; }
      .report-section { border: none !important; background: #fff !important; }
      .report-section .vd-unit-body { padding: 0; }
      .report-section .vd-table { border: none !important; background: #fff !important; }
      .report-section .vd-table th, .report-section .vd-table td { color: #000; }
      .report-section .vd-letterhead { margin-bottom: 14px; }
      .report-section tr { break-inside: avoid; }
    }
  `
  document.head.appendChild(s)
})()

function weekRange () {
  const now = new Date()
  const day = now.getDay()
  const mon = new Date(now); mon.setDate(now.getDate() - ((day + 6) % 7))
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6)
  // Local calendar day (toISOString is UTC: a day late in a US evening).
  const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return { dateFrom: fmt(mon), dateTo: fmt(sun) }
}

// A YYYY-MM-DD value is a calendar day (not UTC midnight).
function fmtDay (day) {
  if (!day) return '—'
  return new Date(`${day}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function toggle (set, key) {
  const next = new Set(set); next.has(key) ? next.delete(key) : next.add(key); return next
}

function Letterhead ({ title, filters }) {
  return (
    <div className="vd-print-only vd-letterhead">
      <div>
        <div className="vd-brand">FieldOps · Dispatch</div>
        <div className="vd-stencil">{title}</div>
      </div>
      <div className="vd-data" style={S.stub}>
        <div>{fmtDay(filters.dateFrom)} – {fmtDay(filters.dateTo)}</div>
        <div>{filters.techName}</div>
      </div>
    </div>
  )
}

function SectionHead ({ id, name, loading, hasData, onGenerate, onPrint }) {
  return (
    <div className="vd-unit-head no-print">
      <span className="vd-unit-id">{id}</span><span className="vd-unit-name">{name}</span>
      <span style={S.headKeys}>
        <button type="button" className="vd-key sm dark" onClick={onGenerate} disabled={loading}>{loading ? 'Loading…' : 'Generate'}</button>
        {hasData && <button type="button" className="vd-key sm" onClick={onPrint}>Print</button>}
      </span>
    </div>
  )
}

// ── Accessories & thermostats ──────────────────────────────────────────────────

function AccessoriesReport ({ query, printing, onPrint }) {
  const [rows, setRows] = useState(null)
  const [filters, setFilters] = useState(null)
  const [excluded, setExcluded] = useState(new Set())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function generate () {
    setLoading(true); setError('')
    try {
      const data = await api.get(`/dispatch/reports/equipment?${query.params}`)
      setRows(data ?? []); setFilters(query); setExcluded(new Set())
    } catch (err) {
      setError(err.message ?? 'The report could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  const checked = (rows ?? []).filter(row => !excluded.has(row.visitId))
  const summary = itemSummary(checked)

  return (
    <section className={`report-section vd-unit${printing && printing !== 'accessories' ? ' no-print' : ''}`}>
      <SectionHead id="05A" name="Accessories & thermostats" loading={loading} hasData={rows !== null} onGenerate={generate} onPrint={() => onPrint('accessories')} />
      <div className="vd-unit-body">
        {filters && <Letterhead title="Accessories & thermostats" filters={filters} />}
        {error && <p className="vd-hint no-print" style={S.flush}>{error}</p>}
        {rows === null && !error && <p className="vd-hint no-print" style={S.flush}>Choose the dates and technician above, then Generate.</p>}
        {rows !== null && rows.length === 0 && <p className="vd-hint" style={S.flush}>No accessories or thermostats in the selected range.</p>}
        {rows !== null && rows.length > 0 && <>
          <table className="vd-table" style={S.table}>
            <thead>
              <tr><th className="no-print" style={S.checkCol} /><th>Date</th><th>Address</th><th>Restock</th></tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const out = excluded.has(row.visitId)
                return (
                  <tr key={row.visitId} className={out ? 'report-excluded' : ''}>
                    <td className="no-print" style={S.checkCol}>
                      <input type="checkbox" aria-label={`Include ${row.address}`} checked={!out} onChange={() => setExcluded(current => toggle(current, row.visitId))} />
                    </td>
                    <td className="num" style={S.nowrap}>{fmtDay(row.date)}</td>
                    <td>{row.address}</td>
                    <td>{restockLabel(row.items)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="report-summary">
            <h4 className="vd-sub">Summary</h4>
            {summary.length === 0
              ? <p className="vd-hint" style={S.flush}>No rows checked.</p>
              : <table className="vd-table">
                  <thead><tr><th>Item</th><th style={S.right}>Total</th></tr></thead>
                  <tbody>
                    {summary.map(item => <tr key={item.label}><td>{item.label}</td><td className="num" style={S.right}>{item.quantity}</td></tr>)}
                  </tbody>
                </table>}
          </div>
        </>}
      </div>
    </section>
  )
}

// ── Refrigerant ────────────────────────────────────────────────────────────────

function RefrigerantReport ({ query, printing, onPrint }) {
  const [rows, setRows] = useState(null)
  const [filters, setFilters] = useState(null)
  const [type, setType] = useState('')
  const [excluded, setExcluded] = useState(new Set())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function generate () {
    setLoading(true); setError('')
    try {
      const data = await api.get(`/dispatch/reports/refrigerant?${query.params}`) ?? []
      setRows(data); setFilters(query); setExcluded(new Set())
      setType(refrigerantTypes(data)[0] ?? '')
    } catch (err) {
      setError(err.message ?? 'The report could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  const typeRows = refrigerantAddressRows(rows ?? [], type)
  const total = refrigerantTotal(typeRows.filter(row => !excluded.has(row.key)))

  return (
    <section className={`report-section vd-unit${printing && printing !== 'refrigerant' ? ' no-print' : ''}`}>
      <SectionHead id="05B" name="Refrigerant" loading={loading} hasData={rows !== null && typeRows.length > 0} onGenerate={generate} onPrint={() => onPrint('refrigerant')} />
      <div className="vd-unit-body">
        {filters && <Letterhead title={`Refrigerant · ${type}`} filters={filters} />}
        {error && <p className="vd-hint no-print" style={S.flush}>{error}</p>}
        {rows === null && !error && <p className="vd-hint no-print" style={S.flush}>Choose the dates and technician above, then Generate.</p>}
        {rows !== null && rows.length === 0 && <p className="vd-hint" style={S.flush}>No refrigerant data in the selected range.</p>}
        {rows !== null && rows.length > 0 && <>
          <div className="no-print" style={S.typeBar}>
            <label style={S.field}><span className="vd-label">Refrigerant type</span>
              <select className="vd-input" value={type} onChange={e => { setType(e.target.value); setExcluded(new Set()) }}>
                {refrigerantTypes(rows).map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <div className="vd-data" aria-live="polite" style={S.liveTotal}>Checked total: <strong>{total.label}</strong></div>
          </div>
          <table className="vd-table" style={S.table}>
            <thead>
              <tr><th className="no-print" style={S.checkCol} /><th>Date</th><th>Address</th><th style={S.right}>Amount</th></tr>
            </thead>
            <tbody>
              {typeRows.map(row => {
                const out = excluded.has(row.key)
                return (
                  <tr key={row.key} className={out ? 'report-excluded' : ''}>
                    <td className="no-print" style={S.checkCol}>
                      <input type="checkbox" aria-label={`Include ${row.address}`} checked={!out} onChange={() => setExcluded(current => toggle(current, row.key))} />
                    </td>
                    <td className="num" style={S.nowrap}>{fmtDay(row.date)}</td>
                    <td>{row.address}</td>
                    <td className="num" style={S.right}>{refrigerantAmountLabel(row)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="report-summary">
            <h4 className="vd-sub">Summary</h4>
            <table className="vd-table"><tbody><tr><td>Total</td><td className="num" style={S.right}>{total.label}</td></tr></tbody></table>
          </div>
        </>}
      </div>
    </section>
  )
}

// ── Root screen ────────────────────────────────────────────────────────────────

export default function Reports () {
  const { dateFrom: defFrom, dateTo: defTo } = weekRange()
  const [dateFrom,     setDateFrom]     = useState(defFrom)
  const [dateTo,       setDateTo]       = useState(defTo)
  const [technicianId, setTechnicianId] = useState('')
  const [technicians,  setTechnicians]  = useState([])
  const [printing,     setPrinting]     = useState(null)

  useEffect(() => {
    api.get('/dispatch/technicians').then(d => setTechnicians(d ?? [])).catch(() => {})
  }, [])

  // One report per print: the other is hidden until the dialog closes.
  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(null)
    window.addEventListener('afterprint', done, { once: true })
    window.print()
    return () => window.removeEventListener('afterprint', done)
  }, [printing])

  const p = new URLSearchParams({ dateFrom, dateTo })
  if (technicianId) p.set('technicianId', technicianId)
  const query = {
    params: p.toString(),
    dateFrom,
    dateTo,
    techName: technicians.find(t => t.id === technicianId)?.name ?? 'All technicians',
  }

  return (
    <div className="report-page" style={S.page}>
      <div className="vd-unit no-print">
        <div className="vd-unit-head"><span className="vd-unit-id">RPT</span><span className="vd-unit-name">Reports</span><span className="vd-unit-note">Accessories, thermostats and refrigerant</span></div>
        <div className="vd-knurl" />
        <div className="vd-unit-body" style={S.controls}>
          <label style={S.field}><span className="vd-label">From</span>
            <input type="date" className="vd-input data" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
          </label>
          <label style={S.field}><span className="vd-label">To</span>
            <input type="date" className="vd-input data" value={dateTo} onChange={e => setDateTo(e.target.value)} />
          </label>
          <label style={S.fieldWide}><span className="vd-label">Technician</span>
            <select className="vd-input" value={technicianId} onChange={e => setTechnicianId(e.target.value)}>
              <option value="">All technicians</option>
              {technicians.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </div>
      </div>

      <AccessoriesReport query={query} printing={printing} onPrint={setPrinting} />
      <RefrigerantReport query={query} printing={printing} onPrint={setPrinting} />
    </div>
  )
}

// ── Styles ─────────────────────────────────────────────────────────────────────

// Layout only; the look comes from dispatch.css (vd-*).
const S = {
  page:       { flex: 1, overflowY: 'auto', padding: '16px 18px 18px', display: 'flex', flexDirection: 'column', gap: '18px' },
  controls:   { display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' },
  field:      { display: 'flex', flexDirection: 'column', minWidth: '150px' },
  fieldWide:  { display: 'flex', flexDirection: 'column', minWidth: '200px', flex: '0 1 260px' },
  headKeys:   { marginLeft: 'auto', display: 'flex', gap: '8px' },
  typeBar:    { display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '14px' },
  liveTotal:  { fontSize: '13px', paddingBottom: '8px' },
  flush:      { margin: 0 },
  table:      { border: '2px solid var(--vd-ink)', background: 'var(--vd-plate)' },
  checkCol:   { width: '34px' },
  right:      { textAlign: 'right' },
  nowrap:     { whiteSpace: 'nowrap' },
  stub:       { textAlign: 'right', fontSize: '11px', lineHeight: 1.7 },
}
