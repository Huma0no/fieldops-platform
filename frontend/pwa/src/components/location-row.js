/**
 * components/location-row.js
 * The call-location row, shared by the My Calls card and the Workspace header
 * (MY-CALLS-SPEC, Location row; WORKSPACE-SHELL, Header): "Mark location", or
 * the saved location, which opens View in Maps / Mark again / Cancel.
 */
import { markCallLocation } from '../lib/call-location.mjs'
import { locationTime, mapsUrl } from '../lib/photo-location.mjs'
import { t } from '../../../shared/i18n.js'

export function LocationRow ({ visitId, getLocation, onLocation }) {
  function build () {
    const row = document.createElement('button')
    row.type = 'button'
    const location = getLocation()
    row.className = `loc-row${location ? '' : ' loc-row--none'}`
    row.textContent = location
      ? t('myCalls.location.saved', { time: locationTime(location.capturedAt) })
      : t('myCalls.location.mark')
    row.addEventListener('click', e => {
      e.stopPropagation()
      if (location) showChoice(row)
      else capture(row, false)
    })
    return row
  }

  async function capture (row, replace) {
    row.disabled = true
    row.textContent = t('myCalls.location.locating')
    const location = await markCallLocation(visitId, { replace, current: getLocation() })
      .catch(err => { console.error('Location capture failed:', err); return null })
    if (location) onLocation(location)
    const next = build()
    if (!location) {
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
    width: min(420px, 100%);
    padding: 16px 16px calc(16px + env(safe-area-inset-bottom));
    border-radius: var(--fo-radius-md) var(--fo-radius-md) 0 0;
    background: var(--fo-panel);
    box-shadow: var(--fo-shadow-card);
  }
  .loc-choice-btn {
    min-height: 44px;
    border: none;
    border-radius: var(--fo-radius-sm);
    background: var(--fo-panel);
    box-shadow: var(--fo-shadow-raised);
    color: var(--fo-ink);
    font-family: var(--fo-font-body);
    font-size: 15px;
    cursor: pointer;
  }
  .loc-choice-btn--cancel { color: var(--fo-ink-soft); box-shadow: none; }
`
