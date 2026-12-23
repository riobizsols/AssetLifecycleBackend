require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const types = await db.query(
      `
      SELECT at.asset_type_id, at.text AS type_name, COUNT(a.asset_id)::int AS n
        FROM "tblAssetTypes" at
        LEFT JOIN "tblAssets" a
          ON a.asset_type_id = at.asset_type_id AND a.org_id = $1
       WHERE at.org_id = $1 OR at.org_id IS NULL
       GROUP BY at.asset_type_id, at.text
       ORDER BY n DESC, at.text
      `,
      ['ORG004'],
    );
    console.log('types', types.rows);

    const cnc = await db.query(
      `
      SELECT a.asset_id, a.text, at.text AS type_name, a.current_status
        FROM "tblAssets" a
        LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
       WHERE a.org_id = $1
         AND (
           LOWER(COALESCE(a.text,'')) LIKE '%cnc%'
           OR LOWER(COALESCE(at.text,'')) LIKE '%cnc%'
         )
       ORDER BY a.asset_id
      `,
      ['ORG004'],
    );
    console.log('cnc', cnc.rows.length, cnc.rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
