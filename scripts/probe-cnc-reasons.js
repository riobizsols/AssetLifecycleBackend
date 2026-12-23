require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const asset = await db.query(
      `SELECT asset_id, text, asset_type_id FROM "tblAssets" WHERE asset_id = 'ASS019'`,
    );
    console.log('asset', asset.rows[0]);
    const typeId = asset.rows[0]?.asset_type_id;
    const codes = await db.query(
      `SELECT atbrrc_id, text FROM "tblATBRReasonCodes"
        WHERE instatus = '1' AND org_id = 'ORG004' AND asset_type_id = $1
        ORDER BY text`,
      [typeId],
    );
    console.log('codes', codes.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
