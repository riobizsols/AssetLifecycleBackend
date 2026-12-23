/**
 * Confirm RIO CM create lands on Maintenance Approval (BF02 workflow).
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const ORG = 'ORG004';

(async () => {
  const pool = await getTenantPool(ORG);
  await runWithDb(pool, async () => {
    const ctx = {
      userId: 'USR004',
      empIntId: 'EMP_INT_0004',
      orgId: ORG,
      hasSuperAccess: true,
    };
    const draftTurn = await rio.handleChat({
      message: 'create maintenance for furnace ASS084 air flow issue',
      userCtx: ctx,
    });
    console.log('draft intent', draftTurn.intent, 'confirm?', draftTurn.needs_confirm);
    if (!draftTurn.needs_confirm || !draftTurn.draft) {
      console.log('FAIL no draft', draftTurn.reply);
      process.exit(1);
    }
    const created = await rio.handleChat({
      action: 'confirm_cm',
      draft: draftTurn.draft,
      message: 'confirm',
      userCtx: ctx,
    });
    console.log('created', created.result);
    console.log('reply', created.reply);
    const abrId = created.result?.abr_id;
    const br = await pool.query(
      `SELECT abr_id, status, decision_code, description FROM "tblAssetBRDet" WHERE abr_id = $1`,
      [abrId],
    );
    console.log('breakdown', br.rows[0]);
    const wf = await pool.query(
      `SELECT wfd.wfamsh_id, wfd.notes, wfd.status, wfh.maint_type_id, wfh.status AS header_status
         FROM "tblWFAssetMaintSch_D" wfd
         JOIN "tblWFAssetMaintSch_H" wfh ON wfh.wfamsh_id = wfd.wfamsh_id
        WHERE wfd.notes ILIKE '%' || $1 || '%'
        ORDER BY wfd.created_on DESC NULLS LAST
        LIMIT 5`,
      [abrId],
    );
    console.log('workflow steps', wf.rows);
    const ok =
      br.rows[0]?.decision_code === 'BF02' &&
      br.rows[0]?.status === 'IN' &&
      wf.rows.length > 0 &&
      /Air Flow|Last maintenance reason|RIO AI/i.test(String(wf.rows[0]?.notes || ''));
    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
