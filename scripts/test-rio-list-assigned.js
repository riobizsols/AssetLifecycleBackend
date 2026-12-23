require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const CASES = [
  'can you list out tthe assigned asset',
  'can you list out the assigned asset',
  'list assigned assets',
  'show me unassigned assets',
  'for how many asset the gokul raj has been assigned',
];

(async () => {
  for (const q of CASES) {
    console.log(q, '→', rio.detectChatIntent(q).intent, rio.detectChatIntent(q).facets || rio.detectChatIntent(q).nameHint || '');
  }

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const ctx = {
      orgId: 'ORG004',
      userId: 'USR004',
      empIntId: 'EMP_INT_0004',
      hasSuperAccess: true,
    };
    const r = await rio.handleChat({
      message: 'can you list out the assigned asset',
      userCtx: ctx,
    });
    console.log('---\n', r.reply?.slice(0, 500));
    const ok =
      r.intent === 'asset_dashboard' &&
      r.facts?.assigned_count === 30 &&
      (r.facts?.assigned_list?.length || 0) > 0 &&
      !/could not find an employee/i.test(r.reply || '');
    console.log(ok ? 'PASS' : 'FAIL', {
      intent: r.intent,
      assigned: r.facts?.assigned_count,
      listed: r.facts?.assigned_list?.length,
    });
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
