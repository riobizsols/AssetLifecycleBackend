require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');

(async () => {
  const p = await getTenantPool('ORG004');
  await runWithDb(p, async () => {
    const br = await p.query(
      `SELECT abr_id, asset_id, status, description, atbrrc_id, created_on
         FROM "tblAssetBRDet"
        WHERE abr_id = 'ABR026' OR description ILIKE '%RIO AI%'
        ORDER BY created_on DESC LIMIT 8`,
    );
    console.log('BR', JSON.stringify(br.rows, null, 2));

    const ams = await p.query(
      `SELECT ams_id, asset_id, status, notes, maint_notes, maint_type_id, wo_id, wfamsh_id, created_on
         FROM "tblAssetMaintSch"
        WHERE asset_id = 'ASS084'
        ORDER BY created_on DESC LIMIT 10`,
    );
    console.log('AMS ASS084', JSON.stringify(ams.rows, null, 2));

    const linked = await p.query(
      `SELECT ams_id, asset_id, status, notes, wo_id, created_on
         FROM "tblAssetMaintSch"
        WHERE notes ILIKE '%ABR026%' OR wo_id ILIKE '%ABR026%' OR notes ILIKE '%RIO AI%'
        ORDER BY created_on DESC LIMIT 10`,
    );
    console.log('AMS linked to ABR/RIO', JSON.stringify(linked.rows, null, 2));
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
