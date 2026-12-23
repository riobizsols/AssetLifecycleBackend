require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const q = 'which asset showed low production yesterday';

(async () => {
  console.log('intent', rio.detectChatIntent(q));
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const r = await rio.handleChat({
      message: q,
      userCtx: { orgId: 'ORG004', userId: 'USR004', empIntId: 'EMP_INT_0004', hasSuperAccess: true },
    });
    console.log('intent', r.intent);
    console.log(r.reply);
    const ok =
      r.intent === 'low_production' &&
      !r.needs_asset_choice &&
      !/Last maintenance/i.test(r.reply || '') &&
      (/production|target|actual|No production data|latest available/i.test(r.reply || '') ||
        Array.isArray(r.facts?.low_rows));
    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
