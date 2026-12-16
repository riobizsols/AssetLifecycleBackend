/**
 * Ensure inventory categories use manufacturing table "tblCategory".
 * Adds expiry (UI) and keeps active boolean in sync with list screens.
 */

const INVENTORY_CATEGORY_DDL = `
  CREATE TABLE IF NOT EXISTS "tblCategory" (
    cat_id character varying(50) PRIMARY KEY,
    cat_code character varying(50) NOT NULL,
    cat_name character varying(100) NOT NULL,
    active boolean DEFAULT true,
    expiry character varying(20),
    org_id character varying(50),
    created_by character varying(50),
    created_on timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    changed_by character varying(50),
    changed_on timestamp without time zone
  )
`;

const INVENTORY_CATEGORY_ALTERS = [
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS cat_code character varying(50)`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS cat_name character varying(100)`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS active boolean DEFAULT true`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS expiry character varying(20)`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS org_id character varying(50)`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS created_by character varying(50)`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS created_on timestamp without time zone DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS changed_by character varying(50)`,
  `ALTER TABLE "tblCategory" ADD COLUMN IF NOT EXISTS changed_on timestamp without time zone`,
];

const INVENTORY_CATEGORY_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_tblCategory_org ON "tblCategory" (org_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_tblCategory_org_name
     ON "tblCategory" (org_id, LOWER(cat_name))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_tblCategory_org_code
     ON "tblCategory" (org_id, LOWER(cat_code))
     WHERE cat_code IS NOT NULL AND BTRIM(cat_code) <> ''`,
];

const MIGRATE_FROM_LEGACY = `
  INSERT INTO "tblCategory" (
    cat_id, cat_code, cat_name, active, expiry, org_id,
    created_by, created_on, changed_by, changed_on
  )
  SELECT
    c.cat_id,
    COALESCE(NULLIF(BTRIM(c.cat_code), ''), UPPER(REGEXP_REPLACE(c.cat_name, '[^A-Za-z0-9]+', '', 'g'))),
    c.cat_name,
    CASE WHEN COALESCE(c.int_status, 1) = 1 THEN true ELSE false END,
    c.expiry,
    c.org_id,
    c.created_by,
    c.created_on,
    c.changed_by,
    c.changed_on
  FROM "tblInventoryCategory" c
  WHERE NOT EXISTS (
    SELECT 1 FROM "tblCategory" t WHERE t.cat_id = c.cat_id
  )
`;

async function ensureInventoryCategorySchema(dbPool) {
  if (!dbPool?.query) {
    throw new Error('ensureInventoryCategorySchema requires a database pool');
  }
  await dbPool.query('SET search_path TO public');
  await dbPool.query(INVENTORY_CATEGORY_DDL);
  for (const sql of INVENTORY_CATEGORY_ALTERS) {
    try {
      await dbPool.query(sql);
    } catch (err) {
      console.warn('[InventoryCategorySchema] alter skipped:', err.message);
    }
  }
  for (const sql of INVENTORY_CATEGORY_INDEXES) {
    try {
      await dbPool.query(sql);
    } catch (err) {
      console.warn('[InventoryCategorySchema] index skipped:', err.message);
    }
  }
  // One-time copy from legacy table if it exists
  try {
    const legacy = await dbPool.query(
      `SELECT to_regclass('public."tblInventoryCategory"') AS reg`,
    );
    if (legacy.rows[0]?.reg) {
      await dbPool.query(MIGRATE_FROM_LEGACY);
    }
  } catch (err) {
    console.warn('[InventoryCategorySchema] legacy migrate skipped:', err.message);
  }
}

module.exports = {
  ensureInventoryCategorySchema,
  INVENTORY_CATEGORY_DDL,
};
