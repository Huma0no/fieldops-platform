/**
 * Canonical Street Address Normalization & Lookup
 *
 * Role: Centralizes `normalizeStreetPrefix`, `normalizeStreet` (with the
 * 14-suffix USPS map), `findNearMatch`, and `findOrCreateAddress`.
 *
 * Guardrails: Single source of truth for address strings; `findNearMatch` must
 * handle `NULL`/empty ZIP values safely via `COALESCE` without colliding
 * unrelated streets.
 */

const { pool: defaultPool } = require('../db/pool');

const STREET_SUFFIX_MAP = {
  STREET: 'ST',
  DRIVE: 'DR',
  COURT: 'CT',
  LANE: 'LN',
  AVENUE: 'AVE',
  ROAD: 'RD',
  BOULEVARD: 'BLVD',
  CIRCLE: 'CIR',
  PLACE: 'PL',
  PARKWAY: 'PKWY',
  TERRACE: 'TER',
  WAY: 'WAY',
  TRAIL: 'TRL',
  HIGHWAY: 'HWY',
};

function normalizeStreetPrefix(street) {
  return String(street ?? '')
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeStreet(street) {
  const cleaned = normalizeStreetPrefix(street);
  if (!cleaned) return '';
  const tokens = cleaned.split(' ');
  if (tokens.length >= 2) {
    const last = tokens[tokens.length - 1];
    if (STREET_SUFFIX_MAP[last]) {
      tokens[tokens.length - 1] = STREET_SUFFIX_MAP[last];
    }
  }
  return tokens.join(' ');
}

async function findNearMatch(pool, normalizedStreet, zip) {
  if (!normalizedStreet) return null;
  const cleanZip = String(zip ?? '').trim();
  const result = await pool.query(
    `SELECT * FROM addresses
     WHERE LEFT(UPPER(street), 6) = LEFT($1, 6)
       AND split_part(UPPER(street), ' ', 1) = split_part($1, ' ', 1)
       AND LEFT(split_part(UPPER(street), ' ', 2), 2) = LEFT(split_part($1, ' ', 2), 2)
       AND COALESCE(TRIM(zip), '') = $2
       AND street != $1
     LIMIT 1`,
    [normalizedStreet, cleanZip]
  );
  return result.rows[0] || null;
}

async function findOrCreateAddress(pool, { street, city, state, zip, subdivision, builder }) {
  const normalized = normalizeStreet(street);

  // 1. Exact match: the confirmed non-empty values replace the stored ones;
  // a blank never clears a stored value (D4-01, F5-SPEC).
  const exact = await pool.query(
    `UPDATE addresses
     SET city = COALESCE(NULLIF(TRIM($2), ''), city), state = COALESCE(NULLIF(TRIM($3), ''), state),
         zip = COALESCE(NULLIF(TRIM($4), ''), zip), subdivision = COALESCE(NULLIF(TRIM($5), ''), subdivision),
         builder = COALESCE(NULLIF(TRIM($6), ''), builder)
     WHERE street = $1
     RETURNING *`,
    [normalized, city ?? null, state ?? null, zip ?? null, subdivision ?? null, builder ?? null]
  );
  if (exact.rows.length > 0) {
    return { address: exact.rows[0], nearMatch: null };
  }

  // 2. Near match
  const near = await findNearMatch(pool, normalized, zip);
  if (near) {
    return { address: null, nearMatch: near };
  }

  // 3. Insert (ON CONFLICT in case of race — returns existing row)
  const insertResult = await pool.query(
    `INSERT INTO addresses (id, street, city, state, zip, subdivision, builder)
     VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6)
     ON CONFLICT (street) DO NOTHING
     RETURNING *`,
    [normalized, city || null, state || null, zip || null, subdivision || null, builder || null]
  );

  if (insertResult.rows.length > 0) {
    return { address: insertResult.rows[0], nearMatch: null };
  }

  // Race-condition fallback: another process inserted the same street
  const fallback = await pool.query('SELECT * FROM addresses WHERE street = $1', [normalized]);
  return { address: fallback.rows[0], nearMatch: null };
}

module.exports = { STREET_SUFFIX_MAP, normalizeStreetPrefix, normalizeStreet, findNearMatch, findOrCreateAddress };
