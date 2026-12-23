require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const userCtx = { orgId: 'ORG004', userId: 'USR004', hasSuperAccess: true };

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const samples = [
      'List maintenance done on 19/12/2026',
      'how many maintenance completed on 2026-12-19',
      'list maintenance done yesterday',
      'Count of maintenance Completed',
    ];

    for (const message of samples) {
      const detected = rio.detectChatIntent(message);
      const res = await rio.handleChat({ message, userCtx });
      console.log('Q:', message);
      console.log('intent:', detected.intent, detected.day || detected.statuses || '');
      console.log('A:', res.reply);
      console.log('---');

      if (message === 'Count of maintenance Completed') {
        if (detected.intent !== 'maintenance_status_count') {
          throw new Error(`expected status count, got ${detected.intent}`);
        }
        continue;
      }

      if (detected.intent !== 'maintenance_done_list') {
        throw new Error(`expected done list for "${message}", got ${detected.intent}`);
      }
      if (res.intent !== 'maintenance_done_list') {
        throw new Error(`handleChat intent ${res.intent}`);
      }
      if (/couldn't find that asset|No assets matched/i.test(res.reply || '')) {
        throw new Error(`wrong reply for "${message}"`);
      }
      if (!/\d/.test(res.reply || '')) {
        throw new Error(`missing count/list for "${message}"`);
      }
    }
  });
  console.log('PASS');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
