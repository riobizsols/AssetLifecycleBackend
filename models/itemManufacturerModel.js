const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const listManufacturers = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblItemManufacturers"
      WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
      ORDER BY manufacturer_name ASC`,
    [orgId || null],
  );
  return rows;
};

const getManufacturerById = async (itemManId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblItemManufacturers"
      WHERE item_man_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)
      LIMIT 1`,
    [itemManId, orgId || null],
  );
  return rows[0] || null;
};

const createManufacturer = async ({ manufacturer_name, org_id, created_by }) => {
  const db = getDb();
  const item_man_id = await generateCustomId('item_man', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemManufacturers" (
       item_man_id, manufacturer_name, org_id,
       created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$4,$5)
     RETURNING *`,
    [
      item_man_id,
      String(manufacturer_name || '').trim(),
      org_id || null,
      created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateManufacturer = async (itemManId, { manufacturer_name, changed_by }, orgId) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblItemManufacturers"
        SET manufacturer_name = COALESCE($2, manufacturer_name),
            changed_by = $3,
            changed_on = $4
      WHERE item_man_id = $1
        AND ($5::text IS NULL OR org_id = $5 OR org_id IS NULL)
      RETURNING *`,
    [
      itemManId,
      manufacturer_name != null ? String(manufacturer_name).trim() : null,
      changed_by || null,
      now,
      orgId || null,
    ],
  );
  return rows[0] || null;
};

const deleteManufacturer = async (itemManId, orgId) => {
  const db = getDb();
  const inUse = await db.query(
    `SELECT 1 FROM "tblItemsMaster" WHERE item_man_id = $1
     UNION ALL
     SELECT 1 FROM "tblItemModel" WHERE item_man_id = $1
     LIMIT 1`,
    [itemManId],
  );
  if (inUse.rows.length) {
    const err = new Error(
      'Manufacturer is used by items or models and cannot be deleted',
    );
    err.status = 409;
    throw err;
  }
  const { rowCount } = await db.query(
    `DELETE FROM "tblItemManufacturers"
      WHERE item_man_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [itemManId, orgId || null],
  );
  return rowCount > 0;
};

module.exports = {
  listManufacturers,
  getManufacturerById,
  createManufacturer,
  updateManufacturer,
  deleteManufacturer,
};
