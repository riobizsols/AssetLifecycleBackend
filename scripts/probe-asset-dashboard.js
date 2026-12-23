require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const total = await db.query(
      `SELECT COUNT(*)::int AS n FROM "tblAssets" WHERE org_id = $1`,
      ['ORG004'],
    );
    const assigned = await db.query(
      `SELECT COUNT(DISTINCT a.asset_id)::int AS n
         FROM "tblAssets" a
         INNER JOIN "tblAssetAssignments" aa
           ON a.asset_id = aa.asset_id AND aa.action = 'A' AND aa.latest_assignment_flag = true
        WHERE a.org_id = $1`,
      ['ORG004'],
    );
    const unassigned = await db.query(
      `SELECT COUNT(*)::int AS n
         FROM "tblAssets" a
         LEFT JOIN "tblAssetAssignments" aa
           ON a.asset_id = aa.asset_id AND aa.action = 'A' AND aa.latest_assignment_flag = true
        WHERE a.org_id = $1 AND aa.asset_id IS NULL`,
      ['ORG004'],
    );
    const branches = await db.query(
      `SELECT COALESCE(b.text, '(no branch)') AS branch, COUNT(*)::int AS n
         FROM "tblAssets" a
         LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        WHERE a.org_id = $1
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 10`,
      ['ORG004'],
    );
    const depts = await db.query(
      `SELECT COALESCE(d.text, '(no department)') AS dept, COUNT(DISTINCT a.asset_id)::int AS n
         FROM "tblAssets" a
         LEFT JOIN "tblAssetAssignments" aa
           ON a.asset_id = aa.asset_id AND aa.action = 'A' AND aa.latest_assignment_flag = true
         LEFT JOIN "tblDepartments" d ON d.dept_id = aa.dept_id
        WHERE a.org_id = $1
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 12`,
      ['ORG004'],
    );
    const org = await db.query(
      `SELECT org_id, text FROM "tblOrgs" WHERE org_id = $1`,
      ['ORG004'],
    ).catch(() => ({ rows: [] }));
    console.log(
      JSON.stringify(
        {
          org: org.rows[0],
          total: total.rows[0].n,
          assigned: assigned.rows[0].n,
          unassigned: unassigned.rows[0].n,
          branches: branches.rows,
          depts: depts.rows,
        },
        null,
        2,
      ),
    );
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
