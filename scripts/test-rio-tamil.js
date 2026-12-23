require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');
const lang = require('../services/assistantLanguage');

(async () => {
  console.log('detect', lang.detectLang('உற்பத்தியில் எல்லா இயந்திரங்களும் இயங்குகின்றனவா?'));
  console.log('intent ta', rio.detectChatIntent('உற்பத்தியில் எல்லா இயந்திரங்களும் இயங்குகின்றனவா?'));
  console.log('intent stock', rio.detectChatIntent('20க்கு குறைவான உதிரி பாகங்கள்'));

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const r1 = await rio.handleChat({
      message: 'உற்பத்தியில் எல்லா இயந்திரங்களும் இயங்குகின்றனவா?',
      lang: 'ta',
      userCtx: { orgId: 'ORG004', userId: 'USR004', empIntId: 'EMP_INT_0004', hasSuperAccess: true },
    });
    console.log('prod', r1.intent, r1.lang, String(r1.reply).slice(0, 180));

    const r2 = await rio.handleChat({
      message: 'எந்த உதிரி பாகங்கள் ரீஸ்டாக் வேண்டும்?',
      lang: 'ta',
      userCtx: { orgId: 'ORG004', userId: 'USR004', empIntId: 'EMP_INT_0004', hasSuperAccess: true },
    });
    console.log('restock', r2.intent, r2.lang, String(r2.reply).slice(0, 180));

    const ok =
      r1.lang === 'ta' &&
      r1.intent === 'production_running' &&
      /இயந்திர|இயங்கு/.test(r1.reply || '') &&
      r2.intent === 'spare_restock' &&
      /ரீஸ்டாக்|உதிரி/.test(r2.reply || '');
    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
