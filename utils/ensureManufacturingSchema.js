/**
 * Ensure Manufacturing / Inventory master + transactional tables exist.
 * Idempotent — safe for schema_db align and multi-tenant apply.
 *
 * tblUom already exists in EAM; these tables FK to it where needed.
 * tblScrapStandard intentionally has no scrap_item_id (standards bind to item_id only).
 */

const MANUFACTURING_SCHEMA_LOCK_KEY = 87201403;

const inflightByPool = new WeakMap();
const readyByPool = new WeakMap();

function isBenignSchemaRace(err) {
  if (!err) return false;
  const msg = String(err.message || '');
  return (
    err.code === '23505' ||
    err.code === '42P07' ||
    err.code === '42710' ||
    /already exists/i.test(msg) ||
    /duplicate key/i.test(msg) ||
    /pg_type_typname_nsp_index/i.test(msg)
  );
}

async function safeQuery(dbPool, sql, params) {
  try {
    return await dbPool.query(sql, params);
  } catch (err) {
    if (isBenignSchemaRace(err)) {
      return { rows: [], rowCount: 0, ignored: true };
    }
    throw err;
  }
}

const AUDIT_COLUMNS = `
      created_by    character varying(50),
      created_on    timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
      changed_by    character varying(50),
      changed_on    timestamp without time zone`;

const MANUFACTURING_TABLES = [
  'tblItemType',
  'tblCategory',
  'tblSubCat',
  'tblItemBrand',
  'tblItemManufacturers',
  'tblItemModel',
  'tblItemsMaster',
  'tblAttributes',
  'tblItemAttributes',
  'tblItemCatMap',
  'tblSuppliers',
  'tblItemSupplierMap',
  'tblLocation',
  'tblPO',
  'tblPOItems',
  'tblItemLots',
  'tblGRN',
  'tblGRNItems',
  'tblInventory',
  'tblTransac',
  'tblReconciliation',
  'tblReconciliationItems',
  'tblScrapReason',
  'tblScrap',
  'tblScrapItems',
  'tblScrapStandard',
  'tblBOM',
  'tblBOMItems',
];

const CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "tblItemType" (
      item_tp_id   character varying(50) PRIMARY KEY,
      item_code    character varying(50) NOT NULL,
      description  character varying(255),
      org_id       character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblCategory" (
      cat_id       character varying(50) PRIMARY KEY,
      cat_code     character varying(50) NOT NULL,
      cat_name     character varying(100) NOT NULL,
      active       boolean DEFAULT true,
      expiry       character varying(20),
      org_id       character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblSubCat" (
      subcat_id    character varying(50) PRIMARY KEY,
      subcat_name  character varying(100) NOT NULL,
      cat_id       character varying(50) NOT NULL,
      active       boolean DEFAULT true,
      org_id       character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemBrand" (
      ibrand_id           character varying(50) PRIMARY KEY,
      brand_name          character varying(100) NOT NULL,
      item_manufactured   character varying(255),
      org_id              character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemManufacturers" (
      item_man_id         character varying(50) PRIMARY KEY,
      manufacturer_name   character varying(100) NOT NULL,
      org_id              character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemModel" (
      item_model_id  character varying(50) PRIMARY KEY,
      model_name     character varying(100),
      ibrand_id      character varying(50),
      item_man_id    character varying(50),
      description    text,
      active         boolean DEFAULT true,
      org_id         character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemsMaster" (
      items_id          character varying(50) PRIMARY KEY,
      item_name         character varying(255) NOT NULL,
      item_tp_id        character varying(50),
      uom_id            character varying(50),
      ibrand_id         character varying(50),
      item_status       character varying(30),
      item_man_id       character varying(50),
      item_model_id     character varying(50),
      base_uom_id       character varying(50),
      purchase_uom_id   character varying(50),
      stock_uom_id      character varying(50),
      description       text,
      lot_control       boolean DEFAULT false,
      serial_control    boolean DEFAULT false,
      expiry_control    boolean DEFAULT false,
      traceability      boolean DEFAULT false,
      org_id            character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblAttributes" (
      attribute_id    character varying(50) PRIMARY KEY,
      attribute_name  character varying(100) NOT NULL,
      org_id          character varying(50),
      datatype        character varying(30),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemAttributes" (
      item_att_id       character varying(50) PRIMARY KEY,
      items_id          character varying(50) NOT NULL,
      attribute_id      character varying(50) NOT NULL,
      attribute_value   character varying(255),
      uom_id            character varying(50),
      org_id            character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemCatMap" (
      icm_id      character varying(50) PRIMARY KEY,
      cat_id      character varying(50) NOT NULL,
      subcat_id   character varying(50),
      item_id     character varying(50) NOT NULL,
      org_id      character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblSuppliers" (
      supplier_id              character varying(50) PRIMARY KEY,
      supplier_name            character varying(100) NOT NULL,
      company_name             character varying(150),
      address_line1            character varying(255),
      address_line2            character varying(255),
      city                     character varying(100),
      state                    character varying(100),
      pincode                  character varying(20),
      company_email            character varying(150),
      company_phone            character varying(50),
      contact_person_name      character varying(100),
      contact_person_email     character varying(150),
      contact_person_number    character varying(50),
      gst_number               character varying(50),
      cin_number               character varying(50),
      active                   boolean DEFAULT true,
      org_id                   character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemSupplierMap" (
      ism_id        character varying(50) PRIMARY KEY,
      supplier_id   character varying(50) NOT NULL,
      items_id      character varying(50) NOT NULL,
      org_id        character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblLocation" (
      location_id     character varying(50) PRIMARY KEY,
      location_name   character varying(100) NOT NULL,
      location_type   character varying(50),
      org_id          character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblPO" (
      po_id           character varying(50) PRIMARY KEY,
      po_number       character varying(50) NOT NULL,
      supplier_id     character varying(50),
      po_date         date,
      expected_date   date,
      status          character varying(30),
      remarks         text,
      org_id          character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblPOItems" (
      po_item_id      character varying(50) PRIMARY KEY,
      po_id           character varying(50) NOT NULL,
      item_id         character varying(50) NOT NULL,
      req_quantity    numeric(18,3),
      uom_id          character varying(50),
      org_id          character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblItemLots" (
      item_lot_id     character varying(50) PRIMARY KEY,
      item_id         character varying(50) NOT NULL,
      lot_number      character varying(100),
      expiry_date     date,
      received_date   date,
      org_id          character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblGRN" (
      grn_id        character varying(50) PRIMARY KEY,
      grn_number    character varying(50) NOT NULL,
      grn_date      date,
      po_id         character varying(50),
      received_by   character varying(50),
      status        character varying(30),
      remarks       text,
      org_id        character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblGRNItems" (
      grn_item_id         character varying(50) PRIMARY KEY,
      grn_id              character varying(50) NOT NULL,
      item_id             character varying(50) NOT NULL,
      po_item_id          character varying(50),
      item_lot_id         character varying(50),
      quantity_received   numeric(18,3),
      quantity_accepted   numeric(18,3),
      quantity_rejected   numeric(18,3),
      location_id         character varying(50),
      org_id              character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblInventory" (
      inventory_id          character varying(50) PRIMARY KEY,
      item_lot_id           character varying(50) NOT NULL,
      location_id           character varying(50) NOT NULL,
      quantity_available    numeric(18,3) DEFAULT 0,
      org_id                character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblTransac" (
      transac_id            character varying(50) PRIMARY KEY,
      item_lot_id           character varying(50) NOT NULL,
      from_location_id      character varying(50),
      to_location_id        character varying(50),
      transaction_type      character varying(30) NOT NULL,
      quantity              numeric(18,3) NOT NULL,
      ref_transaction_id    character varying(50),
      transaction_date      timestamp without time zone,
      org_id                character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblReconciliation" (
      recon_id        character varying(50) PRIMARY KEY,
      recon_number    character varying(50) NOT NULL,
      recon_date      date,
      location_id     character varying(50),
      status          character varying(50),
      remarks         text,
      org_id          character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblReconciliationItems" (
      recon_item_id       character varying(50) PRIMARY KEY,
      recon_id            character varying(50) NOT NULL,
      inventory_id        character varying(50) NOT NULL,
      qty_as_on_date      numeric(18,3),
      reconciled_qty      numeric(18,3),
      quantity_variance   numeric(18,3),
      status              character varying(50),
      remarks             text,
      org_id              character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblScrapReason" (
      scrap_reason_id   character varying(50) PRIMARY KEY,
      reason_code       character varying(50) NOT NULL,
      reason_name       character varying(100) NOT NULL,
      description       text,
      active            boolean DEFAULT true,
      org_id            character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblScrap" (
      scrap_id        character varying(50) PRIMARY KEY,
      scrap_number    character varying(50) NOT NULL,
      scrap_date      date,
      location_id     character varying(50),
      source_type     character varying(50),
      status          character varying(50),
      remarks         text,
      org_id          character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblScrapItems" (
      scrap_item_id     character varying(50) PRIMARY KEY,
      scrap_id          character varying(50) NOT NULL,
      item_id           character varying(50) NOT NULL,
      item_lot_id       character varying(50),
      quantity          numeric(18,3),
      uom_id            character varying(50),
      scrap_reason_id   character varying(50),
      disposition       character varying(50),
      remarks           text,
      org_id            character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  // Standards define expected scrap for an item — no FK to scrap document lines.
  `CREATE TABLE IF NOT EXISTS "tblScrapStandard" (
      scrap_standard_id     character varying(50) PRIMARY KEY,
      item_id               character varying(50) NOT NULL,
      production_quantity   numeric(18,3),
      uom_id                character varying(50),
      expected_scrap_qty    numeric(18,3),
      scrap_uom_id          character varying(50),
      min_scrap_qty         numeric(18,3),
      max_scrap_qty         numeric(18,3),
      active                boolean DEFAULT true,
      remarks               text,
      org_id                character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblBOM" (
      bom_id      character varying(50) PRIMARY KEY,
      items_id    character varying(50) NOT NULL,
      bom_no      character varying(50) NOT NULL,
      version     character varying(20),
      org_id      character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblBOMItems" (
      bom_item_id   character varying(50) PRIMARY KEY,
      items_id      character varying(50) NOT NULL,
      bom_id        character varying(50) NOT NULL,
      quantity      numeric(18,3),
      uom_id        character varying(50),
      org_id        character varying(50),
      ${AUDIT_COLUMNS}
    )`,
];

const FOREIGN_KEYS = [
  {
    name: 'fk_tblSubCat_cat',
    sql: `ALTER TABLE "tblSubCat" ADD CONSTRAINT fk_tblSubCat_cat
      FOREIGN KEY (cat_id) REFERENCES "tblCategory"(cat_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemModel_brand',
    sql: `ALTER TABLE "tblItemModel" ADD CONSTRAINT fk_tblItemModel_brand
      FOREIGN KEY (ibrand_id) REFERENCES "tblItemBrand"(ibrand_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemModel_man',
    sql: `ALTER TABLE "tblItemModel" ADD CONSTRAINT fk_tblItemModel_man
      FOREIGN KEY (item_man_id) REFERENCES "tblItemManufacturers"(item_man_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_type',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_type
      FOREIGN KEY (item_tp_id) REFERENCES "tblItemType"(item_tp_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_uom',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_uom
      FOREIGN KEY (uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_base_uom',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_base_uom
      FOREIGN KEY (base_uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_purchase_uom',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_purchase_uom
      FOREIGN KEY (purchase_uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_stock_uom',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_stock_uom
      FOREIGN KEY (stock_uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_brand',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_brand
      FOREIGN KEY (ibrand_id) REFERENCES "tblItemBrand"(ibrand_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_man',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_man
      FOREIGN KEY (item_man_id) REFERENCES "tblItemManufacturers"(item_man_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemsMaster_model',
    sql: `ALTER TABLE "tblItemsMaster" ADD CONSTRAINT fk_tblItemsMaster_model
      FOREIGN KEY (item_model_id) REFERENCES "tblItemModel"(item_model_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemAttributes_item',
    sql: `ALTER TABLE "tblItemAttributes" ADD CONSTRAINT fk_tblItemAttributes_item
      FOREIGN KEY (items_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblItemAttributes_attr',
    sql: `ALTER TABLE "tblItemAttributes" ADD CONSTRAINT fk_tblItemAttributes_attr
      FOREIGN KEY (attribute_id) REFERENCES "tblAttributes"(attribute_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemAttributes_uom',
    sql: `ALTER TABLE "tblItemAttributes" ADD CONSTRAINT fk_tblItemAttributes_uom
      FOREIGN KEY (uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemCatMap_cat',
    sql: `ALTER TABLE "tblItemCatMap" ADD CONSTRAINT fk_tblItemCatMap_cat
      FOREIGN KEY (cat_id) REFERENCES "tblCategory"(cat_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemCatMap_subcat',
    sql: `ALTER TABLE "tblItemCatMap" ADD CONSTRAINT fk_tblItemCatMap_subcat
      FOREIGN KEY (subcat_id) REFERENCES "tblSubCat"(subcat_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemCatMap_item',
    sql: `ALTER TABLE "tblItemCatMap" ADD CONSTRAINT fk_tblItemCatMap_item
      FOREIGN KEY (item_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblPO_supplier',
    sql: `ALTER TABLE "tblPO" ADD CONSTRAINT fk_tblPO_supplier
      FOREIGN KEY (supplier_id) REFERENCES "tblSuppliers"(supplier_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemSupplierMap_supplier',
    sql: `ALTER TABLE "tblItemSupplierMap" ADD CONSTRAINT fk_tblItemSupplierMap_supplier
      FOREIGN KEY (supplier_id) REFERENCES "tblSuppliers"(supplier_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblItemSupplierMap_item',
    sql: `ALTER TABLE "tblItemSupplierMap" ADD CONSTRAINT fk_tblItemSupplierMap_item
      FOREIGN KEY (items_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblPOItems_po',
    sql: `ALTER TABLE "tblPOItems" ADD CONSTRAINT fk_tblPOItems_po
      FOREIGN KEY (po_id) REFERENCES "tblPO"(po_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblPOItems_item',
    sql: `ALTER TABLE "tblPOItems" ADD CONSTRAINT fk_tblPOItems_item
      FOREIGN KEY (item_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblPOItems_uom',
    sql: `ALTER TABLE "tblPOItems" ADD CONSTRAINT fk_tblPOItems_uom
      FOREIGN KEY (uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblItemLots_item',
    sql: `ALTER TABLE "tblItemLots" ADD CONSTRAINT fk_tblItemLots_item
      FOREIGN KEY (item_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblGRN_po',
    sql: `ALTER TABLE "tblGRN" ADD CONSTRAINT fk_tblGRN_po
      FOREIGN KEY (po_id) REFERENCES "tblPO"(po_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblGRNItems_grn',
    sql: `ALTER TABLE "tblGRNItems" ADD CONSTRAINT fk_tblGRNItems_grn
      FOREIGN KEY (grn_id) REFERENCES "tblGRN"(grn_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblGRNItems_item',
    sql: `ALTER TABLE "tblGRNItems" ADD CONSTRAINT fk_tblGRNItems_item
      FOREIGN KEY (item_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblGRNItems_po_item',
    sql: `ALTER TABLE "tblGRNItems" ADD CONSTRAINT fk_tblGRNItems_po_item
      FOREIGN KEY (po_item_id) REFERENCES "tblPOItems"(po_item_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblGRNItems_lot',
    sql: `ALTER TABLE "tblGRNItems" ADD CONSTRAINT fk_tblGRNItems_lot
      FOREIGN KEY (item_lot_id) REFERENCES "tblItemLots"(item_lot_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblGRNItems_location',
    sql: `ALTER TABLE "tblGRNItems" ADD CONSTRAINT fk_tblGRNItems_location
      FOREIGN KEY (location_id) REFERENCES "tblLocation"(location_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblInventory_lot',
    sql: `ALTER TABLE "tblInventory" ADD CONSTRAINT fk_tblInventory_lot
      FOREIGN KEY (item_lot_id) REFERENCES "tblItemLots"(item_lot_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblInventory_location',
    sql: `ALTER TABLE "tblInventory" ADD CONSTRAINT fk_tblInventory_location
      FOREIGN KEY (location_id) REFERENCES "tblLocation"(location_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblTransac_lot',
    sql: `ALTER TABLE "tblTransac" ADD CONSTRAINT fk_tblTransac_lot
      FOREIGN KEY (item_lot_id) REFERENCES "tblItemLots"(item_lot_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblTransac_from_loc',
    sql: `ALTER TABLE "tblTransac" ADD CONSTRAINT fk_tblTransac_from_loc
      FOREIGN KEY (from_location_id) REFERENCES "tblLocation"(location_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblTransac_to_loc',
    sql: `ALTER TABLE "tblTransac" ADD CONSTRAINT fk_tblTransac_to_loc
      FOREIGN KEY (to_location_id) REFERENCES "tblLocation"(location_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblTransac_ref',
    sql: `ALTER TABLE "tblTransac" ADD CONSTRAINT fk_tblTransac_ref
      FOREIGN KEY (ref_transaction_id) REFERENCES "tblTransac"(transac_id) ON UPDATE CASCADE ON DELETE SET NULL`,
  },
  {
    name: 'fk_tblReconciliation_loc',
    sql: `ALTER TABLE "tblReconciliation" ADD CONSTRAINT fk_tblReconciliation_loc
      FOREIGN KEY (location_id) REFERENCES "tblLocation"(location_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblReconciliationItems_recon',
    sql: `ALTER TABLE "tblReconciliationItems" ADD CONSTRAINT fk_tblReconciliationItems_recon
      FOREIGN KEY (recon_id) REFERENCES "tblReconciliation"(recon_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblReconciliationItems_inv',
    sql: `ALTER TABLE "tblReconciliationItems" ADD CONSTRAINT fk_tblReconciliationItems_inv
      FOREIGN KEY (inventory_id) REFERENCES "tblInventory"(inventory_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrap_loc',
    sql: `ALTER TABLE "tblScrap" ADD CONSTRAINT fk_tblScrap_loc
      FOREIGN KEY (location_id) REFERENCES "tblLocation"(location_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrapItems_scrap',
    sql: `ALTER TABLE "tblScrapItems" ADD CONSTRAINT fk_tblScrapItems_scrap
      FOREIGN KEY (scrap_id) REFERENCES "tblScrap"(scrap_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblScrapItems_item',
    sql: `ALTER TABLE "tblScrapItems" ADD CONSTRAINT fk_tblScrapItems_item
      FOREIGN KEY (item_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrapItems_lot',
    sql: `ALTER TABLE "tblScrapItems" ADD CONSTRAINT fk_tblScrapItems_lot
      FOREIGN KEY (item_lot_id) REFERENCES "tblItemLots"(item_lot_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrapItems_uom',
    sql: `ALTER TABLE "tblScrapItems" ADD CONSTRAINT fk_tblScrapItems_uom
      FOREIGN KEY (uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrapItems_reason',
    sql: `ALTER TABLE "tblScrapItems" ADD CONSTRAINT fk_tblScrapItems_reason
      FOREIGN KEY (scrap_reason_id) REFERENCES "tblScrapReason"(scrap_reason_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrapStandard_item',
    sql: `ALTER TABLE "tblScrapStandard" ADD CONSTRAINT fk_tblScrapStandard_item
      FOREIGN KEY (item_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrapStandard_uom',
    sql: `ALTER TABLE "tblScrapStandard" ADD CONSTRAINT fk_tblScrapStandard_uom
      FOREIGN KEY (uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblScrapStandard_scrap_uom',
    sql: `ALTER TABLE "tblScrapStandard" ADD CONSTRAINT fk_tblScrapStandard_scrap_uom
      FOREIGN KEY (scrap_uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblBOM_item',
    sql: `ALTER TABLE "tblBOM" ADD CONSTRAINT fk_tblBOM_item
      FOREIGN KEY (items_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblBOMItems_bom',
    sql: `ALTER TABLE "tblBOMItems" ADD CONSTRAINT fk_tblBOMItems_bom
      FOREIGN KEY (bom_id) REFERENCES "tblBOM"(bom_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblBOMItems_item',
    sql: `ALTER TABLE "tblBOMItems" ADD CONSTRAINT fk_tblBOMItems_item
      FOREIGN KEY (items_id) REFERENCES "tblItemsMaster"(items_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblBOMItems_uom',
    sql: `ALTER TABLE "tblBOMItems" ADD CONSTRAINT fk_tblBOMItems_uom
      FOREIGN KEY (uom_id) REFERENCES "tblUom"(uom_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
];

const INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_tblItemsMaster_org ON "tblItemsMaster"(org_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblItemsMaster_type ON "tblItemsMaster"(item_tp_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblItemLots_item ON "tblItemLots"(item_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblInventory_lot_loc ON "tblInventory"(item_lot_id, location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblTransac_lot ON "tblTransac"(item_lot_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblPO_supplier ON "tblPO"(supplier_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblGRN_po ON "tblGRN"(po_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblBOM_item ON "tblBOM"(items_id)`,
];

async function ensureManufacturingSchema(dbPool) {
  if (!dbPool || typeof dbPool.query !== 'function') {
    throw new Error('ensureManufacturingSchema requires a db pool/client with .query()');
  }

  if (readyByPool.get(dbPool)) return { skipped: true };
  const inflight = inflightByPool.get(dbPool);
  if (inflight) return inflight;

  const run = (async () => {
    await safeQuery(dbPool, `SELECT pg_advisory_lock($1)`, [MANUFACTURING_SCHEMA_LOCK_KEY]);
    try {
      for (const sql of CREATE_STATEMENTS) {
        await safeQuery(dbPool, sql);
      }
      for (const fk of FOREIGN_KEYS) {
        await safeQuery(dbPool, fk.sql);
      }
      for (const sql of INDEXES) {
        await safeQuery(dbPool, sql);
      }
      readyByPool.set(dbPool, true);
      return { ok: true };
    } finally {
      await safeQuery(dbPool, `SELECT pg_advisory_unlock($1)`, [MANUFACTURING_SCHEMA_LOCK_KEY]);
      inflightByPool.delete(dbPool);
    }
  })();

  inflightByPool.set(dbPool, run);
  return run;
}

module.exports = {
  MANUFACTURING_TABLES,
  ensureManufacturingSchema,
};
