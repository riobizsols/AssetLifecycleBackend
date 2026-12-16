const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { ensureInventoryCategorySchema } = require('../utils/ensureInventoryCategorySchema');
const { ensureInventorySubCategorySchema } = require('../utils/ensureInventorySubCategorySchema');

const getDb = () => getDbFromContext();

let schemaReady = false;

async function ensureSchema() {
  if (schemaReady) return;
  const db = getDb();
  await ensureInventoryCategorySchema(db);
  await ensureInventorySubCategorySchema(db);
  schemaReady = true;
}

function toActiveBool(value, defaultActive = true) {
  if (value === undefined || value === null || value === '') {
    return !!defaultActive;
  }
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'active', 'y'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'inactive', 'n'].includes(normalized)) return false;
  return Number(value) === 1;
}

function mapRow(row) {
  if (!row) return null;
  const active = row.active === true || row.active === 't' || row.active === 1;
  return {
    ...row,
    active,
    int_status: active ? 1 : 0,
  };
}

async function listSubCategories({ orgId, catId = null, activeOnly = false }) {
  await ensureSchema();
  if (!orgId) return [];
  const params = [orgId];
  let sql = `
    SELECT s.subcat_id, s.cat_id, s.subcat_name, s.active, s.org_id,
           s.created_by, s.created_on, s.changed_by, s.changed_on,
           c.cat_name
    FROM "tblSubCat" s
    LEFT JOIN "tblCategory" c
      ON c.cat_id = s.cat_id AND c.org_id = s.org_id
    WHERE s.org_id = $1
  `;
  if (catId) {
    params.push(catId);
    sql += ` AND s.cat_id = $${params.length}`;
  }
  if (activeOnly) sql += ' AND COALESCE(s.active, true) = true';
  sql += ' ORDER BY c.cat_name ASC NULLS LAST, s.subcat_name ASC';
  const result = await getDb().query(sql, params);
  return result.rows.map(mapRow);
}

async function getSubCategory(subcatId, orgId) {
  await ensureSchema();
  const result = await getDb().query(
    `
      SELECT s.subcat_id, s.cat_id, s.subcat_name, s.active, s.org_id,
             s.created_by, s.created_on, s.changed_by, s.changed_on,
             c.cat_name
      FROM "tblSubCat" s
      LEFT JOIN "tblCategory" c
        ON c.cat_id = s.cat_id AND c.org_id = s.org_id
      WHERE s.subcat_id = $1 AND s.org_id = $2
      LIMIT 1
    `,
    [subcatId, orgId],
  );
  return mapRow(result.rows[0] || null);
}

async function assertCategory(orgId, catId) {
  const result = await getDb().query(
    `
      SELECT cat_id FROM "tblCategory"
      WHERE cat_id = $1 AND org_id = $2
      LIMIT 1
    `,
    [catId, orgId],
  );
  if (!result.rows[0]) {
    const err = new Error('Selected category was not found');
    err.status = 400;
    throw err;
  }
}

async function createSubCategory(payload) {
  await ensureSchema();
  const {
    cat_id,
    subcat_name,
    text,
    active,
    int_status,
    org_id,
    user_id,
  } = payload;

  if (!org_id) {
    const err = new Error('Organization is required');
    err.status = 401;
    throw err;
  }
  if (!cat_id) {
    const err = new Error('Category is required');
    err.status = 400;
    throw err;
  }
  const name = String(subcat_name || text || '').trim();
  if (!name) {
    const err = new Error('Sub category is required');
    err.status = 400;
    throw err;
  }

  await assertCategory(org_id, cat_id);

  const subcatId = await generateCustomId('inventory_subcategory', 3);
  const isActive = toActiveBool(active ?? int_status, true);

  const result = await getDb().query(
    `
      INSERT INTO "tblSubCat" (
        subcat_id, cat_id, subcat_name, active, org_id,
        created_by, created_on, changed_by, changed_on
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, CURRENT_TIMESTAMP, $6, CURRENT_TIMESTAMP
      )
      RETURNING subcat_id, cat_id, subcat_name, active, org_id,
                created_by, created_on, changed_by, changed_on
    `,
    [subcatId, cat_id, name, isActive, org_id, user_id || null],
  );
  return mapRow(result.rows[0]);
}

async function updateSubCategory(subcatId, payload) {
  await ensureSchema();
  const {
    cat_id,
    subcat_name,
    text,
    active,
    int_status,
    org_id,
    user_id,
  } = payload;

  const existing = await getSubCategory(subcatId, org_id);
  if (!existing) {
    const err = new Error('Sub category not found');
    err.status = 404;
    throw err;
  }

  const nextCatId = cat_id !== undefined ? cat_id : existing.cat_id;
  if (!nextCatId) {
    const err = new Error('Category is required');
    err.status = 400;
    throw err;
  }
  await assertCategory(org_id, nextCatId);

  const name = String(subcat_name ?? text ?? existing.subcat_name).trim();
  if (!name) {
    const err = new Error('Sub category is required');
    err.status = 400;
    throw err;
  }

  const isActive =
    active !== undefined || int_status !== undefined
      ? toActiveBool(active ?? int_status, true)
      : existing.active === true;

  const result = await getDb().query(
    `
      UPDATE "tblSubCat"
      SET cat_id = $1,
          subcat_name = $2,
          active = $3,
          changed_by = $4,
          changed_on = CURRENT_TIMESTAMP
      WHERE subcat_id = $5 AND org_id = $6
      RETURNING subcat_id, cat_id, subcat_name, active, org_id,
                created_by, created_on, changed_by, changed_on
    `,
    [nextCatId, name, isActive, user_id || null, subcatId, org_id],
  );
  return mapRow(result.rows[0]);
}

async function softDeleteSubCategory(subcatId, orgId, userId) {
  await ensureSchema();
  const result = await getDb().query(
    `
      UPDATE "tblSubCat"
      SET active = false,
          changed_by = $3,
          changed_on = CURRENT_TIMESTAMP
      WHERE subcat_id = $1 AND org_id = $2
      RETURNING subcat_id, cat_id, subcat_name, active, org_id,
                created_by, created_on, changed_by, changed_on
    `,
    [subcatId, orgId, userId || null],
  );
  return mapRow(result.rows[0] || null);
}

module.exports = {
  listSubCategories,
  getSubCategory,
  createSubCategory,
  updateSubCategory,
  softDeleteSubCategory,
};
