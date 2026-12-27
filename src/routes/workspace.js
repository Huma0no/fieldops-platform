/**
 * FieldOps Workspace API Routes
 *
 * Role: Handles visit workspace mutations, Weigh-In updates, checklist answers,
 * and photo uploads (`POST /api/visits/:id/photos`).
 *
 * Guardrails: Embeds visit GPS EXIF coordinates on every uploaded JPEG photo
 * (falling back to `req.visit.location_lat` / `location_lon`) and skips
 * cleanly without failing if coordinates are absent or the file is non-JPEG.
 * Keeps `visit_photos.label` and `visit_photos.slug` synced on upload conflicts
 * and via `PATCH /api/visits/:id/photos/:photoId`, and deletes removed photos
 * idempotently via `DELETE /api/visits/:id/photos/:photoId`.
 */

const express = require('express');
const { pool } = require('../db/pool');
const { requireRole } = require('../middleware/auth');
const {
  calculateVisitPrice,
  resolveServicePrice,
  resolveWeightInDataPrice,
  syncWeightInDataPrice,
} = require('../services/pricing');
const { normalizeServiceRows, visitSystemNumbers, writeServiceRows } = require('../services/visitServices');
const { LIQUID_ODS, SUCTION_ODS, normalizeLineSize, computeWeighInAdjust } = require('../services/charge-rules');
const { PHOTO_CATEGORIES, PHOTO_ID_PATTERN, photoKey, photoStorage } = require('../services/photos');
const crypto = require('crypto');
const multer = require('multer');
const piexif = require('piexifjs');

const router = express.Router();

const upload = multer({ storage: multer.memoryStorage() });

function embedGps(buffer, lat, lon) {
  const toDMS = (deg) => {
    const d = Math.floor(Math.abs(deg));
    const minFloat = (Math.abs(deg) - d) * 60;
    const m = Math.floor(minFloat);
    const s = Math.round((minFloat - m) * 60 * 10000) / 10000;
    return [[d, 1], [m, 1], [Math.round(s * 10000), 10000]];
  };
  const dataUrl = 'data:image/jpeg;base64,' + buffer.toString('base64');
  let exifObj;
  try { exifObj = piexif.load(dataUrl); } catch { exifObj = { '0th': {}, Exif: {}, GPS: {} }; }
  if (!exifObj.GPS) exifObj.GPS = {};
  exifObj.GPS[piexif.GPSIFD.GPSLatitudeRef]  = lat >= 0 ? 'N' : 'S';
  exifObj.GPS[piexif.GPSIFD.GPSLatitude]     = toDMS(lat);
  exifObj.GPS[piexif.GPSIFD.GPSLongitudeRef] = lon >= 0 ? 'E' : 'W';
  exifObj.GPS[piexif.GPSIFD.GPSLongitude]    = toDMS(lon);
  const newDataUrl = piexif.insert(piexif.dump(exifObj), dataUrl);
  return Buffer.from(newDataUrl.split(',')[1], 'base64');
}

const VALID_SERVICES = ['AC', 'Heat', 'AC & Heat', 'Prestart', 'Drive Run', 'Finish', 'Cancel'];
const VALID_CATEGORIES = ['accessory', 'fix', 'thermostat'];

// Photos may arrive after the Report: only ownership is checked, not status.
async function requirePhotoOwnership(req, res, next) {
  try {
    const result = await pool.query('SELECT id, technician_id, address_id, location_lat, location_lon FROM visits WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    if (result.rows[0].technician_id !== req.technician.id) {
      // A transferred visit: the technician who already submitted its Report
      // may still deliver that Report's photos (checked per photo below).
      const submitted = await pool.query(
        'SELECT 1 FROM completion_submissions WHERE visit_id = $1 AND technician_id = $2',
        [req.params.id, req.technician.id]
      );
      if (!submitted.rows.length) return res.status(403).json({ error: 'This visit is not assigned to you' });
      req.submittedByFormerOwner = true;
    }
    req.visit = result.rows[0];
    next();
  } catch (err) {
    next(err);
  }
}

async function requireVisitOwnership(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT id, status, technician_id, address_id FROM visits WHERE id = $1`,
      [req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Visit not found' });
    const visit = result.rows[0];
    if (visit.technician_id !== req.technician.id) {
      return res.status(403).json({ error: 'This visit is not assigned to you' });
    }
    if (!['assigned', 'in_progress'].includes(visit.status)) {
      return res.status(400).json({
        error: `Visit cannot be modified — current status: ${visit.status}`,
      });
    }
    req.visit = visit;
    next();
  } catch (err) {
    next(err);
  }
}

async function resolveCompanionCascade(db, visitId, itemName, mode) {
  const relRes = await db.query(
    `SELECT related_item_name FROM catalog_item_relations
     WHERE item_name = $1 AND relation_type = 'companion'`,
    [itemName]
  );
  const companions = relRes.rows.map(r => r.related_item_name);
  if (companions.length === 0) return [];

  if (mode === 'remove') {
    // Check which companions actually exist in visit_items for this visit
    const existingRes = await db.query(
      `SELECT item_name FROM visit_items WHERE visit_id = $1 AND item_name = ANY($2)`,
      [visitId, companions]
    );
    const actualCompanions = existingRes.rows.map(r => r.item_name);

    if (actualCompanions.length > 0) {
      await db.query(
        `DELETE FROM visit_items WHERE visit_id = $1 AND item_name = ANY($2)`,
        [visitId, actualCompanions]
      );
    }
    return actualCompanions;
  }

  // add mode
  const added = [];
  for (const name of companions) {
    const existing = await db.query(
      `SELECT id FROM visit_items WHERE visit_id = $1 AND item_name = $2`,
      [visitId, name]
    );
    if (existing.rows.length > 0) continue;
    const cat = await db.query(
      `SELECT default_price, tech_supplied, category, multiplies_by_system_count FROM catalog_items WHERE item_name = $1`,
      [name]
    );
    if (cat.rows.length === 0) continue;
    const c = cat.rows[0];
    await db.query(
      `INSERT INTO visit_items (id, visit_id, item_name, category, quantity, price, tech_supplied)
       VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6)`,
      [visitId, name, c.category, await startingQuantity(db, visitId, c), c.default_price ?? 0, c.tech_supplied]
    );
    added.push(name);
  }
  return added;
}

async function resolveExclusionCascade(db, visitId, itemName) {
  const relRes = await db.query(
    `SELECT exclusion_group_id FROM catalog_item_relations
     WHERE item_name = $1 AND relation_type = 'exclusion_group'
     LIMIT 1`,
    [itemName]
  );
  if (relRes.rows.length === 0 || !relRes.rows[0].exclusion_group_id) return [];

  const groupId = relRes.rows[0].exclusion_group_id;
  const membersRes = await db.query(
    `SELECT item_name FROM catalog_item_relations
     WHERE exclusion_group_id = $1 AND item_name <> $2 AND relation_type = 'exclusion_group'`,
    [groupId, itemName]
  );
  const memberNames = membersRes.rows.map(r => r.item_name);
  if (memberNames.length === 0) return [];

  const companionRes = await db.query(
    `SELECT related_item_name FROM catalog_item_relations
     WHERE item_name = ANY($1) AND relation_type = 'companion'`,
    [memberNames]
  );
  const companionNames = companionRes.rows.map(r => r.related_item_name);

  const toDelete = [...new Set([...memberNames, ...companionNames])];

  // Don't delete companions that belong to the newly-added item
  const newItemCompsRes = await db.query(
    `SELECT related_item_name FROM catalog_item_relations
     WHERE item_name = $1 AND relation_type = 'companion'`,
    [itemName]
  );
  const newItemCompanions = new Set(newItemCompsRes.rows.map(r => r.related_item_name));
  const toDeleteFiltered = toDelete.filter(name => name !== itemName && !newItemCompanions.has(name));

  if (toDeleteFiltered.length === 0) return [];
  await db.query(
    `DELETE FROM visit_items WHERE visit_id = $1 AND item_name = ANY($2)`,
    [visitId, toDeleteFiltered]
  );
  return toDeleteFiltered;
}

// PATCH /api/visits/:id/services
router.patch(
  '/:id/services',
  requireRole('technician'),
  requireVisitOwnership,
  async (req, res, next) => {
    const { id } = req.params;
    const { serviceName, isFinish = false, isTemporarily = false } = req.body;
    try {
      // Per-system services: { services: [{ systemNumber, serviceName, isFinish, isTemporarily }] }
      // or a lone { serviceName: 'Drive Run' }. An empty list clears the selection.
      if (Array.isArray(req.body?.services)) {
        const rows = normalizeServiceRows(req.body.services, await visitSystemNumbers(pool, id));
        const services = await writeServiceRows(pool, id, rows);
        const totalPrice = await calculateVisitPrice(pool, id);
        await pool.query(
          'UPDATE visits SET total_price = $1, updated_at = $2 WHERE id = $3',
          [totalPrice, new Date().toISOString(), id]
        );
        return res.json({ id, services, totalPrice });
      }

      if (!VALID_SERVICES.includes(serviceName)) {
        return res.status(400).json({ error: 'Invalid service name' });
      }

      if (serviceName === 'Cancel') {
        return res.status(400).json({ error: 'Cancel is finalized by Generate Report' });
      }

      const catalogRes = await pool.query(
        `SELECT default_price FROM catalog_services WHERE service_name = $1`,
        [serviceName]
      );
      if (!catalogRes.rows.length) {
        return res.status(400).json({ error: 'Invalid service name' });
      }
      const resolvedIsFinish = serviceName === 'Finish' || isFinish;
      const servicePrice = resolveServicePrice(serviceName, resolvedIsFinish, catalogRes.rows[0].default_price);

      await pool.query(`DELETE FROM visit_services WHERE visit_id = $1`, [id]);
      await pool.query(
        `INSERT INTO visit_services (id, visit_id, service_name, is_finish, is_temporarily, price)
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5)`,
        [id, serviceName, resolvedIsFinish, isTemporarily, servicePrice]
      );
      await syncWeightInDataPrice(pool, id, resolvedIsFinish);

      const totalPrice = await calculateVisitPrice(pool, id);
      const now = new Date().toISOString();
      await pool.query(
        `UPDATE visits SET total_price = $1, updated_at = $2 WHERE id = $3`,
        [totalPrice, now, id]
      );

      res.json({ id, serviceName, isFinish: resolvedIsFinish, isTemporarily, servicePrice, totalPrice });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/visits/:id/items
// A new line starts at the call's system count when the item multiplies by
// systems, otherwise at 1 (W2; the same rule as the Workspace).
async function startingQuantity(db, visitId, catalogRow) {
  if (!catalogRow.multiplies_by_system_count) return 1;
  const { rows } = await db.query('SELECT count(*)::int AS n FROM visit_systems WHERE visit_id = $1', [visitId]);
  return Math.max(1, rows[0].n);
}

router.post(
  '/:id/items',
  requireRole('technician'),
  requireVisitOwnership,
  async (req, res, next) => {
    const { id } = req.params;
    const quantityProvided = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'quantity');
    const { category, itemName, quantity = 1, price, description } = req.body;
    try {
      if (!VALID_CATEGORIES.includes(category)) {
        return res.status(400).json({ error: 'Invalid category' });
      }
      if (!Number.isInteger(quantity) || quantity < 1) {
        return res.status(400).json({ error: 'quantity must be a positive integer' });
      }

      const catRes = await pool.query(
        `SELECT * FROM catalog_items WHERE item_name = $1`,
        [itemName]
      );
      if (catRes.rows.length === 0) {
        return res.status(400).json({ error: 'Item not found in catalog' });
      }
      const catalog = catRes.rows[0];
      const itemDescription = typeof description === 'string' ? description.trim() : null;

      if (catalog.custom_price && price == null) {
        return res.status(400).json({ error: 'price is required for this item' });
      }
      if ((itemName === 'Other' || itemName === 'Other Fix') && !itemDescription) {
        return res.status(400).json({ error: 'description is required for this item' });
      }

      let resolvedPrice = catalog.category === 'thermostat'
        ? (catalog.default_price ?? null)
        : (catalog.custom_price ? price : catalog.default_price);
      if (itemName === 'Weight-In-Data') {
        const serviceRes = await pool.query(
          'SELECT COALESCE(BOOL_OR(is_finish), false) AS is_finish FROM visit_services WHERE visit_id = $1',
          [id]
        );
        resolvedPrice = resolveWeightInDataPrice(
          catalog.default_price,
          catalog.finish_addon_price,
          serviceRes.rows[0].is_finish
        );
      }

      // Workspace selection is one row per catalog item for a visit. This
      // makes a repeated request idempotent instead of creating duplicate
      // visit_items when a client restores stale selection state.
      const existingRes = await pool.query(
        `SELECT id, category, description, quantity, price, tech_supplied
         FROM visit_items
         WHERE visit_id = $1 AND item_name = $2
         ORDER BY id
         LIMIT 1`,
        [id, itemName]
      );
      if (existingRes.rows.length > 0) {
        const existing = existingRes.rows[0];
        if (quantityProvided && existing.quantity !== quantity) {
          await pool.query('UPDATE visit_items SET quantity = $1 WHERE id = $2', [quantity, existing.id]);
          const totalPrice = await calculateVisitPrice(pool, id);
          await pool.query(
            'UPDATE visits SET total_price = $1, updated_at = $2 WHERE id = $3',
            [totalPrice, new Date().toISOString(), id]
          );
          existing.quantity = quantity;
        }
        return res.json({
          id: existing.id,
          totalPrice: await calculateVisitPrice(pool, id),
          addedItems: [itemName],
          removedItems: [],
          alreadySelected: true,
          item: {
            id: existing.id,
            itemName,
            category: existing.category,
            description: existing.description,
            quantity: existing.quantity,
            price: existing.price,
            techSupplied: existing.tech_supplied,
          },
        });
      }

      const insertRes = await pool.query(
        `INSERT INTO visit_items (id, visit_id, item_name, category, description, quantity, price, tech_supplied)
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [id, itemName, catalog.category, itemDescription, quantityProvided ? quantity : await startingQuantity(pool, id, catalog), resolvedPrice, catalog.tech_supplied]
      );
      const newId = insertRes.rows[0].id;

      const addedCompanions = await resolveCompanionCascade(pool, id, itemName, 'add');
      const removedItems = await resolveExclusionCascade(pool, id, itemName);

      const totalPrice = await calculateVisitPrice(pool, id);
      const now = new Date().toISOString();
      await pool.query(
        `UPDATE visits SET total_price = $1, updated_at = $2 WHERE id = $3`,
        [totalPrice, now, id]
      );

      res.json({
        id: newId,
        totalPrice,
        addedItems: [itemName, ...addedCompanions],
        removedItems,
      });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/visits/:id/items/:itemId
router.delete(
  '/:id/items/:itemId',
  requireRole('technician'),
  requireVisitOwnership,
  async (req, res, next) => {
    const { id, itemId } = req.params;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const itemRes = await client.query(
        `SELECT item_name FROM visit_items WHERE id = $1 AND visit_id = $2`,
        [itemId, id]
      );
      if (itemRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Item not found' });
      }
      const { item_name } = itemRes.rows[0];

      await client.query(`DELETE FROM visit_items WHERE id = $1`, [itemId]);

      const deletedCompanions = await resolveCompanionCascade(client, id, item_name, 'remove');

      const totalPrice = await calculateVisitPrice(client, id);
      await client.query(
        `UPDATE visits SET total_price = $1, updated_at = $2 WHERE id = $3`,
        [totalPrice, new Date().toISOString(), id]
      );

      await client.query('COMMIT');
      res.json({ totalPrice, removedItems: [item_name, ...deletedCompanions] });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      next(err);
    } finally {
      client.release();
    }
  }
);

// PATCH /api/visits/:id/systems/:systemNumber
router.patch(
  '/:id/systems/:systemNumber',
  requireRole('technician'),
  requireVisitOwnership,
  async (req, res, next) => {
    const { id, systemNumber } = req.params;
    const sysNum = parseInt(systemNumber, 10);
    const { indoorModel, outdoorModel } = req.body;
    try {
      const sysRes = await pool.query(
        `SELECT * FROM visit_systems WHERE visit_id = $1 AND system_number = $2`,
        [id, sysNum]
      );
      if (sysRes.rows.length === 0) {
        return res.status(404).json({ error: 'System not found' });
      }
      const current = sysRes.rows[0];

      let refrigerant = current.refrigerant;
      if (outdoorModel !== undefined) {
        const equipRes = await pool.query(
          `SELECT refrigerant FROM catalog_equipment WHERE model = $1`,
          [outdoorModel]
        );
        if (equipRes.rows.length > 0 && equipRes.rows[0].refrigerant != null) {
          refrigerant = equipRes.rows[0].refrigerant;
        }
      }

      const newIndoor = indoorModel !== undefined ? indoorModel : current.indoor_model;
      const newOutdoor = outdoorModel !== undefined ? outdoorModel : current.outdoor_model;

      await pool.query(
        `UPDATE visit_systems SET indoor_model = $1, outdoor_model = $2, refrigerant = $3
         WHERE visit_id = $4 AND system_number = $5`,
        [newIndoor, newOutdoor, refrigerant, id, sysNum]
      );
      await pool.query(
        `UPDATE visits SET updated_at = $1 WHERE id = $2`,
        [new Date().toISOString(), id]
      );

      res.json({ systemNumber: sysNum, indoorModel: newIndoor, outdoorModel: newOutdoor, refrigerant });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/visits/:id/notes
router.patch(
  '/:id/notes',
  requireRole('technician'),
  requireVisitOwnership,
  async (req, res, next) => {
    const { id } = req.params;
    const { notes } = req.body;
    try {
      await pool.query(
        `UPDATE visits SET notes = $1, updated_at = $2 WHERE id = $3`,
        [notes, new Date().toISOString(), id]
      );
      res.json({ id, notes });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/visits/:id/weigh-in/:systemNumber
router.put(
  '/:id/weigh-in/:systemNumber',
  requireRole('technician'),
  requireVisitOwnership,
  async (req, res, next) => {
    const { id, systemNumber } = req.params;
    const sysNum = parseInt(systemNumber, 10);
    const {
      linesetLength,
      manufacturer,
      factoryLengthFt,
      liquidOd: requestedLiquidOd,
      suctionOd: requestedSuctionOd,
      ozPerFt: requestedOzPerFt,
      refrigerant,
      factoryChargeOz: typedFactoryChargeOz,
      adjustedOz,
      fanSpeedCfm,
      liquidLineTemp,
      suctionLineTemp,
      condenserSatTemp,
      oemSubcoolingGoal: requestedOemSubcoolingGoal,
    } = req.body;
    const addressId = req.visit.address_id;

    const oemSubcoolingGoal = requestedOemSubcoolingGoal == null ? 10 : Number(requestedOemSubcoolingGoal);
    if (!Number.isFinite(oemSubcoolingGoal)) {
      return res.status(400).json({ error: 'OEM subcooling goal must be a finite number' });
    }
    const liquidCheck = normalizeLineSize(requestedLiquidOd, LIQUID_ODS, 'liquidOd');
    if (liquidCheck.error) return res.status(400).json({ error: liquidCheck.error });
    const suctionCheck = normalizeLineSize(requestedSuctionOd, SUCTION_ODS, 'suctionOd');
    if (suctionCheck.error) return res.status(400).json({ error: suctionCheck.error });
    const liquidOd = liquidCheck.value;
    const suctionOd = suctionCheck.value;

    try {
      const sysRes = await pool.query(
        `SELECT outdoor_model FROM visit_systems WHERE visit_id = $1 AND system_number = $2`,
        [id, sysNum]
      );
      const outdoorModel = sysRes.rows[0]?.outdoor_model;

      // Calc v3 Step 2: compute Approx Adjust via chargeAdjust (falling back
      // to catalog_manufacturers.oz_per_ft when a manufacturer has no rule).
      const computed = await computeWeighInAdjust(pool, {
        manufacturer,
        linesetLength,
        factoryLengthFt,
        liquidOd,
        suctionOd,
        ozPerFt: requestedOzPerFt,
        outdoorModel,
      });
      const effectiveFactoryLengthFt = computed.factoryLengthFt;
      const ozPerFt = computed.ozPerFt;
      const approxAdjustOz = computed.approxAdjustOz;

      // A typed factory charge wins ("edited"); otherwise the catalog charge
      // for this model + manufacturer + length, when there is one.
      let factoryChargeOz = typedFactoryChargeOz ?? null;
      let factoryChargeSource = factoryChargeOz != null ? 'edited' : null;
      if (factoryChargeOz == null && outdoorModel && manufacturer && effectiveFactoryLengthFt != null) {
        const chargeRes = await pool.query(
          `SELECT charge_oz FROM catalog_equipment_charges WHERE model = $1 AND manufacturer = $2 AND length_ft = $3`,
          [outdoorModel, manufacturer, Number(effectiveFactoryLengthFt)]
        );
        if (chargeRes.rows.length > 0) {
          factoryChargeOz = chargeRes.rows[0].charge_oz;
          factoryChargeSource = 'catalog';
        }
      }

      const subcoolingValue = condenserSatTemp != null && liquidLineTemp != null
        ? Number(condenserSatTemp) - Number(liquidLineTemp)
        : null;
      const subcoolingDeviation = subcoolingValue == null ? null : subcoolingValue - oemSubcoolingGoal;

      const upsertRes = await pool.query(
        `INSERT INTO weigh_in_data
           (id, address_id, system_number, lineset_length, factory_charge_oz,
            factory_line_config, approx_adjust_oz, adjusted_oz, fan_speed_cfm,
            liquid_line_temp, suction_line_temp, condenser_sat_temp,
            subcooling_value, oem_subcooling_goal, subcooling_deviation,
            manufacturer, factory_length_ft, liquid_od, suction_od, oz_per_ft, refrigerant, factory_charge_source)
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4, NULL, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
         ON CONFLICT (address_id, system_number) DO UPDATE SET
           lineset_length        = EXCLUDED.lineset_length,
           factory_charge_oz     = EXCLUDED.factory_charge_oz,
           factory_line_config   = EXCLUDED.factory_line_config,
           approx_adjust_oz      = EXCLUDED.approx_adjust_oz,
           adjusted_oz           = EXCLUDED.adjusted_oz,
           fan_speed_cfm         = EXCLUDED.fan_speed_cfm,
           liquid_line_temp      = EXCLUDED.liquid_line_temp,
           suction_line_temp     = EXCLUDED.suction_line_temp,
           condenser_sat_temp    = EXCLUDED.condenser_sat_temp,
           subcooling_value      = EXCLUDED.subcooling_value,
           oem_subcooling_goal   = EXCLUDED.oem_subcooling_goal,
           subcooling_deviation  = EXCLUDED.subcooling_deviation,
           manufacturer          = EXCLUDED.manufacturer,
           factory_length_ft     = EXCLUDED.factory_length_ft,
           liquid_od             = EXCLUDED.liquid_od,
           suction_od            = EXCLUDED.suction_od,
           oz_per_ft             = EXCLUDED.oz_per_ft,
           refrigerant           = EXCLUDED.refrigerant,
           factory_charge_source = EXCLUDED.factory_charge_source
         RETURNING *`,
        [
          addressId, sysNum, linesetLength ?? null, factoryChargeOz,
          approxAdjustOz, adjustedOz ?? null, fanSpeedCfm ?? null, liquidLineTemp ?? null, suctionLineTemp ?? null,
          condenserSatTemp ?? null, subcoolingValue, oemSubcoolingGoal, subcoolingDeviation,
          manufacturer ?? null, effectiveFactoryLengthFt ?? null, liquidOd, suctionOd, ozPerFt, refrigerant ?? null, factoryChargeSource,
        ]
      );

      await pool.query(
        `UPDATE visits SET updated_at = $1 WHERE id = $2`,
        [new Date().toISOString(), id]
      );

      const r = upsertRes.rows[0];
      res.json({
        id: r.id,
        addressId: r.address_id,
        systemNumber: r.system_number,
        linesetLength: r.lineset_length,
        factoryChargeOz: r.factory_charge_oz,
        factoryLineConfig: r.factory_line_config,
        approxAdjustOz: r.approx_adjust_oz,
        adjustedOz: r.adjusted_oz,
        fanSpeedCfm: r.fan_speed_cfm,
        liquidLineTemp: r.liquid_line_temp,
        suctionLineTemp: r.suction_line_temp,
        condenserSatTemp: r.condenser_sat_temp,
        subcoolingValue: r.subcooling_value,
        oemSubcoolingGoal: r.oem_subcooling_goal,
        subcoolingDeviation: r.subcooling_deviation,
        manufacturer: r.manufacturer,
        factoryLengthFt: r.factory_length_ft,
        liquidOd: r.liquid_od,
        suctionOd: r.suction_od,
        ozPerFt: r.oz_per_ft,
        refrigerant: r.refrigerant,
        factoryChargeSource: r.factory_charge_source,
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/visits/:id/photos
// The phone keeps each photo until the server stores it, so an upload can come
// before or after the Report (any visit status) and may be retried: the photo
// id is the phone's, and a stored photo is not stored twice.
router.post(
  '/:id/photos',
  requireRole('technician'),
  requirePhotoOwnership,
  upload.single('photo'),
  async (req, res, next) => {
    const { id } = req.params;
    const { category, tag, systemNumber, label, lat, lon, photoId: requestedId, slug: requestedSlug } = req.body;
    try {
      if (!PHOTO_CATEGORIES.includes(category)) {
        return res.status(400).json({ error: 'Invalid category' });
      }
      if (!tag) {
        return res.status(400).json({ error: 'tag is required' });
      }
      if (!req.file?.buffer?.length) {
        return res.status(400).json({ error: 'photo is required' });
      }
      if (requestedId != null && !PHOTO_ID_PATTERN.test(String(requestedId))) {
        return res.status(400).json({ error: 'Invalid photo id' });
      }
      const photoId = requestedId ? String(requestedId) : crypto.randomUUID();
      if (req.submittedByFormerOwner) {
        const referenced = await pool.query(
          `SELECT 1 FROM completion_submissions
           WHERE visit_id = $1 AND technician_id = $2
             AND snapshot->'evidenceRefs' @> jsonb_build_array(jsonb_build_object('id', $3::text))`,
          [id, req.technician.id, photoId]
        );
        if (!referenced.rows.length) return res.status(403).json({ error: 'This visit is not assigned to you' });
      }

      const existing = await pool.query('SELECT visit_id, slug, stored_at FROM visit_photos WHERE id = $1', [photoId]);
      if (existing.rows.length && existing.rows[0].visit_id !== id) {
        return res.status(409).json({ error: 'Photo belongs to a different visit' });
      }
      if (existing.rows[0]?.stored_at) {
        return res.json({ photoId, slug: existing.rows[0].slug, storedAt: existing.rows[0].stored_at });
      }

      let slug = typeof requestedSlug === 'string' && requestedSlug.trim() ? requestedSlug.trim() : null;
      if (!slug) {
        const addrRes = await pool.query(`SELECT street FROM addresses WHERE id = $1`, [req.visit.address_id]);
        const slugBase = `${addrRes.rows[0].street}_${tag}`.toUpperCase().replace(/\s+/g, '_');
        slug = systemNumber ? `${slugBase}_SYS${systemNumber}` : slugBase;
      }

      let buffer = req.file.buffer;
      // Without coordinates from the phone, the visit's stored call location.
      const gpsLat = lat && lon ? parseFloat(lat) : req.visit.location_lat;
      const gpsLon = lat && lon ? parseFloat(lon) : req.visit.location_lon;
      const isJpeg = req.file.mimetype === 'image/jpeg'
        || (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8);
      if (isJpeg && gpsLat != null && gpsLon != null && Number.isFinite(Number(gpsLat)) && Number.isFinite(Number(gpsLon))) {
        try {
          buffer = embedGps(buffer, Number(gpsLat), Number(gpsLon));
        } catch (gpsErr) {
          console.warn('GPS embedding failed, saving original:', gpsErr.message);
        }
      }

      const storedAt = await photoStorage.put(photoKey(id, photoId), buffer);
      // Lock the visit before the photo row, in the same order as Report
      // delivery, so a photo and its Report arriving together cannot deadlock.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT id FROM visits WHERE id = $1 FOR UPDATE', [id]);
        await client.query(
          `INSERT INTO visit_photos (id, visit_id, system_number, slug, tag, label, category, stored_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO UPDATE SET stored_at = EXCLUDED.stored_at, label = EXCLUDED.label, slug = EXCLUDED.slug`,
          [photoId, id, systemNumber ? parseInt(systemNumber, 10) : null, slug, tag, label ?? null, category, storedAt]
        );
        // W1c: a system photo arriving after a Report that does not list it
        // belongs to a removed system: stored, but detached from the visit.
        await client.query(
          `UPDATE visit_photos SET detached_reason = 'removed_system'
           WHERE id = $1 AND system_number IS NOT NULL AND detached_reason IS NULL
             AND EXISTS (SELECT 1 FROM completion_submissions cs WHERE cs.visit_id = $2
                         AND (cs.snapshot->'sourceSubmission'->>'version')::int >= 2
                         AND NOT (cs.snapshot->'evidenceRefs' @> jsonb_build_array(jsonb_build_object('id', $1::text))))`,
          [photoId, id]
        );
        await client.query(
          `UPDATE visits SET updated_at = $1 WHERE id = $2`,
          [new Date().toISOString(), id]
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }

      res.json({ photoId, slug, storedAt });
    } catch (err) {
      next(err);
    }
  }
);

// PATCH /api/visits/:id/photos/:photoId — sync edited label and slug to server
router.patch(
  '/:id/photos/:photoId',
  requireRole('technician'),
  requirePhotoOwnership,
  async (req, res, next) => {
    try {
      const { id, photoId } = req.params;
      if (!PHOTO_ID_PATTERN.test(photoId)) {
        return res.status(400).json({ error: 'Invalid photoId' });
      }
      const label = typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim()
        : null;
      const slug = typeof req.body?.slug === 'string' && req.body.slug.trim()
        ? req.body.slug.trim()
        : null;
      if (!slug) {
        return res.status(400).json({ error: 'slug is required' });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updated = await client.query(
          `UPDATE visit_photos
           SET label = $1, slug = $2
           WHERE id = $3 AND visit_id = $4
           RETURNING id, slug, label`,
          [label, slug, photoId, id]
        );
        if (updated.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Photo not found' });
        }
        await client.query(
          `UPDATE visits SET updated_at = $1 WHERE id = $2`,
          [new Date().toISOString(), id]
        );
        await client.query('COMMIT');
        res.json(updated.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/visits/:id/photos/:photoId — idempotent photo removal
router.delete(
  '/:id/photos/:photoId',
  requireRole('technician'),
  requirePhotoOwnership,
  async (req, res, next) => {
    try {
      const { id, photoId } = req.params;
      if (!PHOTO_ID_PATTERN.test(photoId)) {
        return res.status(400).json({ error: 'Invalid photoId' });
      }

      let storedAt = null;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const deleted = await client.query(
          `DELETE FROM visit_photos
           WHERE id = $1 AND visit_id = $2
           RETURNING id, stored_at`,
          [photoId, id]
        );
        if (deleted.rows.length > 0) {
          storedAt = deleted.rows[0].stored_at ?? null;
          await client.query(
            `UPDATE visits SET updated_at = $1 WHERE id = $2`,
            [new Date().toISOString(), id]
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }

      const key = storedAt || photoKey(id, photoId);
      await photoStorage.remove(key).catch((err) => {
        if (err?.code !== 'ENOENT') console.warn('Photo file removal failed:', key, err.message);
      });

      res.json({ deleted: true, photoId });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
