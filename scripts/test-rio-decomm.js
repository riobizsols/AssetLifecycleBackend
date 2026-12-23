require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const CASES = [
  'what are the Decommissioned assets?',
  'What are the decommissioned assets',
  'show decommissioned assets',
  'list decommissioned assets',
  'which assets are decommissioned',
  'how many decommissioned assets',
];

(async () => {
  for (const q of CASES) {
    console.log(q, '→', rio.detectChatIntent(q));
  }

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const dash = await db.query(
      `
      SELECT a.asset_id, a.text, a.current_status,
             CASE WHEN asd.asd_id IS NOT NULL THEN true ELSE false END AS has_scrap
        FROM "tblAssets" a
        LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
       WHERE a.org_id = $1
         AND (a.current_status IN ('Decommissioned','SCRAPPED') OR asd.asd_id IS NOT NULL
              OR UPPER(COALESCE(a.current_status,'')) LIKE '%DECOMM%'
              OR UPPER(COALESCE(a.current_status,'')) LIKE '%SCRAP%')
       ORDER BY a.asset_id
      `,
      ['ORG004'],
    );
    console.log('db decomm-like', dash.rows);

    const statuses = await db.query(
      `SELECT current_status, COUNT(*)::int n FROM "tblAssets" WHERE org_id=$1 GROUP BY 1 ORDER BY 2 DESC`,
      ['ORG004'],
    );
    console.log('statuses', statuses.rows);

    const r = await rio.handleChat({
      message: 'what are the Decommissioned assets?',
      userCtx: {
        orgId: 'ORG004',
        userId: 'USR004',
        empIntId: 'EMP_INT_0004',
        hasSuperAccess: true,
      },
    });
    console.log('intent', r.intent);
    console.log(r.reply);
    console.log('facts count', r.facts?.count, 'rows', r.facts?.rows?.length);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
