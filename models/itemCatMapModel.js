const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const listMaps = async (orgId, itemId = null) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT
        m.*,
        c.cat_name,
        c.cat_code,
        s.subcat_name,
        i.item_name
       FROM "tblItemCatMap" m
  LEFT JOIN "tblCategory" c ON c.cat_id = m.cat_id
  LEFT JOIN "tblSubCat" s ON s.subcat_id = m.subcat_id
  LEFT JOIN "tblItemsMaster" i ON i.items_id = m.item_id
      WHERE ($1::text IS NULL OR m.org_id = $1 OR m.org_id IS NULL)
        AND ($2::text IS NULL OR m.item_id = $2)
      ORDER BY c.cat_name ASC NULLS LAST, s.subcat_name ASC NULLS LAST, i.item_name ASC NULLS LAST`,
    [orgId || null, itemId || null],
  );
  return rows;
};

const getMapById = async (icmId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT
        m.*,
        c.cat_name,
        s.subcat_name,
        i.item_name
       FROM "tblItemCatMap" m
  LEFT JOIN "tblCategory" c ON c.cat_id = m.cat_id
  LEFT JOIN "tblSubCat" s ON s.subcat_id = m.subcat_id
  LEFT JOIN "tblItemsMaster" i ON i.items_id = m.item_id
      WHERE m.icm_id = $1
        AND ($2::text IS NULL OR m.org_id = $2 OR m.org_id IS NULL)
      LIMIT 1`,
    [icmId, orgId || null],
  );
  return rows[0] || null;
};

const createMap = async ({ cat_id, subcat_id, item_id, org_id, created_by }) => {
  const db = getDb();
  const icm_id = await generateCustomId('item_cat_map', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemCatMap" (
       icm_id, cat_id, subcat_id, item_id, org_id,
       created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$6,$7)
     RETURNING *`,
    [
      icm_id,
      cat_id,
      subcat_id || null,
      item_id,
      org_id || null,
      created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateMap = async (icmId, { cat_id, subcat_id, item_id, changed_by }, orgId) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblItemCatMap"
        SET cat_id = COALESCE($2, cat_id),
            subcat_id = $3,
            item_id = COALESCE($4, item_id),
            changed_by = $5,
            changed_on = $6
      WHERE icm_id = $1
        AND ($7::text IS NULL OR org_id = $7 OR org_id IS NULL)
      RETURNING *`,
    [
      icmId,
      cat_id || null,
      subcat_id || null,
      item_id || null,
      changed_by || null,
      now,
      orgId || null,
    ],
  );
  return rows[0] || null;
};

const deleteMap = async (icmId, orgId) => {
  const db = getDb();
  const { rowCount } = await db.query(
    `DELETE FROM "tblItemCatMap"
      WHERE icm_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [icmId, orgId || null],
  );
  return rowCount > 0;
};

module.exports = {
  listMaps,
  getMapById,
  createMap,
  updateMap,
  deleteMap,
};
