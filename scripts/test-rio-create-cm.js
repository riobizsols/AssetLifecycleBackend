require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');
const voice = require('../services/voiceAssistantService');

const ORG = 'ORG004';
const msg = 'i would like to create an maintainence for furnace ASS084';

(async () => {
  const pool = await getTenantPool(ORG);
  await runWithDb(pool, async () => {
    console.log('intent', voice.detectIntent(msg));
    const r = await rio.handleChat({
      message: msg,
      userCtx: {
        userId: 'USR004',
        empIntId: 'EMP_INT_0004',
        orgId: ORG,
        hasSuperAccess: true,
      },
    });
    console.log('chat intent', r.intent);
    console.log('needs_confirm', r.needs_confirm);
    console.log('reply:\n', r.reply);
    const ok =
      r.intent === 'create_cm' &&
      r.needs_confirm &&
      /Last maintenance context|Reason:/i.test(r.reply || '') &&
      /ASS084/i.test(r.reply || '');
    console.log(ok ? 'PASS' : 'FAIL');
    if (!ok) process.exitCode = 1;
  });
  process.exit(process.exitCode || 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
