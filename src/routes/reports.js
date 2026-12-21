const express = require('express');
const { pool } = require('../db/pool');
const { requireRole } = require('../middleware/auth');
const { COMPANY_TIME_ZONE } = require('./auth');
const { companyDateSql } = require('../helpers/payPeriod');

const router = express.Router();

// Usage reports (docs/dispatch/REPORTS-SPEC.md). The range is inclusive, by
// the company date of the visit's completion.
function reportFilter(req) {
  const { dateFrom, dateTo, technicianId } = req.query;
  if (!dateFrom || !dateTo) return null;
  const params = [dateFrom, dateTo, COMPANY_TIME_ZONE];
  const date = companyDateSql('v.completed_at', '$3');
  const techClause = technicianId ? `AND v.technician_id = $${params.push(technicianId)}` : '';
  return {
    params,
    date,
    where: `v.status IN ('completed', 'temporarily')
        AND ${date} BETWEEN $1::date AND $2::date
        ${techClause}`,
  };
}

// "32" -> "R-32"; case and spaces ignored; none -> null.
function refrigerantType(value) {
  const text = String(value ?? '').toUpperCase().replace(/\s+/g, '');
  if (!text) return null;
  return text.startsWith('R') ? text.replace(/^R-?/, 'R-') : `R-${text}`;
}

// GET /api/dispatch/reports/equipment — restock: accessories & thermostats, one row per visit.
router.get('/reports/equipment', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  const filter = reportFilter(req);
  if (!filter) return res.status(400).json({ error: 'dateFrom and dateTo are required' });
  try {
    const { rows } = await pool.query(`
      SELECT
        v.id AS visit_id,
        to_char(${filter.date}, 'YYYY-MM-DD') AS date,
        a.street AS address,
        t.name   AS technician_name,
        vi.item_name,
        vi.category,
        vi.description,
        vi.quantity
      FROM visit_items  vi
      JOIN visits       v  ON v.id  = vi.visit_id
      JOIN addresses    a  ON a.id  = v.address_id
      JOIN technicians  t  ON t.id  = v.technician_id
      -- Restock (shared/CATALOG.md): thermostats, tech-supplied accessories and "Other".
      WHERE (vi.category = 'thermostat'
             OR (vi.category = 'accessory' AND (vi.tech_supplied OR vi.item_name = 'Other')))
        AND ${filter.where}
      ORDER BY ${filter.date}, a.street, v.completed_at, v.id, vi.category DESC, vi.item_name
    `, filter.params);

    const visits = new Map();
    for (const r of rows) {
      if (!visits.has(r.visit_id)) {
        visits.set(r.visit_id, { visitId: r.visit_id, date: r.date, address: r.address, technicianName: r.technician_name, items: [] });
      }
      visits.get(r.visit_id).items.push({ itemName: r.item_name, category: r.category, description: r.description ?? null, quantity: r.quantity });
    }
    res.json([...visits.values()]);
  } catch (err) {
    next(err);
  }
});

// GET /api/dispatch/reports/refrigerant — the latest Weigh-In per address and system.
router.get('/reports/refrigerant', requireRole('owner', 'dispatcher'), async (req, res, next) => {
  const filter = reportFilter(req);
  if (!filter) return res.status(400).json({ error: 'dateFrom and dateTo are required' });
  try {
    const { rows } = await pool.query(`
      SELECT DISTINCT ON (w.address_id, w.system_number)
        a.id     AS address_id,
        a.street AS address,
        w.system_number,
        w.adjusted_oz,
        w.refrigerant,
        to_char(${filter.date}, 'YYYY-MM-DD') AS date,
        w.factory_charge_oz   AS factory_charge_used,
        w.factory_line_config,
        w.manufacturer,
        w.factory_length_ft,
        w.liquid_od,
        w.suction_od,
        v.completed_at,
        v.technician_id
      FROM weigh_in_data w
      JOIN addresses a ON a.id = w.address_id
      JOIN visits    v ON v.address_id = a.id
      WHERE ${filter.where}
      ORDER BY w.address_id, w.system_number, v.completed_at DESC
    `, filter.params);

    rows.sort((x, y) => x.date.localeCompare(y.date) || x.address.localeCompare(y.address) || x.system_number - y.system_number);
    res.json(rows.map(r => ({
      addressId:         r.address_id,
      address:           r.address,
      systemNumber:      r.system_number,
      refrigerant:       refrigerantType(r.refrigerant),
      adjustedOz:        r.adjusted_oz,
      date:              r.date,
      factoryChargeUsed: r.factory_charge_used,
      factoryLineConfig: r.factory_line_config,
      manufacturer:      r.manufacturer,
      factoryLengthFt:   r.factory_length_ft,
      liquidOd:          r.liquid_od,
      suctionOd:         r.suction_od,
      completedAt:       r.completed_at,
      technicianId:      r.technician_id,
    })));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
