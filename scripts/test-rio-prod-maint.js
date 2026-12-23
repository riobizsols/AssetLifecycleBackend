require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const q = 'can i know which production is under maintainence';
const lowQ = 'which asset showed low production yesterday';

(async () => {
  console.log('maint intent', rio.detectChatIntent(q));
  console.log('low intent', rio.detectChatIntent(lowQ));
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const r = await rio.handleChat({
      message: q,
      userCtx: { orgId: 'ORG004', userId: 'USR004', empIntId: 'EMP_INT_0004', hasSuperAccess: true },
    });
    console.log('intent', r.intent);
    console.log(r.reply);
    console.log('count', r.facts?.count, 'of', r.facts?.total_machines);
    const count = Number(r.facts?.count);
    const ok =
      r.intent === 'production_maintenance' &&
      !/Low production|below target|shortfall|open work|Open maintenance AMS/i.test(r.reply || '') &&
      Number.isFinite(count) &&
      count >= 1 &&
      count < Number(r.facts?.total_machines || 0) &&
      /ASS084|under maintenance/i.test(r.reply || '');
    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
