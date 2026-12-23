require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const dash = await db.query(
      `
      SELECT COUNT(*) FILTER (WHERE a.current_status IN ('Decommissioned','SCRAPPED') OR asd.asd_id IS NOT NULL)::int AS dash,
             COUNT(*) FILTER (WHERE a.current_status IN ('Decommissioned','SCRAPPED'))::int AS status_only,
             COUNT(*) FILTER (WHERE a.current_status = 'Decommissioned')::int AS decommissioned_status
        FROM "tblAssets" a
        LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
       WHERE a.org_id = $1
      `,
      ['ORG004'],
    );
    console.log('counts', dash.rows[0]);

    const scrap = await db.query(
      `
      SELECT asd.*, a.text, a.current_status
        FROM "tblAssetScrapDet" asd
        JOIN "tblAssets" a ON a.asset_id = asd.asset_id
       WHERE a.org_id = $1
       ORDER BY a.asset_id
      `,
      ['ORG004'],
    ).catch((e) => ({ rows: [{ err: e.message }] }));
    console.log('scrap rows', scrap.rows.length, scrap.rows.slice(0, 12));
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
