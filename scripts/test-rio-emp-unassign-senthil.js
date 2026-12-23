require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const before = await db.query(
      `SELECT asset_assign_id, action, latest_assignment_flag
         FROM "tblAssetAssignments"
        WHERE asset_assign_id = 'AA1797833452504'`,
    );
    try {
      const reply = await rio.handleChat({
        message: 'i would like to unassign the senthil and then assign another employee',
        draft: {
          source: 'emp_assign',
          step: 'manage',
          branch_id: 'BR001',
          branch_name: 'AGS Alloys & Steels',
          dept_id: 'DPT003',
          dept_name: 'Plant 2 - Rolling Mill',
          employee_id: 'EMP013',
          emp_int_id: 'EMP_INT_0013',
          employee_name: 'Senthil Murugan',
        },
        pendingIntent: 'emp_assign',
        userCtx: { orgId: 'ORG004', userId: 'USR004', hasSuperAccess: true },
      });
      console.log(reply.reply);
      console.log((reply.choices || []).map((c) => c.label));
      const after = await db.query(
        `SELECT action, latest_assignment_flag FROM "tblAssetAssignments" WHERE asset_assign_id = 'AA1797833452504'`,
      );
      console.log('after', after.rows[0]);
      if (reply.draft?.step !== 'employee') throw new Error('expected employee step');
      if ((reply.choices || []).some((c) => c.kind === 'branch')) throw new Error('restarted at branch');
      if (after.rows[0]?.latest_assignment_flag !== false) throw new Error('asset was not unassigned');
      console.log('PASS');
    } finally {
      if (before.rows[0]) {
        await db.query(
          `UPDATE "tblAssetAssignments"
              SET action = $2, latest_assignment_flag = $3
            WHERE asset_assign_id = $1`,
          [before.rows[0].asset_assign_id, before.rows[0].action, before.rows[0].latest_assignment_flag],
        );
        console.log('restored', before.rows[0]);
      }
    }
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
