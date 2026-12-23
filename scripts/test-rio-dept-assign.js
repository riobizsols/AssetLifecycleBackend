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
    ['Assign an asset to a department', 'dept_assign'],
    ['i would like to assign the branch', 'dept_assign'],
    ['assign asset to department', 'dept_assign'],
    ['department assignment', 'dept_assign'],
    ['list assigned assets', 'asset_dashboard'],
    ['list unassigned assets', 'asset_dashboard'],
    ['how many assets has gokul raj been assigned', 'employee_assignment'],
  ];
  for (const [q, expected] of intentCases) {
    const got = rio.detectChatIntent(q).intent;
    console.log('intent', q, '→', got);
    assert(got === expected, `intent mismatch for "${q}": ${got} != ${expected}`);
  }

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();

    const start = await rio.handleChat({
      message: 'I want to assign an asset',
      userCtx,
    });
    console.log('start', start.intent, start.choices?.map((c) => c.label));
    assert(start.intent === 'dept_assign', 'start intent');
    assert(start.choices?.some((c) => c.kind === 'branch' && /AGS Motors/i.test(c.label)), 'AGS Motors branch');
    assert(start.draft?.step === 'branch', 'draft branch');

    const motors = start.choices.find((c) => /AGS Motors/i.test(c.label));
    const depts = await rio.handleChat({
      message: motors.label,
      action: 'select_branch',
      branch_id: motors.id,
      draft: start.draft,
      userCtx,
    });
    console.log('depts', depts.choices?.map((c) => c.label));
    assert(depts.draft?.step === 'department', 'draft department');
    assert(depts.choices?.length >= 1, 'departments shown');
    assert(depts.choices.every((c) => c.kind === 'department'), 'department choices');

    const dept = depts.choices[0];
    const assets = await rio.handleChat({
      message: dept.label,
      action: 'select_department',
      branch_id: motors.id,
      dept_id: dept.id,
      draft: depts.draft,
      userCtx,
    });
    console.log('assets', assets.choices?.map((c) => `${c.id}:${c.button}`));
    assert(assets.draft?.step === 'asset', 'draft asset');
    assert(assets.draft?.dept_id === dept.id, 'dept kept');

    const target = (assets.choices || []).find((c) => c.kind === 'asset');
    if (!target) {
      console.log('No assignable asset on AGS Motors — wizard steps passed, assign skipped.');
      return;
    }
    assert(target.button === 'Assign', 'Assign button');

    const before = await db.query(
      `SELECT asset_assign_id FROM "tblAssetAssignments"
        WHERE asset_id = $1 AND action = 'A' AND latest_assignment_flag = true`,
      [target.id],
    );
    assert(before.rows.length === 0, 'target already assigned before test');

    let assignId = null;
    try {
      const assigned = await rio.handleChat({
        message: `Assign ${target.label}`,
        action: 'assign_dept_asset',
        branch_id: motors.id,
        dept_id: dept.id,
        asset_id: target.id,
        draft: assets.draft,
        userCtx,
      });
      assignId = assigned.result?.asset_assign_id || null;
      console.log('assigned', assigned.result, assigned.reply.split('\n')[0]);
      assert(assigned.result?.success, 'assign success');

      const row = await db.query(
        `SELECT asset_id, dept_id, employee_int_id, action, latest_assignment_flag
           FROM "tblAssetAssignments"
          WHERE asset_assign_id = $1`,
        [assignId],
      );
      assert(row.rows[0]?.asset_id === target.id, 'row asset');
      assert(row.rows[0]?.dept_id === dept.id, 'row dept');
      assert(row.rows[0]?.employee_int_id == null, 'dept assign has no employee');
      assert(row.rows[0]?.action === 'A', 'action A');
      assert(row.rows[0]?.latest_assignment_flag === true, 'latest flag');

      const stillListed = (assigned.choices || []).some((c) => c.id === target.id);
      assert(!stillListed, 'assigned asset removed from choices');
    } finally {
      if (assignId) {
        await db.query(`DELETE FROM "tblAssetAssignments" WHERE asset_assign_id = $1`, [assignId]);
        console.log('reverted', assignId);
      }
    }
  });

  console.log('PASS');
  process.exit(0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
