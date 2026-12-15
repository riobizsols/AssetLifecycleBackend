const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const listBrands = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblItemBrand"
      WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
      ORDER BY brand_name ASC`,
    [orgId || null],
  );
  return rows;
};

const getBrandById = async (ibrandId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblItemBrand"
      WHERE ibrand_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)
      LIMIT 1`,
    [ibrandId, orgId || null],
  );
  return rows[0] || null;
};

const createBrand = async ({ brand_name, item_manufactured, org_id, created_by }) => {
  const db = getDb();
  const ibrand_id = await generateCustomId('item_brand', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemBrand" (
       ibrand_id, brand_name, item_manufactured, org_id,
       created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$6,$5,$6)
     RETURNING *`,
    [
      ibrand_id,
      String(brand_name || '').trim(),
      item_manufactured ? String(item_manufactured).trim() : null,
      org_id || null,
      created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateBrand = async (ibrandId, { brand_name, item_manufactured, changed_by }, orgId) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblItemBrand"
        SET brand_name = COALESCE($2, brand_name),
            item_manufactured = COALESCE($3, item_manufactured),
            changed_by = $4,
            changed_on = $5
      WHERE ibrand_id = $1
        AND ($6::text IS NULL OR org_id = $6 OR org_id IS NULL)
      RETURNING *`,
    [
      ibrandId,
      brand_name != null ? String(brand_name).trim() : null,
      item_manufactured != null ? String(item_manufactured).trim() : null,
      changed_by || null,
      now,
      orgId || null,
    ],
  );
  return rows[0] || null;
};

const deleteBrand = async (ibrandId, orgId) => {
  const db = getDb();
  const inUse = await db.query(
    `SELECT 1 FROM "tblItemsMaster" WHERE ibrand_id = $1 LIMIT 1`,
    [ibrandId],
  );
  if (inUse.rows.length) {
    const err = new Error('Brand is used by one or more items and cannot be deleted');
    err.status = 409;
    throw err;
  }
  const { rowCount } = await db.query(
    `DELETE FROM "tblItemBrand"
      WHERE ibrand_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [ibrandId, orgId || null],
  );
  return rowCount > 0;
};

module.exports = {
  listBrands,
  getBrandById,
  createBrand,
  updateBrand,
  deleteBrand,
};
