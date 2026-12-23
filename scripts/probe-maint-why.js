require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const a = await pool.query(
      `SELECT asset_id, text, serial_number, current_status
         FROM "tblAssets"
        WHERE asset_id = 'ASS020'
           OR serial_number ILIKE '%01621100008%'
           OR text ILIKE '%Furnace%'
        LIMIT 15`,
    );
    console.log('assets', JSON.stringify(a.rows, null, 2));

    const cols = await pool.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'tblAssetMaintSch' ORDER BY ordinal_position`,
    );
    console.log('ams cols', cols.rows.map((r) => r.column_name).join(','));

    const m = await pool.query(
      `SELECT * FROM "tblAssetMaintSch"
        WHERE asset_id = 'ASS020'
        ORDER BY COALESCE(act_main_end_date, act_maint_st_date, created_on) DESC NULLS LAST
        LIMIT 3`,
    );
    console.log('maint ASS020', JSON.stringify(m.rows, null, 2));

    const br = await pool.query(
      `SELECT abr_id, asset_id, status, description, decision_code, atbrrc_id, created_on
         FROM "tblAssetBRDet"
        WHERE asset_id = 'ASS020'
        ORDER BY created_on DESC LIMIT 5`,
    );
    console.log('breakdowns', JSON.stringify(br.rows, null, 2));

    const wf = await pool.query(
      `SELECT wfamsh_id, asset_id, status, notes, pl_sch_date, act_sch_date, created_on
         FROM "tblWFAssetMaintSch_H"
        WHERE asset_id = 'ASS020'
        ORDER BY COALESCE(act_sch_date, pl_sch_date, created_on) DESC NULLS LAST
        LIMIT 3`,
    );
    console.log('workflow', JSON.stringify(wf.rows, null, 2));
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
