require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const CASES = [
  ['can i get the count of asset?', null, 50],
  ['can i get the count of CNC asset?', 'cnc', 4],
  ['how many CNC assets', 'cnc', 4],
  ['how many furnaces', 'furnaces', 11],
  ['count of hydraulic press', 'hydraulic press', 3],
  ['how many fans', 'fans', 3],
  ['how many reheating furnace', 'reheating furnace', 3],
];

(async () => {
  for (const [q] of CASES) {
    const d = rio.detectChatIntent(q);
    console.log(q, '→', d.intent, d.facets?.type_hint || '');
  }

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const ctx = {
      orgId: 'ORG004',
      userId: 'USR004',
      empIntId: 'EMP_INT_0004',
      hasSuperAccess: true,
    };
    let fail = 0;
    for (const [q, hint, expect] of CASES) {
      const r = await rio.handleChat({ message: q, userCtx: ctx });
      const ok = r.intent === 'asset_dashboard' && Number(r.facts?.total) === expect;
      console.log(ok ? 'OK' : 'FAIL', q, 'total', r.facts?.total, 'hint', r.facts?.type_hint);
      if (!ok) {
        fail += 1;
        console.log(r.reply);
      } else if (hint) {
        console.log(r.reply.split('\n').slice(0, 8).join('\n'));
      }
    }
    console.log(fail ? 'FAIL' : 'PASS');
    process.exit(fail ? 1 : 0);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
