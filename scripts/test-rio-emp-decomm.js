require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const Q_EMP_ASSETS = 'for how many asset the gokul raj has been assigned';
const Q_EMP_DEPTS = 'how many department the gokul raj has been assigned';
const Q_DECOMM = 'how many Decommissioned asset have been';

(async () => {
  console.log('emp assets', rio.detectChatIntent(Q_EMP_ASSETS));
  console.log('emp depts', rio.detectChatIntent(Q_EMP_DEPTS));
  console.log('decomm', rio.detectChatIntent(Q_DECOMM));
  console.log('dash still', rio.detectChatIntent('list unassigned assets').intent);

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const ctx = {
      orgId: 'ORG004',
      userId: 'USR004',
      empIntId: 'EMP_INT_0004',
      hasSuperAccess: true,
    };

    const a = await rio.handleChat({ message: Q_EMP_ASSETS, userCtx: ctx });
    console.log('--- emp assets ---\n', a.reply);
    const d = await rio.handleChat({ message: Q_EMP_DEPTS, userCtx: ctx });
    console.log('--- emp depts ---\n', d.reply);
    const c = await rio.handleChat({ message: Q_DECOMM, userCtx: ctx });
    console.log('--- decomm ---\n', c.reply);

    const ok =
      a.intent === 'employee_assignment' &&
      a.facts?.employee?.name === 'Gokul Raj' &&
      a.facts?.asset_count === 6 &&
      d.intent === 'employee_assignment' &&
      d.facts?.department_count >= 1 &&
      c.intent === 'decommissioned_assets' &&
      c.facts?.count === 6 &&
      (c.facts?.rows?.length || 0) > 0 &&
      /Decommissioned|scrapped/i.test(c.reply || '');

    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
