require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const emp = (
      await db.query(
        `SELECT * FROM "tblEmployees" WHERE org_id = $1 AND LOWER(COALESCE(name,'')) LIKE '%gokul%'`,
        ['ORG004'],
      )
    ).rows[0];
    console.log('emp', {
      emp_int_id: emp.emp_int_id,
      employee_id: emp.employee_id,
      name: emp.name,
      dept_id: emp.dept_id,
    });

    const byInt = await db.query(
      `SELECT * FROM "tblAssetAssignments" WHERE employee_int_id = $1 LIMIT 20`,
      [emp.emp_int_id],
    );
    console.log('by emp_int_id', byInt.rows.length, byInt.rows.slice(0, 3));

    const byEmpId = await db.query(
      `SELECT * FROM "tblAssetAssignments" WHERE employee_int_id = $1 LIMIT 20`,
      [emp.employee_id],
    );
    console.log('by employee_id as int col', byEmpId.rows.length);

    const like = await db.query(
      `
      SELECT aa.*, e.name
        FROM "tblAssetAssignments" aa
        LEFT JOIN "tblEmployees" e ON e.emp_int_id = aa.employee_int_id OR e.employee_id = aa.employee_int_id
       WHERE aa.org_id = $1
         AND (
           LOWER(COALESCE(e.name,'')) LIKE '%gokul%'
           OR aa.action_by ILIKE '%gokul%'
         )
       LIMIT 20
      `,
      ['ORG004'],
    );
    console.log('like name', like.rows.length, like.rows.slice(0, 5));

    // Department-owned assets for his dept
    const deptAssets = await db.query(
      `
      SELECT COUNT(DISTINCT aa.asset_id)::int AS n
        FROM "tblAssetAssignments" aa
       WHERE aa.org_id = $1
         AND aa.dept_id = $2
         AND aa.action = 'A'
         AND aa.latest_assignment_flag = true
      `,
      ['ORG004', emp.dept_id],
    );
    console.log('assets in his home dept', emp.dept_id, deptAssets.rows[0]);

    const deptName = await db.query(`SELECT text FROM "tblDepartments" WHERE dept_id = $1`, [
      emp.dept_id,
    ]);
    console.log('dept name', deptName.rows[0]);

    // Sample assignment rows with null employee
    const sample = await db.query(
      `
      SELECT aa.employee_int_id, aa.dept_id, COUNT(*)::int n
        FROM "tblAssetAssignments" aa
       WHERE aa.org_id = $1 AND aa.action = 'A' AND aa.latest_assignment_flag = true
       GROUP BY 1, 2
       ORDER BY n DESC
       LIMIT 15
      `,
      ['ORG004'],
    );
    console.log('assignment mix', sample.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
