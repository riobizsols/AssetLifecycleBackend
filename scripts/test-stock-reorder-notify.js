require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');
const stock = require('../models/stockStatusNotifyModel');
const restock = require('../services/spareRestockService');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const parts = await stock.listAlertParts(db, 'ORG004');
    console.log(
      'alert parts',
      parts.map((p) => ({
        id: p.spc_id,
        status: p.alert_status,
        fsn: p.fsn_class,
        avail: p.available,
        min: p.minimum_stock,
        reorder: p.re_order_level,
      })),
    );

    const result = await stock.ensureStockStatusNotificationsForOrg({ orgId: 'ORG004' });
    console.log('ensure', {
      scanned: result.scanned,
      created: result.created,
      resolved: result.resolved,
      recipients: result.recipients,
    });

    const synced = await restock.syncRestockAlerts({
      orgId: 'ORG004',
      hasSuperAccess: true,
    });
    console.log('restock+notify', {
      restock: synced.summary,
      notifyCreated: synced.notifications?.created,
    });

    const open = await db.query(
      `
      SELECT alert_status, spc_id, part_name, available_qty, minimum_stock, re_order_level, fsn_class, title, status
        FROM "tblStockStatusNotify"
       WHERE org_id = $1 AND status = ANY($2::text[])
       ORDER BY alert_status, spc_id
      `,
      ['ORG004', stock.OPEN_STATUSES],
    );
    console.log('open inbox', open.rows);

    const hasReorder = open.rows.some(
      (r) =>
        r.alert_status === 'REORDER' &&
        (r.spc_id === 'SPC007' || r.spc_id === 'SPC006'),
    );
    const hasCriticalMin = open.rows.some(
      (r) =>
        (r.alert_status === 'NEEDS_PURCHASE' || r.alert_status === 'OUT_OF_STOCK') &&
        r.spc_id === 'SPC013',
    );
    const ok = hasReorder && parts.some((p) => p.alert_status === 'REORDER');
    console.log(ok ? 'PASS' : 'FAIL', { hasReorder, hasCriticalMin });
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
