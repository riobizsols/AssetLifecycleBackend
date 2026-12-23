require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const userCtx = {
  orgId: 'ORG004',
  userId: 'USR004',
  empIntId: 'EMP_INT_0004',
  hasSuperAccess: true,
};

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const start = await rio.handleChat({
      message: 'i would like create an maintainence for CNC',
      userCtx,
    });
    console.log('start', start.intent, start.needs_asset_choice, (start.candidates || []).map((c) => c.asset_id));
    assert(start.intent === 'create_cm', 'create intent');

    let asked = start;
    if (start.needs_asset_choice) {
      const cnc = (start.candidates || []).find((c) => c.asset_id === 'ASS019') || start.candidates[0];
      asked = await rio.handleChat({
        action: 'select_asset',
        assetId: cnc.asset_id,
        message: 'i would like create an maintainence for CNC',
        pendingIntent: 'create_cm',
        draft: start.draft,
        userCtx,
      });
    }

    console.log('asked', {
      needs_reason: asked.needs_reason,
      needs_confirm: asked.needs_confirm,
      reply: asked.reply,
      choices: (asked.choices || []).map((c) => c.label),
      user_reason: asked.draft?.user_reason || null,
      suggested: /suggested reason/i.test(asked.reply || ''),
      last: /last maintenance/i.test(asked.reply || ''),
    });
    assert(asked.needs_reason, 'must ask for reason');
    assert(!asked.needs_confirm, 'must not confirm before reason');
    assert(!asked.draft?.user_reason, 'no invented reason');
    assert(!/suggested reason/i.test(asked.reply || ''), 'no suggested reason');
    assert(!/last maintenance/i.test(asked.reply || ''), 'previous reason is not used');
    assert((asked.choices || []).some((c) => /Spindle Motor Failure/i.test(c.label)), 'reason codes shown');
    assert((asked.choices || []).some((c) => c.kind === 'reason_type' && /Type here/i.test(c.label)), 'type here option');

    const typed = await rio.handleChat({
      message: 'the machine should be under maintenance for repairing',
      draft: asked.draft,
      pendingIntent: 'create_cm',
      userCtx,
    });
    console.log('typed', typed.reply);
    assert(typed.needs_confirm, 'typed reason goes straight to confirm');
    assert(!typed.needs_reason, 'does not ask to select a reason again');
    assert(
      typed.draft?.user_reason === 'the machine should be under maintenance for repairing',
      'keeps the specific user reason',
    );
    assert(/under maintenance for repairing/i.test(typed.reply), 'confirm shows the typed reason');
    assert(!/choose the matching reason code/i.test(typed.reply), 'no second reason prompt');
    assert(!(typed.choices || []).length, 'no reason code list after typed reason');
    assert(!/Breakdown Maintenance - ABR/i.test(typed.reply), 'does not reuse previous reason');
  });
  console.log('PASS');
  process.exit(0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
