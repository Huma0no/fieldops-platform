/**
 * sw.js — Field Ops PWA Service Worker
 *
 * Cache strategy:
 *   - App shell (HTML, CSS, JS): Cache First
 *   - Catalog API responses: Cache First with background revalidation
 *   - All other API calls: Network First (never serve stale visit data)
 *   - Sync and auth endpoints: Network Only
 *
 * SHELL_CACHE is stamped by `npm run pwa:version` with a hash of the shell
 * assets; a test fails when the stamp is stale. Do not edit it by hand.
 */

const SHELL_CACHE  = 'fieldops-shell-90102cc29e18'
const CATALOG_CACHE = 'fieldops-catalog-v1'

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/app.js',
  '/shared/api.js',
  '/src/screens/auth.js',
  '/src/screens/my-calls.js',
  '/src/screens/lobby.js',
  '/src/screens/workspace.js',
  '/src/screens/reports.js',
  '/src/screens/chat.js',
  '/src/screens/settings.js',
  '/src/screens/pay.js',
  '/src/screens/transfers.js',
  '/src/screens/transfers-incoming.js',
  '/src/components/job-card.js',
  '/src/components/nav-bar.js',
  '/src/components/home-tabs.js',
  '/src/components/badge.js',
  '/src/components/calc-panel.js',
  '/src/components/receipt.js',
  '/src/components/correction-modal.js',
  '/src/components/menu-sheet.js',
  '/src/components/notifications.js',
  '/src/lib/db.js',
  '/src/lib/sync.js',
  '/src/lib/queue.js',
  '/src/lib/pending-starts.mjs',
  '/src/lib/photo-upload.mjs',
  '/src/lib/report-download.mjs',
  '/src/lib/receipt.mjs',
  '/src/lib/zip.mjs',
  '/src/lib/cancel-confirmation.mjs',
  '/src/lib/cancel-justification.mjs',
  '/src/lib/completion-submission.mjs',
  '/src/lib/job-card-actions.mjs',
  '/src/lib/menu-badge.mjs',
  '/src/lib/my-calls-visit.mjs',
  '/src/lib/workspace-visit.mjs',
  '/src/lib/acc-fix.mjs',
  '/src/lib/company-form.mjs',
  '/src/lib/report-share.mjs',
  '/src/lib/lineset.mjs',
  '/src/lib/session-boot.mjs',
  '/src/lib/guided-context.mjs',
  '/src/vendor/exifr-lite.mjs',
  '/src/screens/guided.js',
  '/shared/i18n.js',
  '/shared/pricing.mjs',
  '/shared/money.mjs',
  '/shared/tokens.css',
  '/guided/guided.js',
  '/guided/shared/i18n.js',
  '/guided/src/camera.mjs',
  '/guided/src/catalog.mjs',
  '/guided/src/compose.mjs',
  '/guided/src/context.mjs',
  '/guided/src/ficha.mjs',
  '/guided/src/guide.mjs',
  '/guided/src/layout.mjs',
  '/guided/src/model.mjs',
  '/guided/src/picker.mjs',
  '/guided/src/profile-key.mjs',
  '/guided/src/profiles.mjs',
  '/guided/src/render.mjs',
  '/guided/data/catalog.snapshot.json',
  '/guided/data/profiles/index.json',
  '/guided/data/profiles/ewc-ut3000.json',
  '/guided/data/profiles/ewc-dapc.json',
  '/guided/data/profiles/ewc-sbd2.json',
  '/guided/data/profiles/ewc-damper.json',
  '/guided/data/profiles/daikin-one.json',
  '/guided/data/profiles/daikin.furnace.communicating.2.json',
  '/guided/data/profiles/daikin.coil.communicating.json',
  '/guided/data/profiles/daikin.condenser.communicating.variable.json',
  '/guided/data/profiles/ewc-sas.json',
  '/guided/data/profiles/xfmr-dedicated.json',
  '/guided/data/profiles/pressure-taps.json',
  '/guided/data/profiles/fin180p.json',
  '/guided/data/profiles/fin6-md.json',
  '/guided/data/profiles/aprilaire-8145.json',
  '/guided/data/profiles/float-switch.json',
  '/guided/data/profiles/chpea-xfmr.json',
  '/guided/data/profiles/goodman.furnace.conventional.1.json',
  '/guided/data/profiles/goodman.coil.conventional.json',
  '/guided/data/profiles/goodman.condenser.conventional.1.json',
  '/guided/data/profiles/goodman.condenser.conventional.2.json',
  '/guided/data/profiles/honeywell-pro-wallplate.json',
  '/guided/data/profiles/ecobee.json',
  '/guided/data/profiles/honeywell-dh90.json',
  '/guided/data/profiles/lennox.furnace.conventional.1.a.json',
  '/guided/data/profiles/lennox.furnace.conventional.1.b.json',
  '/guided/data/profiles/lennox.furnace.conventional.1.c.json',
  '/guided/data/profiles/lennox.furnace.conventional.2.d.json',
  '/guided/data/profiles/lennox.furnace.conventional.1.e.json',
  '/guided/data/profiles/lennox.furnace.conventional.2.f.json',
  '/guided/data/profiles/lennox.coil.conventional.json',
  '/guided/data/profiles/lennox.condenser.conventional.1.json',
  '/guided/data/profiles/rds-27a02.json',
  '/guided/data/profiles/trane.furnace.conventional.1.json',
  '/guided/data/profiles/trane.coil.conventional.json',
  '/guided/data/profiles/trane.condenser.conventional.1.json',
  '/guided/data/profiles/trane-mcb.json',
  '/guided/data/profiles/honeywell-hz322.json',
  '/guided/data/profiles/honeywell-dats.json',
  '/guided/data/profiles/honeywell-damper.json',
  '/guided/data/rules/index.json',
  '/guided/data/rules/zoning.ewc-ut3000.json',
  '/guided/data/rules/hub.daikin-furnace.json',
  '/guided/data/rules/bus.communicating.zoned.json',
  '/guided/data/rules/bus.communicating.direct.json',
  '/guided/data/rules/thermostat.communicating.zoned.json',
  '/guided/data/rules/thermostat.communicating.direct.json',
  '/guided/data/rules/zoning.ewc-damper.json',
  '/guided/data/rules/dapc.ewc.json',
  '/guided/data/rules/bypass.ewc-sbd2.json',
  '/guided/data/rules/power.chpea-xfmr.json',
  '/guided/data/rules/freshair.furnace-24v.json',
  '/guided/data/rules/float-switch.daikin-condensate.json',
  '/guided/data/rules/zoning.ewc-sas.json',
  '/guided/data/rules/zoning.xfmr-dedicated.json',
  '/guided/data/rules/power.chpea-xfmr-primary.json',
  '/guided/data/rules/power.xfmr-dedicated-piggyback.json',
  '/guided/data/rules/freshair.conventional.json',
  '/guided/data/rules/jumper.goodman.single-stage.json',
  '/guided/data/rules/jumper.goodman.two-stage.json',
  '/guided/data/rules/hub.goodman-furnace.json',
  '/guided/data/rules/thermostat.conventional.r.json',
  '/guided/data/rules/thermostat.conventional.json',
  '/guided/data/rules/thermostat.conventional.stage2.json',
  '/guided/data/rules/outdoor.conventional.json',
  '/guided/data/rules/outdoor.conventional.stage2.json',
  '/guided/data/rules/float-switch.conventional.json',
  '/guided/data/rules/dehum.thermostat-acc.json',
  '/guided/data/rules/coil.refrigerant-sensor.json',
  '/guided/data/rules/hub.lennox-furnace.a.json',
  '/guided/data/rules/hub.lennox-furnace.b.json',
  '/guided/data/rules/hub.lennox-furnace.c.json',
  '/guided/data/rules/hub.lennox-furnace.d.json',
  '/guided/data/rules/hub.lennox-furnace.e.json',
  '/guided/data/rules/hub.lennox-furnace.f.json',
  '/guided/data/rules/rds.indoor.json',
  '/guided/data/rules/thermostat.rds.r.json',
  '/guided/data/rules/thermostat.rds.json',
  '/guided/data/rules/outdoor.rds.json',
  '/guided/data/rules/coil.rds-sensor.json',
  '/guided/data/rules/float-switch.rds.json',
  '/guided/data/rules/hub.trane-furnace.json',
  '/guided/data/rules/mcb.trane.json',
  '/guided/data/rules/thermostat.trane.r.json',
  '/guided/data/rules/thermostat.trane.json',
  '/guided/data/rules/outdoor.trane.json',
  '/guided/data/rules/coil.trane-sensor.json',
  '/guided/data/rules/float-switch.trane.json',
  '/guided/data/rules/zoning.honeywell-hz322.json',
  '/guided/data/rules/equip.hz322-goodman.json',
  '/guided/data/rules/equip.hz322-goodman.stage2.json',
  '/guided/data/rules/thermostat.hz322.json',
  '/guided/data/rules/zoning.hz322-damper.json',
  '/guided/data/rules/zoning.hz322-dats.json',
  '/guided/data/rules/zoning.hz322-xfmr.json',
]

const CATALOG_PATHS = [
  '/api/catalog/items',
  '/api/catalog/equipment',
  '/api/catalog/manufacturers',
  '/api/catalog/item-relations',
  '/api/catalog/services',
]

const NETWORK_ONLY_PATHS = [
  '/api/auth/',
  '/api/sync/',
]

const REFRESH_ON_INSTALL = new Set([
  '/app.js',
  '/src/screens/reports.js',
  '/src/lib/completion-submission.mjs',
  '/src/screens/lobby.js',
  '/src/screens/transfers-incoming.js',
])

// ── Install: pre-cache the app shell ──────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(cache =>
      Promise.all(
        SHELL_ASSETS.map(async asset => {
          try {
            const isStyle = asset.endsWith('.css')
            if (!REFRESH_ON_INSTALL.has(asset)) {
              const existing = await cache.match(asset)
              if (existing && existing.ok && (!isStyle || (existing.headers.get('content-type') || '').includes('text/css'))) {
                return
              }
            }
            // A new shell version must not be filled from the HTTP cache.
            const req = isStyle
              ? new Request(asset, { cache: 'reload', headers: { Accept: 'text/css,*/*;q=0.1' } })
              : new Request(asset, { cache: 'reload' })
            const res = await fetch(req)
            if (res.ok && (!isStyle || (res.headers.get('content-type') || '').includes('text/css'))) {
              await cache.put(asset, res)
            }
          } catch (_) {
            // Keep install resilient if an individual asset fetch fails offline
          }
        })
      )
    )
  )
  self.skipWaiting()
})

// ── Activate: remove old caches ───────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    const staleKeys = keys.filter(k => k !== SHELL_CACHE && k !== CATALOG_CACHE)
    await Promise.all(staleKeys.map(k => caches.delete(k)))
    await self.clients.claim()
  })())
})

// ── Fetch: route by strategy ──────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)

  // Non-GET or cross-origin: pass through
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return
  }

  // Vite dev client and internal paths: pass through without caching
  if (
    url.pathname.startsWith('/@vite/') ||
    url.pathname.startsWith('/@fs/') ||
    url.pathname.startsWith('/node_modules/') ||
    // Dispatch shares the pilot server's origin; this worker never serves it.
    url.pathname.startsWith('/dispatch/')
  ) {
    return
  }

  // Network Only: auth + sync endpoints
  if (NETWORK_ONLY_PATHS.some(p => url.pathname.startsWith(p))) {
    return
  }

  // Catalog API: Cache First with background revalidation
  if (CATALOG_PATHS.some(p => url.pathname === p)) {
    event.respondWith(catalogStrategy(request))
    return
  }

  // App shell assets: Cache First
  if (!url.pathname.startsWith('/api/')) {
    event.respondWith(shellStrategy(request))
    return
  }

  // All other API calls: Network First
  event.respondWith(networkFirst(request))
})

async function shellStrategy (request) {
  const url = new URL(request.url)
  const isStyle = request.destination === 'style' || url.pathname.endsWith('.css')
  const isValidResponse = res =>
    res && res.ok && (!isStyle || (res.headers.get('content-type') || '').includes('text/css'))

  const cached = (await caches.match(request)) ?? (await caches.match(url.pathname))
  if (isValidResponse(cached)) {
    return cached
  }

  const fetchReq = isStyle
    ? new Request(request.url, { headers: { Accept: 'text/css,*/*;q=0.1' } })
    : request

  try {
    const response = await fetch(fetchReq)
    if (isValidResponse(response)) {
      const cache = await caches.open(SHELL_CACHE)
      await cache.put(url.pathname, response.clone())
    }
    return response
  } catch (err) {
    if (cached) return cached
    throw err
  }
}

async function catalogStrategy (request) {
  const cache  = await caches.open(CATALOG_CACHE)
  const cached = await cache.match(request)
  const fetchPromise = fetch(request).then(async response => {
    if (response.ok) {
      // Versioned catalog requests (?v=) replace older copies of the same path.
      const path = new URL(request.url).pathname
      const stale = (await cache.keys()).filter(key => new URL(key.url).pathname === path && key.url !== request.url)
      await Promise.all(stale.map(key => cache.delete(key)))
      await cache.put(request, response.clone())
    }
    return response
  })
  return cached ?? fetchPromise
}

// D5-01: the page's own time limit does not end this copy of the request, and
// dead ones use up the browser's connections. The limit covers only the wait
// for the server to answer; a slow download that has started is not cut.
const ANSWER_TIMEOUT_MS = 10_000

async function fetchAnswered (request) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ANSWER_TIMEOUT_MS)
  try {
    return await fetch(request, { signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function networkFirst (request) {
  try {
    const response = await fetchAnswered(request)
    return response
  } catch (_) {
    const cached = await caches.match(request)
    if (cached) return cached
    return new Response(
      JSON.stringify({ error: 'Offline and no cached response available.' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )
  }
}
