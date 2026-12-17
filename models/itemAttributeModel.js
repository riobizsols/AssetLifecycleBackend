const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const listItemAttributes = async (orgId, itemsId = null) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT
        ia.*,
        i.item_name,
        a.attribute_name,
        a.datatype,
        u.uom AS uom_name
       FROM "tblItemAttributes" ia
  LEFT JOIN "tblItemsMaster" i ON i.items_id = ia.items_id
  LEFT JOIN "tblAttributes" a ON a.attribute_id = ia.attribute_id
  LEFT JOIN "tblUom" u ON u.uom_id = ia.uom_id
      WHERE ($1::text IS NULL OR ia.org_id = $1 OR ia.org_id IS NULL)
        AND ($2::text IS NULL OR ia.items_id = $2)
      ORDER BY i.item_name ASC NULLS LAST, a.attribute_name ASC NULLS LAST`,
    [orgId || null, itemsId || null],
  );
  return rows;
};

const getItemAttributeById = async (itemAttId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT
        ia.*,
        i.item_name,
        a.attribute_name,
        a.datatype,
        u.uom AS uom_name
       FROM "tblItemAttributes" ia
  LEFT JOIN "tblItemsMaster" i ON i.items_id = ia.items_id
  LEFT JOIN "tblAttributes" a ON a.attribute_id = ia.attribute_id
  LEFT JOIN "tblUom" u ON u.uom_id = ia.uom_id
      WHERE ia.item_att_id = $1
        AND ($2::text IS NULL OR ia.org_id = $2 OR ia.org_id IS NULL)
      LIMIT 1`,
    [itemAttId, orgId || null],
  );
  return rows[0] || null;
};

const createItemAttribute = async ({
  items_id,
  attribute_id,
  attribute_value,
  uom_id,
  org_id,
  created_by,
}) => {
  const db = getDb();
  const item_att_id = await generateCustomId('item_attribute', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemAttributes" (
       item_att_id, items_id, attribute_id, attribute_value, uom_id, org_id,
       created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$7,$8)
     RETURNING *`,
    [
      item_att_id,
      items_id,
      attribute_id,
      attribute_value != null ? String(attribute_value).trim() : null,
      uom_id || null,
      org_id || null,
      created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateItemAttribute = async (
  itemAttId,
  { items_id, attribute_id, attribute_value, uom_id, changed_by },
  orgId,
) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblItemAttributes"
        SET items_id = COALESCE($2, items_id),
            attribute_id = COALESCE($3, attribute_id),
            attribute_value = COALESCE($4, attribute_value),
            uom_id = $5,
            changed_by = $6,
            changed_on = $7
      WHERE item_att_id = $1
        AND ($8::text IS NULL OR org_id = $8 OR org_id IS NULL)
      RETURNING *`,
    [
      itemAttId,
      items_id || null,
      attribute_id || null,
      attribute_value != null ? String(attribute_value).trim() : null,
      uom_id || null,
      changed_by || null,
      now,
      orgId || null,
    ],
  );
  return rows[0] || null;
};

const deleteItemAttribute = async (itemAttId, orgId) => {
  const db = getDb();
  const { rowCount } = await db.query(
    `DELETE FROM "tblItemAttributes"
      WHERE item_att_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [itemAttId, orgId || null],
  );
  return rowCount > 0;
};

module.exports = {
  listItemAttributes,
  getItemAttributeById,
  createItemAttribute,
  updateItemAttribute,
  deleteItemAttribute,
};
