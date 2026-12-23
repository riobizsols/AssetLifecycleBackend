require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const row = await db.query(
      `SELECT asset_assign_id, dept_id, action, latest_assignment_flag
         FROM "tblAssetAssignments"
        WHERE asset_id = 'ASS035'
        ORDER BY action_on DESC
        LIMIT 5`,
    );
    console.log(row.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
