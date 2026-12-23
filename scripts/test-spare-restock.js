require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const restock = require('../services/spareRestockService');
const rio = require('../services/rioAssistantService');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const evald = await restock.evaluateRestockNeeds({
      orgId: 'ORG004',
      hasSuperAccess: true,
    });
    console.log('evaluated', evald.summary);
    console.log(
      'sample',
      evald.rows.slice(0, 5).map((r) => ({
        part: r.part_code,
        fsn: r.fsn_class,
        sev: r.severity,
        on_hand: r.on_hand,
        min: r.minimum_stock,
        reorder: r.re_order_level,
        reason: r.reason,
      })),
    );

    const synced = await restock.syncRestockAlerts({
      orgId: 'ORG004',
      hasSuperAccess: true,
    });
    console.log('synced', synced.summary);

    const intent = rio.detectChatIntent('Which spares need restock?');
    console.log('intent', intent);
    const chat = await rio.handleChat({
      message: 'Which spares need restock?',
      userCtx: {
        orgId: 'ORG004',
        userId: 'USR004',
        empIntId: 'EMP_INT_0004',
        hasSuperAccess: true,
      },
    });
    console.log('chat intent', chat.intent);
    console.log(String(chat.reply || '').slice(0, 500));

    const ok =
      intent.intent === 'spare_restock' &&
      chat.intent === 'spare_restock' &&
      typeof synced.summary?.total === 'number';
    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
