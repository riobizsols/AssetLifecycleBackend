/**
 * Validate health scores for sample assets.
 * Usage: node scripts/test-asset-health.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const health = require('../services/assetHealthService');

async function main() {
  const pool = await getTenantPool(process.env.WHATSAPP_TEST_ORG_ID || 'ORG004');
  await runWithDb(pool, async () => {
    const { rows } = await pool.query(
      `SELECT asset_id, text FROM "tblAssets"
        WHERE org_id = 'ORG004'
        ORDER BY text, asset_id
        LIMIT 15`,
    );
    const ids = rows.map((r) => r.asset_id);
    const map = await health.computeHealthForAssets(ids);
    console.log('asset_id\tname\tscore\tband');
    for (const r of rows) {
      const h = map.get(r.asset_id);
      console.log(
        `${r.asset_id}\t${String(r.text).slice(0, 24)}\t${h?.health_score}\t${h?.health_band}`,
      );
    }
    const detail = await health.getAssetHealthDetail(ids[0]);
    console.log('\nDetail sample:', JSON.stringify(detail, null, 2));
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
