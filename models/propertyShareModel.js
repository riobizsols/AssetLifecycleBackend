const crypto = require("crypto");
const { getDb } = require("../utils/dbContext");

const ensureShareTable = async () => {
  await getDb().query(`
    CREATE TABLE IF NOT EXISTS "tblPropertyShareLinks" (
      share_id VARCHAR(40) PRIMARY KEY,
      token VARCHAR(80) NOT NULL UNIQUE,
      org_id VARCHAR(20) NOT NULL,
      asset_ids TEXT[] NOT NULL,
      created_by VARCHAR(40),
      created_on TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
};

const createShareLink = async ({ orgId, assetIds, createdBy }) => {
  await ensureShareTable();
  const shareId = `PSL${Date.now().toString(36).toUpperCase()}`;
  const token = crypto.randomBytes(24).toString("hex");
  const result = await getDb().query(
    `
      INSERT INTO "tblPropertyShareLinks" (share_id, token, org_id, asset_ids, created_by)
      VALUES ($1, $2, $3, $4::text[], $5)
      RETURNING share_id, token, asset_ids, created_on
    `,
    [shareId, token, orgId, assetIds, createdBy || null],
  );
  return result.rows[0];
};

const getShareByToken = async (token) => {
  await ensureShareTable();
  const result = await getDb().query(
    `
      SELECT share_id, token, org_id, asset_ids, created_on
      FROM "tblPropertyShareLinks"
      WHERE token = $1
      LIMIT 1
    `,
    [token],
  );
  return result.rows[0] || null;
};

module.exports = {
  createShareLink,
  getShareByToken,
};
