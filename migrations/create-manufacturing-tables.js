#!/usr/bin/env node
/**
 * Create Manufacturing inventory/BOM/GRN tables on schema_db + all EAM tenant DBs.
 *
 * Run:
 *   node migrations/create-manufacturing-tables.js
 *   node migrations/create-manufacturing-tables.js --also=ngp_db,manufacturing_db
 *   node migrations/create-manufacturing-tables.js --all-tenants
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Client } = require('pg');
const { getReferenceUrl, buildSchemaDbUrl } = require('../utils/tenantSchemaReference');
const { buildPoolConfig } = require('../utils/pgSsl');
const {
  MANUFACTURING_TABLES,
  ensureManufacturingSchema,
} = require('../utils/ensureManufacturingSchema');

const ALL_EAM_DBS = [
  'abcd_db',
  'activa_db',
  'bannari_db',
  'demopressana_db',
  'honda_db',
  'hospitality',
  'kia_db',
  'manufacturing_db',
  'ngp_db',
  'playwright_db',
  'presanna_db',
  'pressana_db',
  'regression_db',
  'resume_perf_direct_20260830_db',
  'skasc_db',
  // tst_db is listed in tenants registry but the database does not exist on the server
  'schema_db',
];

function parseAlsoArg(argv) {
  const flag = argv.find((a) => a.startsWith('--also='));
  if (!flag) return [];
  return flag
    .slice('--also='.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function tenantDbUrl(dbName) {
  const base = process.env.TENANT_DATABASE_URL || process.env.DATABASE_URL;
  if (!base) {
    throw new Error('TENANT_DATABASE_URL or DATABASE_URL is required');
  }
  return buildSchemaDbUrl(base, dbName);
}

async function migrate(label, connectionString) {
  const client = new Client(buildPoolConfig(connectionString, { connectionTimeoutMillis: 30000 }));
  await client.connect();
  try {
    console.log(`\n[${label}] Ensuring manufacturing tables...`);
    await ensureManufacturingSchema(client);

    const { rows } = await client.query(
      `
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1::text[])
      `,
      [MANUFACTURING_TABLES],
    );
    const found = new Set(rows.map((r) => r.table_name));
    let missing = 0;
    for (const table of MANUFACTURING_TABLES) {
      if (found.has(table)) {
        console.log(`  ✓ ${table}`);
      } else {
        missing += 1;
        console.log(`  ✗ MISSING ${table}`);
      }
    }
    return missing === 0;
  } finally {
    await client.end();
  }
}

(async () => {
  const argv = process.argv.slice(2);
  const allTenants = argv.includes('--all-tenants');
  const also = allTenants ? ALL_EAM_DBS.filter((d) => d !== 'schema_db') : parseAlsoArg(argv);

  const referenceUrl = getReferenceUrl();
  if (!referenceUrl) {
    throw new Error(
      'TENANT_SCHEMA_REFERENCE_URL (or TENANT_DATABASE_URL/DATABASE_URL for schema_db) must be set',
    );
  }

  const targets = [];
  const seen = new Set();
  const push = (name, url) => {
    if (seen.has(name)) return;
    seen.add(name);
    targets.push({ name, url });
  };

  // Always do schema_db first via reference URL
  push('schema_db', referenceUrl);
  for (const name of also) {
    push(name, tenantDbUrl(name));
  }

  let ok = true;
  for (const t of targets) {
    try {
      ok = (await migrate(t.name, t.url)) && ok;
    } catch (err) {
      ok = false;
      console.error(`[${t.name}] FAILED: ${err.message}`);
    }
  }

  if (!ok) {
    console.error('\nOne or more manufacturing migrations failed.');
    process.exit(1);
  }
  console.log(`\nDone. Applied to ${targets.length} database(s).`);
})().catch((err) => {
  console.error('❌ Migration failed:', err.message);
  process.exit(1);
});
