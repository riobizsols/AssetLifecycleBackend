const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const listAttributes = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblAttributes"
      WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
      ORDER BY attribute_name ASC`,
    [orgId || null],
  );
  return rows;
};

const getAttributeById = async (attributeId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblAttributes"
      WHERE attribute_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)
      LIMIT 1`,
    [attributeId, orgId || null],
  );
  return rows[0] || null;
};

const createAttribute = async ({ attribute_name, datatype, org_id, created_by }) => {
  const db = getDb();
  const attribute_id = await generateCustomId('attribute', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblAttributes" (
       attribute_id, attribute_name, datatype, org_id,
       created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$6,$5,$6)
     RETURNING *`,
    [
      attribute_id,
      String(attribute_name || '').trim(),
      datatype ? String(datatype).trim() : null,
      org_id || null,
      created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateAttribute = async (attributeId, { attribute_name, datatype, changed_by }, orgId) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblAttributes"
        SET attribute_name = COALESCE($2, attribute_name),
            datatype = COALESCE($3, datatype),
            changed_by = $4,
            changed_on = $5
      WHERE attribute_id = $1
        AND ($6::text IS NULL OR org_id = $6 OR org_id IS NULL)
      RETURNING *`,
    [
      attributeId,
      attribute_name != null ? String(attribute_name).trim() : null,
      datatype != null ? String(datatype).trim() : null,
      changed_by || null,
      now,
      orgId || null,
    ],
  );
  return rows[0] || null;
};

const deleteAttribute = async (attributeId, orgId) => {
  const db = getDb();
  const inUse = await db.query(
    `SELECT 1 FROM "tblItemAttributes" WHERE attribute_id = $1 LIMIT 1`,
    [attributeId],
  );
  if (inUse.rows.length) {
    const err = new Error('Attribute is used by one or more items and cannot be deleted');
    err.status = 409;
    throw err;
  }
  const { rowCount } = await db.query(
    `DELETE FROM "tblAttributes"
      WHERE attribute_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [attributeId, orgId || null],
  );
  return rowCount > 0;
};

module.exports = {
  listAttributes,
  getAttributeById,
  createAttribute,
  updateAttribute,
  deleteAttribute,
};
