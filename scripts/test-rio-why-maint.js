/**
 * Validate "why did asset go for maintenance" chat answers.
 * Usage: node scripts/test-rio-why-maint.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');
const voice = require('../services/voiceAssistantService');

const ORG = process.env.WHATSAPP_TEST_ORG_ID || 'ORG004';

async function main() {
  const pool = await getTenantPool(ORG);
  await runWithDb(pool, async () => {
    const ctx = {
      userId: 'USR004',
      empIntId: 'EMP_INT_0004',
      orgId: ORG,
      hasSuperAccess: true,
    };

    const samples = [
      'why the asset ASS020 have went for the maintainance',
      '01621100008 why did this furnace went for the maintainance',
      'why did ASS084 go for maintenance',
    ];

    for (const message of samples) {
      console.log('\n===', message);
      console.log('queries:', voice.extractAssetQueries(message));
      const resolved = await voice.resolveAssetsFromTranscript(message, { orgId: ORG });
      console.log(
        'resolved:',
        resolved.query,
        resolved.matches.map((m) => `${m.asset_id}:${m.asset_name}:${m.serial_number}`),
      );
      const r = await rio.handleChat({ message, userCtx: ctx });
      console.log('intent:', r.intent, 'focus?', r.facts ? 'facts' : '');
      console.log('reply:', r.reply);
      const ok =
        r.intent === 'ask_asset' &&
        !/couldn't find that asset/i.test(r.reply || '') &&
        (/reason|type:|CBM|Spindle|overheating|Air Flow|went for maintenance/i.test(r.reply || '') ||
          r.needs_asset_choice);
      console.log(ok ? 'PASS' : 'FAIL');
      if (!ok) process.exitCode = 1;
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
