describe('Local Visit Draft seeding', () => {
  let createLocalVisitDraft
  let confirmedLocalCancelVisitIds
  let consumeConfirmedCancelForVisit
  let discardLegacyUnconfirmedCancelOrigin
  let hasServiceSelection
  let isConfirmedLocalVisitDraftCancelMode
  let migrateLegacyConfirmedCancelMode
  let seedLocalVisitDraft
  let enterLocalVisitDraftCancelMode
  let svc

  beforeAll(async () => {
    svc = await import('../frontend/pwa/src/lib/workspace-visit.mjs')
    ;({ confirmedLocalCancelVisitIds, consumeConfirmedCancelForVisit, createLocalVisitDraft, discardLegacyUnconfirmedCancelOrigin, enterLocalVisitDraftCancelMode, hasServiceSelection, isConfirmedLocalVisitDraftCancelMode, migrateLegacyConfirmedCancelMode, seedLocalVisitDraft } = svc)
  })

  it('creates one canonical draft from server detail with persisted item and Weigh-In fields', () => {
    const detail = {
      id: 'visit-1', status: 'assigned', updatedAt: '2026-08-18T10:00:00.000Z',
      notes: 'Existing field note', totalPrice: 15,
      address: { street: '100 Main St' }, systems: [{ systemNumber: 1, outdoorModel: 'COND-1' }],
      items: [{
        id: 'item-1', itemName: 'Other', category: 'accessory', description: 'Drain elbow',
        quantity: 2, price: 15, techSupplied: true,
      }],
      weighInData: [{ systemNumber: 1, linesetLength: 35, factoryLineConfig: 'STANDARD-25' }],
    }

    const draft = createLocalVisitDraft(detail, { catalogVersion: 'v2', now: '2026-08-18T11:00:00.000Z' })

    expect(draft).toMatchObject({
      id: 'visit-1', draftSchemaVersion: 1, lifecycle: 'draft', dirty: false,
      notes: 'Existing field note', totalPrice: 15, serverUpdatedAt: '2026-08-18T10:00:00.000Z',
    })
    expect(draft._items).toEqual([{
      id: 'item-1', item_name: 'Other', category: 'accessory', description: 'Drain elbow',
      quantity: 2, price: 15, tech_supplied: true,
    }])
    expect(draft._weighInData).toEqual([{ systemNumber: 1, linesetLength: 35, factoryLineConfig: 'STANDARD-25' }])
  })

  it('preserves NULL price for thermostat items in local draft while keeping billable item prices', () => {
    const detail = {
      id: 'visit-tstat',
      items: [
        { id: 'item-tstat', itemName: 'S1200', category: 'thermostat', quantity: 2, price: null, techSupplied: true },
        { id: 'item-acc', itemName: 'FIN180P', category: 'accessory', quantity: 1, price: 10, techSupplied: false },
      ],
    }

    const draft = createLocalVisitDraft(detail, { now: '2026-08-18T11:00:00.000Z' })

    expect(draft._items).toEqual([
      { id: 'item-tstat', item_name: 'S1200', category: 'thermostat', description: null, quantity: 2, price: null, tech_supplied: true },
      { id: 'item-acc', item_name: 'FIN180P', category: 'accessory', description: null, quantity: 1, price: 10, tech_supplied: false },
    ])
  })

  it('uses safe defaults for empty server work state', () => {
    const draft = createLocalVisitDraft({ id: 'visit-empty' }, { now: '2026-08-18T11:00:00.000Z' })

    expect(draft._items).toEqual([])
    expect(draft._weighInData).toEqual([])
    expect(draft.notes).toBe('')
    expect(draft._checklist).toEqual({})
    expect(isConfirmedLocalVisitDraftCancelMode(draft)).toBe(false)
  })

  it('does not infer Cancel from an empty Service, no items, or a zero total', () => {
    const draft = createLocalVisitDraft({ id: 'ordinary-empty', totalPrice: 0, items: [] })

    expect(draft._service).toMatchObject({ default: { ac: false, heat: false }, cancel: false })
    expect(isConfirmedLocalVisitDraftCancelMode(draft)).toBe(false)
  })

  it('identifies only the visit with a confirmed durable Cancel draft', () => {
    const draftA = createLocalVisitDraft({ id: 'visit-a' })
    const draftB = createLocalVisitDraft({ id: 'visit-b' })
    enterLocalVisitDraftCancelMode(draftA)

    const pendingIds = confirmedLocalCancelVisitIds([draftA, draftB])
    expect(pendingIds.has('visit-a')).toBe(true)
    expect(pendingIds.has('visit-b')).toBe(false)
  })

  it('consumes a My Calls Cancel confirmation only for its matching visit', () => {
    const entries = new Map([['workspace:cancelConfirmedVisitId', 'visit-a']])
    const storage = {
      getItem: key => entries.get(key) ?? null,
      removeItem: key => entries.delete(key),
    }

    expect(consumeConfirmedCancelForVisit(storage, 'visit-b')).toBe(false)
    expect(entries.get('workspace:cancelConfirmedVisitId')).toBe('visit-a')
    expect(consumeConfirmedCancelForVisit(storage, 'visit-a')).toBe(true)
    expect(entries.has('workspace:cancelConfirmedVisitId')).toBe(false)
  })

  it('discards the legacy global confirmation flag without applying it to a new visit', () => {
    const entries = new Map([['workspace:cancelConfirmed', 'true']])
    const storage = {
      getItem: key => entries.get(key) ?? null,
      removeItem: key => entries.delete(key),
    }

    expect(consumeConfirmedCancelForVisit(storage, 'new-visit')).toBe(false)
    expect(entries.size).toBe(0)
  })

  it('preserves an existing dirty draft instead of blindly reseeding it', () => {
    const existing = createLocalVisitDraft({ id: 'visit-dirty', notes: 'Local note' })
    existing.dirty = true

    expect(seedLocalVisitDraft(existing, { id: 'visit-dirty', notes: 'Server note' })).toBe(existing)
    expect(existing.notes).toBe('Local note')
  })

  it('hydrates Finish-only as the valid remaining Service selection', () => {
    const draft = createLocalVisitDraft({
      id: 'visit-finish',
      services: [{ serviceName: 'Finish', isFinish: true, isTemporarily: false, price: 0 }],
    })

    expect(draft._service).toMatchObject({ default: { finish: true, ac: false, heat: false, prestart: false }, driveRun: false })
    expect(svc.systemServiceName(draft._service.default)).toBe('Finish')
    expect(hasServiceSelection(draft._service)).toBe(true)
  })

  it('combines AC, Heat and Finish; Prestart is exclusive; Temporarily needs AC or Heat', () => {
    const service = svc.normalizeServiceState(null)
    const name = () => svc.systemServiceName(service.default)
    svc.tapService(service, null, 'finish')
    expect(name()).toBe('Finish')
    svc.tapService(service, null, 'temporarily')
    expect(service.default.temporarily).toBe(false)
    svc.tapService(service, null, 'ac')
    svc.tapService(service, null, 'heat')
    svc.tapService(service, null, 'temporarily')
    expect(name()).toBe('AC & Heat')
    expect(service.default).toMatchObject({ finish: true, temporarily: true })
    svc.tapService(service, null, 'prestart')
    expect(service.default).toEqual({ ac: false, heat: false, prestart: true, finish: false, temporarily: false })
    svc.tapService(service, null, 'ac')
    expect(service.default).toMatchObject({ ac: true, prestart: false })
    svc.tapService(service, null, 'ac')
    expect(name()).toBeNull()
  })

  it('applies the default to every system and keeps per-system overrides until reset', () => {
    const service = svc.normalizeServiceState(null)
    svc.tapService(service, null, 'ac')
    svc.tapService(service, 2, 'prestart')
    expect(svc.isCustomSystemService(service, 2)).toBe(true)
    expect(svc.serviceRowsFromState(service, [1, 2, 3])).toEqual([
      { systemNumber: 1, serviceName: 'AC', isFinish: false, isTemporarily: false },
      { systemNumber: 2, serviceName: 'Prestart', isFinish: false, isTemporarily: false },
      { systemNumber: 3, serviceName: 'AC', isFinish: false, isTemporarily: false },
    ])
    svc.resetSystemService(service, 2)
    expect(svc.serviceRowsFromState(service, [1, 2]).map(row => row.serviceName)).toEqual(['AC', 'AC'])
  })

  it('reports each system without a service, unless Drive Run covers the call', () => {
    const service = svc.normalizeServiceState(null)
    svc.tapService(service, 1, 'heat')
    expect(svc.missingServiceSystems(service, [1, 2, 3])).toEqual([2, 3])
    svc.setDriveRun(service, true)
    expect(service.overrides).toEqual({})
    expect(svc.missingServiceSystems(service, [1, 2, 3])).toEqual([])
    expect(svc.serviceRowsFromState(service, [1, 2])).toEqual([
      { systemNumber: null, serviceName: 'Drive Run', isFinish: false, isTemporarily: false },
    ])
    svc.tapService(service, null, 'ac')
    expect(service.driveRun).toBe(false)
  })

  it('hydrates per-system rows as a default plus the systems that differ', () => {
    const state = svc.serviceStateFromRows([
      { systemNumber: 1, serviceName: 'AC', isFinish: true, isTemporarily: false, price: 20 },
      { systemNumber: 2, serviceName: 'AC', isFinish: true, isTemporarily: false, price: 20 },
      { systemNumber: 3, serviceName: 'Prestart', isFinish: false, isTemporarily: false, price: 20 },
    ])
    expect(state.default).toMatchObject({ ac: true, finish: true })
    expect(Object.keys(state.overrides)).toEqual(['3'])
    expect(state.rows).toHaveLength(3)
  })

  it('reads the single-service shape of earlier drafts as the default selection', () => {
    const state = svc.normalizeServiceState({ ac: true, heat: false, finish: true, temporarily: false, twoSystems: true })
    expect(state).toMatchObject({ default: { ac: true, finish: true }, overrides: {}, driveRun: false, cancel: false })
  })

  it('enters local Cancel mode by clearing work while retaining Notes and Checklist', () => {
    const draft = {
      _service: { ac: true, heat: false, finish: true, temporarily: false },
      _items: [{ id: 'item-1', item_name: 'FIN180P', category: 'accessory' }],
      _weighInData: [{ systemNumber: 1, adjustedOz: 3 }],
      _weighInPhotos: { '1-SCALE': true },
      _weighinDone: true,
      totalPrice: 170,
      notes: 'Customer not present',
      _checklist: { gas_meter: 'no' },
    }

    enterLocalVisitDraftCancelMode(draft, '2026-08-19T12:00:00.000Z')

    expect(draft._service).toMatchObject({ cancel: true, driveRun: false, default: { ac: false, finish: false, temporarily: false } })
    expect(draft._items).toEqual([])
    expect(draft._weighInData).toEqual([])
    expect(draft._weighInPhotos).toEqual({})
    expect(draft._weighinDone).toBe(false)
    expect(draft.totalPrice).toBe(0)
    expect(draft._cancelMode).toEqual({ confirmed: true, confirmedAt: '2026-08-19T12:00:00.000Z' })
    expect(draft._activeStep).toBe('notes')
    expect(draft.notes).toBe('Customer not present')
    expect(draft._checklist).toEqual({ gas_meter: 'no' })
  })

  it('does not migrate a lone legacy origin flag into Cancel mode', () => {
    const draft = createLocalVisitDraft({ id: 'legacy-origin-only' })
    draft._cancelOriginated = true
    draft._activeStep = 'notes'

    expect(migrateLegacyConfirmedCancelMode(draft)).toBe(false)
    expect(isConfirmedLocalVisitDraftCancelMode(draft)).toBe(false)
    expect(discardLegacyUnconfirmedCancelOrigin(draft)).toBe(true)
    expect(draft._cancelOriginated).toBeUndefined()
    expect(draft._activeStep).toBe('service')
  })

  it('migrates a legacy draft only when it has both legacy Cancel indicators', () => {
    const draft = createLocalVisitDraft({ id: 'legacy-confirmed' })
    draft._cancelOriginated = true
    draft._service.cancel = true

    expect(migrateLegacyConfirmedCancelMode(draft)).toBe(true)
    expect(isConfirmedLocalVisitDraftCancelMode(draft)).toBe(true)
    expect(draft._cancelOriginated).toBeUndefined()
  })

  it('hydrates checklistAnswers from server detail and preloads follow-up live state while keeping prior services/items out of billing', () => {
    const detail = {
      id: 'visit-2',
      systems: [
        { systemNumber: 1, indoorModel: null, outdoorModel: null, coilModel: null, refrigerant: null },
        { systemNumber: 2, indoorModel: 'NEW-IN', outdoorModel: 'NEW-OUT', coilModel: null, refrigerant: null },
      ],
      services: [],
      items: [],
      checklistAnswers: [],
      weighInData: [{ systemNumber: 1, linesetLength: 35, adjustedOz: 12, liquidLineTemp: 82, condenserSatTemp: 92 }],
      previousVisit: {
        id: 'visit-1',
        status: 'temporarily',
        completedAt: '2026-11-10T15:00:00.000Z',
        systems: [
          { systemNumber: 1, indoorModel: 'OLD-IN-1', outdoorModel: 'OLD-OUT-1', coilModel: 'OLD-COIL-1', refrigerant: 'R-454B' },
          { systemNumber: 2, indoorModel: 'OLD-IN-2', outdoorModel: 'OLD-OUT-2', coilModel: 'OLD-COIL-2', refrigerant: 'R-32' },
        ],
        checklistAnswers: [
          { item: 'electric_meter', answer: 'yes' },
          { item: 'gas_meter', answer: 'no' },
        ],
        services: [{ systemNumber: 1, serviceName: 'AC', isFinish: false, isTemporarily: true, price: 30 }],
        items: [
          { id: 'prev-1', category: 'accessory', itemName: 'Float Switch', quantity: 2, price: 5, techSupplied: true },
          { id: 'prev-2', category: 'fix', itemName: 'Stuck Blower', quantity: 1, price: 20, techSupplied: false },
        ],
      },
    }

    const draft = createLocalVisitDraft(detail, { now: '2026-11-15T10:00:00.000Z' })

    // Live house state preloaded: missing system fields, checklist, and cloned weighIn baseline
    expect(draft.systems[0]).toMatchObject({ indoorModel: 'OLD-IN-1', outdoorModel: 'OLD-OUT-1', coilModel: 'OLD-COIL-1', refrigerant: 'R-454B' })
    // Existing intake values are preserved; only blank fields inherit from previousVisit
    expect(draft.systems[1]).toMatchObject({ indoorModel: 'NEW-IN', outdoorModel: 'NEW-OUT', coilModel: 'OLD-COIL-2', refrigerant: 'R-32' })
    expect(draft._checklist).toEqual({ electric_meter: 'yes', gas_meter: 'no' })
    expect(draft._prev.weighIn).toEqual(draft._weighInData)
    expect(draft._prev.weighIn[0]).not.toBe(draft._weighInData[0])
    expect(draft._prev.checklist).toEqual({ electric_meter: 'yes', gas_meter: 'no' })

    // Billable actions stay in _prev reference ONLY — never pre-selected into _service or _items
    expect(hasServiceSelection(draft._service, [1, 2])).toBe(false)
    expect(draft._items).toEqual([])
    expect(draft._prev.services).toHaveLength(1)
    expect(draft._prev.items).toHaveLength(2)

    // Current visit's own checklistAnswers take precedence over previousVisit
    const withOwn = createLocalVisitDraft({
      ...detail,
      checklistAnswers: [{ item: 'electric_meter', answer: 'no' }],
    })
    expect(withOwn._checklist).toEqual({ electric_meter: 'no' })
  })

  it('prevBadgeState returns prev, edited, or null accurately', () => {
    expect(svc.prevBadgeState(null, 25)).toBeNull()
    expect(svc.prevBadgeState(undefined, 'yes')).toBeNull()
    expect(svc.prevBadgeState('', 'AC')).toBeNull()
    expect(svc.prevBadgeState(35, 35)).toBe('prev')
    expect(svc.prevBadgeState(35, '35')).toBe('prev')
    expect(svc.prevBadgeState('yes', 'yes')).toBe('prev')
    expect(svc.prevBadgeState('5TTR5036', '5TTR5036')).toBe('prev')
    expect(svc.prevBadgeState(35, 40)).toBe('edited')
    expect(svc.prevBadgeState(35, null)).toBe('edited')
    expect(svc.prevBadgeState('yes', 'no')).toBe('edited')
    expect(svc.prevBadgeState('yes', null)).toBe('edited')
    expect(svc.prevBadgeState('5TTR5036', 'ML17KC2')).toBe('edited')
  })

  it('inherits previousVisit.checklistAnswers with Prev badges only (no false-positive Edited) until modified or cleared', () => {
    const previousVisit = {
      id: 'visit-1',
      status: 'temporarily',
      systems: [],
      checklistAnswers: [
        { item: 'pdrain_ecoil', answer: 'yes' },
        { item: 'gas_meter', answer: 'NO' },
        { item: 'media_filter', answer: null },
      ],
      services: [],
      items: [],
    }

    // Blank/default current checklist (empty array, null, or unset entries) inherits prior map
    for (const ownAnswers of [[], null, [{ item: 'electric_meter', answer: '' }]]) {
      const draft = createLocalVisitDraft({ id: 'visit-2', checklistAnswers: ownAnswers, previousVisit })
      expect(draft._checklist).toEqual({ pdrain_ecoil: 'yes', gas_meter: 'no' })
      expect(draft._prev.checklist).toEqual({ pdrain_ecoil: 'yes', gas_meter: 'no' })
      expect(svc.prevBadgeState(draft._prev.checklist.pdrain_ecoil, draft._checklist.pdrain_ecoil)).toBe('prev')
      expect(svc.prevBadgeState(draft._prev.checklist.gas_meter, draft._checklist.gas_meter)).toBe('prev')
      expect(svc.prevBadgeState(draft._prev.checklist.media_filter, draft._checklist.media_filter)).toBeNull()
    }

    // Modifying one item and clearing another marks only those items Edited
    const draft = createLocalVisitDraft({ id: 'visit-2', checklistAnswers: [], previousVisit })
    svc.toggleLocalVisitDraftChecklist(draft, 'pdrain_ecoil', 'no')
    expect(svc.prevBadgeState(draft._prev.checklist.pdrain_ecoil, draft._checklist.pdrain_ecoil)).toBe('edited')
    expect(svc.prevBadgeState(draft._prev.checklist.gas_meter, draft._checklist.gas_meter)).toBe('prev')

    svc.toggleLocalVisitDraftChecklist(draft, 'gas_meter', 'no') // clears to null
    expect(draft._checklist.gas_meter).toBeNull()
    expect(svc.prevBadgeState(draft._prev.checklist.gas_meter, draft._checklist.gas_meter)).toBe('edited')

    // First visit with no previousVisit keeps checklist blank with no badges
    const first = createLocalVisitDraft({ id: 'visit-first', checklistAnswers: [], previousVisit: null })
    expect(first._checklist).toEqual({})
    expect(first._prev).toBeNull()
    expect(svc.prevBadgeState(first._prev?.checklist?.pdrain_ecoil, first._checklist.pdrain_ecoil)).toBeNull()
  })

  it('applyFollowUpBaseline backfills _prev and inherits checklist for pre-_prev cached drafts without clobbering intentional clears', () => {
    const detailDraft = createLocalVisitDraft({
      id: 'visit-2',
      checklistAnswers: [],
      previousVisit: {
        id: 'visit-1',
        status: 'completed',
        systems: [],
        checklistAnswers: [
          { item: 'electric_meter', answer: 'yes' },
          { item: 'gas_meter', answer: 'no' },
        ],
        services: [],
        items: [],
      },
    })

    // Legacy cached draft created before _prev existed: empty _checklist, _prev undefined
    const legacyDraft = { id: 'visit-2', _checklist: {} }
    svc.applyFollowUpBaseline(legacyDraft, detailDraft)
    expect(legacyDraft._prev.checklist).toEqual({ electric_meter: 'yes', gas_meter: 'no' })
    expect(legacyDraft._checklist).toEqual({ electric_meter: 'yes', gas_meter: 'no' })
    expect(svc.prevBadgeState(legacyDraft._prev.checklist.electric_meter, legacyDraft._checklist.electric_meter)).toBe('prev')
    expect(svc.prevBadgeState(legacyDraft._prev.checklist.gas_meter, legacyDraft._checklist.gas_meter)).toBe('prev')

    // Draft that already has _prev (tech intentionally cleared checklist) must NOT be overwritten
    const clearedDraft = { id: 'visit-2', _prev: detailDraft._prev, _checklist: { electric_meter: null, gas_meter: null } }
    svc.applyFollowUpBaseline(clearedDraft, detailDraft)
    expect(clearedDraft._checklist).toEqual({ electric_meter: null, gas_meter: null })
    expect(svc.prevBadgeState(clearedDraft._prev.checklist.electric_meter, clearedDraft._checklist.electric_meter)).toBe('edited')
  })

  it('stores previousVisit.photos inside _prev.photos without mixing them into current visit photos', () => {
    const draft = createLocalVisitDraft({
      id: 'visit-2',
      photos: [],
      previousVisit: {
        id: 'visit-1',
        status: 'temporarily',
        systems: [],
        checklistAnswers: [],
        services: [],
        items: [],
        photos: [
          { id: 'ph-1', slug: '4838_SCALE_SYS1', tag: 'SCALE', category: 'weigh_in_scale', systemNumber: 1 },
        ],
      },
    })

    expect(draft._prev.photos).toEqual([
      { id: 'ph-1', slug: '4838_SCALE_SYS1', tag: 'SCALE', category: 'weigh_in_scale', systemNumber: 1 },
    ])
    expect(draft.evidenceRefs).toEqual([])
    expect(draft._weighInPhotos).toEqual({})
    expect(draft._photoCount).toBe(0)

    // Backfills _prev.photos on drafts that already had _prev without photos
    const existingWithoutPhotos = { id: 'visit-2', _prev: { checklist: {}, services: [], items: [], systems: [], weighIn: [] }, _checklist: {} }
    svc.applyFollowUpBaseline(existingWithoutPhotos, draft)
    expect(existingWithoutPhotos._prev.photos).toEqual(draft._prev.photos)
  })

  it('stores visitHistory in _history strictly read-only without mixing into billing or report fields', () => {
    const history = [
      { id: 'v2', status: 'completed', completedAt: '2026-12-21T12:00:00.000Z', services: [{ serviceName: 'Drive Run' }], items: [], notes: 'No access' },
      { id: 'v1', status: 'completed', completedAt: '2026-12-20T12:00:00.000Z', services: [{ serviceName: 'AC', systemNumber: 1 }], items: [{ category: 'accessory', itemName: 'Float Switch', quantity: 1 }], notes: 'Done' },
    ]
    const draft = createLocalVisitDraft({ id: 'v3', visitHistory: history, services: [], items: [], totalPrice: 0 })

    expect(draft._history).toEqual(history)
    expect(draft._history[0]).not.toBe(history[0])
    expect(hasServiceSelection(draft._service, [1])).toBe(false)
    expect(draft._items).toEqual([])
    expect(draft.totalPrice).toBe(0)
    expect(draft._prev).toBeNull()
    expect(draft.notes).toBe('')
  })
})
