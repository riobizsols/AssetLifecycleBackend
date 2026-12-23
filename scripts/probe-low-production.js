require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const cols = await db.query(`
      SELECT column_name, data_type
        FROM information_schema.columns
       WHERE table_name = 'tblProductionData'
       ORDER BY ordinal_position
    `);
    console.log('cols', cols.rows);

    const sample = await db.query(`
      SELECT * FROM "tblProductionData"
       WHERE org_id = $1
       ORDER BY COALESCE(prod_date, created_on) DESC NULLS LAST
       LIMIT 8
    `, ['ORG004']);
    console.log('sample', sample.rows);

    const yday = await db.query(`
      SELECT CURRENT_DATE - 1 AS yday
    `);
    console.log('yday', yday.rows[0]);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
