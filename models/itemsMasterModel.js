const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const truthy = (v) => v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true';

const listItems = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT
        i.*,
        t.item_code AS item_type_code,
        t.description AS item_type_name,
        b.brand_name,
        m.manufacturer_name,
        md.model_name,
        u.uom AS uom_name,
        bu.uom AS base_uom_name,
        pu.uom AS purchase_uom_name,
        su.uom AS stock_uom_name,
        (
          SELECT COUNT(*)::int FROM "tblItemAttributes" ia
           WHERE ia.items_id = i.items_id
        ) AS attribute_count,
        (
          SELECT COUNT(*)::int FROM "tblItemSupplierMap" ism
           WHERE ism.items_id = i.items_id
        ) AS supplier_count,
        (
          SELECT string_agg(x.cat_name, ', ')
            FROM (
              SELECT DISTINCT c.cat_name
                FROM "tblItemCatMap" icm
                LEFT JOIN "tblCategory" c ON c.cat_id = icm.cat_id
               WHERE icm.item_id = i.items_id
                 AND c.cat_name IS NOT NULL
            ) x
        ) AS category_summary
       FROM "tblItemsMaster" i
  LEFT JOIN "tblItemType" t ON t.item_tp_id = i.item_tp_id
  LEFT JOIN "tblItemBrand" b ON b.ibrand_id = i.ibrand_id
  LEFT JOIN "tblItemManufacturers" m ON m.item_man_id = i.item_man_id
  LEFT JOIN "tblItemModel" md ON md.item_model_id = i.item_model_id
  LEFT JOIN "tblUom" u ON u.uom_id = i.uom_id
  LEFT JOIN "tblUom" bu ON bu.uom_id = i.base_uom_id
  LEFT JOIN "tblUom" pu ON pu.uom_id = i.purchase_uom_id
  LEFT JOIN "tblUom" su ON su.uom_id = i.stock_uom_id
      WHERE ($1::text IS NULL OR i.org_id = $1 OR i.org_id IS NULL)
      ORDER BY i.item_name ASC`,
    [orgId || null],
  );
  return rows;
};

const getItemById = async (itemsId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblItemsMaster"
      WHERE items_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)
      LIMIT 1`,
    [itemsId, orgId || null],
  );
  return rows[0] || null;
};

const createItem = async (payload) => {
  const db = getDb();
  const items_id = await generateCustomId('items_master', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemsMaster" (
       items_id, item_name, item_tp_id, uom_id, ibrand_id, item_status,
       item_man_id, item_model_id, base_uom_id, purchase_uom_id, stock_uom_id,
       description, lot_control, serial_control, expiry_control, traceability,
       org_id, created_by, created_on, changed_by, changed_on
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$18,$19
     ) RETURNING *`,
    [
      items_id,
      String(payload.item_name || '').trim(),
      payload.item_tp_id || null,
      payload.uom_id || null,
      payload.ibrand_id || null,
      payload.item_status || 'Active',
      payload.item_man_id || null,
      payload.item_model_id || null,
      payload.base_uom_id || null,
      payload.purchase_uom_id || null,
      payload.stock_uom_id || null,
      payload.description || null,
      truthy(payload.lot_control),
      truthy(payload.serial_control),
      truthy(payload.expiry_control),
      truthy(payload.traceability),
      payload.org_id || null,
      payload.created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateItem = async (itemsId, payload, orgId) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblItemsMaster" SET
       item_name = COALESCE($2, item_name),
       item_tp_id = COALESCE($3, item_tp_id),
       uom_id = COALESCE($4, uom_id),
       ibrand_id = COALESCE($5, ibrand_id),
       item_status = COALESCE($6, item_status),
       item_man_id = COALESCE($7, item_man_id),
       item_model_id = COALESCE($8, item_model_id),
       base_uom_id = COALESCE($9, base_uom_id),
       purchase_uom_id = COALESCE($10, purchase_uom_id),
       stock_uom_id = COALESCE($11, stock_uom_id),
       description = COALESCE($12, description),
       lot_control = COALESCE($13, lot_control),
       serial_control = COALESCE($14, serial_control),
       expiry_control = COALESCE($15, expiry_control),
       traceability = COALESCE($16, traceability),
       changed_by = $17,
       changed_on = $18
     WHERE items_id = $1
       AND ($19::text IS NULL OR org_id = $19 OR org_id IS NULL)
     RETURNING *`,
    [
      itemsId,
      payload.item_name != null ? String(payload.item_name).trim() : null,
      payload.item_tp_id !== undefined ? payload.item_tp_id || null : null,
      payload.uom_id !== undefined ? payload.uom_id || null : null,
      payload.ibrand_id !== undefined ? payload.ibrand_id || null : null,
      payload.item_status != null ? payload.item_status : null,
      payload.item_man_id !== undefined ? payload.item_man_id || null : null,
      payload.item_model_id !== undefined ? payload.item_model_id || null : null,
      payload.base_uom_id !== undefined ? payload.base_uom_id || null : null,
      payload.purchase_uom_id !== undefined ? payload.purchase_uom_id || null : null,
      payload.stock_uom_id !== undefined ? payload.stock_uom_id || null : null,
      payload.description !== undefined ? payload.description : null,
      payload.lot_control !== undefined ? truthy(payload.lot_control) : null,
      payload.serial_control !== undefined ? truthy(payload.serial_control) : null,
      payload.expiry_control !== undefined ? truthy(payload.expiry_control) : null,
      payload.traceability !== undefined ? truthy(payload.traceability) : null,
      payload.changed_by || null,
      now,
      orgId || null,
    ],
  );
  return rows[0] || null;
};

const deleteItem = async (itemsId, orgId) => {
  const db = getDb();
  const { rowCount } = await db.query(
    `DELETE FROM "tblItemsMaster"
      WHERE items_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [itemsId, orgId || null],
  );
  return rowCount > 0;
};

/* ---------- dropdown helpers / quick-create ---------- */

const listItemTypes = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT * FROM "tblItemType"
      WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
      ORDER BY item_code ASC`,
    [orgId || null],
  );
  return rows;
};

const createItemType = async ({ item_code, description, org_id, created_by }) => {
  const db = getDb();
  const item_tp_id = await generateCustomId('item_type', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemType" (
       item_tp_id, item_code, description, org_id, created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$6,$5,$6) RETURNING *`,
    [
      item_tp_id,
      String(item_code || '').trim().toUpperCase(),
      String(description || item_code || '').trim(),
      org_id || null,
      created_by || null,
      now,
    ],
  );
  return rows[0];
};

const listUoms = async (orgId) => {
  const db = getDb();
  // Existing ALM master is "tblUom" (column: uom). Alias as uom_name for Items UI.
  try {
    const { rows } = await db.query(
      `SELECT uom_id, uom AS uom_name, org_id
         FROM "tblUom"
        WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
        ORDER BY uom ASC`,
      [orgId || null],
    );
    return rows;
  } catch (err) {
    // Older tenants may not have org_id on tblUom
    if (err.code === '42703') {
      const { rows } = await db.query(
        `SELECT uom_id, uom AS uom_name
           FROM "tblUom"
          ORDER BY uom ASC`,
      );
      return rows;
    }
    throw err;
  }
};

const createUom = async ({ uom_name, org_id, created_by }) => {
  const db = getDb();
  const uom_id = await generateCustomId('uom', 3);
  const name = String(uom_name || '').trim();
  try {
    const { rows } = await db.query(
      `INSERT INTO "tblUom" (uom_id, uom, org_id)
       VALUES ($1, $2, $3)
       RETURNING uom_id, uom AS uom_name, org_id`,
      [uom_id, name, org_id || null],
    );
    return rows[0];
  } catch (err) {
    if (err.code === '42703') {
      const { rows } = await db.query(
        `INSERT INTO "tblUom" (uom_id, uom)
         VALUES ($1, $2)
         RETURNING uom_id, uom AS uom_name`,
        [uom_id, name],
      );
      return rows[0];
    }
    throw err;
  }
};

const listManufacturers = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT * FROM "tblItemManufacturers"
      WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
      ORDER BY manufacturer_name ASC`,
    [orgId || null],
  );
  return rows;
};

const createManufacturer = async ({ manufacturer_name, org_id, created_by }) => {
  const db = getDb();
  const item_man_id = await generateCustomId('item_man', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemManufacturers" (
       item_man_id, manufacturer_name, org_id, created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$4,$5) RETURNING *`,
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

const listModels = async (orgId, { ibrand_id, item_man_id } = {}) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT * FROM "tblItemModel"
      WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
        AND ($2::text IS NULL OR ibrand_id = $2)
        AND ($3::text IS NULL OR item_man_id = $3)
        AND COALESCE(active, true) = true
      ORDER BY model_name ASC NULLS LAST`,
    [orgId || null, ibrand_id || null, item_man_id || null],
  );
  return rows;
};

const createModel = async ({
  model_name,
  ibrand_id,
  item_man_id,
  description,
  org_id,
  created_by,
}) => {
  const db = getDb();
  const item_model_id = await generateCustomId('item_model', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemModel" (
       item_model_id, model_name, ibrand_id, item_man_id, description, active,
       org_id, created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8,$7,$8) RETURNING *`,
    [
      item_model_id,
      model_name ? String(model_name).trim() : null,
      ibrand_id || null,
      item_man_id || null,
      description || null,
      org_id || null,
      created_by || null,
      now,
    ],
  );
  return rows[0];
};

module.exports = {
  listItems,
  getItemById,
  createItem,
  updateItem,
  deleteItem,
  listItemTypes,
  createItemType,
  listUoms,
  createUom,
  listManufacturers,
  createManufacturer,
  listModels,
  createModel,
};
