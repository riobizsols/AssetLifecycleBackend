require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const COMBINED =
  'what are the total no of asset by organisation, branch and department, and then can you list out unassigned asset, and assigned asset';

const CASES = [
  COMBINED,
  'list unassigned assets',
  'how many assigned assets',
  'total assets by branch',
];

(async () => {
  for (const q of CASES) {
    console.log('intent', q.slice(0, 60), '→', rio.detectChatIntent(q));
  }

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const r = await rio.handleChat({
      message: COMBINED,
      userCtx: {
        orgId: 'ORG004',
        userId: 'USR004',
        empIntId: 'EMP_INT_0004',
        hasSuperAccess: true,
      },
    });
    console.log('--- reply ---');
    console.log(r.reply);
    console.log('--- facts ---', {
      intent: r.intent,
      total: r.facts?.total,
      assigned: r.facts?.assigned_count,
      unassigned: r.facts?.unassigned_count,
      branches: r.facts?.by_branch?.length,
      depts: r.facts?.by_dept?.length,
      assignedListed: r.facts?.assigned_list?.length,
      unassignedListed: r.facts?.unassigned_list?.length,
    });

    const ok =
      r.intent === 'asset_dashboard' &&
      r.facts?.total === 49 &&
      r.facts?.assigned_count === 30 &&
      r.facts?.unassigned_count === 19 &&
      (r.facts?.by_branch?.length || 0) >= 2 &&
      (r.facts?.by_dept?.length || 0) >= 2 &&
      (r.facts?.assigned_list?.length || 0) > 0 &&
      (r.facts?.unassigned_list?.length || 0) > 0 &&
      /By branch/i.test(r.reply || '') &&
      /By department/i.test(r.reply || '') &&
      /Unassigned assets/i.test(r.reply || '') &&
      /Assigned assets/i.test(r.reply || '');

    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
