require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const userCtx = { orgId: 'ORG004', userId: 'USR004', hasSuperAccess: true };

async function ask(message) {
  const res = await rio.handleChat({ message, userCtx });
  return res;
}

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const samples = [
      'May i know thecount of maintenance Initiated',
      'count of maintenance Initiated',
      'Count of maintenance Action Pending',
      'count of maintenance Completed',
      'maintenance status count',
    ];

    for (const message of samples) {
      const detected = rio.detectChatIntent(message);
      if (detected.intent !== 'maintenance_status_count') {
        throw new Error(`bad intent for "${message}": ${detected.intent}`);
      }
      const res = await ask(message);
      console.log('Q:', message);
      console.log('A:', res.reply);
      console.log('---');
      if (res.intent !== 'maintenance_status_count') {
        throw new Error(`handleChat intent for "${message}": ${res.intent}`);
      }
      if (/couldn't find that asset|No assets matched/i.test(res.reply || '')) {
        throw new Error(`wrong reply for "${message}"`);
      }
      if (!/\d/.test(res.reply || '')) {
        throw new Error(`missing count for "${message}"`);
      }
    }
  });
  console.log('PASS');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
