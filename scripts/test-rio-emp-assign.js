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
  const intentCases = [
    ['Assign an asset to an employee', 'emp_assign'],
    ['employee assignment', 'emp_assign'],
    ['unassign employee asset', 'emp_assign'],
    ['Assign an asset to a department', 'dept_assign'],
    ['how many assets has gokul raj been assigned', 'employee_assignment'],
    ['list assigned assets', 'asset_dashboard'],
  ];
  for (const [q, expected] of intentCases) {
    const got = rio.detectChatIntent(q).intent;
    console.log('intent', q, '→', got);
    assert(got === expected, `intent mismatch for "${q}": ${got} != ${expected}`);
  }

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const createdIds = [];

    const start = await rio.handleChat({
      message: 'Assign an asset to an employee',
      userCtx,
    });
    assert(start.intent === 'emp_assign', 'start intent');
    const alloys = start.choices.find((c) => /AGS Alloys/i.test(c.label));
    assert(alloys, 'alloys branch');

    const depts = await rio.handleChat({
      action: 'select_branch',
      message: alloys.label,
      branch_id: alloys.id,
      draft: start.draft,
      userCtx,
    });
    const melt = depts.choices.find((c) => /Melt Shop/i.test(c.label));
    assert(melt, 'melt shop department');

    const emps = await rio.handleChat({
      action: 'select_department',
      message: melt.label,
      branch_id: alloys.id,
      dept_id: melt.id,
      draft: depts.draft,
      userCtx,
    });
    const admin = emps.choices.find((c) => /System Administrator/i.test(c.label));
    assert(admin, 'system administrator');

    const board = await rio.handleChat({
      action: 'select_employee',
      message: admin.label,
      branch_id: alloys.id,
      dept_id: melt.id,
      employee_id: admin.id,
      emp_int_id: admin.emp_int_id,
      draft: emps.draft,
      userCtx,
    });
    console.log('board assigned', board.facts?.assigned?.map((a) => a.asset_id));
    console.log('board free', board.facts?.free?.map((a) => a.asset_id));
    assert(board.draft?.step === 'manage', 'manage step');
    assert((board.facts?.assigned || []).some((a) => a.asset_id === 'ASS086'), 'staff bus listed');
    assert(board.choices.some((c) => c.button === 'Unassign' && c.asset_id === 'ASS086'), 'unassign button');
    const free = board.choices.find((c) => c.button === 'Assign' && c.asset_id === 'ASS091');
    assert(free, 'free driller assign button');

    try {
      const assigned = await rio.handleChat({
        action: 'assign_emp_asset',
        message: free.label,
        branch_id: alloys.id,
        dept_id: melt.id,
        emp_int_id: admin.emp_int_id,
        asset_id: 'ASS091',
        draft: board.draft,
        userCtx,
      });
      assert(assigned.result?.success, 'assign ASS091');
      createdIds.push(assigned.result.asset_assign_id);
      console.log('assigned', assigned.result);

      const afterAssign = assigned.choices.find((c) => c.button === 'Unassign' && c.asset_id === 'ASS091');
      assert(afterAssign, 'newly assigned asset has Unassign');

      const unassigned = await rio.handleChat({
        action: 'unassign_emp_asset',
        message: `Unassign ${afterAssign.label}`,
        asset_id: 'ASS091',
        asset_assign_id: afterAssign.id,
        draft: assigned.draft,
        userCtx,
      });
      assert(unassigned.result?.unassigned, 'unassign ASS091');
      console.log('unassigned', unassigned.result);

      const switched = await rio.handleChat({
        action: 'switch_employee',
        message: 'Choose another employee',
        draft: unassigned.draft,
        userCtx,
      });
      const karthik = switched.choices.find((c) => /Karthik/i.test(c.label));
      assert(karthik, 'karthik listed');

      const karthikBoard = await rio.handleChat({
        action: 'select_employee',
        message: karthik.label,
        employee_id: karthik.id,
        emp_int_id: karthik.emp_int_id,
        draft: switched.draft,
        userCtx,
      });
      const reassign = await rio.handleChat({
        action: 'assign_emp_asset',
        message: 'Assign ASS091',
        asset_id: 'ASS091',
        draft: karthikBoard.draft,
        userCtx,
      });
      assert(reassign.result?.success, 'assign ASS091 to new employee');
      createdIds.push(reassign.result.asset_assign_id);

      const row = await db.query(
        `SELECT employee_int_id, action, latest_assignment_flag
           FROM "tblAssetAssignments" WHERE asset_assign_id = $1`,
        [reassign.result.asset_assign_id],
      );
      assert(row.rows[0]?.employee_int_id === karthik.emp_int_id, 'new member owns asset');
      assert(row.rows[0]?.action === 'A' && row.rows[0]?.latest_assignment_flag === true, 'active assignment');

      const release = await rio.handleChat({
        action: 'unassign_emp_asset',
        message: 'Unassign ASS091',
        asset_id: 'ASS091',
        asset_assign_id: reassign.result.asset_assign_id,
        draft: reassign.draft,
        userCtx,
      });
      assert(release.result?.unassigned, 'release from new employee');
    } finally {
      // Restore ASS091 to free: any test row left active is closed, historical admin rows stay untouched.
      await db.query(
        `UPDATE "tblAssetAssignments"
            SET action = 'C', latest_assignment_flag = false, action_on = CURRENT_TIMESTAMP
          WHERE asset_id = 'ASS091'
            AND action = 'A'
            AND latest_assignment_flag = true
            AND asset_assign_id = ANY($1::text[])`,
        [createdIds],
      );
      if (createdIds.length) {
        await db.query(`DELETE FROM "tblAssetAssignments" WHERE asset_assign_id = ANY($1::text[])`, [createdIds]);
      }
      console.log('cleaned', createdIds);
    }

    const stillAdmin = await db.query(
      `SELECT asset_id FROM "tblAssetAssignments"
        WHERE employee_int_id = 'EMP_INT_0001' AND action = 'A' AND latest_assignment_flag = true
        ORDER BY asset_id`,
    );
    console.log('admin still', stillAdmin.rows.map((r) => r.asset_id));
    assert(stillAdmin.rows.some((r) => r.asset_id === 'ASS086'), 'admin staff bus kept');
    assert(stillAdmin.rows.some((r) => r.asset_id === 'ASS088'), 'admin driller kept');
  });

  console.log('PASS');
  process.exit(0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
