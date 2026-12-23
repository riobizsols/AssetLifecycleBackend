require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const deptCols = await db.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'tblDepartments' ORDER BY 1`,
    );
    console.log('dept cols', deptCols.rows.map((r) => r.column_name).join(', '));
    const depts = await db.query(
      `SELECT DISTINCT d.dept_id, d.text, bd.branch_id
         FROM "tblDepartments" d
         INNER JOIN "tblBR_DEPT" bd ON bd.dept_id = d.dept_id AND bd.int_status = 1
        WHERE d.int_status = 1 AND bd.branch_id = 'BR002'
        ORDER BY d.text`,
    );
    console.log('BR002 depts', depts.rows);
    const assets = await db.query(
      `SELECT a.asset_id, a.text, a.branch_id, at.assignment_type, at.text AS type_name
         FROM "tblAssets" a
         LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.org_id = 'ORG004'
          AND a.current_status = 'Active'
          AND LOWER(COALESCE(at.assignment_type, '')) = 'department'
          AND a.asset_id NOT IN (
            SELECT DISTINCT aa.asset_id FROM "tblAssetAssignments" aa
             WHERE aa.action = 'A' AND aa.latest_assignment_flag = true
          )
        ORDER BY a.branch_id, a.asset_id
        LIMIT 20`,
    );
    console.log('assignable', assets.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
