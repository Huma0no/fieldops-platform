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
