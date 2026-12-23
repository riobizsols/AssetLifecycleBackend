require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();

    const emps = await db.query(
      `
      SELECT emp_int_id, employee_id, name, first_name, last_name, full_name, dept_id
        FROM "tblEmployees"
       WHERE org_id = $1
         AND (
           LOWER(COALESCE(name, '')) LIKE '%gokul%'
           OR LOWER(COALESCE(full_name, '')) LIKE '%gokul%'
           OR LOWER(COALESCE(first_name, '')) LIKE '%gokul%'
           OR LOWER(COALESCE(last_name, '')) LIKE '%raj%'
         )
       LIMIT 20
      `,
      ['ORG004'],
    );
    console.log('emps', JSON.stringify(emps.rows, null, 2));

    if (emps.rows[0]) {
      const id = emps.rows[0].emp_int_id;
      const counts = await db.query(
        `
        SELECT COUNT(DISTINCT aa.asset_id)::int AS assets,
               COUNT(DISTINCT aa.dept_id)::int AS depts
          FROM "tblAssetAssignments" aa
         WHERE aa.employee_int_id = $1
           AND aa.action = 'A'
           AND aa.latest_assignment_flag = true
        `,
        [id],
      );
      console.log('counts', counts.rows[0]);

      const assets = await db.query(
        `
        SELECT a.asset_id, a.text AS asset_name, d.text AS dept_name
          FROM "tblAssetAssignments" aa
          JOIN "tblAssets" a ON a.asset_id = aa.asset_id
          LEFT JOIN "tblDepartments" d ON d.dept_id = aa.dept_id
         WHERE aa.employee_int_id = $1
           AND aa.action = 'A'
           AND aa.latest_assignment_flag = true
         ORDER BY a.text
         LIMIT 20
        `,
        [id],
      );
      console.log('assets', assets.rows);

      const depts = await db.query(
        `
        SELECT DISTINCT d.dept_id, d.text AS dept_name, COUNT(DISTINCT aa.asset_id)::int AS asset_count
          FROM "tblAssetAssignments" aa
          JOIN "tblDepartments" d ON d.dept_id = aa.dept_id
         WHERE aa.employee_int_id = $1
           AND aa.action = 'A'
           AND aa.latest_assignment_flag = true
         GROUP BY d.dept_id, d.text
        `,
        [id],
      );
      console.log('depts', depts.rows);
    }

    // Also sample other employees with assignments
    const top = await db.query(
      `
      SELECT e.emp_int_id, e.name, e.full_name,
             COUNT(DISTINCT aa.asset_id)::int AS assets
        FROM "tblAssetAssignments" aa
        JOIN "tblEmployees" e ON e.emp_int_id = aa.employee_int_id
       WHERE aa.org_id = $1
         AND aa.action = 'A'
         AND aa.latest_assignment_flag = true
         AND aa.employee_int_id IS NOT NULL
       GROUP BY e.emp_int_id, e.name, e.full_name
       ORDER BY assets DESC
       LIMIT 8
      `,
      ['ORG004'],
    );
    console.log('top assigned emps', top.rows);

    const decomm = await db.query(
      `
      SELECT COUNT(DISTINCT a.asset_id)::int AS n
        FROM "tblAssets" a
        LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
       WHERE a.org_id = $1
         AND (a.current_status IN ('Decommissioned', 'SCRAPPED') OR asd.asd_id IS NOT NULL)
      `,
      ['ORG004'],
    );
    console.log('decomm', decomm.rows[0]);

    const decommList = await db.query(
      `
      SELECT a.asset_id, a.text, a.current_status, a.serial_number
        FROM "tblAssets" a
        LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
       WHERE a.org_id = $1
         AND (a.current_status IN ('Decommissioned', 'SCRAPPED') OR asd.asd_id IS NOT NULL)
       ORDER BY a.text
       LIMIT 10
      `,
      ['ORG004'],
    );
    console.log('decomm list', decommList.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
