/**
 * Diagnose where inventory category data lives (no secrets printed).
 * node scripts/diagnose-inventory-category-tables.js
 */
require('dotenv').config();

async function inspectPool(label, pool) {
  const dbname = await pool.query('SELECT current_database() AS d');
  console.log(`\n=== ${label} db=${dbname.rows[0].d} ===`);
  const tables = [
    'tblCategory',
    'tblSubCat',
    'tblInventoryCategory',
    'tblInventorySubCategory',
  ];
  for (const t of tables) {
    try {
      const exists = await pool.query('SELECT to_regclass($1) AS reg', [
        `public."${t}"`,
      ]);
      if (!exists.rows[0].reg) {
        console.log(`${t}: MISSING`);
        continue;
      }
      const cols = await pool.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [t],
      );
      const cnt = await pool.query(`SELECT COUNT(*)::int AS c FROM "${t}"`);
      console.log(
        `${t}: rows=${cnt.rows[0].c} cols=${cols.rows
          .map((r) => r.column_name)
          .join(',')}`,
      );
      if (cnt.rows[0].c > 0) {
        const sample = await pool.query(
          `SELECT * FROM "${t}" ORDER BY created_on DESC NULLS LAST LIMIT 5`,
        );
        console.log(
          '  sample:',
          sample.rows.map((r) => ({
            id: r.cat_id || r.subcat_id,
            name: r.cat_name || r.subcat_name,
            org_id: r.org_id,
            parent: r.cat_id && r.subcat_id ? r.cat_id : undefined,
          })),
        );
      }
    } catch (e) {
      console.log(`${t}: ERROR ${e.message}`);
    }
  }
}

(async () => {
  const { getTenantPool, getTenantCredentials } = require('../services/tenantService');
  const { Pool } = require('pg');

  const creds = await getTenantCredentials('ORG004');
  console.log('ORG004 tenant database name:', creds.database);
  console.log(
    'Effective host/port:',
    process.env.TENANT_DB_HOST_OVERRIDE || creds.host,
    process.env.TENANT_DB_PORT_OVERRIDE || creds.port,
  );

  const tenantPool = await getTenantPool('ORG004');
  await inspectPool('ORG004 tenant', tenantPool);

  const main = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await inspectPool('DATABASE_URL', main);
  } finally {
    await main.end();
  }

  // Ensure schema + try a dry create path mapping
  const { ensureInventoryCategorySchema } = require('../utils/ensureInventoryCategorySchema');
  const { ensureInventorySubCategorySchema } = require('../utils/ensureInventorySubCategorySchema');
  console.log('\nEnsuring schema on ORG004...');
  await ensureInventoryCategorySchema(tenantPool);
  await ensureInventorySubCategorySchema(tenantPool);
  await inspectPool('ORG004 after ensure', tenantPool);

  process.exit(0);
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
