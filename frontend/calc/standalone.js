/**
 * calc/standalone.js
 * Entry of the standalone Quick Charge Calc page (docs/fieldops/CALC-SPEC.md,
 * Hosting). Loads the shipped charge rules snapshot into the same local cache
 * FieldOps uses, mounts the Calc panel as a full page and, on the published
 * HTTPS site, registers the page's own service worker so it opens offline.
 * Dev servers (http) never register it.
 */

import { setCatalog } from './src/lib/db.js'
import { CalcPanel, calcPanelStyles } from './src/components/calc-panel.js'

const style = document.createElement('style')
style.textContent = calcPanelStyles
document.head.appendChild(style)

try {
  const rules = await fetch('./data/charge-rules.snapshot.json').then(res => res.json())
  await setCatalog('charge-rules', rules)
} catch (err) {
  console.error('Calc charge rules:', err) // the panel then says the rules are not loaded
}
document.getElementById('calc').appendChild(CalcPanel({ onClose () {} }))

if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(err => console.error('Calc service worker:', err))
}

// Keep the page clear of the host's badge while it is on the page (none offline).
const badge = () => document.body.classList.toggle('host-badge', Boolean(document.getElementById('nl-badge-frame')))
new MutationObserver(badge).observe(document.body, { childList: true })
badge()
