/**
 * guided/standalone.js
 * Entry of the standalone Guided page (docs/fieldops/GUIDED-SPEC.md, Hosting).
 * Mounts the module with no call (picker first, catalog snapshot) and, on the
 * published HTTPS site, registers the page's own service worker so it opens
 * offline. Dev servers (http) never register it.
 */

import { mount } from './guided.js'

mount(document.getElementById('guided'), { standalone: true })

if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(err => console.error('Guided service worker:', err))
}

// Keep the page clear of the host's badge while it is on the page (none offline).
const badge = () => document.body.classList.toggle('host-badge', Boolean(document.getElementById('nl-badge-frame')))
new MutationObserver(badge).observe(document.body, { childList: true })
badge()
