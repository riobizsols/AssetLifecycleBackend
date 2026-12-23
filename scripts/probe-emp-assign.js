require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const depts = await db.query(
      `SELECT DISTINCT d.dept_id, d.text, bd.branch_id
         FROM "tblDepartments" d
         INNER JOIN "tblBR_DEPT" bd ON bd.dept_id = d.dept_id AND COALESCE(bd.int_status,1)=1
        WHERE d.org_id = 'ORG004' AND bd.branch_id = 'BR001'
        ORDER BY d.text`,
    );
    console.log('BR001 depts', depts.rows);
    const melt = depts.rows.find((d) => /melt/i.test(d.text));
    if (melt) {
      const emps = await db.query(
        `SELECT emp_int_id, employee_id, name, full_name, dept_id, int_status
           FROM "tblEmployees" WHERE dept_id = $1 ORDER BY name LIMIT 20`,
        [melt.dept_id],
      );
      console.log('melt employees', emps.rows);
      const admin = emps.rows.find((e) => /system administrator/i.test(e.name || e.full_name || ''));
      if (admin) {
        const assigned = await db.query(
          `SELECT aa.asset_assign_id, aa.asset_id, aa.employee_int_id, aa.dept_id, a.text, a.description
             FROM "tblAssetAssignments" aa
             LEFT JOIN "tblAssets" a ON a.asset_id = aa.asset_id
            WHERE aa.action = 'A' AND aa.latest_assignment_flag = true
              AND (aa.employee_int_id = $1 OR aa.employee_int_id = $2)`,
          [admin.emp_int_id, admin.employee_id],
        );
        console.log('admin assigned', assigned.rows);
      }
    }
    const free = await db.query(
      `SELECT a.asset_id, a.text, a.branch_id, at.assignment_type
         FROM "tblAssets" a
         LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.org_id = 'ORG004'
          AND a.current_status = 'Active'
          AND LOWER(COALESCE(at.assignment_type,'')) = 'user'
          AND a.asset_id NOT IN (
            SELECT DISTINCT aa.asset_id FROM "tblAssetAssignments" aa
             WHERE aa.action = 'A' AND aa.latest_assignment_flag = true
          )
        ORDER BY a.branch_id, a.asset_id`,
    );
    console.log('free user assets', free.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
