require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const db = getDbFromContext();
    const { rows } = await db.query(
      `SELECT user_id, email, user_name FROM "tblUsers" WHERE org_id = $1 AND COALESCE(int_status,1)=1 ORDER BY user_id LIMIT 8`,
      ['ORG004'],
    );
    console.log(rows);
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
