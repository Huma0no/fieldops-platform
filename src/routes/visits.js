/**
 * Visit Lifecycle & Detail Routes
 *
 * Role: Serves technician lobby, claim, start, detail (`GET /api/visits/:id`),
 * company form event tracking (`GET/POST /api/visits/:visitId/company-form-events`),
 * and dispatch visit management endpoints.
 *
 * Guardrails: `GET /api/visits/:id` returns `previousVisit` read-only from the
 * latest non-cancelled terminal visit for the same `address_id` and must never
 * mutate `visit_services`, `visit_items`, or `weigh_in_data` on read.
 */

const express = require('express');
const { pool } = require('../db/pool');
const { requireRole } = require('../middleware/auth');
const { createNotification } = require('../helpers/notify');
const { photoStorage } = require('../services/photos');
const { systemChangesForVisit } = require('../services/visitSystems');
const reportService = require('../services/report');
const { COMPANY_TIME_ZONE } = require('./auth');

const visitsRouter = express.Router();
const dispatchVisitsRouter = express.Router();

function buildTags(hasMultipleSystems, hasA2l) {
  const tags = ['builder'];
  if (hasMultipleSystems) tags.push('multiSystem');
  if (hasA2l) tags.push('a2l');
  return tags;
}

// GET /api/visits/lobby
visitsRouter.get('/lobby', async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT
        v.id,
        v.order_number,
        v.scheduled_time,
        v.has_multiple_systems,
        v.is_priority,
        v.is_deferred,
        a.street,
        a.city,
        a.subdivision,
        a.builder,
        BOOL_OR(ce.is_a2l) AS has_a2l
      FROM visits v
      JOIN addresses a ON a.id = v.address_id
      LEFT JOIN visit_systems vs ON vs.visit_id = v.id
      LEFT JOIN catalog_equipment ce ON ce.model IN (vs.indoor_model, vs.outdoor_model)
      WHERE v.status = 'in_lobby'
      GROUP BY v.id, v.order_number, v.scheduled_time, v.has_multiple_systems, v.is_priority, v.is_deferred,
               a.street, a.city, a.subdivision, a.builder
      ORDER BY v.scheduled_time ASC NULLS LAST
    `);

    res.json(result.rows.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      scheduledTime: r.scheduled_time,
      address: { street: r.street, city: r.city, subdivision: r.subdivision, builder: r.builder },
      hasMultipleSystems: r.has_multiple_systems,
      isPriority: r.is_priority,
      isDeferred: r.is_deferred,
      tags: buildTags(r.has_multiple_systems, r.has_a2l === true),
    })));
  } catch (err) {
    next(err);
  }
});

// POST /api/visits/:id/claim
visitsRouter.post('/:id/claim', requireRole('technician'), async (req, res, next) => {
  const { id } = req.params;
  try {
    const preCheck = await pool.query(
      'SELECT status, address_id, has_multiple_systems, is_deferred FROM visits WHERE id = $1',
      [id]
    );
    if (preCheck.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    if (preCheck.rows[0].status !== 'in_lobby') {
      return res.status(409).json({ error: 'This visit was just claimed by another technician' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const lockResult = await client.query(
        'SELECT status FROM visits WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (lockResult.rows[0].status !== 'in_lobby') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This visit was just claimed by another technician' });
      }

      const now = new Date().toISOString();
      const updateResult = await client.query(
        `UPDATE visits SET status = 'assigned', technician_id = $1, updated_at = $2
         WHERE id = $3 AND status = 'in_lobby'
         RETURNING id, order_number, scheduled_time, has_multiple_systems, is_deferred, technician_id, address_id`,
        [req.technician.id, now, id]
      );
      if (updateResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This visit was just claimed by another technician' });
      }
      await client.query('COMMIT');

      const v = updateResult.rows[0];
      const addrResult = await pool.query(
        'SELECT street, city, subdivision, builder FROM addresses WHERE id = $1',
        [v.address_id]
      );
      const a = addrResult.rows[0];

      await createNotification(pool, {
        recipientId: req.technician.id,
        type: 'visit_assigned',
        message: `You have been assigned to ${a.street}`,
      });

      res.json({
        id: v.id,
        orderNumber: v.order_number,
        scheduledTime: v.scheduled_time,
        technicianId: v.technician_id,
        status: 'assigned',
        address: { street: a.street, city: a.city, subdivision: a.subdivision, builder: a.builder },
        hasMultipleSystems: v.has_multiple_systems,
        isDeferred: v.is_deferred,
        tags: buildTags(v.has_multiple_systems, false),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

// GET /api/visits/mine/report-lines?date=YYYY-MM-DD — Reports day share
visitsRouter.get('/mine/report-lines', requireRole('technician'), async (req, res, next) => {
  const { date } = req.query;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  }
  try {
    res.json(await reportService.reportLinesForDay(pool, req.technician.id, date, COMPANY_TIME_ZONE));
  } catch (err) {
    next(err);
  }
});

function callLocation(row) {
  return row.location_lat == null ? null : { lat: row.location_lat, lon: row.location_lon, capturedAt: row.location_captured_at };
}

// GET /api/visits/mine — declared before /:id to prevent param capture
visitsRouter.get('/mine', requireRole('technician'), async (req, res, next) => {
  try {
    if (req.query.status === 'completed') {
      const result = await pool.query(
        `SELECT v.id, v.order_number, v.scheduled_time, v.has_multiple_systems,
                v.is_deferred, v.status, v.technician_id,
                v.work_type, v.total_price, v.completed_at,
                a.street, a.city, a.subdivision, a.builder,
                to_char(COALESCE(cs.snapshot->>'generatedAt', cs.accepted_at, v.completed_at)::timestamptz
                        AT TIME ZONE $2, 'YYYY-MM-DD') AS report_date
         FROM visits v
         JOIN addresses a ON a.id = v.address_id
         LEFT JOIN completion_submissions cs ON cs.visit_id = v.id
         WHERE v.technician_id = $1
           AND v.status IN ('completed', 'temporarily', 'cancelled')
         ORDER BY v.completed_at DESC NULLS LAST, v.updated_at DESC NULLS LAST`,
        [req.technician.id, COMPANY_TIME_ZONE]
      );

      return res.json(result.rows.map((r) => ({
        id: r.id,
        orderNumber: r.order_number,
        scheduledTime: r.scheduled_time,
        technicianId: r.technician_id,
        status: r.status,
        workType: r.work_type,
        work_type: r.work_type,
        totalPrice: r.total_price ?? 0,
        total_price: r.total_price ?? 0,
        completedAt: r.completed_at,
        completed_at: r.completed_at,
        reportDate: r.report_date,
        address: { street: r.street, city: r.city, subdivision: r.subdivision, builder: r.builder },
        hasMultipleSystems: r.has_multiple_systems,
        isDeferred: r.is_deferred,
        tags: buildTags(r.has_multiple_systems, false),
      })));
    }

    const result = await pool.query(
      `SELECT v.id, v.order_number, v.scheduled_time, v.has_multiple_systems,
              v.is_deferred, v.status, v.technician_id,
              v.location_lat, v.location_lon, v.location_captured_at,
              a.street, a.city, a.subdivision, a.builder
       FROM visits v
       JOIN addresses a ON a.id = v.address_id
       WHERE v.technician_id = $1
         AND v.status IN ('assigned', 'in_progress')
       ORDER BY v.is_deferred DESC, v.scheduled_time ASC NULLS LAST`,
      [req.technician.id]
    );

    res.json(result.rows.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      scheduledTime: r.scheduled_time,
      technicianId: r.technician_id,
      status: r.status,
      address: { street: r.street, city: r.city, subdivision: r.subdivision, builder: r.builder },
      hasMultipleSystems: r.has_multiple_systems,
      isDeferred: r.is_deferred,
      tags: buildTags(r.has_multiple_systems, false),
      location: callLocation(r),
    })));
  } catch (err) {
    next(err);
  }
});

// POST /api/visits/:id/location — the call location captured on the phone
// (PHOTOS-GPS-INTEGRATIONS.md, Call location). A Start capture (replace false)
// applies only while the call has none; Mark again replaces. Answers with the
// stored location.
visitsRouter.post('/:id/location', requireRole('technician'), async (req, res, next) => {
  const { id } = req.params;
  const { lat, lon, capturedAt, replace } = req.body ?? {};
  const inRange = (value, max) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;
  if (!inRange(lat, 90) || !inRange(lon, 180) || typeof capturedAt !== 'string' || Number.isNaN(Date.parse(capturedAt))) {
    return res.status(400).json({ error: 'lat, lon and capturedAt are required' });
  }
  try {
    const result = await pool.query('SELECT technician_id FROM visits WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    if (result.rows[0].technician_id !== req.technician.id) {
      return res.status(403).json({ error: 'This visit is not assigned to you' });
    }
    await pool.query(
      `UPDATE visits SET location_lat = $2, location_lon = $3, location_captured_at = $4
       WHERE id = $1 ${replace === true ? '' : 'AND location_lat IS NULL'}`,
      [id, lat, lon, new Date(capturedAt).toISOString()]
    );
    const stored = await pool.query('SELECT location_lat, location_lon, location_captured_at FROM visits WHERE id = $1', [id]);
    res.json(callLocation(stored.rows[0]));
  } catch (err) {
    next(err);
  }
});

// POST /api/visits/:id/start
visitsRouter.post('/:id/start', requireRole('technician'), async (req, res, next) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      'SELECT status, technician_id FROM visits WHERE id = $1',
      [id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    const visit = result.rows[0];

    if (visit.technician_id !== req.technician.id) {
      return res.status(403).json({ error: 'This visit is not assigned to you' });
    }
    if (visit.status !== 'assigned') {
      return res.status(400).json({ error: `Visit cannot be started — current status: ${visit.status}` });
    }

    const now = new Date().toISOString();
    await pool.query(
      `UPDATE visits SET status = 'in_progress', updated_at = $1 WHERE id = $2`,
      [now, id]
    );

    res.json({ id, status: 'in_progress' });
  } catch (err) {
    next(err);
  }
});

// GET /api/visits/:id — declared after /mine to avoid param capture
// GET /api/visits/:id/photos/:photoId — the stored image, for the assigned
// technician or Dispatch. 404 while the photo is still on the phone.
visitsRouter.get('/:id/photos/:photoId', async (req, res, next) => {
  try {
    const { id, photoId } = req.params;
    const result = await pool.query(
      `SELECT p.stored_at, v.technician_id
       FROM visit_photos p JOIN visits v ON v.id = p.visit_id
       WHERE p.id = $1 AND p.visit_id = $2`,
      [photoId, id]
    );
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Photo not found' });
    if (req.technician.role === 'technician' && row.technician_id !== req.technician.id) {
      return res.status(403).json({ error: 'This visit is not assigned to you' });
    }
    if (!row.stored_at) return res.status(404).json({ error: 'Photo not uploaded yet' });
    const image = await photoStorage.read(row.stored_at);
    res.set('Cache-Control', 'private, max-age=86400').type('jpeg').send(image);
  } catch (err) {
    next(err);
  }
});

visitsRouter.get('/:id', async (req, res, next) => {
  const { id } = req.params;
  try {
    const visitResult = await pool.query(
      `SELECT v.id, v.address_id, v.order_number, v.date, v.scheduled_time, v.status, v.technician_id,
              v.has_multiple_systems, v.is_deferred, v.total_price, v.notes, v.checklist_answers, v.work_type,
              v.company_notes, v.contact_name, v.contact_phone, v.contact_channel, v.completed_at, v.updated_at,
              v.location_lat, v.location_lon, v.location_captured_at,
              a.street, a.city, a.state, a.zip, a.subdivision, a.builder,
              t.name AS technician_name
       FROM visits v
       JOIN addresses a ON a.id = v.address_id
       LEFT JOIN technicians t ON t.id = v.technician_id
       WHERE v.id = $1`,
      [id]
    );
    if (visitResult.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    const v = visitResult.rows[0];

    if (req.technician.role === 'technician' && v.technician_id !== req.technician.id) {
      return res.status(403).json({ error: 'This visit is not assigned to you' });
    }

    const [systems, services, items, photos, weighInData, systemChanges, priorVisitRes, historyVisitsRes] = await Promise.all([
      pool.query(
        'SELECT system_number, indoor_model, outdoor_model, coil_model, refrigerant, added_by_technician FROM visit_systems WHERE visit_id = $1 ORDER BY system_number',
        [id]
      ),
      pool.query(
        'SELECT service_name, is_finish, is_temporarily, price, system_number FROM visit_services WHERE visit_id = $1 ORDER BY system_number NULLS FIRST',
        [id]
      ),
      pool.query(
        'SELECT id, category, item_name, description, quantity, price, tech_supplied FROM visit_items WHERE visit_id = $1',
        [id]
      ),
      pool.query(
        'SELECT id, slug, tag, label, category, system_number, stored_at FROM visit_photos WHERE visit_id = $1 AND detached_reason IS NULL',
        [id]
      ),
      pool.query(
        `SELECT id, address_id, system_number, lineset_length, factory_charge_oz,
                factory_line_config, approx_adjust_oz, adjusted_oz, fan_speed_cfm,
                liquid_line_temp, suction_line_temp, condenser_sat_temp,
                subcooling_value, oem_subcooling_goal, subcooling_deviation,
                manufacturer, factory_length_ft, liquid_od, suction_od, oz_per_ft, refrigerant, factory_charge_source
         FROM weigh_in_data WHERE address_id = $1 ORDER BY system_number`,
        [v.address_id]
      ),
      systemChangesForVisit(pool, id),
      pool.query(
        `SELECT pv.id, pv.status, pv.completed_at, pv.checklist_answers
         FROM visits pv
         WHERE pv.address_id = $1
           AND pv.id <> $2
           AND pv.status IN ('completed', 'temporarily')
           AND NOT EXISTS (
             SELECT 1 FROM visit_services excl
             WHERE excl.visit_id = pv.id
               AND excl.service_name IN ('Drive Run', 'Cancel')
           )
         ORDER BY COALESCE(pv.completed_at, pv.updated_at, pv.created_at) DESC
         LIMIT 1`,
        [v.address_id, id]
      ),
      pool.query(
        `SELECT id, status, completed_at, updated_at, created_at, notes
         FROM visits
         WHERE address_id = $1
           AND id <> $2
         ORDER BY COALESCE(completed_at, updated_at, created_at) DESC`,
        [v.address_id, id]
      ),
    ]);

    let previousVisit = null;
    const prior = priorVisitRes.rows[0];
    if (prior) {
      const [priorSystems, priorServices, priorItems, priorPhotos] = await Promise.all([
        pool.query(
          'SELECT system_number, indoor_model, outdoor_model, coil_model, refrigerant, added_by_technician FROM visit_systems WHERE visit_id = $1 ORDER BY system_number',
          [prior.id]
        ),
        pool.query(
          `SELECT DISTINCT ON (vs.system_number, vs.service_name, vs.is_finish, vs.is_temporarily)
             vs.service_name, vs.is_finish, vs.is_temporarily, vs.price, vs.system_number
           FROM visit_services vs
           JOIN visits pv ON pv.id = vs.visit_id
           WHERE pv.address_id = $1
             AND pv.id <> $2
             AND pv.status IN ('completed', 'temporarily')
             AND vs.service_name NOT IN ('Drive Run', 'Cancel')
             AND NOT EXISTS (
               SELECT 1 FROM visit_services excl
               WHERE excl.visit_id = pv.id
                 AND excl.service_name IN ('Drive Run', 'Cancel')
             )
           ORDER BY vs.system_number NULLS FIRST, vs.service_name, vs.is_finish, vs.is_temporarily,
                    COALESCE(pv.completed_at, pv.updated_at, pv.created_at) DESC`,
          [v.address_id, v.id]
        ),
        pool.query(
          `SELECT DISTINCT ON (vi.category, vi.item_name, COALESCE(vi.description, ''))
             vi.id, vi.category, vi.item_name, vi.description, vi.quantity, vi.price, vi.tech_supplied
           FROM visit_items vi
           JOIN visits pv ON pv.id = vi.visit_id
           WHERE pv.address_id = $1
             AND pv.id <> $2
             AND pv.status IN ('completed', 'temporarily')
             AND NOT EXISTS (
               SELECT 1 FROM visit_services excl
               WHERE excl.visit_id = pv.id
                 AND excl.service_name IN ('Drive Run', 'Cancel')
             )
           ORDER BY vi.category, vi.item_name, COALESCE(vi.description, ''),
                    COALESCE(pv.completed_at, pv.updated_at, pv.created_at) DESC`,
          [v.address_id, v.id]
        ),
        pool.query(
          `SELECT DISTINCT ON (vp.system_number, vp.tag)
             vp.id, vp.slug, vp.tag, vp.label, vp.category, vp.system_number, vp.stored_at
           FROM visit_photos vp
           JOIN visits pv ON pv.id = vp.visit_id
           WHERE pv.address_id = $1
             AND pv.id <> $2
             AND pv.status IN ('completed', 'temporarily')
             AND vp.detached_reason IS NULL
           ORDER BY vp.system_number NULLS LAST, vp.tag, COALESCE(pv.completed_at, pv.updated_at, pv.created_at) DESC`,
          [v.address_id, v.id]
        ),
      ]);
      previousVisit = {
        id: prior.id,
        status: prior.status,
        completedAt: prior.completed_at,
        systems: priorSystems.rows.map((s) => ({
          systemNumber: s.system_number,
          indoorModel: s.indoor_model,
          outdoorModel: s.outdoor_model,
          coilModel: s.coil_model,
          refrigerant: s.refrigerant,
          addedByTechnician: s.added_by_technician,
        })),
        checklistAnswers: Array.isArray(prior.checklist_answers) ? prior.checklist_answers : [],
        services: priorServices.rows.map((s) => ({
          serviceName: s.service_name,
          isFinish: s.is_finish,
          isTemporarily: s.is_temporarily,
          price: s.price,
          systemNumber: s.system_number,
        })),
        items: priorItems.rows.map((i) => ({
          id: i.id,
          category: i.category,
          itemName: i.item_name,
          description: i.description,
          quantity: i.quantity,
          price: i.price,
          techSupplied: i.tech_supplied,
        })),
        photos: priorPhotos.rows.map((p) => ({
          id: p.id,
          slug: p.slug,
          tag: p.tag,
          label: p.label,
          category: p.category,
          systemNumber: p.system_number,
          storedAt: p.stored_at,
        })),
      };
    }

    let visitHistory = [];
    if (historyVisitsRes.rows.length > 0) {
      const historyIds = historyVisitsRes.rows.map(row => row.id);
      const [histServices, histItems] = await Promise.all([
        pool.query(
          `SELECT visit_id, service_name, is_finish, is_temporarily, system_number
           FROM visit_services
           WHERE visit_id = ANY($1::text[])
           ORDER BY system_number NULLS FIRST, service_name`,
          [historyIds]
        ),
        pool.query(
          `SELECT visit_id, category, item_name, description, quantity
           FROM visit_items
           WHERE visit_id = ANY($1::text[])
           ORDER BY category, item_name`,
          [historyIds]
        ),
      ]);
      const servicesByVisit = new Map();
      for (const s of histServices.rows) {
        if (!servicesByVisit.has(s.visit_id)) servicesByVisit.set(s.visit_id, []);
        servicesByVisit.get(s.visit_id).push({
          serviceName: s.service_name,
          isFinish: s.is_finish,
          isTemporarily: s.is_temporarily,
          systemNumber: s.system_number,
        });
      }
      const itemsByVisit = new Map();
      for (const i of histItems.rows) {
        if (!itemsByVisit.has(i.visit_id)) itemsByVisit.set(i.visit_id, []);
        itemsByVisit.get(i.visit_id).push({
          category: i.category,
          itemName: i.item_name,
          description: i.description,
          quantity: i.quantity,
        });
      }
      visitHistory = historyVisitsRes.rows.map(row => ({
        id: row.id,
        status: row.status,
        completedAt: row.completed_at ?? row.updated_at ?? row.created_at ?? null,
        services: servicesByVisit.get(row.id) ?? [],
        items: itemsByVisit.get(row.id) ?? [],
        notes: row.notes ?? null,
      }));
    }

    res.json({
      id: v.id,
      propertyId: v.address_id,
      orderNumber: v.order_number,
      scheduledDate: v.date,
      scheduledTime: v.scheduled_time,
      completedAt: v.completed_at,
      updatedAt: v.updated_at,
      status: v.status,
      technicianId: v.technician_id,
      location: callLocation(v),
      technician: { id: v.technician_id, name: v.technician_name },
      hasMultipleSystems: v.has_multiple_systems,
      isDeferred: v.is_deferred,
      totalPrice: v.total_price ?? 0,
      notes: v.notes,
      checklistAnswers: Array.isArray(v.checklist_answers) ? v.checklist_answers : [],
      workType: v.work_type,
      companyNotes: v.company_notes,
      contactName: v.contact_name,
      contactPhone: v.contact_phone,
      contactChannel: v.contact_channel,
      address: { street: v.street, city: v.city, state: v.state, zip: v.zip, subdivision: v.subdivision, builder: v.builder },
      systems: systems.rows.map((s) => ({ systemNumber: s.system_number, indoorModel: s.indoor_model, outdoorModel: s.outdoor_model, coilModel: s.coil_model, refrigerant: s.refrigerant, addedByTechnician: s.added_by_technician })),
      // W1b: "changed by tech" for the Dispatch report view.
      systemChanges,
      services: services.rows.map((s) => ({ serviceName: s.service_name, isFinish: s.is_finish, isTemporarily: s.is_temporarily, price: s.price, systemNumber: s.system_number })),
      items: items.rows.map((i) => ({ id: i.id, category: i.category, itemName: i.item_name, description: i.description, quantity: i.quantity, price: i.price, techSupplied: i.tech_supplied })),
      // Scale/Fan evidence belongs to Weigh-In work. Keep the historical rows
      // intact, but do not expose that work evidence through a Cancelled visit.
      photos: (v.status === 'cancelled'
        ? photos.rows.filter(p => !['weigh_in_scale', 'fan_speed'].includes(p.category))
        : photos.rows
      ).map((p) => ({ id: p.id, slug: p.slug, tag: p.tag, label: p.label, category: p.category, systemNumber: p.system_number, storedAt: p.stored_at })),
      weighInData: weighInData.rows.map((w) => ({
        id: w.id,
        addressId: w.address_id,
        systemNumber: w.system_number,
        linesetLength: w.lineset_length,
        factoryChargeOz: w.factory_charge_oz,
        factoryLineConfig: w.factory_line_config,
        approxAdjustOz: w.approx_adjust_oz,
        adjustedOz: w.adjusted_oz,
        fanSpeedCfm: w.fan_speed_cfm,
        liquidLineTemp: w.liquid_line_temp,
        suctionLineTemp: w.suction_line_temp,
        condenserSatTemp: w.condenser_sat_temp,
        subcoolingValue: w.subcooling_value,
        oemSubcoolingGoal: w.oem_subcooling_goal,
        subcoolingDeviation: w.subcooling_deviation,
        manufacturer: w.manufacturer,
        factoryLengthFt: w.factory_length_ft,
        liquidOd: w.liquid_od,
        suctionOd: w.suction_od,
        ozPerFt: w.oz_per_ft,
        refrigerant: w.refrigerant,
        factoryChargeSource: w.factory_charge_source,
      })),
      previousVisit,
      visitHistory,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/dispatch/visits/:id/reassign
dispatchVisitsRouter.patch('/:id/reassign', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  const { id } = req.params;
  const { technicianId } = req.body;
  try {
    const visitResult = await pool.query(
      `SELECT v.id, v.status, a.street
       FROM visits v
       JOIN addresses a ON a.id = v.address_id
       WHERE v.id = $1`,
      [id]
    );
    if (visitResult.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    const visit = visitResult.rows[0];

    const techResult = await pool.query(
      'SELECT id FROM technicians WHERE id = $1 AND is_active = true',
      [technicianId]
    );
    if (techResult.rows.length === 0) {
      return res.status(400).json({ error: 'Technician not found or inactive' });
    }

    const now = new Date().toISOString();
    const updateResult = await pool.query(
      `UPDATE visits
       SET technician_id = $1,
           status = CASE WHEN status IN ('in_lobby', 'pending_review') THEN 'assigned' ELSE status END,
           updated_at = $2
       WHERE id = $3
       RETURNING status`,
      [technicianId, now, id]
    );
    const newStatus = updateResult.rows[0].status;

    await createNotification(pool, {
      recipientId: technicianId,
      type: 'visit_assigned',
      message: `You have been assigned to ${visit.street}`,
    });

    res.json({ id, technicianId, status: newStatus });
  } catch (err) {
    next(err);
  }
});

// ── Company Form event tracking (migration 043) ─────────────────────────────
const VALID_COMPANY_FORM_EVENTS = new Set(['company_form_opened', 'company_form_confirmed']);
const VALID_COMPANY_FORM_APPS = new Set(['fieldops', 'dispatch']);

visitsRouter.get('/:visitId/company-form-events', requireRole('owner', 'dispatcher', 'technician'), async (req, res, next) => {
  try {
    const { visitId } = req.params;
    const visitCheck = await pool.query('SELECT id, technician_id FROM visits WHERE id = $1', [visitId]);
    if (visitCheck.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    if (req.technician.role === 'technician' && visitCheck.rows[0].technician_id !== req.technician.id) {
      return res.status(403).json({ error: 'This visit is not assigned to you' });
    }

    const result = await pool.query(
      `SELECT id, visit_id, system_number, event_type, actor_id, app, created_at
       FROM company_form_events
       WHERE visit_id = $1
       ORDER BY created_at DESC`,
      [visitId]
    );

    const statusBySystem = {};
    for (const row of result.rows) {
      const sysKey = String(row.system_number);
      if (!statusBySystem[sysKey]) {
        statusBySystem[sysKey] = { status: null, openedAt: null, confirmedAt: null };
      }
      const entry = statusBySystem[sysKey];
      if (row.event_type === 'company_form_confirmed' && !entry.confirmedAt) {
        entry.confirmedAt = row.created_at;
        entry.status = 'confirmed';
      } else if (row.event_type === 'company_form_opened' && !entry.openedAt) {
        entry.openedAt = row.created_at;
        if (!entry.status) entry.status = 'opened';
      }
    }

    res.json({ events: result.rows, statusBySystem });
  } catch (err) {
    next(err);
  }
});

visitsRouter.post('/:visitId/company-form-events', requireRole('owner', 'dispatcher', 'technician'), async (req, res, next) => {
  try {
    const { visitId } = req.params;
    const systemNumber = Number(req.body?.system_number);
    const eventType = req.body?.event_type;
    const app = req.body?.app;

    if (!Number.isInteger(systemNumber) || systemNumber < 1) {
      return res.status(400).json({ error: 'system_number must be a positive integer' });
    }
    if (!VALID_COMPANY_FORM_EVENTS.has(eventType)) {
      return res.status(400).json({ error: 'Invalid event_type' });
    }
    if (!VALID_COMPANY_FORM_APPS.has(app)) {
      return res.status(400).json({ error: 'Invalid app' });
    }

    const visitCheck = await pool.query('SELECT id, technician_id FROM visits WHERE id = $1', [visitId]);
    if (visitCheck.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    if (req.technician.role === 'technician' && visitCheck.rows[0].technician_id !== req.technician.id) {
      return res.status(403).json({ error: 'This visit is not assigned to you' });
    }

    const inserted = await pool.query(
      `INSERT INTO company_form_events (visit_id, system_number, event_type, actor_id, app)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, visit_id, system_number, event_type, actor_id, app, created_at`,
      [visitId, systemNumber, eventType, req.technician?.id ?? null, app]
    );

    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    next(err);
  }
});

module.exports = { visitsRouter, dispatchVisitsRouter };
