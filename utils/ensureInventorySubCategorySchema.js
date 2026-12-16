/**
 * Ensure inventory sub-categories use manufacturing table "tblSubCat".
 */

const DDL = `
  CREATE TABLE IF NOT EXISTS "tblSubCat" (
    subcat_id character varying(50) PRIMARY KEY,
    subcat_name character varying(100) NOT NULL,
    cat_id character varying(50) NOT NULL,
    active boolean DEFAULT true,
    org_id character varying(50),
    created_by character varying(50),
    created_on timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    changed_by character varying(50),
    changed_on timestamp without time zone
  )
`;

const ALTERS = [
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS subcat_name character varying(100)`,
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS cat_id character varying(50)`,
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS active boolean DEFAULT true`,
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS org_id character varying(50)`,
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS created_by character varying(50)`,
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS created_on timestamp without time zone DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS changed_by character varying(50)`,
  `ALTER TABLE "tblSubCat" ADD COLUMN IF NOT EXISTS changed_on timestamp without time zone`,
];

const INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_tblSubCat_org ON "tblSubCat" (org_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblSubCat_cat ON "tblSubCat" (org_id, cat_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_tblSubCat_org_cat_name
     ON "tblSubCat" (org_id, cat_id, LOWER(subcat_name))`,
];

const MIGRATE_FROM_LEGACY = `
  INSERT INTO "tblSubCat" (
    subcat_id, subcat_name, cat_id, active, org_id,
    created_by, created_on, changed_by, changed_on
  )
  SELECT
    s.subcat_id,
    s.subcat_name,
    s.cat_id,
    CASE WHEN COALESCE(s.int_status, 1) = 1 THEN true ELSE false END,
    s.org_id,
    s.created_by,
    s.created_on,
    s.changed_by,
    s.changed_on
  FROM "tblInventorySubCategory" s
  WHERE NOT EXISTS (
    SELECT 1 FROM "tblSubCat" t WHERE t.subcat_id = s.subcat_id
  )
`;

async function ensureInventorySubCategorySchema(dbPool) {
  if (!dbPool?.query) {
    throw new Error('ensureInventorySubCategorySchema requires a database pool');
  }
  await dbPool.query('SET search_path TO public');
  await dbPool.query(DDL);
  for (const sql of ALTERS) {
    try {
      await dbPool.query(sql);
    } catch (err) {
      console.warn('[InventorySubCategorySchema] alter skipped:', err.message);
    }
  }
  for (const sql of INDEXES) {
    try {
      await dbPool.query(sql);
    } catch (err) {
      console.warn('[InventorySubCategorySchema] index skipped:', err.message);
    }
  }
  try {
    const legacy = await dbPool.query(
      `SELECT to_regclass('public."tblInventorySubCategory"') AS reg`,
    );
    if (legacy.rows[0]?.reg) {
      await dbPool.query(MIGRATE_FROM_LEGACY);
    }
  } catch (err) {
    console.warn('[InventorySubCategorySchema] legacy migrate skipped:', err.message);
  }
}

module.exports = {
  ensureInventorySubCategorySchema,
};
