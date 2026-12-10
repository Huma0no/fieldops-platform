/**
 * scripts/calc-rules-snapshot.mjs
 * Writes the charge rules the standalone Calc page ships
 * (docs/fieldops/CALC-SPEC.md, Hosting): the same rows GET /catalog/charge-rules
 * returns, read from the dev database (DATABASE_URL). Read only; never edit the
 * snapshot by hand.
 *
 *   node scripts/calc-rules-snapshot.mjs
 */

import fs from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
export const SNAPSHOT_FILE = fileURLToPath(new URL('../frontend/calc/data/charge-rules.snapshot.json', import.meta.url))

async function main () {
  require('dotenv').config()
  const { Client } = require('pg')
  const { CHARGE_RULES_SQL } = require('../src/services/charge-rules')
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    const { rows: [{ name }] } = await client.query('SELECT current_database() AS name')
    console.log(`reading charge rules from ${name}`)
    const { rows } = await client.query(CHARGE_RULES_SQL)
    if (!rows.length) throw new Error(`${name} has no charge rules (migration 040)`)
    fs.writeFileSync(SNAPSHOT_FILE, `${JSON.stringify(rows, null, 2)}\n`)
    console.log(`wrote ${rows.length} rules to ${SNAPSHOT_FILE}`)
  } finally {
    await client.end()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err.message); process.exit(1) })
}
