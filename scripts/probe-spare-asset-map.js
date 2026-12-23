require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const cats = await db.query(
      `SELECT spc_id, text FROM "tblSPCategory" WHERE org_id=$1 AND text ILIKE '%carbide%' OR (org_id=$1 AND text ILIKE '%CNMG%')`,
      ['ORG004'],
    );
    console.log('categories', cats.rows);

    const maps = await db.query(
      `
      SELECT m.spcatm_id, m.spc_id, c.text AS spare, m.asset_type_id, at.text AS asset_type, m.int_status
        FROM "tblSPCatATMap" m
        LEFT JOIN "tblSPCategory" c ON c.spc_id = m.spc_id AND c.org_id = m.org_id
        LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = m.asset_type_id
       WHERE m.org_id = $1
         AND (c.text ILIKE '%carbide%' OR c.text ILIKE '%CNMG%' OR m.spc_id = ANY($2::text[]))
      `,
      ['ORG004', cats.rows.map((r) => r.spc_id)],
    );
    console.log('maps', maps.rows);

    if (maps.rows[0]) {
      const assets = await db.query(
        `
        SELECT asset_id, text, current_status, serial_number
          FROM "tblAssets"
         WHERE org_id = $1 AND asset_type_id = $2
           AND UPPER(COALESCE(current_status,'')) NOT IN ('SCRAPPED','DISPOSED')
         ORDER BY text
         LIMIT 20
        `,
        ['ORG004', maps.rows[0].asset_type_id],
      );
      console.log('assets of type', assets.rows);
    }
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
