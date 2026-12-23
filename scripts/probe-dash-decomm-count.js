require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const { rows } = await db.query(
      `
      WITH asset_status AS (
        SELECT DISTINCT a.asset_id,
          CASE WHEN (a.current_status = 'Decommissioned'
                    OR a.current_status = 'SCRAPPED'
                    OR asd.asd_id IS NOT NULL)
               THEN 1 ELSE 0 END as is_decommissioned
        FROM "tblAssets" a
        LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
        WHERE a.org_id = $1
      )
      SELECT SUM(is_decommissioned)::int AS decommissioned_count,
             COUNT(*)::int AS total_assets
        FROM asset_status
      `,
      ['ORG004'],
    );
    console.log(rows[0]);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
