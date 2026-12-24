/**
 * Dispatch History & Property Address Hub Routes
 *
 * Role: Serves Dispatch visit history feed (`GET /api/dispatch/history`),
 * legacy address visit list (`GET /api/dispatch/history/address/:addressId`),
 * read-only Property / Address Hub (`GET /api/dispatch/addresses/:addressId/hub`),
 * non-terminal visit edits (`PATCH /api/dispatch/visits/:id`), and edit logs.
 *
 * Guardrails: Keep `/history/address/:addressId` backward-compatible; `/hub` is
 * strictly read-only (`owner`/`dispatcher`), derives live equipment from the
 * latest operational (non-`Drive Run`, non-`Cancel`, non-`cancelled`) visit,
 * and never exposes `pending_review` visits.
 */

const crypto = require('crypto');
const express = require('express');
const { pool } = require('../db/pool');
const { requireRole } = require('../middleware/auth');

const router = express.Router();

// GET /api/dispatch/history
router.get('/history', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { addressId, technicianId, technician, builder, dateFrom, dateTo, status } = req.query;
    // Released calls only: a call still in Call Intake review is not History (Day 3).
    const conditions = ["v.status <> 'pending_review'"];
    const params = [];

    if (addressId) {
      params.push(addressId);
      conditions.push(`v.address_id = $${params.length}`);
    }
    if (technicianId) {
      params.push(technicianId);
      conditions.push(`v.technician_id = $${params.length}`);
    }
    if (technician) {
      params.push(`%${technician}%`);
      conditions.push(`t.name ILIKE $${params.length}`);
    }
    if (builder) {
      params.push(`%${builder}%`);
      conditions.push(`a.builder ILIKE $${params.length}`);
    }
    if (dateFrom) {
      params.push(dateFrom);
      conditions.push(`v.completed_at::date >= $${params.length}::date`);
    }
    if (dateTo) {
      params.push(dateTo);
      conditions.push(`v.completed_at::date <= $${params.length}::date`);
    }
    if (status) {
      params.push(status);
      conditions.push(`v.status = $${params.length}`);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;

    const result = await pool.query(
      `SELECT v.id, v.order_number, v.status, v.completed_at, v.total_price, v.technician_id,
              v.address_id, a.street, a.city, a.subdivision, a.builder,
              t.name AS technician_name
       FROM visits v
       JOIN addresses a ON a.id = v.address_id
       LEFT JOIN technicians t ON t.id = v.technician_id
       ${where}
       ORDER BY v.completed_at DESC`,
      params
    );

    res.json(result.rows.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      status: r.status,
      completedAt: r.completed_at,
      totalPrice: r.total_price,
      technicianId: r.technician_id,
      technicianName: r.technician_name,
      addressId: r.address_id,
      address: { street: r.street, city: r.city, subdivision: r.subdivision, builder: r.builder },
    })));
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/history/address/:addressId
router.get('/history/address/:addressId', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { addressId } = req.params;

    const result = await pool.query(
      `SELECT v.id, v.order_number, v.status, v.completed_at, v.total_price,
              v.technician_id, v.created_at,
              t.name AS technician_name
       FROM visits v
       LEFT JOIN technicians t ON t.id = v.technician_id
       WHERE v.address_id = $1 AND v.status <> 'pending_review'
       ORDER BY v.created_at ASC`,
      [addressId]
    );

    res.json(result.rows.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      status: r.status,
      completedAt: r.completed_at,
      totalPrice: r.total_price,
      technicianId: r.technician_id,
      technicianName: r.technician_name,
      createdAt: r.created_at,
    })));
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/addresses/:addressId/hub — read-only Property / Address Hub
router.get('/addresses/:addressId/hub', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { addressId } = req.params;

    const addrRes = await pool.query(
      'SELECT id, street, city, state, zip, subdivision, builder FROM addresses WHERE id = $1',
      [addressId]
    );
    if (addrRes.rows.length === 0) {
      return res.status(404).json({ error: 'Address not found' });
    }
    const addr = addrRes.rows[0];

    const [latestOpRes, weighInRes, photosRes, visitsRes] = await Promise.all([
      pool.query(
        `SELECT pv.id
         FROM visits pv
         WHERE pv.address_id = $1
           AND pv.status IN ('completed', 'temporarily')
           AND NOT EXISTS (
             SELECT 1 FROM visit_services excl
             WHERE excl.visit_id = pv.id
               AND excl.service_name IN ('Drive Run', 'Cancel')
           )
         ORDER BY COALESCE(pv.completed_at, pv.updated_at, pv.created_at) DESC
         LIMIT 1`,
        [addressId]
      ),
      pool.query(
        `SELECT id, address_id, system_number, lineset_length, factory_charge_oz,
                factory_line_config, approx_adjust_oz, adjusted_oz, fan_speed_cfm,
                liquid_line_temp, suction_line_temp, condenser_sat_temp,
                subcooling_value, oem_subcooling_goal, subcooling_deviation,
                manufacturer, factory_length_ft, liquid_od, suction_od, oz_per_ft, refrigerant, factory_charge_source
         FROM weigh_in_data
         WHERE address_id = $1
         ORDER BY system_number`,
        [addressId]
      ),
      pool.query(
        `SELECT DISTINCT ON (vp.system_number, vp.tag)
           vp.id, vp.visit_id, vp.slug, vp.tag, vp.label, vp.category, vp.system_number, vp.stored_at
         FROM visit_photos vp
         JOIN visits pv ON pv.id = vp.visit_id
         WHERE pv.address_id = $1
           AND pv.status IN ('completed', 'temporarily')
           AND vp.detached_reason IS NULL
           AND vp.tag IN ('SCALE', 'FAN')
         ORDER BY vp.system_number NULLS LAST, vp.tag, COALESCE(pv.completed_at, pv.updated_at, pv.created_at) DESC`,
        [addressId]
      ),
      pool.query(
        `SELECT v.id, v.order_number, v.status, v.completed_at, v.updated_at, v.created_at,
                v.total_price, v.technician_id, v.notes, v.company_notes,
                t.name AS technician_name
         FROM visits v
         LEFT JOIN technicians t ON t.id = v.technician_id
         WHERE v.address_id = $1 AND v.status <> 'pending_review'
         ORDER BY COALESCE(v.completed_at, v.updated_at, v.created_at) DESC`,
        [addressId]
      ),
    ]);

    const latestOpVisitId = latestOpRes.rows[0]?.id ?? null;
    const visitIds = visitsRes.rows.map(r => r.id);

    const [systemsRes, servicesRes, itemsRes] = await Promise.all([
      latestOpVisitId
        ? pool.query(
            'SELECT system_number, indoor_model, outdoor_model, coil_model, refrigerant, added_by_technician FROM visit_systems WHERE visit_id = $1 ORDER BY system_number',
            [latestOpVisitId]
          )
        : Promise.resolve({ rows: [] }),
      visitIds.length > 0
        ? pool.query(
            `SELECT visit_id, service_name, is_finish, is_temporarily, price, system_number
             FROM visit_services
             WHERE visit_id = ANY($1::text[])
             ORDER BY system_number NULLS FIRST, service_name`,
            [visitIds]
          )
        : Promise.resolve({ rows: [] }),
      visitIds.length > 0
        ? pool.query(
            `SELECT visit_id, category, item_name, description, quantity, price
             FROM visit_items
             WHERE visit_id = ANY($1::text[])
             ORDER BY category, item_name`,
            [visitIds]
          )
        : Promise.resolve({ rows: [] }),
    ]);

    const servicesByVisit = new Map();
    for (const s of servicesRes.rows) {
      if (!servicesByVisit.has(s.visit_id)) servicesByVisit.set(s.visit_id, []);
      servicesByVisit.get(s.visit_id).push({
        serviceName: s.service_name,
        isFinish: s.is_finish,
        isTemporarily: s.is_temporarily,
        price: s.price,
        systemNumber: s.system_number,
      });
    }
    const itemsByVisit = new Map();
    for (const i of itemsRes.rows) {
      if (!itemsByVisit.has(i.visit_id)) itemsByVisit.set(i.visit_id, []);
      itemsByVisit.get(i.visit_id).push({
        category: i.category,
        itemName: i.item_name,
        description: i.description,
        quantity: i.quantity,
        price: i.price,
      });
    }

    res.json({
      address: {
        id: addr.id,
        street: addr.street,
        city: addr.city,
        state: addr.state,
        zip: addr.zip,
        subdivision: addr.subdivision,
        builder: addr.builder,
      },
      systems: systemsRes.rows.map((s) => ({
        systemNumber: s.system_number,
        indoorModel: s.indoor_model,
        outdoorModel: s.outdoor_model,
        coilModel: s.coil_model,
        refrigerant: s.refrigerant,
        addedByTechnician: s.added_by_technician,
      })),
      weighInData: weighInRes.rows.map((w) => ({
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
      photos: photosRes.rows.map((p) => ({
        id: p.id,
        visitId: p.visit_id,
        slug: p.slug,
        tag: p.tag,
        label: p.label,
        category: p.category,
        systemNumber: p.system_number,
        storedAt: p.stored_at,
      })),
      visits: visitsRes.rows.map((r) => ({
        id: r.id,
        orderNumber: r.order_number,
        status: r.status,
        completedAt: r.completed_at,
        createdAt: r.created_at,
        totalPrice: r.total_price,
        technicianId: r.technician_id,
        technicianName: r.technician_name,
        services: servicesByVisit.get(r.id) ?? [],
        items: itemsByVisit.get(r.id) ?? [],
        notes: r.notes ?? null,
        companyNotes: r.company_notes ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/dispatch/visits/:id
router.patch('/visits/:id', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { id } = req.params;

    const visitResult = await pool.query('SELECT id, status FROM visits WHERE id = $1', [id]);
    if (visitResult.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    if (['completed', 'temporarily', 'cancelled'].includes(visitResult.rows[0].status)) {
      return res.status(409).json({ error: 'Terminal visits must be changed through Corrections' });
    }

    const EDITABLE = ['orderNumber', 'scheduledTime', 'notes', 'technicianId'];
    const DB_FIELD = {
      orderNumber: 'order_number',
      scheduledTime: 'scheduled_time',
      notes: 'notes',
      technicianId: 'technician_id',
    };

    const fieldsToUpdate = EDITABLE.filter((f) => req.body[f] !== undefined);
    if (fieldsToUpdate.length === 0) {
      const row = await pool.query(
        `SELECT v.id, v.order_number, v.status, v.technician_id, v.notes, v.scheduled_time,
                v.completed_at, v.total_price
         FROM visits v WHERE v.id = $1`,
        [id]
      );
      const v = row.rows[0];
      return res.json({
        id: v.id,
        orderNumber: v.order_number,
        status: v.status,
        technicianId: v.technician_id,
        notes: v.notes,
        scheduledTime: v.scheduled_time,
        completedAt: v.completed_at,
        totalPrice: v.total_price,
      });
    }

    if (req.body.technicianId !== undefined) {
      const techResult = await pool.query(
        'SELECT id FROM technicians WHERE id = $1 AND is_active = true',
        [req.body.technicianId]
      );
      if (techResult.rows.length === 0) {
        return res.status(400).json({ error: 'Technician not found or inactive' });
      }
    }

    const now = new Date().toISOString();
    const setClauses = fieldsToUpdate.map((f, i) => `${DB_FIELD[f]} = $${i + 1}`);
    setClauses.push(`updated_at = $${fieldsToUpdate.length + 1}`);
    const values = fieldsToUpdate.map((f) => req.body[f]);
    values.push(now);
    values.push(id);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const updated = await client.query(
        `UPDATE visits SET ${setClauses.join(', ')} WHERE id = $${values.length}
         RETURNING id, order_number, status, technician_id, notes, scheduled_time, completed_at, total_price`,
        values
      );

      const logId = crypto.randomUUID();
      const changedNames = fieldsToUpdate.join(', ');
      await client.query(
        `INSERT INTO edit_log (id, visit_id, changed_at, summary, source)
         VALUES ($1, $2, $3, $4, 'dispatch_direct')`,
        [logId, id, now, `Dispatcher updated: ${changedNames}`]
      );

      await client.query('COMMIT');

      const v = updated.rows[0];
      res.json({
        id: v.id,
        orderNumber: v.order_number,
        status: v.status,
        technicianId: v.technician_id,
        notes: v.notes,
        scheduledTime: v.scheduled_time,
        completedAt: v.completed_at,
        totalPrice: v.total_price,
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/visits/:id/edit-log
router.get('/visits/:id/edit-log', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      `SELECT id, changed_at, summary, source
       FROM edit_log
       WHERE visit_id = $1
       ORDER BY changed_at ASC`,
      [id]
    );

    res.json(result.rows.map((r) => ({
      id: r.id,
      changedAt: r.changed_at,
      summary: r.summary,
      source: r.source,
    })));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
