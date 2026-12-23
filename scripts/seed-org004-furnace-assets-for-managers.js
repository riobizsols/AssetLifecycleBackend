/**
 * Create 6 raw Furnace assets in ORG004 and assign:
 *   ASS092–ASS094 → Praveen  (USR032 / EMP_INT_0032)
 *   ASS095–ASS097 → Karthick (USR033 / EMP_INT_0033)
 *
 * Usage: node scripts/seed-org004-furnace-assets-for-managers.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');

const ORG_ID = 'ORG004';
const ASSET_TYPE_ID = 'AT001';
const VENDOR_ID = 'V004';
const CREATED_BY = 'USR004';

const MANAGERS = {
  praveen: {
    userId: 'USR032',
    name: 'Praveen',
    empIntId: 'EMP_INT_0032',
    branchId: 'BR001',
    deptId: 'DPT002',
  },
  karthick: {
    userId: 'USR033',
    name: 'Karthick',
    empIntId: 'EMP_INT_0033',
    branchId: 'BR002',
    deptId: 'DPT004',
  },
};

const ASSETS = [
  { assetId: 'ASS092', serial: 'RAWFURN00001', description: 'Raw Furnace 1', owner: 'praveen' },
  { assetId: 'ASS093', serial: 'RAWFURN00002', description: 'Raw Furnace 2', owner: 'praveen' },
  { assetId: 'ASS094', serial: 'RAWFURN00003', description: 'Raw Furnace 3', owner: 'praveen' },
  { assetId: 'ASS095', serial: 'RAWFURN00004', description: 'Raw Furnace 4', owner: 'karthick' },
  { assetId: 'ASS096', serial: 'RAWFURN00005', description: 'Raw Furnace 5', owner: 'karthick' },
  { assetId: 'ASS097', serial: 'RAWFURN00006', description: 'Raw Furnace 6', owner: 'karthick' },
];

async function nextAssignId(db) {
  // Prefer compact AA######## ids to avoid integer overflow in some reporting queries.
  const { rows } = await db.query(`
    SELECT asset_assign_id
      FROM "tblAssetAssignments"
     WHERE asset_assign_id ~ '^AA[0-9]{1,10}$'
     ORDER BY CAST(SUBSTRING(asset_assign_id FROM '[0-9]+$') AS BIGINT) DESC
     LIMIT 1
  `);
  const last = rows[0]?.asset_assign_id
    ? Number(String(rows[0].asset_assign_id).replace(/\D/g, ''))
    : 1800000000;
  return `AA${last + 1}`;
}

async function upsertAsset(db, def, manager) {
  const existing = await db.query(
    `SELECT asset_id FROM "tblAssets" WHERE asset_id = $1 LIMIT 1`,
    [def.assetId],
  );

  if (existing.rows[0]) {
    await db.query(
      `
      UPDATE "tblAssets"
         SET asset_type_id = $2,
             text = 'Furnace',
             serial_number = $3,
             description = $4,
             branch_id = $5,
             dept_id = $6,
             purchase_vendor_id = $7,
             current_status = 'Active',
             org_id = $8,
             changed_by = $9,
             changed_on = CURRENT_TIMESTAMP
       WHERE asset_id = $1
      `,
      [
        def.assetId,
        ASSET_TYPE_ID,
        def.serial,
        def.description,
        manager.branchId,
        manager.deptId,
        VENDOR_ID,
        ORG_ID,
        CREATED_BY,
      ],
    );
    return { assetId: def.assetId, created: false };
  }

  await db.query(
    `
    INSERT INTO "tblAssets" (
      asset_id, asset_type_id, text, serial_number, description,
      branch_id, dept_id, purchase_vendor_id, purchased_cost, purchased_on, purchased_by,
      current_status, org_id, created_by, created_on, changed_by, changed_on,
      salvage_value, useful_life_years, depreciation_rate, current_book_value, accumulated_depreciation
    ) VALUES (
      $1, $2, 'Furnace', $3, $4,
      $5, $6, $7, 100000, CURRENT_DATE, $8,
      'Active', $9, $8, CURRENT_TIMESTAMP, $8, CURRENT_TIMESTAMP,
      0, 5, 0, 100000, 0
    )
    `,
    [
      def.assetId,
      ASSET_TYPE_ID,
      def.serial,
      def.description,
      manager.branchId,
      manager.deptId,
      VENDOR_ID,
      CREATED_BY,
      ORG_ID,
    ],
  );
  return { assetId: def.assetId, created: true };
}

async function assignToEmployee(db, assetId, manager) {
  // Close any current active assignment on this asset.
  await db.query(
    `
    UPDATE "tblAssetAssignments"
       SET action = 'C',
           latest_assignment_flag = false,
           action_on = CURRENT_TIMESTAMP,
           action_by = $2
     WHERE asset_id = $1
       AND latest_assignment_flag = true
       AND action = 'A'
    `,
    [assetId, CREATED_BY],
  );

  const active = await db.query(
    `
    SELECT asset_assign_id
      FROM "tblAssetAssignments"
     WHERE asset_id = $1
       AND employee_int_id = $2
       AND latest_assignment_flag = true
       AND action = 'A'
     LIMIT 1
    `,
    [assetId, manager.empIntId],
  );
  if (active.rows[0]) return active.rows[0].asset_assign_id;

  const assignId = await nextAssignId(db);
  await db.query(
    `
    INSERT INTO "tblAssetAssignments" (
      asset_assign_id, dept_id, asset_id, org_id, employee_int_id,
      action, action_on, action_by, latest_assignment_flag
    ) VALUES (
      $1, $2, $3, $4, $5,
      'A', CURRENT_TIMESTAMP, $6, true
    )
    `,
    [assignId, manager.deptId, assetId, ORG_ID, manager.empIntId, CREATED_BY],
  );
  return assignId;
}

(async () => {
  const pool = await getTenantPool(ORG_ID);
  await runWithDb(pool, async () => {
    const db = getDbFromContext();

    for (const key of Object.keys(MANAGERS)) {
      const m = MANAGERS[key];
      const check = await db.query(
        `SELECT user_id, emp_int_id FROM "tblUsers" WHERE user_id = $1 AND int_status = 1`,
        [m.userId],
      );
      if (!check.rows[0]?.emp_int_id) {
        throw new Error(`Manager ${m.name} (${m.userId}) missing or has no emp_int_id`);
      }
    }

    const type = await db.query(
      `SELECT asset_type_id, text FROM "tblAssetTypes"
        WHERE org_id = $1 AND asset_type_id = $2 AND int_status = 1`,
      [ORG_ID, ASSET_TYPE_ID],
    );
    if (!type.rows[0]) throw new Error('Furnace asset type AT001 not found');

    const results = [];
    for (const def of ASSETS) {
      const manager = MANAGERS[def.owner];
      const asset = await upsertAsset(db, def, manager);
      const assignId = await assignToEmployee(db, def.assetId, manager);
      results.push({
        assetId: def.assetId,
        description: def.description,
        serial: def.serial,
        owner: manager.name,
        empIntId: manager.empIntId,
        deptId: manager.deptId,
        branchId: manager.branchId,
        assignId,
        created: asset.created,
      });
    }

    await db.query(
      `UPDATE "tblAssetTypes" SET last_gen_seq_no = GREATEST(COALESCE(last_gen_seq_no,0), 14)
        WHERE asset_type_id = $1`,
      [ASSET_TYPE_ID],
    );

    console.log('\nRaw Furnace assets');
    console.log('══════════════════');
    results.forEach((r) => {
      console.log(
        `${r.assetId}  ${r.description}  → ${r.owner} (${r.empIntId})  [${r.created ? 'created' : 'updated'}]  assign=${r.assignId}`,
      );
    });

    const verify = await db.query(
      `
      SELECT a.asset_id, a.description, aa.employee_int_id, e.name, aa.dept_id, aa.latest_assignment_flag, aa.action
        FROM "tblAssets" a
        JOIN "tblAssetAssignments" aa ON aa.asset_id = a.asset_id
         AND aa.latest_assignment_flag = true AND aa.action = 'A'
        LEFT JOIN "tblEmployees" e ON e.emp_int_id = aa.employee_int_id
       WHERE a.asset_id = ANY($1)
       ORDER BY a.asset_id
      `,
      [ASSETS.map((a) => a.assetId)],
    );
    console.log('\nVerification:');
    verify.rows.forEach((r) => {
      console.log(`  ${r.asset_id} → ${r.name} (${r.employee_int_id}) dept=${r.dept_id}`);
    });
  });
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
