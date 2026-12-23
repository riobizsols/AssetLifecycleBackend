/**
 * Extend tblSuppliers with vendor-like contact/address fields
 * and ensure item↔supplier mapping table exists.
 */

const SUPPLIER_ALTERS = [
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS company_name character varying(150)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS address_line1 character varying(255)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS address_line2 character varying(255)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS city character varying(100)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS state character varying(100)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS pincode character varying(20)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS company_email character varying(150)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS company_phone character varying(50)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS contact_person_name character varying(100)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS contact_person_email character varying(150)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS contact_person_number character varying(50)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS gst_number character varying(50)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS cin_number character varying(50)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS active boolean DEFAULT true`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS org_id character varying(50)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS created_by character varying(50)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS created_on timestamp without time zone DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS changed_by character varying(50)`,
  `ALTER TABLE "tblSuppliers" ADD COLUMN IF NOT EXISTS changed_on timestamp without time zone`,
];

const ITEM_SUPPLIER_MAP_DDL = `
  CREATE TABLE IF NOT EXISTS "tblItemSupplierMap" (
    ism_id character varying(50) PRIMARY KEY,
    supplier_id character varying(50) NOT NULL,
    items_id character varying(50) NOT NULL,
    org_id character varying(50),
    created_by character varying(50),
    created_on timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    changed_by character varying(50),
    changed_on timestamp without time zone
  )
`;

const MAP_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_tblItemSupplierMap_supplier ON "tblItemSupplierMap"(supplier_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblItemSupplierMap_item ON "tblItemSupplierMap"(items_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_tblItemSupplierMap_pair
     ON "tblItemSupplierMap"(supplier_id, items_id)`,
];

async function ensureSupplierSchema(dbPool) {
  if (!dbPool?.query) {
    throw new Error('ensureSupplierSchema requires a database pool');
  }
  await dbPool.query('SET search_path TO public');
  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS "tblSuppliers" (
      supplier_id character varying(50) PRIMARY KEY,
      supplier_name character varying(100) NOT NULL,
      org_id character varying(50)
    )
  `);
  for (const sql of SUPPLIER_ALTERS) {
    try {
      await dbPool.query(sql);
    } catch (err) {
      console.warn('[SupplierSchema] alter skipped:', err.message);
    }
  }
  await dbPool.query(ITEM_SUPPLIER_MAP_DDL);
  for (const sql of MAP_INDEXES) {
    try {
      await dbPool.query(sql);
    } catch (err) {
      console.warn('[SupplierSchema] index skipped:', err.message);
    }
  }
  return { ok: true };
}

module.exports = {
  ensureSupplierSchema,
  SUPPLIER_ALTERS,
};
