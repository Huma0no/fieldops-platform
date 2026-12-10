/**
 * scripts/guided-catalog-snapshot.mjs
 * Writes the catalog snapshot the standalone Guided page ships as its offline
 * cache (docs/fieldops/GUIDED-SPEC.md, Context): equipment (btu for the system
 * selector) and accessory items with the wiring profile fields, no prices.
 * Generated from the dev database (DATABASE_URL); never edit it by hand.
 *
 *   node scripts/guided-catalog-snapshot.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SNAPSHOT_FILE = fileURLToPath(new URL('../frontend/guided/data/catalog.snapshot.json', import.meta.url))

// The rows Guided reads: the picker lists and the profile inputs.
export async function catalogSnapshot (client) {
  const equipment = await client.query(
    'SELECT model, unit_type, brand, series, btu, control, stages, board FROM catalog_equipment ORDER BY model')
  const items = await client.query(
    "SELECT item_name, category, wiring_profile FROM catalog_items WHERE category IN ('thermostat', 'accessory') ORDER BY category, item_name")
  return { equipment: equipment.rows, items: items.rows }
}

async function main () {
  const { default: dotenv } = await import('dotenv')
  dotenv.config()
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    const snapshot = await catalogSnapshot(client)
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot, null, 2) + '\n')
    console.log(`wrote ${path.relative(process.cwd(), SNAPSHOT_FILE)}: ${snapshot.equipment.length} models, ${snapshot.items.length} items`)
  } finally {
    await client.end()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err.message); process.exit(1) })
}
