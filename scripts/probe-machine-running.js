require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');
const productionModel = require('../models/productionModel');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const machines = await productionModel.listProductionLineMachines('ORG004');
    console.log('line machines', machines.length, machines.slice(0, 8));

    const open = await db.query(
      `SELECT m.machaval_id, m.asset_id, a.text, m.break_start, m.reason
         FROM "tblMachAvail" m
         JOIN "tblAssets" a ON a.asset_id = m.asset_id
        WHERE m.org_id = $1 AND m.break_end IS NULL
        ORDER BY m.break_start DESC
        LIMIT 30`,
      ['ORG004'],
    );
    console.log('open downtime', open.rows);

    const openBr = await db.query(
      `SELECT DISTINCT ON (br.asset_id)
              br.asset_id, a.text, br.abr_id, br.status, br.created_on
         FROM "tblAssetBRDet" br
         JOIN "tblAssets" a ON a.asset_id = br.asset_id AND a.org_id = br.org_id
        WHERE br.org_id = $1
          AND COALESCE(br.status, '') NOT IN ('CO','CF','CA','CL')
        ORDER BY br.asset_id, br.created_on DESC NULLS LAST
        LIMIT 40`,
      ['ORG004'],
    );
    console.log('assets with open BR', openBr.rows.length, openBr.rows.slice(0, 10));
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
