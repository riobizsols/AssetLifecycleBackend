const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const listModels = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT
        m.*,
        b.brand_name,
        man.manufacturer_name,
        (
          SELECT COUNT(*)::int FROM "tblItemsMaster" i
           WHERE i.item_model_id = m.item_model_id
        ) AS items_used_count
       FROM "tblItemModel" m
  LEFT JOIN "tblItemBrand" b ON b.ibrand_id = m.ibrand_id
  LEFT JOIN "tblItemManufacturers" man ON man.item_man_id = m.item_man_id
      WHERE ($1::text IS NULL OR m.org_id = $1 OR m.org_id IS NULL)
      ORDER BY m.model_name ASC NULLS LAST`,
    [orgId || null],
  );
  return rows;
};

const getModelById = async (modelId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblItemModel"
      WHERE item_model_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)
      LIMIT 1`,
    [modelId, orgId || null],
  );
  return rows[0] || null;
};

const createModel = async (payload) => {
  const db = getDb();
  const item_model_id = await generateCustomId('item_model', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemModel" (
       item_model_id, model_name, ibrand_id, item_man_id, description, active,
       org_id, created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,COALESCE($6,true),$7,$8,$9,$8,$9)
     RETURNING *`,
    [
      item_model_id,
      payload.model_name ? String(payload.model_name).trim() : null,
      payload.ibrand_id || null,
      payload.item_man_id || null,
      payload.description || null,
      payload.active === false || payload.active === 'false' ? false : true,
      payload.org_id || null,
      payload.created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateModel = async (modelId, payload, orgId) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblItemModel"
        SET model_name = COALESCE($2, model_name),
            ibrand_id = COALESCE($3, ibrand_id),
            item_man_id = COALESCE($4, item_man_id),
            description = COALESCE($5, description),
            active = COALESCE($6, active),
            changed_by = $7,
            changed_on = $8
      WHERE item_model_id = $1
        AND ($9::text IS NULL OR org_id = $9 OR org_id IS NULL)
      RETURNING *`,
    [
      modelId,
      payload.model_name != null ? String(payload.model_name).trim() : null,
      payload.ibrand_id !== undefined ? payload.ibrand_id || null : null,
      payload.item_man_id !== undefined ? payload.item_man_id || null : null,
      payload.description !== undefined ? payload.description || null : null,
      payload.active === undefined
        ? null
        : payload.active === false || payload.active === 'false'
          ? false
          : true,
      payload.changed_by || null,
      now,
      orgId || null,
    ],
  );
  return rows[0] || null;
};

const deleteModel = async (modelId, orgId) => {
  const db = getDb();
  const inUse = await db.query(
    `SELECT 1 FROM "tblItemsMaster" WHERE item_model_id = $1 LIMIT 1`,
    [modelId],
  );
  if (inUse.rows.length) {
    const err = new Error('Model is used by one or more items and cannot be deleted');
    err.status = 409;
    throw err;
  }
  const { rowCount } = await db.query(
    `DELETE FROM "tblItemModel"
      WHERE item_model_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [modelId, orgId || null],
  );
  return rowCount > 0;
};

module.exports = {
  listModels,
  getModelById,
  createModel,
  updateModel,
  deleteModel,
};
