require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    for (const id of ['ASS020', 'ASS084']) {
      const m = await pool.query(
        `SELECT ams_id, asset_id, maint_type_id, status, notes, maint_notes, wo_id,
                act_maint_st_date, act_main_end_date, created_on
           FROM "tblAssetMaintSch"
          WHERE asset_id = $1
          ORDER BY COALESCE(act_main_end_date, act_maint_st_date, created_on) DESC NULLS LAST
          LIMIT 5`,
        [id],
      );
      console.log('\n===', id, 'maint ===');
      console.log(JSON.stringify(m.rows, null, 2));

      const br = await pool.query(
        `SELECT b.abr_id, b.status, b.description, b.atbrrc_id, r.text AS reason_text, b.created_on
           FROM "tblAssetBRDet" b
           LEFT JOIN "tblATBRReasonCodes" r ON r.atbrrc_id = b.atbrrc_id
          WHERE b.asset_id = $1
          ORDER BY b.created_on DESC LIMIT 5`,
        [id],
      );
      console.log('breakdowns', JSON.stringify(br.rows, null, 2));

      const mt = await pool.query(
        `SELECT mt.maint_type_id, mt.text
           FROM "tblAssetMaintSch" ams
           LEFT JOIN "tblMaintTypes" mt ON mt.maint_type_id = ams.maint_type_id
          WHERE ams.asset_id = $1
          ORDER BY COALESCE(ams.act_main_end_date, ams.act_maint_st_date, ams.created_on) DESC NULLS LAST
          LIMIT 3`,
        [id],
      );
      console.log('maint types', JSON.stringify(mt.rows, null, 2));
    }

    const voice = require('../services/voiceAssistantService');
    for (const q of [
      'why the asset ASS020 have went for the maintainance',
      '01621100008 why did this furnace went for the maintainance',
      'why did ASS084 go for maintenance',
    ]) {
      console.log('\nqueries for:', q);
      console.log(voice.extractAssetQueries(q));
      const resolved = await voice.resolveAssetsFromTranscript(q, { orgId: 'ORG004' });
      console.log(
        'resolved',
        resolved.query,
        resolved.matches.map((m) => `${m.asset_id}:${m.asset_name}`),
      );
    }
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
