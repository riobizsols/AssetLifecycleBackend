const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { formatIstTimestamp } = require('../utils/istTime');

const getDb = () => getDbFromContext();

const trimOrNull = (v) => {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

const listSuppliers = async (orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT s.*,
            (
              SELECT COUNT(*)::int FROM "tblItemSupplierMap" m
               WHERE m.supplier_id = s.supplier_id
            ) AS items_count
       FROM "tblSuppliers" s
      WHERE ($1::text IS NULL OR s.org_id = $1 OR s.org_id IS NULL)
      ORDER BY s.supplier_name ASC`,
    [orgId || null],
  );
  return rows;
};

const getSupplierById = async (supplierId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT *
       FROM "tblSuppliers"
      WHERE supplier_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)
      LIMIT 1`,
    [supplierId, orgId || null],
  );
  return rows[0] || null;
};

const createSupplier = async (payload) => {
  const db = getDb();
  const supplier_id = await generateCustomId('supplier', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblSuppliers" (
       supplier_id, supplier_name, company_name,
       address_line1, address_line2, city, state, pincode,
       company_email, company_phone,
       contact_person_name, contact_person_email, contact_person_number,
       gst_number, cin_number, active, org_id,
       created_by, created_on, changed_by, changed_on
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
       COALESCE($16, true),$17,$18,$19,$18,$19
     ) RETURNING *`,
    [
      supplier_id,
      String(payload.supplier_name || '').trim(),
      trimOrNull(payload.company_name),
      trimOrNull(payload.address_line1) || '',
      trimOrNull(payload.address_line2),
      trimOrNull(payload.city) || '',
      trimOrNull(payload.state) || '',
      trimOrNull(payload.pincode) || '',
      trimOrNull(payload.company_email),
      trimOrNull(payload.company_phone),
      trimOrNull(payload.contact_person_name) || '',
      trimOrNull(payload.contact_person_email) || '',
      trimOrNull(payload.contact_person_number) || '',
      trimOrNull(payload.gst_number),
      trimOrNull(payload.cin_number),
      payload.active === false || payload.active === 'false' ? false : true,
      payload.org_id || null,
      payload.created_by || null,
      now,
    ],
  );
  return rows[0];
};

const updateSupplier = async (supplierId, payload, orgId) => {
  const db = getDb();
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `UPDATE "tblSuppliers"
        SET supplier_name = COALESCE($2, supplier_name),
            company_name = COALESCE($3, company_name),
            address_line1 = COALESCE($4, address_line1),
            address_line2 = COALESCE($5, address_line2),
            city = COALESCE($6, city),
            state = COALESCE($7, state),
            pincode = COALESCE($8, pincode),
            company_email = COALESCE($9, company_email),
            company_phone = COALESCE($10, company_phone),
            contact_person_name = COALESCE($11, contact_person_name),
            contact_person_email = COALESCE($12, contact_person_email),
            contact_person_number = COALESCE($13, contact_person_number),
            gst_number = COALESCE($14, gst_number),
            cin_number = COALESCE($15, cin_number),
            active = COALESCE($16, active),
            changed_by = $17,
            changed_on = $18
      WHERE supplier_id = $1
        AND ($19::text IS NULL OR org_id = $19 OR org_id IS NULL)
      RETURNING *`,
    [
      supplierId,
      payload.supplier_name != null ? String(payload.supplier_name).trim() : null,
      payload.company_name !== undefined ? trimOrNull(payload.company_name) : null,
      payload.address_line1 !== undefined ? trimOrNull(payload.address_line1) || '' : null,
      payload.address_line2 !== undefined ? trimOrNull(payload.address_line2) : null,
      payload.city !== undefined ? trimOrNull(payload.city) || '' : null,
      payload.state !== undefined ? trimOrNull(payload.state) || '' : null,
      payload.pincode !== undefined ? trimOrNull(payload.pincode) || '' : null,
      payload.company_email !== undefined ? trimOrNull(payload.company_email) : null,
      payload.company_phone !== undefined ? trimOrNull(payload.company_phone) : null,
      payload.contact_person_name !== undefined
        ? trimOrNull(payload.contact_person_name) || ''
        : null,
      payload.contact_person_email !== undefined
        ? trimOrNull(payload.contact_person_email) || ''
        : null,
      payload.contact_person_number !== undefined
        ? trimOrNull(payload.contact_person_number) || ''
        : null,
      payload.gst_number !== undefined ? trimOrNull(payload.gst_number) : null,
      payload.cin_number !== undefined ? trimOrNull(payload.cin_number) : null,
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

const deleteSupplier = async (supplierId, orgId) => {
  const db = getDb();
  const inUse = await db.query(
    `SELECT 1 FROM "tblPO" WHERE supplier_id = $1 LIMIT 1`,
    [supplierId],
  );
  if (inUse.rows.length) {
    const err = new Error('Supplier is used on purchase orders and cannot be deleted');
    err.status = 409;
    throw err;
  }
  await db.query(`DELETE FROM "tblItemSupplierMap" WHERE supplier_id = $1`, [supplierId]);
  const { rowCount } = await db.query(
    `DELETE FROM "tblSuppliers"
      WHERE supplier_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [supplierId, orgId || null],
  );
  return rowCount > 0;
};

const listMappedItems = async (supplierId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT m.*, i.item_name, i.item_status
       FROM "tblItemSupplierMap" m
  LEFT JOIN "tblItemsMaster" i ON i.items_id = m.items_id
      WHERE m.supplier_id = $1
        AND ($2::text IS NULL OR m.org_id = $2 OR m.org_id IS NULL)
      ORDER BY i.item_name ASC NULLS LAST`,
    [supplierId, orgId || null],
  );
  return rows;
};

const listSuppliersForItem = async (itemsId, orgId) => {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT m.*, s.supplier_name, s.company_name, s.company_phone, s.city, s.active
       FROM "tblItemSupplierMap" m
  LEFT JOIN "tblSuppliers" s ON s.supplier_id = m.supplier_id
      WHERE m.items_id = $1
        AND ($2::text IS NULL OR m.org_id = $2 OR m.org_id IS NULL)
      ORDER BY s.supplier_name ASC NULLS LAST`,
    [itemsId, orgId || null],
  );
  return rows;
};

const replaceSuppliersForItem = async (itemsId, supplierIds, orgId, userId) => {
  const db = getDb();
  const ids = Array.isArray(supplierIds)
    ? [...new Set(supplierIds.map((id) => String(id).trim()).filter(Boolean))]
    : [];
  await db.query(`DELETE FROM "tblItemSupplierMap" WHERE items_id = $1`, [itemsId]);
  const created = [];
  for (const supplier_id of ids) {
    created.push(
      await addItemMapping({
        supplier_id,
        items_id: itemsId,
        org_id: orgId,
        created_by: userId,
      }),
    );
  }
  return created;
};

const addItemMapping = async ({ supplier_id, items_id, org_id, created_by }) => {
  const db = getDb();
  const existing = await db.query(
    `SELECT ism_id FROM "tblItemSupplierMap"
      WHERE supplier_id = $1 AND items_id = $2 LIMIT 1`,
    [supplier_id, items_id],
  );
  if (existing.rows[0]) return existing.rows[0];

  const ism_id = await generateCustomId('item_supplier_map', 3);
  const now = formatIstTimestamp();
  const { rows } = await db.query(
    `INSERT INTO "tblItemSupplierMap" (
       ism_id, supplier_id, items_id, org_id,
       created_by, created_on, changed_by, changed_on
     ) VALUES ($1,$2,$3,$4,$5,$6,$5,$6)
     RETURNING *`,
    [ism_id, supplier_id, items_id, org_id || null, created_by || null, now],
  );
  return rows[0];
};

const removeItemMapping = async (ismId, orgId) => {
  const db = getDb();
  const { rowCount } = await db.query(
    `DELETE FROM "tblItemSupplierMap"
      WHERE ism_id = $1
        AND ($2::text IS NULL OR org_id = $2 OR org_id IS NULL)`,
    [ismId, orgId || null],
  );
  return rowCount > 0;
};

const replaceItemMappings = async (supplierId, itemsIds, orgId, userId) => {
  const db = getDb();
  const ids = Array.isArray(itemsIds)
    ? [...new Set(itemsIds.map((id) => String(id).trim()).filter(Boolean))]
    : [];
  await db.query(`DELETE FROM "tblItemSupplierMap" WHERE supplier_id = $1`, [supplierId]);
  const created = [];
  for (const items_id of ids) {
    created.push(
      await addItemMapping({
        supplier_id: supplierId,
        items_id,
        org_id: orgId,
        created_by: userId,
      }),
    );
  }
  return created;
};

module.exports = {
  listSuppliers,
  getSupplierById,
  createSupplier,
  updateSupplier,
  deleteSupplier,
  listMappedItems,
  listSuppliersForItem,
  replaceSuppliersForItem,
  addItemMapping,
  removeItemMapping,
  replaceItemMappings,
};
