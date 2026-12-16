const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { ensureInventoryCategorySchema } = require('../utils/ensureInventoryCategorySchema');

const getDb = () => getDbFromContext();

let schemaReady = false;

async function ensureSchema() {
  if (schemaReady) return;
  await ensureInventoryCategorySchema(getDb());
  schemaReady = true;
}

function normalizeCode(raw, fallbackName) {
  const fromInput = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 50);
  if (fromInput) return fromInput;
  const fromName = String(fallbackName || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 50);
  return fromName || 'CAT';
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

function parseOptionalExpiry(expiry) {
  if (expiry === undefined || expiry === null || expiry === '') return null;
  if (expiry === 0 || expiry === '0') return '0';
  const iso = String(expiry).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const err = new Error('Enter a valid expiry date');
    err.status = 400;
    throw err;
  }
  return iso;
}

/** Keep API shape compatible with list UI (int_status 1/0). */
function mapRow(row) {
  if (!row) return null;
  const active = row.active === true || row.active === 't' || row.active === 1;
  return {
    ...row,
    active,
    int_status: active ? 1 : 0,
  };
}

const LIST_SELECT = `
  c.cat_id, c.cat_code, c.cat_name, c.active, c.expiry, c.org_id,
  c.created_by, c.created_on, c.changed_by, c.changed_on
`;

async function listCategories({ orgId, activeOnly = false }) {
  await ensureSchema();
  if (!orgId) return [];
  let sql = `
    SELECT ${LIST_SELECT}
    FROM "tblCategory" c
    WHERE c.org_id = $1
  `;
  if (activeOnly) sql += ' AND COALESCE(c.active, true) = true';
  sql += ' ORDER BY c.cat_name ASC';
  const result = await getDb().query(sql, [orgId]);
  return result.rows.map(mapRow);
}

async function getCategory(catId, orgId) {
  await ensureSchema();
  const result = await getDb().query(
    `
      SELECT ${LIST_SELECT}
      FROM "tblCategory" c
      WHERE c.cat_id = $1 AND c.org_id = $2
      LIMIT 1
    `,
    [catId, orgId],
  );
  return mapRow(result.rows[0] || null);
}

async function createCategory(payload) {
  await ensureSchema();
  const {
    cat_name,
    text,
    cat_code,
    expiry,
    active,
    int_status,
    org_id,
    user_id,
  } = payload;

  const name = String(cat_name || text || '').trim();
  if (!name) {
    const err = new Error('Category is required');
    err.status = 400;
    throw err;
  }
  if (!org_id) {
    const err = new Error('Organization is required');
    err.status = 401;
    throw err;
  }

  const catId = await generateCustomId('inventory_category', 3);
  const code = normalizeCode(cat_code, name);
  const isActive = toActiveBool(active ?? int_status, true);
  const expiryValue = parseOptionalExpiry(expiry);

  const result = await getDb().query(
    `
      INSERT INTO "tblCategory" (
        cat_id, cat_code, cat_name, active, expiry, org_id,
        created_by, created_on, changed_by, changed_on
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, CURRENT_TIMESTAMP, $7, CURRENT_TIMESTAMP
      )
      RETURNING cat_id, cat_code, cat_name, active, expiry, org_id,
                created_by, created_on, changed_by, changed_on
    `,
    [catId, code, name, isActive, expiryValue, org_id, user_id || null],
  );
  return mapRow(result.rows[0]);
}

async function updateCategory(catId, payload) {
  await ensureSchema();
  const {
    cat_name,
    text,
    cat_code,
    expiry,
    active,
    int_status,
    org_id,
    user_id,
  } = payload;

  const existing = await getCategory(catId, org_id);
  if (!existing) {
    const err = new Error('Category not found');
    err.status = 404;
    throw err;
  }

  const name = String(cat_name ?? text ?? existing.cat_name).trim();
  if (!name) {
    const err = new Error('Category is required');
    err.status = 400;
    throw err;
  }

  const code =
    cat_code !== undefined ? normalizeCode(cat_code, name) : existing.cat_code;
  const isActive =
    active !== undefined || int_status !== undefined
      ? toActiveBool(active ?? int_status, true)
      : existing.active === true;
  const expiryValue =
    expiry !== undefined ? parseOptionalExpiry(expiry) : existing.expiry;

  const result = await getDb().query(
    `
      UPDATE "tblCategory"
      SET cat_name = $1,
          cat_code = $2,
          active = $3,
          expiry = $4,
          changed_by = $5,
          changed_on = CURRENT_TIMESTAMP
      WHERE cat_id = $6 AND org_id = $7
      RETURNING cat_id, cat_code, cat_name, active, expiry, org_id,
                created_by, created_on, changed_by, changed_on
    `,
    [name, code, isActive, expiryValue, user_id || null, catId, org_id],
  );
  return mapRow(result.rows[0]);
}

async function softDeleteCategory(catId, orgId, userId) {
  await ensureSchema();
  const result = await getDb().query(
    `
      UPDATE "tblCategory"
      SET active = false,
          changed_by = $3,
          changed_on = CURRENT_TIMESTAMP
      WHERE cat_id = $1 AND org_id = $2
      RETURNING cat_id, cat_code, cat_name, active, expiry, org_id,
                created_by, created_on, changed_by, changed_on
    `,
    [catId, orgId, userId || null],
  );
  return mapRow(result.rows[0] || null);
}

module.exports = {
  listCategories,
  getCategory,
  createCategory,
  updateCategory,
  softDeleteCategory,
};
