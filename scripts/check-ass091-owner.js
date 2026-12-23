require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const row = await db.query(
      `SELECT aa.asset_assign_id, aa.asset_id, aa.employee_int_id, aa.dept_id, e.name
         FROM "tblAssetAssignments" aa
         LEFT JOIN "tblEmployees" e ON e.emp_int_id = aa.employee_int_id
        WHERE aa.asset_id = 'ASS091' AND aa.action = 'A' AND aa.latest_assignment_flag = true`,
    );
    console.log(row.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
