require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const ids = await db.query(
      `SELECT asset_assign_id FROM "tblAssetAssignments" ORDER BY action_on DESC NULLS LAST LIMIT 5`,
    );
    console.log(ids.rows);
    const types = await db.query(
      `SELECT assignment_type, COUNT(*)::int n FROM "tblAssetTypes" GROUP BY 1`,
    );
    console.log('assignment types', types.rows);
    const branches = await db.query(
      `SELECT branch_id, text FROM "tblBranches" WHERE org_id = $1 AND COALESCE(int_status,1)=1 ORDER BY text`,
      ['ORG004'],
    );
    console.log('branches', branches.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
