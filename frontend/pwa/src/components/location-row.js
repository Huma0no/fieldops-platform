/**
 * Call Location Row / Inline Pin Component
 *
 * Role: Shared call-location trigger for My Calls (`compact: true` pin icon
 * inline with address) and the Workspace header (full row by default). Shows
 * `View in Maps / Mark again / Cancel` when saved, or captures GPS when empty.
 *
 * Guardrails: Always calls `e.stopPropagation()` so tapping the pin never
 * expands a card or opens Workspace. Keeps default mode unchanged when
 * `compact` is false/omitted.
 */

import { markCallLocation } from '../lib/call-location.mjs'
import { locationTime, mapsUrl } from '../lib/photo-location.mjs'
import { t } from '../../../shared/i18n.js'

const PIN_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>'

export function LocationRow ({ visitId, getLocation, onLocation, compact = false }) {
  function build () {
    const row = document.createElement('button')
    row.type = 'button'
    const location = getLocation()
    if (compact) {
      row.className = `loc-pin${location ? ' loc-pin--saved' : ''}`
      row.innerHTML = PIN_SVG
      row.setAttribute('aria-label', location
        ? t('myCalls.location.saved', { time: locationTime(location.capturedAt) })
        : t('myCalls.location.mark'))
      row.title = location
        ? t('myCalls.location.saved', { time: locationTime(location.capturedAt) })
        : t('myCalls.location.mark')
    } else {
      row.className = `loc-row${location ? '' : ' loc-row--none'}`
      row.textContent = location
        ? t('myCalls.location.saved', { time: locationTime(location.capturedAt) })
        : t('myCalls.location.mark')
    }
    row.addEventListener('click', e => {
      e.stopPropagation()
      if (location) showChoice(row)
      else capture(row, false)
    })
    return row
  }

  async function capture (row, replace) {
    row.disabled = true
    if (!compact) row.textContent = t('myCalls.location.locating')
    else row.classList.add('loc-pin--busy')
    const location = await markCallLocation(visitId, { replace, current: getLocation() })
      .catch(err => { console.error('Location capture failed:', err); return null })
    if (location) onLocation(location)
    const next = build()
    if (!location && !compact) {
      next.textContent = t('myCalls.location.failed')
      setTimeout(() => { if (next.isConnected) next.replaceWith(build()) }, 4000)
    }
    row.replaceWith(next)
  }

  function showChoice (row) {
    const overlay = document.createElement('div')
    overlay.className = 'loc-choice-overlay'
    const sheet = document.createElement('div')
    sheet.className = 'loc-choice'
    const close = () => overlay.remove()
    const option = (label, fn, cls = '') => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `loc-choice-btn${cls}`
      btn.textContent = label
      btn.addEventListener('click', e => { e.stopPropagation(); close(); fn() })
      sheet.appendChild(btn)
    }
    option(t('myCalls.location.view'), () => window.open(mapsUrl(getLocation()), '_blank'))
    option(t('myCalls.location.again'), () => capture(row, true))
    option(t('myCalls.location.cancel'), () => {}, ' loc-choice-btn--cancel')
    overlay.addEventListener('click', e => { e.stopPropagation(); if (e.target === overlay) close() })
    overlay.appendChild(sheet)
    document.body.appendChild(overlay)
  }

  return build()
}

export const locationRowStyles = `
  .loc-row {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 44px;
    margin: 0;
    padding: 0;
    border: none;
    background: none;
    text-align: left;
    font-family: var(--fo-font-mono);
    font-size: 11px;
    letter-spacing: 0.03em;
    color: var(--fo-ink-soft);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .loc-row--none { color: var(--color-plasma); font-weight: 700; }
  .loc-row:disabled { cursor: default; }

  .loc-pin {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    min-width: 36px;
    min-height: 36px;
    padding: 6px;
    margin: -6px -4px -6px 0;
    border: none;
    border-radius: 9999px;
    background: none;
    color: var(--fo-ink-soft);
    opacity: 0.65;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .loc-pin--saved { color: var(--fo-accent); opacity: 1; }
  .loc-pin--busy  { opacity: 0.35; }
  .loc-pin:disabled { cursor: default; }

  .loc-choice-overlay {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    background: var(--fo-scrim);
  }
  .loc-choice {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
    max-width: 480px;
    padding: 16px 16px calc(16px + env(safe-area-inset-bottom, 0px));
    background: var(--fo-panel);
    border-radius: var(--fo-radius) var(--fo-radius) 0 0;
    box-shadow: var(--fo-shadow-card);
  }
  .loc-choice-btn {
    min-height: 48px;
    border: none;
    border-radius: var(--fo-radius-sm);
    background: var(--fo-tile);
    box-shadow: var(--fo-shadow-raised);
    color: var(--fo-ink);
    font-family: var(--fo-font-body);
    font-size: var(--text-base);
    font-weight: 700;
    cursor: pointer;
  }
  .loc-choice-btn--cancel { color: var(--fo-ink-soft); }
`
