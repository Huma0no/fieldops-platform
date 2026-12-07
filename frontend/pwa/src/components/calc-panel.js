/**
 * src/components/calc-panel.js
 * Quick Charge Calc — standalone refrigerant-charge estimator, reachable from
 * the bottom nav bar's Calc tab. No visit/system context (unlike Weigh-In's
 * own Approx Adjust oz field). Anchored bottom-right, not a centered modal.
 * One screen: FT1/FT2 cable marks or the total lineset ft (each clears the
 * other), the manufacturer's charge rule and only the inputs it needs (line
 * sizes, tonnage, factory length), and the breakdown. See
 * /docs/fieldops/CALC-SPEC.md (v3) and /docs/shared/CATALOG.md (Charge rules).
 */

import { getCatalog } from '../lib/db.js'
import {
  DEFAULT_LIQUID_OD, LIQUID_ODS, SUCTION_ODS, TONNAGES, calcLength, chargeAdjust, lengthOptions, minus, ruleInputs, signed,
} from '../lib/lineset.mjs'

export function CalcPanel ({ onClose }) {
  const overlay = document.createElement('div')
  overlay.className = 'cp-overlay'
  overlay.addEventListener('click', e => { if (e.target === overlay) onClose() })

  const panel = document.createElement('div')
  panel.className = 'cp-panel'

  const title = document.createElement('h2')
  title.className = 'cp-title'
  title.textContent = 'Quick Charge Calc'
  panel.appendChild(title)

  const field = (label, control) => {
    const el = document.createElement('label'); el.className = 'cp-cell'
    const caption = document.createElement('span'); caption.className = 'cp-cap'; caption.textContent = label
    el.appendChild(caption); el.appendChild(control)
    return el
  }
  const input = (placeholder, mode = 'decimal', type = 'number') => {
    const el = document.createElement('input')
    el.type = type; el.inputMode = mode; el.className = 'cp-input'; el.placeholder = placeholder
    return el
  }
  const row = (...cells) => {
    const el = document.createElement('div'); el.className = 'cp-row'
    cells.forEach(c => el.appendChild(c))
    return el
  }

  const ft1 = input('—'); const ft2 = input('—'); const total = input('—')
  panel.appendChild(row(field('FT1 (cable mark)', ft1), field('FT2 (cable mark)', ft2)))
  const or = document.createElement('div'); or.className = 'cp-or'
  const orText = document.createElement('span'); orText.textContent = 'or'; or.appendChild(orText)
  panel.appendChild(or)
  panel.appendChild(field('Total lineset ft', total))

  const makerSel = document.createElement('select'); makerSel.className = 'cp-input'
  const makerText = input('Type brand…', 'text', 'text'); makerText.hidden = true
  const makerBox = document.createElement('div'); makerBox.className = 'cp-maker'
  makerBox.appendChild(makerSel); makerBox.appendChild(makerText)
  const lengthSel = document.createElement('select'); lengthSel.className = 'cp-input'
  const makerCell = field('Manufacturer', makerBox); makerCell.classList.add('cp-cell--wide')
  const factoryCell = field('Factory len', lengthSel)
  panel.appendChild(row(makerCell, factoryCell))

  const select = (values, label, blank) => {
    const el = document.createElement('select'); el.className = 'cp-input'
    ;[...(blank ? [['', '—']] : []), ...values.map(value => [String(value), label(value)])].forEach(([value, text]) => {
      const opt = document.createElement('option'); opt.value = value; opt.textContent = text
      el.appendChild(opt)
    })
    return el
  }
  const tonSel = select(TONNAGES, ton => `${ton} ton`, true)
  const liquidSel = select(LIQUID_ODS, od => od, false)
  const suctionSel = select(SUCTION_ODS, od => od, true)
  const tonCell = field('Tonnage', tonSel); const liquidCell = field('Liquid OD', liquidSel); const suctionCell = field('Suction OD', suctionSel)
  const sizeRow = row(tonCell, liquidCell, suctionCell)
  panel.appendChild(sizeRow)

  const ozft = input('0.6'); const refIn = input('R-…', 'text', 'text'); const lengthIn = input('ft')
  const ozCell = field('oz / ft', ozft); const refCell = field('Refrigerant', refIn); const lenCell = field('Length ft', lengthIn)
  const extraRow = row(ozCell, refCell, lenCell)
  panel.appendChild(extraRow)

  const breakdown = document.createElement('div'); breakdown.className = 'cp-breakdown'
  panel.appendChild(breakdown)

  const closeBtn = document.createElement('button')
  closeBtn.className = 'cp-close-btn'; closeBtn.textContent = 'Close'
  closeBtn.addEventListener('click', onClose)
  panel.appendChild(closeBtn)

  // undefined until the cached catalog is read; null when it has no rules.
  let rules
  const isNew = () => makerSel.value === '__new'
  const isCustom = () => lengthSel.value === '__custom'
  const currentRule = () => (isNew() ? null : (rules ?? []).find(rule => rule.manufacturer === makerSel.value) ?? null)

  function fillMakers () {
    makerSel.innerHTML = ''
    ;[...(rules ?? []).map(rule => [rule.manufacturer, rule.manufacturer]), ['__new', '+ New']].forEach(([value, text]) => {
      const opt = document.createElement('option'); opt.value = value; opt.textContent = text
      makerSel.appendChild(opt)
    })
  }
  function fillLengths (selected) {
    lengthSel.innerHTML = ''
    lengthOptions(selected).forEach(ft => {
      const opt = document.createElement('option'); opt.value = String(ft); opt.textContent = `${ft} ft`
      lengthSel.appendChild(opt)
    })
    const custom = document.createElement('option'); custom.value = '__custom'; custom.textContent = '+ Custom'
    lengthSel.appendChild(custom)
    lengthSel.value = selected != null ? String(selected) : '__custom'
  }
  // A manufacturer's defaults: its factory length, Liquid 3/8, no Suction or Tonnage.
  function selectMaker (name) {
    makerSel.value = name
    const rule = currentRule()
    fillLengths(rule ? Number(rule.default_factory_length_ft) : 15)
    liquidSel.value = DEFAULT_LIQUID_OD; suctionSel.value = ''; tonSel.value = ''
  }

  function line (text, strong) {
    const el = document.createElement('div')
    el.append(text)
    if (strong != null) { const b = document.createElement('b'); b.textContent = strong; el.appendChild(b) }
    return el
  }
  function note (text) {
    const el = document.createElement('div'); el.className = 'cp-warn'; el.textContent = text
    breakdown.appendChild(el)
  }
  const ozText = oz => `${minus(oz)} oz`

  function update () {
    const rule = currentRule()
    const needs = ruleInputs(rule)
    makerSel.hidden = isNew(); makerText.hidden = !isNew()
    factoryCell.hidden = !needs.factoryLength
    tonCell.hidden = !needs.tonnage; liquidCell.hidden = !needs.liquid; suctionCell.hidden = !needs.suction
    sizeRow.hidden = !needs.liquid
    ozCell.hidden = !isNew(); refCell.hidden = !isNew(); lenCell.hidden = !(needs.factoryLength && isCustom())
    extraRow.hidden = !isNew() && lenCell.hidden

    const length = calcLength({ ft1: ft1.value, ft2: ft2.value, total: total.value })
    total.placeholder = length.fromMarks ? `= ${length.marksFt} ft` : '—'
    const result = chargeAdjust({
      rule,
      totalFt: length.totalFt,
      factoryLengthFt: isCustom() ? lengthIn.value : lengthSel.value,
      liquidOd: liquidSel.value,
      suctionOd: suctionSel.value,
      tonnage: tonSel.value,
      ozPerFt: ozft.value,
    })
    const refrigerant = isNew() ? refIn.value.trim() : rule?.refrigerant ?? ''

    breakdown.innerHTML = ''
    if (rules === null && result.status !== 'ok') { note('Charge rules not loaded — connect once to update.'); return }
    if (result.status === 'pending') { breakdown.appendChild(line('—')); return }
    if (length.fromMarks) breakdown.appendChild(line(`|${ft1.value} − ${ft2.value}| = ${length.totalFt} ft`))
    if (result.status === 'none') {
      note({
        'no-rate': 'No manufacturer rate for this line size.',
        'not-in-table': 'Line size not in Daikin table.',
        'beyond-table': 'Beyond manufacturer table.',
      }[result.reason])
      return
    }

    if (result.method === 'absolute') {
      breakdown.appendChild(line(`${result.rate} oz/ft × ${result.lengthFt} ft − ${result.credit} oz/ft × ${result.factoryFt} ft = `, ozText(result.oz)))
    } else if (result.method === 'table') {
      const { tonnage, liquidOd, suctionOd, lengthFt } = result.table
      breakdown.appendChild(line(`${rule.manufacturer} table ${tonnage} ton ${liquidOd}×${suctionOd} @ ${lengthFt} ft = `, ozText(result.oz)))
    } else {
      breakdown.appendChild(line(`${length.totalFt} ft − ${result.factoryFt} ft = `, `${minus(result.extraFt)} ft ${result.extraFt < 0 ? 'short' : 'extra'}`))
      if (result.extraFt > 0) breakdown.appendChild(line(`${result.rate} oz/ft × ${result.extraFt} ft = `, ozText(result.oz)))
    }
    const big = document.createElement('div'); big.className = 'cp-result'
    big.textContent = result.oz < 0 ? `Remove ${Math.abs(result.oz)} oz` : `${signed(result.oz)} oz`
    if (refrigerant) { const badge = document.createElement('span'); badge.className = 'cp-ref'; badge.textContent = refrigerant; big.appendChild(badge) }
    breakdown.appendChild(big)
    if (result.oz === 0) note('Within factory length — no adjustment.')
    if (result.longLine) note("Long line — check the manufacturer's long-line requirements.")
  }

  // FT1/FT2 and Total are mutually exclusive: typing one clears the other.
  ;[ft1, ft2].forEach(el => el.addEventListener('input', () => { total.value = ''; update() }))
  total.addEventListener('input', () => { ft1.value = ''; ft2.value = ''; update() })
  makerSel.addEventListener('change', () => {
    if (isNew()) { update(); makerText.focus(); return }
    selectMaker(makerSel.value)
    update()
  })
  lengthSel.addEventListener('change', () => { update(); if (isCustom()) lengthIn.focus() })
  ;[tonSel, liquidSel, suctionSel].forEach(el => el.addEventListener('change', update))
  ;[ozft, refIn, lengthIn, makerText].forEach(el => el.addEventListener('input', update))

  // Rules come from the cached catalog (app.js preloadCatalog); a cache from
  // before Calc v3 has none, and the Calc says so instead of breaking.
  getCatalog('charge-rules').catch(() => null).then(cached => {
    rules = Array.isArray(cached) && cached.length ? cached : null
    fillMakers()
    selectMaker(rules ? rules[0].manufacturer : '__new')
    update()
  })
  fillMakers()
  selectMaker('__new')
  update()

  overlay.appendChild(panel)
  return overlay
}

export const calcPanelStyles = `
  .cp-overlay {
    position: fixed;
    inset: 0;
    background: var(--fo-scrim);
    z-index: 100;
  }

  .cp-panel {
    position: fixed;
    right: var(--space-4, 16px);
    bottom: calc(56px + env(safe-area-inset-bottom, 0px) + var(--space-3, 12px));
    width: min(340px, calc(100vw - 32px));
    max-height: calc(100vh - 56px - env(safe-area-inset-bottom, 0px) - 40px);
    overflow-y: auto;
    background: var(--fo-panel, var(--surface-1));
    border-radius: var(--fo-radius, 12px);
    box-shadow: var(--fo-shadow-card);
    padding: var(--space-4, 16px);
    display: flex;
    flex-direction: column;
    gap: var(--space-2, 8px);
  }

  .cp-title {
    font-size: var(--text-md, 15px);
    font-weight: 500;
    color: var(--fo-ink, var(--text-primary));
  }

  .cp-row { display: flex; gap: var(--space-2, 8px); }
  .cp-row[hidden], .cp-cell[hidden] { display: none; }
  .cp-cell { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
  .cp-cell--wide { flex: 1.4; }

  .cp-cap {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: .05em;
    text-transform: uppercase;
    color: var(--fo-ink-soft, var(--text-muted));
    white-space: nowrap;
  }

  .cp-input {
    width: 100%;
    min-width: 0;
    height: 40px;
    background: var(--fo-well);
    border: none;
    box-shadow: var(--fo-shadow-well);
    border-radius: var(--fo-radius-sm, 6px);
    color: var(--fo-ink, var(--text-primary));
    font-family: var(--fo-font-mono);
    font-size: var(--text-base, 14px);
    font-weight: 600;
    padding: 0 10px;
    outline: none;
    -webkit-appearance: none;
    appearance: none;
  }
  .cp-input[hidden] { display: none; }

  .cp-or {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 4px 4px 0;
    color: var(--fo-ink-soft, var(--text-muted));
    font-family: var(--fo-font-mono);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: .1em;
  }
  .cp-or::before, .cp-or::after { content: ""; flex: 1; height: 1px; background: var(--fo-ink-soft); opacity: .3; }

  .cp-breakdown {
    padding: 10px 12px;
    border-radius: var(--fo-radius-sm, 6px);
    background: var(--fo-well);
    box-shadow: var(--fo-shadow-well);
    font-family: var(--fo-font-mono);
    font-size: var(--text-xs, 12px);
    line-height: 1.6;
    color: var(--fo-ink, var(--text-primary));
  }
  .cp-breakdown b { color: var(--fo-accent-deep, var(--color-signal)); }

  .cp-result {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
    font-family: var(--fo-font-body);
    font-size: 24px;
    font-weight: 800;
    color: var(--fo-accent-deep, var(--color-signal));
  }

  .cp-ref {
    font-family: var(--fo-font-mono);
    font-size: 10px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 7px;
    background: var(--fo-panel);
    box-shadow: var(--fo-shadow-raised);
    color: var(--fo-ink);
  }

  .cp-warn { margin-top: 4px; color: var(--fo-no); font-weight: 600; }

  .cp-close-btn {
    background: var(--fo-well);
    box-shadow: var(--fo-shadow-well);
    border: none;
    border-radius: var(--fo-radius-sm, 6px);
    color: var(--fo-ink-soft, var(--text-muted));
    font-size: var(--text-sm, 13px);
    font-weight: 500;
    padding: 8px;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
`
