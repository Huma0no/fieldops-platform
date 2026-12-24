/**
 * Dispatch Intake, Release & Batch Routes
 *
 * Role: Handles PDF route-sheet ingestion/confirmation, manual call creation
 * (`POST /api/dispatch/visits/create-manual`), batch management, and release
 * to Lobby.
 *
 * Guardrails: Persists `company_notes` on manual and PDF-confirmed visits via
 * `createVisitWithSystems`; never leaks unreleased `pending_review` calls into
 * History or Lobby.
 */

const express = require('express');
const multer = require('multer');
const { pool } = require('../db/pool');
const { requireRole } = require('../middleware/auth');
const routeIntake = require('../services/routeIntake');
const { findOrCreateAddress } = require('../helpers/address');
const { createVisitWithSystems, validateCatalogSelections } = require('../helpers/visit');
const { companyDateSql } = require('../helpers/payPeriod');
const { COMPANY_TIME_ZONE } = require('./auth');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

// In-memory cache: batchId → calls array (from route sheet OCR)
const batchCallsCache = new Map();

// The uploaded route PDF, kept on disk while its batch is unreleased so a
// resumed review shows it again (LOBBY-CALL-INTAKE-SPEC, Interrupted review).
// Release to Lobby and Discard delete it.
const fs = require('fs');
const path = require('path');
const intakeDir = () => path.resolve(process.env.INTAKE_STORAGE_DIR || 'data/intake');
const intakePdfPath = batchId => path.join(intakeDir(), `${path.basename(batchId)}.pdf`);
function removeIntakePdf(batchId) {
  fs.rm(intakePdfPath(batchId), { force: true }, () => {});
}

// Rows an unreleased call can have; deleted with it (Discard, single delete).
const UNRELEASED_VISIT_ROWS = ['visit_items', 'visit_services', 'visit_systems', 'visit_system_changes', 'edit_log'];

// POST /api/dispatch/parse-pdf
router.post('/parse-pdf', requireRole('owner', 'dispatcher'), upload.single('pdf'), async (req, res, next) => {
  try {
    // Displacement cleanup: delete previously released batches that no visit
    // references (visits keep their batch; CC-12).
    await pool.query(
      `DELETE FROM pdf_batches b WHERE b.status = 'released'
         AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.batch_id = b.id)`
    );

    if (!req.file) {
      return res.status(400).json({ error: 'pdf file is required' });
    }

    // OCR + CP3000 parser. Nothing is invented: an unreadable sheet has no calls.
    const { calls, route } = await routeIntake.extractCalls(req.file.buffer, pool);
    if (!calls.length) {
      return res.status(422).json({ error: "Couldn't read this PDF", code: 'PDF_UNREADABLE' });
    }
    const now = new Date().toISOString();

    const batchResult = await pool.query(
      `INSERT INTO pdf_batches (id, total_calls, skipped_count, status, created_at)
       VALUES (gen_random_uuid()::text, $1, 0, 'in_review', $2)
       RETURNING id`,
      [calls.length, now]
    );
    const batchId = batchResult.rows[0].id;

    batchCallsCache.set(batchId, calls);
    await fs.promises.mkdir(intakeDir(), { recursive: true });
    await fs.promises.writeFile(intakePdfPath(batchId), req.file.buffer);

    res.json({
      batchId,
      totalCalls: calls.length,
      route: route ?? {},
      calls: calls.map((call, i) => ({ index: i + 1, ...call })),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/batch/:batchId/call/:index
router.get('/batch/:batchId/call/:index', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { batchId, index } = req.params;
    const idx = parseInt(index, 10);

    const batchResult = await pool.query(
      "SELECT * FROM pdf_batches WHERE id = $1 AND status = 'in_review'",
      [batchId]
    );
    if (batchResult.rows.length === 0) {
      return res.status(404).json({ error: 'Batch not found or not in review' });
    }

    const calls = batchCallsCache.get(batchId);
    if (!calls) {
      return res.status(404).json({ error: 'Batch call data not in memory' });
    }
    if (idx < 1 || idx > calls.length) {
      return res.status(404).json({ error: `Call index out of range (1–${calls.length})` });
    }

    res.json({
      index: idx,
      totalCalls: calls.length,
      call: calls[idx - 1],
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/dispatch/batch/:batchId/call/:index/confirm
router.post('/batch/:batchId/call/:index/confirm', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { batchId } = req.params;

    const batchResult = await pool.query(
      "SELECT * FROM pdf_batches WHERE id = $1 AND status = 'in_review'",
      [batchId]
    );
    if (batchResult.rows.length === 0) {
      return res.status(404).json({ error: 'Batch not found or not in review' });
    }

    const { orderNumber, address, city, state, zip, subdivision, builder, scheduledTime, workType, systemCount, notes,
            systems, companyNotes, builderContactName, builderContactPhone,
            preSpecifiedThermostat, preSpecifiedThermostatQty, preIdentifiedAccessories } = req.body;
    const thermostat = preSpecifiedThermostat || null;
    const accessories = Array.isArray(preIdentifiedAccessories) ? preIdentifiedAccessories : [];

    await validateCatalogSelections(pool, { thermostat, accessories });

    const { address: foundAddress, nearMatch } = await findOrCreateAddress(pool, {
      street: address,
      city,
      state,
      zip,
      subdivision,
      builder,
    });

    if (nearMatch) {
      return res.json({
        comparisonRequired: true,
        incomingData: req.body,
        existingAddress: nearMatch,
      });
    }

    const { visitId } = await createVisitWithSystems(pool, {
      addressId: foundAddress.id,
      batchId,
      orderNumber,
      scheduledTime,
      workType,
      systemCount,
      notes,
      systems: Array.isArray(systems) ? systems : undefined,
      companyNotes,
      contactName: builderContactName,
      contactPhone: builderContactPhone,
      thermostat,
      thermostatQty: parseInt(preSpecifiedThermostatQty, 10) || 1,
      accessories,
    });

    res.json({ created: true, visitId });
  } catch (err) {
    next(err);
  }
});

// POST /api/dispatch/batch/:batchId/call/:index/skip
router.post('/batch/:batchId/call/:index/skip', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { batchId } = req.params;

    const result = await pool.query(
      "UPDATE pdf_batches SET skipped_count = skipped_count + 1 WHERE id = $1 AND status = 'in_review' RETURNING skipped_count",
      [batchId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Batch not found or not in review' });
    }

    res.json({ skipped: true, skippedCount: result.rows[0].skipped_count });
  } catch (err) {
    next(err);
  }
});

// POST /api/dispatch/batch/:batchId/release-to-lobby
router.post('/batch/:batchId/release-to-lobby', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { batchId } = req.params;

    const batchResult = await pool.query(
      "SELECT * FROM pdf_batches WHERE id = $1 AND status = 'in_review'",
      [batchId]
    );
    if (batchResult.rows.length === 0) {
      return res.status(404).json({ error: 'Batch not found or not in review' });
    }
    const batch = batchResult.rows[0];

    const countResult = await pool.query(
      "SELECT COUNT(*) FROM visits WHERE batch_id = $1 AND status = 'pending_review'",
      [batchId]
    );
    const actual = parseInt(countResult.rows[0].count, 10);
    const expected = batch.total_calls - batch.skipped_count;

    if (actual !== expected) {
      return res.json({ mismatch: true, expected, actual });
    }

    const now = new Date().toISOString();

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const releaseResult = await client.query(
        `UPDATE visits SET status = 'in_lobby', updated_at = $1
         WHERE batch_id = $2 AND status = 'pending_review'
         RETURNING id`,
        [now, batchId]
      );

      await client.query(
        "UPDATE pdf_batches SET status = 'released' WHERE id = $1",
        [batchId]
      );

      // Mark all assigned visits from previous company days as deferred
      await client.query(
        `UPDATE visits SET is_deferred = true, updated_at = $1
         WHERE status = 'assigned'
           AND ${companyDateSql('created_at', '$2')} < ${companyDateSql('$1', '$2')}
           AND is_deferred = false`,
        [now, COMPANY_TIME_ZONE]
      );

      await client.query('COMMIT');
      removeIntakePdf(batchId);

      const visitIds = releaseResult.rows.map((r) => r.id);
      res.json({ releasedCount: visitIds.length, visitIds });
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

// POST /api/dispatch/visits/create-manual
router.post('/visits/create-manual', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const {
      batchId: existingBatchId,
      orderNumber, address, city, state, zip, subdivision, builder,
      scheduledTime, workType, notes, companyNotes, systems, isPriority, contactName, contactPhone,
      thermostat, thermostatQty: thermostatQtyRaw, accessories: accessoriesRaw,
    } = req.body;
    const accessories = Array.isArray(accessoriesRaw) ? accessoriesRaw
      : typeof accessoriesRaw === 'string' ? accessoriesRaw.split(',').map(s => s.trim()).filter(Boolean)
      : [];

    await validateCatalogSelections(pool, { thermostat: thermostat || null, accessories });

    const { address: foundAddress, nearMatch } = await findOrCreateAddress(pool, {
      street: address, city, state, zip, subdivision, builder,
    });

    if (nearMatch) {
      // Create the batch now if this is the first call, so batchId is in the response
      let batchId = existingBatchId || null;
      if (!batchId) {
        const batchResult = await pool.query(
          `INSERT INTO pdf_batches (id, total_calls, skipped_count, status, created_at, origin)
           VALUES (gen_random_uuid()::text, 0, 0, 'in_review', $1, 'manual') RETURNING id`,
          [new Date().toISOString()]
        );
        batchId = batchResult.rows[0].id;
      }
      return res.json({
        comparisonRequired: true,
        batchId,
        incomingData: req.body,
        existingAddress: nearMatch,
      });
    }

    let batchId = existingBatchId || null;
    if (!batchId) {
      const batchResult = await pool.query(
        `INSERT INTO pdf_batches (id, total_calls, skipped_count, status, created_at, origin)
         VALUES (gen_random_uuid()::text, 0, 0, 'in_review', $1, 'manual') RETURNING id`,
        [new Date().toISOString()]
      );
      batchId = batchResult.rows[0].id;
    }

    const { visitId } = await createVisitWithSystems(pool, {
      addressId: foundAddress.id,
      batchId,
      orderNumber,
      scheduledTime,
      workType,
      notes,
      companyNotes,
      systems,
      isPriority,
      contactName,
      contactPhone,
      thermostat: thermostat || null,
      thermostatQty: parseInt(thermostatQtyRaw, 10) || 1,
      accessories,
    });

    await pool.query('UPDATE pdf_batches SET total_calls = total_calls + 1 WHERE id = $1', [batchId]);

    res.json({ visitId, batchId });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/dispatch/batch/:batchId/visits/:visitId
// An unreleased call is deleted with its rows, like Discard, so it never
// reaches History (2026-11-29). The batch counts it as skipped, which keeps
// Release to Lobby's expected count right.
router.delete('/batch/:batchId/visits/:visitId', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  const { batchId, visitId } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      "SELECT id FROM visits WHERE id = $1 AND batch_id = $2 AND status = 'pending_review' FOR UPDATE",
      [visitId, batchId]
    );
    if (found.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Call not found or already processed' });
    }
    for (const table of UNRELEASED_VISIT_ROWS) {
      await client.query(`DELETE FROM ${table} WHERE visit_id = $1`, [visitId]);
    }
    await client.query('DELETE FROM visits WHERE id = $1', [visitId]);
    await client.query('UPDATE pdf_batches SET skipped_count = skipped_count + 1 WHERE id = $1', [batchId]);
    await client.query('COMMIT');
    res.json({ visitId });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

// GET /api/dispatch/batches/open — unreleased batches, so an interrupted review
// can be resumed or discarded (Day 3). A PDF batch's extracted calls live only
// in memory: after a server restart it can only be discarded.
router.get('/batches/open', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const batches = await pool.query(
      `SELECT b.id, b.origin, b.total_calls, b.skipped_count, b.created_at,
              (SELECT COUNT(*)::int FROM visits v WHERE v.batch_id = b.id) AS handled
       FROM pdf_batches b WHERE b.status = 'in_review' ORDER BY b.created_at`
    );
    const calls = await pool.query(
      `SELECT v.id, v.batch_id, a.street, a.subdivision
       FROM visits v JOIN addresses a ON a.id = v.address_id
       WHERE v.status = 'pending_review' AND v.batch_id = ANY($1)
       ORDER BY v.created_at`,
      [batches.rows.map(b => b.id)]
    );
    res.json(batches.rows.map(b => {
      const confirmed = calls.rows.filter(c => c.batch_id === b.id)
        .map(c => ({ visitId: c.id, street: c.street, subdivision: c.subdivision || '' }));
      return {
        batchId: b.id,
        origin: b.origin,
        createdAt: b.created_at,
        totalCalls: b.total_calls,
        confirmedCalls: confirmed,
        // Calls are handled in order (confirmed, skipped or deleted).
        nextIndex: b.handled + b.skipped_count + 1,
        resumable: b.origin === 'manual' || batchCallsCache.has(b.id),
        pdfAvailable: b.origin === 'pdf' && fs.existsSync(intakePdfPath(b.id)),
      };
    }));
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/batch/:batchId/pdf — the original route PDF of an
// unreleased batch (Resume shows it next to the fields).
router.get('/batch/:batchId/pdf', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const { batchId } = req.params;
    const batch = await pool.query("SELECT 1 FROM pdf_batches WHERE id = $1 AND status = 'in_review'", [batchId]);
    const file = intakePdfPath(batchId);
    if (!batch.rows.length || !fs.existsSync(file)) return res.status(404).json({ error: 'PDF not available' });
    res.type('application/pdf').sendFile(file);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/dispatch/batch/:batchId — Discard (Day 3): deletes an unreleased
// batch and its unreleased calls with their rows. Released calls stay.
router.delete('/batch/:batchId', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  const { batchId } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const batch = await client.query(
      "SELECT id FROM pdf_batches WHERE id = $1 AND status = 'in_review' FOR UPDATE",
      [batchId]
    );
    if (!batch.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Batch not found or already released' });
    }
    const visits = await client.query(
      "SELECT id FROM visits WHERE batch_id = $1 AND status = 'pending_review'",
      [batchId]
    );
    const ids = visits.rows.map(v => v.id);
    for (const table of UNRELEASED_VISIT_ROWS) {
      await client.query(`DELETE FROM ${table} WHERE visit_id = ANY($1)`, [ids]);
    }
    await client.query('DELETE FROM visits WHERE id = ANY($1)', [ids]);
    // Visits that left the review (released, or cancelled one by one) keep the batch.
    await client.query(
      'DELETE FROM pdf_batches WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM visits WHERE batch_id = $1)',
      [batchId]
    );
    await client.query("UPDATE pdf_batches SET status = 'released' WHERE id = $1", [batchId]);
    await client.query('COMMIT');
    batchCallsCache.delete(batchId);
    removeIntakePdf(batchId);
    res.json({ batchId, deletedCalls: ids.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

// GET /api/dispatch/backup-status — backup-age warning (HOME-SCREEN-SPEC §2.6).
// Reads the newest "backup ok" line the nightly job writes to its log
// (BACKUP_LOG_PATH, FIRST-LAUNCH-RUNBOOK §5.6); its stamp is the Mac's local
// time, the server's own. Unset (development): no warning.
const BACKUP_MAX_AGE_MS = 26 * 60 * 60 * 1000;
router.get('/backup-status', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const logPath = process.env.BACKUP_LOG_PATH;
    if (!logPath) return res.json({ configured: false, stale: false, lastSuccessAt: null });
    const text = await fs.promises.readFile(logPath, 'utf8').catch(() => '');
    const stamps = [...text.matchAll(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) backup ok/gm)]
      .map(m => new Date(`${m[1]}T${m[2]}`))
      .filter(d => !Number.isNaN(d.getTime()));
    const last = stamps.length ? new Date(Math.max(...stamps)) : null;
    res.json({
      configured: true,
      lastSuccessAt: last ? last.toISOString() : null,
      stale: !last || Date.now() - last.getTime() > BACKUP_MAX_AGE_MS,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/lobby
router.get('/lobby', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT
        v.id,
        v.work_type,
        v.is_priority,
        v.has_multiple_systems,
        a.street,
        a.subdivision,
        a.builder,
        BOOL_OR(ce.is_a2l) AS has_a2l
      FROM visits v
      JOIN addresses a ON a.id = v.address_id
      LEFT JOIN visit_systems vs ON vs.visit_id = v.id
      LEFT JOIN catalog_equipment ce ON ce.model IN (vs.indoor_model, vs.outdoor_model)
      WHERE v.status = 'in_lobby'
      GROUP BY v.id, v.work_type, v.is_priority, v.has_multiple_systems,
               a.street, a.subdivision, a.builder
      ORDER BY a.subdivision NULLS LAST, a.street
    `);

    res.json(result.rows.map(r => ({
      id: r.id,
      workType: r.work_type,
      isPriority: r.is_priority,
      hasMultipleSystems: r.has_multiple_systems,
      address: { street: r.street, subdivision: r.subdivision, builder: r.builder },
      tags: [
        r.is_priority && 'priority',
        r.has_multiple_systems && 'multiSystem',
        r.has_a2l && 'a2l',
      ].filter(Boolean),
    })));
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/visits/unassigned/count
router.get('/visits/unassigned/count', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  try {
    const result = await pool.query("SELECT COUNT(*) FROM visits WHERE status = 'in_lobby'");
    res.json({ count: parseInt(result.rows[0].count, 10) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
