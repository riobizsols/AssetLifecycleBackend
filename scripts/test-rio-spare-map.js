require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const q = 'can u say which asset is mapped with carbide Insert CNMG';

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
      r.intent === 'spare_asset_map' &&
      /CNC Machining Centre/i.test(r.reply || '') &&
      /SPC006|Carbide Insert/i.test(r.reply || '') &&
      !/Dust Collector/i.test(r.reply || '');
    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
