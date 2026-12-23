require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const userCtx = {
  orgId: 'ORG004',
  userId: 'USR004',
  empIntId: 'EMP_INT_0004',
  hasSuperAccess: true,
};

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const before = await db.query(
      `SELECT asset_assign_id, asset_id, dept_id, employee_int_id, action, latest_assignment_flag
         FROM "tblAssetAssignments"
        WHERE employee_int_id = 'EMP_INT_0012' AND action = 'A' AND latest_assignment_flag = true`,
    );
    console.log('vignesh before', before.rows);

    let createdId = null;
    const createdAsset = 'ASS091';
    try {
      if (!before.rows.length) {
        const free = await db.query(
          `SELECT asset_id FROM "tblAssetAssignments"
            WHERE asset_id = $1 AND action = 'A' AND latest_assignment_flag = true`,
          [createdAsset],
        );
        if (!free.rows.length) {
          createdId = `AATEST${Date.now()}`;
          await db.query(
            `INSERT INTO "tblAssetAssignments"
               (asset_assign_id, dept_id, asset_id, org_id, employee_int_id, action, action_on, action_by, latest_assignment_flag)
             VALUES ($1, 'DPT003', $2, 'ORG004', 'EMP_INT_0012', 'A', CURRENT_TIMESTAMP, 'USR004', true)`,
            [createdId, createdAsset],
          );
        }
      }

      const draft = {
        source: 'emp_assign',
        step: 'manage',
        branch_id: 'BR001',
        branch_name: 'AGS Alloys & Steels',
        dept_id: 'DPT002',
        dept_name: 'Plant 1 - Melt Shop',
        employee_id: 'EMP001',
        emp_int_id: 'EMP_INT_0001',
        employee_name: 'System Administrator',
      };

      const reply = await rio.handleChat({
        message: 'i would like to unassign the vigesh and then assign another employee',
        draft,
        pendingIntent: 'emp_assign',
        userCtx,
      });
      console.log('reply', reply.reply);
      console.log('choices', (reply.choices || []).map((c) => `${c.kind}:${c.label}`));
      console.log('draft', reply.draft);

      assert(reply.intent === 'emp_assign', 'emp assign intent');
      assert(reply.draft?.step === 'employee', 'shows employee selection');
      assert(!(reply.choices || []).some((c) => c.kind === 'branch'), 'does not restart at branch');
      assert((reply.choices || []).some((c) => c.kind === 'employee'), 'employee buttons shown');
      assert(/Vignesh/i.test(reply.reply || ''), 'names Vignesh');
      assert(/Select an employee/i.test(reply.reply || ''), 'asks to select employee');

      const after = await db.query(
        `SELECT asset_id FROM "tblAssetAssignments"
          WHERE employee_int_id = 'EMP_INT_0012' AND action = 'A' AND latest_assignment_flag = true`,
      );
      assert(after.rows.length === 0, 'vignesh assets unassigned');
    } finally {
      // Restore any assignment this test closed, and remove a temporary row.
      if (createdId) {
        await db.query(`DELETE FROM "tblAssetAssignments" WHERE asset_assign_id = $1`, [createdId]);
      }
      for (const row of before.rows) {
        await db.query(
          `UPDATE "tblAssetAssignments"
              SET action = 'A', latest_assignment_flag = true, action_on = CURRENT_TIMESTAMP
            WHERE asset_assign_id = $1`,
          [row.asset_assign_id],
        );
      }
      console.log('restored vignesh assignments', before.rows.map((r) => r.asset_assign_id));
    }
  });
  console.log('PASS');
  process.exit(0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
