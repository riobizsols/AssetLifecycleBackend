require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const emps = await db.query(
      `SELECT emp_int_id, employee_id, name, dept_id
         FROM "tblEmployees"
        WHERE name ILIKE '%vig%' OR name ILIKE '%veg%' OR full_name ILIKE '%vig%'
        ORDER BY name`,
    );
    console.log('emps', emps.rows);
    const assets = await db.query(
      `SELECT a.asset_id, a.text, a.description
         FROM "tblAssets" a
        WHERE a.text ILIKE '%vig%' OR a.description ILIKE '%vig%' OR a.text ILIKE '%driller%'
        LIMIT 20`,
    );
    console.log('assets', assets.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
