const db = require("../config/db");
const { getDb: getDbFromContext } = require("../utils/dbContext");

// Helper function to get database connection (tenant pool or default)
// First checks if dbConnection is provided, then checks async context, then falls back to default
const getDb = (dbConnection) => {
  if (dbConnection) {
    return dbConnection;
  }
  // Try to get from async context (set by middleware)
  const contextDb = getDbFromContext();
  return contextDb;
};
const { generateCustomId } = require("../utils/idGenerator");
const { normalizeBranchId } = require("../utils/branchAccessUtils");
const { validateCsvOrgBranch } = require("../utils/validateCsvOrgBranch");
const {
  convertAssetTypeToSerialFormat,
  generateSerialNumber,
} = require("../utils/serialNumberGenerator");

const getAllAssets = async () => {
  const dbPool = getDb();
  const query = `
                SELECT 
            asset_id, asset_type_id, text, serial_number, description,
            branch_id, purchase_vendor_id, service_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
            purchased_on, purchased_by, expiry_date, current_status, warranty_period,
            parent_asset_id, group_id, org_id, created_by, created_on, changed_by, changed_on
        FROM "tblAssets"
        ORDER BY created_on DESC
    `;

  return await dbPool.query(query);
};

const getAssetById = async (asset_id) => {
  const query = `
        SELECT 
            a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
            a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, 
            a.purchased_cost, a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, 
            a.warranty_period, a.parent_asset_id, a.group_id, a.org_id, 
            a.created_by, a.created_on, a.changed_by, a.changed_on,
            pv.vendor_name AS purchase_vendor_name,
            sv.vendor_name AS service_vendor_name,
            u.full_name AS purchased_by_name
        FROM "tblAssets" a
        LEFT JOIN "tblVendors" pv ON a.purchase_vendor_id = pv.vendor_id
        LEFT JOIN "tblVendors" sv ON a.service_vendor_id = sv.vendor_id
        LEFT JOIN "tblUsers" u ON a.purchased_by = u.user_id
        WHERE a.asset_id = $1
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [asset_id]);
};

const getAssetProperties = async (asset_id) => {
  const query = `
    SELECT 
      apv.apv_id,
      apv.asset_id,
      apv.asset_type_prop_id,
      apv.value,
      p.property,
      p.prop_id
    FROM "tblAssetPropValues" apv
    LEFT JOIN "tblProps" p ON apv.asset_type_prop_id = p.prop_id
    WHERE apv.asset_id = $1
    ORDER BY p.property
  `;

  const dbPool = getDb();
  return await dbPool.query(query, [asset_id]);
};

const getAssetsByAssetType = async (
  asset_type_id,
  orgId = null,
  excludePrinted = false,
) => {
  let query = `
        SELECT 
            a.asset_type_id, a.asset_id, a.text, a.serial_number, a.description,
            a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
            a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
            a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on
        FROM "tblAssets" a
  `;

  const params = [asset_type_id];

  // If excludePrinted is true, exclude assets whose serial numbers are already in the print queue
  if (excludePrinted) {
    query += `
        LEFT JOIN "tblPrintSerialNoQueue" psq 
          ON a.serial_number = psq.serial_no 
          AND psq.org_id = a.org_id
        WHERE a.asset_type_id = $1
        AND a.current_status != 'SCRAPPED'
        AND psq.serial_no IS NULL
    `;
  } else {
    query += `
        WHERE a.asset_type_id = $1
        AND a.current_status != 'SCRAPPED'
    `;
  }

  query += ` ORDER BY a.created_on DESC`;

  const dbPool = getDb();
  return await dbPool.query(query, params);
};

const getPrinterAssets = async (orgId, branchId, hasSuperAccess = false) => {
  console.log("=== Printer Assets Model Debug ===");
  console.log("orgId:", orgId);
  console.log("branchId:", branchId);
  console.log("hasSuperAccess:", hasSuperAccess);

  if (!orgId) {
    console.error("orgId is required for getPrinterAssets");
    return { rows: [] };
  }

  const dbPool = getDb();

  try {
    // First, try to get the printer asset type from org settings
    const orgSettingQuery = `
      SELECT value 
      FROM "tblOrgSettings" 
      WHERE key = 'printer_asset_type'
      AND org_id = $1
    `;
    const orgSettingResult = await dbPool.query(orgSettingQuery, [orgId]);

    let query = "";
    let params = [];

    if (orgSettingResult.rows.length > 0 && orgSettingResult.rows[0].value) {
      // Use the asset type from org settings
      const printerAssetTypeName = orgSettingResult.rows[0].value;

      query = `
        SELECT 
            a.asset_type_id, a.asset_id, a.text, a.serial_number, a.description,
            a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
            a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
            a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on
        FROM "tblAssets" a
        WHERE a.asset_type_id = (
            SELECT asset_type_id 
            FROM "tblAssetTypes" 
            WHERE text = $1
            AND org_id = $2
        )
        AND a.org_id = $2
      `;

      params = [printerAssetTypeName, orgId];
    } else {
      // Fallback: return empty result if no org setting is found
      console.log(
        "No printer_asset_type setting found in org settings, returning empty result",
      );
      return { rows: [] };
    }

    // Apply branch filter only if user doesn't have super access
    if (!hasSuperAccess && branchId) {
      query += ` AND a.branch_id = $${params.length + 1}`;
      params.push(branchId);
    }

    query += ` AND a.current_status != 'SCRAPPED' ORDER BY a.created_on DESC`;

    const result = await dbPool.query(query, params);
    console.log(
      "Query executed successfully, found printer assets:",
      result.rows.length,
    );
    return result;
  } catch (error) {
    console.error("Error in getPrinterAssets:", error);
    // Return empty result instead of throwing to prevent 500 error
    return { rows: [] };
  }
};

const getAssetsByBranch = async (branch_id) => {
  const query = `
        SELECT 
            asset_type_id, asset_id, text, serial_number, description,
            branch_id, purchase_vendor_id, service_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
            purchased_on, purchased_by, expiry_date, current_status, warranty_period,
            parent_asset_id, group_id, org_id, created_by, created_on, changed_by, changed_on
        FROM "tblAssets"
        WHERE branch_id = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [branch_id]);
};

const getAssetsByVendor = async (vendor_id) => {
  const query = `
        SELECT 
            asset_type_id, asset_id, text, serial_number, description,
            branch_id, purchase_vendor_id, service_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
            purchased_on, purchased_by, expiry_date, current_status, warranty_period,
            parent_asset_id, group_id, org_id, created_by, created_on, changed_by, changed_on
        FROM "tblAssets"
        WHERE purchase_vendor_id = $1 OR service_vendor_id = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [vendor_id]);
};

const getAssetsByStatus = async (current_status) => {
  const query = `
        SELECT 
            asset_type_id, asset_id, text, serial_number, description,
            branch_id, purchase_vendor_id, service_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
            purchased_on, purchased_by, expiry_date, current_status, warranty_period,
            parent_asset_id, group_id, org_id, created_by, created_on, changed_by, changed_on
        FROM "tblAssets"
        WHERE current_status = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [current_status]);
};

const getAssetsBySerialNumber = async (serial_number) => {
  const query = `
        SELECT 
            asset_type_id, asset_id, text, serial_number, description,
            branch_id, purchase_vendor_id, service_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
            purchased_on, purchased_by, expiry_date, current_status, warranty_period,
            parent_asset_id, group_id, org_id, created_by, created_on, changed_by, changed_on
        FROM "tblAssets"
        WHERE serial_number = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [serial_number]);
};

const getAssetsByOrg = async (org_id) => {
  const query = `
        SELECT 
            asset_type_id, asset_id, text, serial_number, description,
            branch_id, purchase_vendor_id, service_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
            purchased_on, purchased_by, expiry_date, current_status, warranty_period,
            parent_asset_id, group_id, org_id, created_by, created_on, changed_by, changed_on
        FROM "tblAssets"
        WHERE org_id = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [org_id]);
};

const getInactiveAssetsByAssetType = async (
  asset_type_id,
  orgId,
  branchId,
  assignmentType = null,
  acmScopeSql = '',
  acmScopeParams = [],
) => {
  console.log("=== Inactive Assets Model Debug ===");
  console.log("asset_type_id:", asset_type_id);
  console.log("orgId:", orgId);
  console.log("branchId:", branchId);
  console.log("assignmentType:", assignmentType);

  const isAssignmentContext = Boolean(assignmentType);

  let query = `
        SELECT 
            a.asset_type_id, a.asset_id, a.text, a.serial_number, a.description,
            a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
            a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
            a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on
        FROM "tblAssets" a
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.asset_type_id = $1
        AND a.org_id = $2
        AND a.current_status = 'Active'
    `;

  const params = [asset_type_id, orgId];
  let paramIndex = 3;

  if (isAssignmentContext) {
    query += `
        AND a.asset_id NOT IN (
            SELECT DISTINCT aa.asset_id 
            FROM "tblAssetAssignments" aa
            WHERE aa.action = 'A' AND aa.latest_assignment_flag = true
        )
    `;
  }

  // Filter by assignment_type if provided (for department vs employee assignments)
  if (assignmentType) {
    query += ` AND LOWER(COALESCE(at.assignment_type, '')) = LOWER($${paramIndex})`;
    params.push(assignmentType);
    paramIndex++;
  }

  // Filter by branch_id if provided (handle null case)
  if (branchId) {
    query += ` AND a.branch_id = $${paramIndex}`;
    params.push(branchId);
    paramIndex++;
  }

  if (acmScopeSql) {
    query += acmScopeSql;
    params.push(...acmScopeParams);
  }

  query += ` ORDER BY a.created_on DESC`;

  const dbPool = getDb();
  const result = await dbPool.query(query, params);
  console.log(
    "Query executed successfully, found inactive assets:",
    result.rows.length,
  );
  return result;
};

const searchAssets = async (searchTerm) => {
  const query = `
        SELECT 
            asset_type_id, asset_id, text, serial_number, description,
            branch_id, purchase_vendor_id, service_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
            purchased_on, purchased_by, expiry_date, current_status, warranty_period,
            parent_asset_id, group_id, org_id, created_by, created_on, changed_by, changed_on
        FROM "tblAssets"
        WHERE 
            text ILIKE $1 OR 
            serial_number ILIKE $1 OR 
            description ILIKE $1 OR
            asset_id ILIKE $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [`%${searchTerm}%`]);
};

const getAssetWithDetails = async (asset_id) => {
  const query = `
        SELECT 
            a.asset_type_id, a.asset_id, a.text, a.serial_number, a.description,
            a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
            a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
            a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
            -- newly added fields
            a.cost_center_code, a.location, a.insurance_policy_no, a.insurer,
            a.insured_value, a.insurance_start_date, a.insurance_end_date, a.comprehensive_insurance,
            at.text as asset_type_name,
            at.is_child,
            at.parent_asset_type_id,
            pat.text as parent_asset_type_name,
            b.text as branch_name,
            o.text as org_name,
            pv.vendor_name as purchase_vendor_name,
            sv.vendor_name as service_vendor_name,
            u.full_name as purchased_by_name,
            ps.description as prod_serv_name
        FROM "tblAssets" a
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        LEFT JOIN "tblAssetTypes" pat ON at.parent_asset_type_id = pat.asset_type_id
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblOrgs" o ON a.org_id = o.org_id
        LEFT JOIN "tblVendors" pv ON a.purchase_vendor_id = pv.vendor_id
        LEFT JOIN "tblVendors" sv ON a.service_vendor_id = sv.vendor_id
        LEFT JOIN "tblUsers" u ON a.purchased_by = u.user_id
        LEFT JOIN "tblProdServs" ps ON a.prod_serv_id = ps.prod_serv_id
        WHERE a.asset_id = $1
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [asset_id]);
};

// const getPotentialParentAssets = async (asset_type_id) => {

const insertAsset = async (assetData) => {
  const {
    asset_type_id,
    asset_id,
    text,
    serial_number,
    description,
    branch_id,
    purchase_vendor_id,
    service_vendor_id,
    prod_serv_id,
    maintsch_id,
    purchased_cost,
    purchased_on,
    purchased_by,
    expiry_date,
    current_status,
    warranty_period,
    parent_asset_id,
    group_id,
    org_id,
    created_by,
  } = assetData;

  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");

    // Insert asset
    const query = `
      INSERT INTO "tblAssets" (
        asset_id,
        asset_type_id,
        text,
        serial_number,
        description,
        branch_id,
        purchase_vendor_id,
        service_vendor_id,
        prod_serv_id,
        maintsch_id,
        purchased_cost,
        purchased_on,
        purchased_by,
        expiry_date,
        current_status,
        warranty_period,
        parent_asset_id,
        group_id,
        org_id,
        created_by,
        changed_by,
        created_on,
        changed_on
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
      RETURNING *
    `;

    const values = [
      asset_id,
      asset_type_id,
      text,
      serial_number,
      description,
      branch_id,
      purchase_vendor_id,
      service_vendor_id,
      prod_serv_id,
      maintsch_id,
      purchased_cost,
      purchased_on,
      purchased_by,
      expiry_date,
      current_status,
      warranty_period,
      parent_asset_id,
      group_id,
      org_id,
      created_by,
    ];

    const result = await client.query(query, values);

    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

const updateAsset = async (
  asset_id,
  {
    asset_type_id,
    serial_number,
    description,
    branch_id,
    purchase_vendor_id,
    service_vendor_id,
    prod_serv_id,
    maintsch_id,
    purchased_cost,
    purchased_on,
    purchased_by,
    expiry_date,
    current_status,
    warranty_period,
    parent_asset_id,
    group_id,
    org_id,
    properties,
    // new fields
    cost_center_code,
    location,
    insurance_policy_no,
    insurer,
    insured_value,
    insurance_start_date,
    insurance_end_date,
    comprehensive_insurance,
  },
) => {
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");

    // Update main asset data
    const query = `
      UPDATE "tblAssets"
      SET
        asset_type_id = COALESCE($1, asset_type_id),
        serial_number = COALESCE($2, serial_number),
        description = COALESCE($3, description),
        branch_id = COALESCE($4, branch_id),
        purchase_vendor_id = $5,
        service_vendor_id = $6,
        prod_serv_id = $7,
        maintsch_id = $8,
        purchased_cost = COALESCE($9, purchased_cost),
        purchased_on = COALESCE($10, purchased_on),
        purchased_by = $11,
        expiry_date = $12,
        current_status = COALESCE($13, current_status),
        warranty_period = $14,
        parent_asset_id = $15,
        group_id = $16,
        org_id = COALESCE($17, org_id),
        cost_center_code = COALESCE($19, cost_center_code),
        location = COALESCE($20, location),
        insurance_policy_no = COALESCE($21, insurance_policy_no),
        insurer = COALESCE($22, insurer),
        insured_value = COALESCE($23, insured_value),
        insurance_start_date = COALESCE($24, insurance_start_date),
        insurance_end_date = COALESCE($25, insurance_end_date),
        comprehensive_insurance = COALESCE($26, comprehensive_insurance),
        changed_on = CURRENT_TIMESTAMP
      WHERE asset_id = $18
      RETURNING *
    `;

    const values = [
      asset_type_id,
      serial_number,
      description,
      branch_id,
      purchase_vendor_id,
      service_vendor_id,
      prod_serv_id,
      maintsch_id,
      purchased_cost,
      purchased_on,
      purchased_by,
      expiry_date,
      current_status,
      warranty_period,
      parent_asset_id,
      group_id,
      org_id,
      asset_id,
      cost_center_code,
      location,
      insurance_policy_no,
      insurer,
      insured_value,
      insurance_start_date,
      insurance_end_date,
      comprehensive_insurance,
    ];

    const result = await client.query(query, values);

    if (result.rows.length === 0) {
      throw new Error("Asset not found");
    }

    // Update properties if provided
    if (properties && Object.keys(properties).length > 0) {
      // First, delete existing properties
      await client.query(
        'DELETE FROM "tblAssetPropValues" WHERE asset_id = $1',
        [asset_id],
      );

      // Then insert new properties
      // Need to convert property names to asset_type_prop_id
      for (const [propertyName, value] of Object.entries(properties)) {
        // Get prop_id from property name
        const propQuery = `
          SELECT p.prop_id 
          FROM "tblAssetTypeProps" atp
          JOIN "tblProps" p ON atp.prop_id = p.prop_id
          WHERE p.property = $1 AND atp.asset_type_id = $2
        `;
        const propResult = await client.query(propQuery, [
          propertyName,
          asset_type_id,
        ]);

        if (propResult.rows.length > 0) {
          const propId = propResult.rows[0].prop_id;
          // Generate a unique apv_id
          const timestamp = Date.now().toString().slice(-6);
          const random = Math.floor(Math.random() * 1000)
            .toString()
            .padStart(3, "0");
          const apvId = `APV${timestamp}${random}`;

          await client.query(
            'INSERT INTO "tblAssetPropValues" (apv_id, asset_id, org_id, asset_type_prop_id, value) VALUES ($1, $2, $3, $4, $5)',
            [apvId, asset_id, org_id, propId, value],
          );
        }
      }
    }

    await client.query("COMMIT");
    return result.rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

const checkAssetExists = async (org_id) => {
  const query = `
        SELECT asset_id FROM "tblAssets"
        WHERE org_id = $1
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [org_id]);
};

const checkAssetIdExists = async (asset_id) => {
  const query = `
        SELECT asset_id FROM "tblAssets"
        WHERE asset_id = $1
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [asset_id]);
};

const checkVendorExists = async (vendor_id) => {
  const query = `
        SELECT vendor_id FROM "tblVendors"
        WHERE vendor_id = $1
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [vendor_id]);
};

/**
 * Returns true if any active maintenance frequency for this asset type
 * is configured as vendor-maintained.
 */
const isAssetTypeVendorMaintained = async (asset_type_id, org_id) => {
  if (!asset_type_id || !org_id) return false;
  const dbPool = getDb();
  const freqQuery = `
    SELECT maintained_by
    FROM "tblATMaintFreq"
    WHERE asset_type_id = $1
      AND org_id = $2
      AND int_status = 1
  `;
  const freqResult = await dbPool.query(freqQuery, [asset_type_id, org_id]);
  return freqResult.rows.some((r) =>
    String(r.maintained_by || "")
      .toLowerCase()
      .replace(/\s|-/g, "")
      .includes("vendor"),
  );
};

const checkProdServExists = async (prod_serv_id) => {
  const query = `
        SELECT prod_serv_id FROM "tblProdServs"
        WHERE prod_serv_id = $1
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [prod_serv_id]);
};

const getAssetTypeAssignmentType = async (asset_id) => {
  const query = `
        SELECT at.assignment_type
        FROM "tblAssets" a
        INNER JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.asset_id = $1
    `;

  const dbPool = getDb();
  return await dbPool.query(query, [asset_id]);
};

const setTaxDueDateForOrg = async (asset_id, org_id, tax_due_date) => {
  const dbPool = getDb();
  const result = await dbPool.query(
    `UPDATE "tblAssets"
     SET tax_due_date = $1, changed_on = CURRENT_TIMESTAMP
     WHERE asset_id = $2 AND org_id = $3
     RETURNING asset_id, tax_due_date`,
    [tax_due_date, asset_id, org_id],
  );
  return result.rows[0] || null;
};

const setTaxDueDate = async (asset_id, tax_due_date) => {
  const dbPool = getDb();
  return dbPool.query(
    `UPDATE "tblAssets"
     SET tax_due_date = $1, changed_on = CURRENT_TIMESTAMP
     WHERE asset_id = $2`,
    [tax_due_date, asset_id],
  );
};

const setLandAreaSqft = async (asset_id, land_area_sqft) => {
  const dbPool = getDb();
  return dbPool.query(
    `UPDATE "tblAssets"
     SET land_area_sqft = $1, changed_on = CURRENT_TIMESTAMP
     WHERE asset_id = $2`,
    [land_area_sqft, asset_id],
  );
};

const insertAssetPropValue = async (propValueData) => {
  const { asset_id, org_id, asset_type_prop_id, value } = propValueData;

  // Generate a unique apv_id if sequence doesn't exist
  const timestamp = Date.now().toString().slice(-6);
  const random = Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0");
  const apvId = `APV${timestamp}${random}`;

  const query = `
        INSERT INTO "tblAssetPropValues" (
            apv_id, asset_id, org_id, asset_type_prop_id, value
        ) VALUES ($1, $2, $3, $4, $5)
        RETURNING *
    `;

  const values = [apvId, asset_id, org_id, asset_type_prop_id, value];
  const dbPool = getDb();
  return await dbPool.query(query, values);
};

const generateAssetId = async () => {
  // Use the proper ID generator for asset IDs
  return await generateCustomId("asset", 3);
};
const deleteAsset = async (asset_id) => {
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");

    // Clear dependents that block asset delete (dept auto-assign often has no employee).
    await client.query(
      'DELETE FROM "tblAssetAssignments" WHERE asset_id = $1',
      [asset_id],
    );
    await client.query('DELETE FROM "tblAssetPropValues" WHERE asset_id = $1', [
      asset_id,
    ]);

    // Then delete the asset
    const query = `
      DELETE FROM "tblAssets"
      WHERE asset_id = $1
      RETURNING *
    `;
    const result = await client.query(query, [asset_id]);

    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

const deleteMultipleAssets = async (asset_ids) => {
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");

    // Clear dependents that block asset delete (dept auto-assign often has no employee).
    await client.query(
      'DELETE FROM "tblAssetAssignments" WHERE asset_id = ANY($1::text[])',
      [asset_ids],
    );
    await client.query(
      'DELETE FROM "tblAssetPropValues" WHERE asset_id = ANY($1::text[])',
      [asset_ids],
    );

    // Then delete the assets
    const query = `
      DELETE FROM "tblAssets"
      WHERE asset_id = ANY($1::text[])
      RETURNING *
    `;
    const result = await client.query(query, [asset_ids]);

    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

const getPotentialParentAssets = async (asset_type_id) => {
  // First, get the parent asset type for this child asset type
  const parentTypeQuery = `
    SELECT parent_asset_type_id 
    FROM "tblAssetTypes" 
    WHERE asset_type_id = $1 AND is_child = true
  `;

  const dbPool = getDb();
  const parentTypeResult = await dbPool.query(parentTypeQuery, [asset_type_id]);

  if (
    parentTypeResult.rows.length === 0 ||
    !parentTypeResult.rows[0].parent_asset_type_id
  ) {
    // Not a child asset type or no parent defined
    return { rows: [] };
  }

  const parentAssetTypeId = parentTypeResult.rows[0].parent_asset_type_id;

  // Now get assets of the parent asset type
  const query = `
    SELECT 
      a.asset_id, 
      a.text as asset_name, 
      a.serial_number, 
      a.description, 
      a.current_status,
      at.text as asset_type_name
    FROM "tblAssets" a
    JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
    WHERE a.asset_type_id = $1
    AND a.current_status = 'Active'
    AND a.parent_asset_id IS NULL
    ORDER BY a.text
  `;

  return await dbPool.query(query, [parentAssetTypeId]);
};

// Get assets expiring within 30 days (filtered by user context)
// Supports super access users who can view all branches
const getAssetsExpiringWithin30Days = async (
  orgId,
  branchId = null,
  hasSuperAccess = false,
) => {
  let query = `
    SELECT 
      a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
      a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
      a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
      a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
      b.text as branch_name,
      at.text as asset_type_name,
      CASE 
        WHEN a.expiry_date IS NOT NULL THEN 
          a.expiry_date - CURRENT_DATE
        ELSE NULL
      END as days_until_expiry
    FROM "tblAssets" a
    LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
    LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
    WHERE a.expiry_date IS NOT NULL
    AND a.expiry_date >= CURRENT_DATE
    AND a.expiry_date <= CURRENT_DATE + INTERVAL '30 days'
    AND a.org_id = $1
  `;

  const params = [orgId];

  // Apply branch filter only if user doesn't have super access
  if (!hasSuperAccess && branchId) {
    query += ` AND a.branch_id = $2`;
    params.push(branchId);
  }

  query += ` ORDER BY a.expiry_date ASC`;

  const dbPool = getDb();
  return await dbPool.query(query, params);
};

// Get assets expiring within 30 days grouped by asset type (filtered by user context)
// Supports super access users who can view all branches
const getAssetsExpiringWithin30DaysByType = async (
  orgId,
  branchId = null,
  hasSuperAccess = false,
) => {
  let query = `
    SELECT 
      at.text as asset_type_name,
      at.asset_type_id,
      COUNT(a.asset_id) as asset_count,
      JSON_AGG(
        JSON_BUILD_OBJECT(
          'asset_id', a.asset_id,
          'text', a.text,
          'serial_number', a.serial_number,
          'description', a.description,
          'expiry_date', a.expiry_date,
          'current_status', a.current_status,
          'branch_name', b.text,
          'days_until_expiry', CASE 
            WHEN a.expiry_date IS NOT NULL THEN 
              a.expiry_date - CURRENT_DATE
            ELSE NULL
          END
        ) ORDER BY a.expiry_date ASC
      ) as assets
    FROM "tblAssetTypes" at
    LEFT JOIN "tblAssets" a ON at.asset_type_id = a.asset_type_id
      AND a.expiry_date IS NOT NULL
      AND a.expiry_date >= CURRENT_DATE
      AND a.expiry_date <= CURRENT_DATE + INTERVAL '30 days'
      AND a.current_status != 'SCRAPPED'
      AND a.org_id = $1
    LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
    WHERE at.asset_type_id IS NOT NULL
  `;

  const params = [orgId];

  // Apply branch filter only if user doesn't have super access
  if (!hasSuperAccess && branchId) {
    query += ` AND a.branch_id = $2`;
    params.push(branchId);
  }

  query += `
    GROUP BY at.asset_type_id, at.text
    HAVING COUNT(a.asset_id) > 0
    ORDER BY at.text ASC
  `;

  const dbPool = getDb();
  return await dbPool.query(query, params);
};

// Get assets by expiry date with different filter types (filtered by user context)
// Supports super access users who can view all branches
const getAssetsByExpiryDate = async (
  filterType,
  value = null,
  orgId,
  branchId = null,
  hasSuperAccess = false,
) => {
  let query = "";
  let params = [];

  switch (filterType) {
    case "expired":
      query = `
        SELECT 
          a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
          a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
          a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
          a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
          b.text as branch_name,
          at.text as asset_type_name,
          CASE 
            WHEN a.expiry_date IS NOT NULL THEN 
              CURRENT_DATE - a.expiry_date
            ELSE NULL
          END as days_expired
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.expiry_date IS NOT NULL
        AND a.expiry_date < CURRENT_DATE
        AND a.current_status != 'SCRAPPED'
        AND a.org_id = $1
      `;
      params = [orgId];
      // Apply branch filter only if user doesn't have super access
      if (!hasSuperAccess && branchId) {
        query += ` AND a.branch_id = $2`;
        params.push(branchId);
      }
      query += ` ORDER BY a.expiry_date DESC`;
      break;

    case "expiring_soon":
      const days = parseInt(value) || 30;
      query = `
        SELECT 
          a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
          a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
          a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
          a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
          b.text as branch_name,
          at.text as asset_type_name,
          CASE 
            WHEN a.expiry_date IS NOT NULL THEN 
              a.expiry_date - CURRENT_DATE
            ELSE NULL
          END as days_until_expiry
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.expiry_date IS NOT NULL
        AND a.expiry_date >= CURRENT_DATE
        AND a.expiry_date <= CURRENT_DATE + INTERVAL '${days} days'
        AND a.current_status != 'SCRAPPED'
        AND a.org_id = $1
      `;
      params = [orgId];
      // Apply branch filter only if user doesn't have super access
      if (!hasSuperAccess && branchId) {
        query += ` AND a.branch_id = $2`;
        params.push(branchId);
      }
      query += ` ORDER BY a.expiry_date ASC`;
      break;

    case "expiring_on":
      query = `
        SELECT 
          a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
          a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
          a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
          a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
          b.text as branch_name,
          at.text as asset_type_name
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.expiry_date = $1
        AND a.current_status != 'SCRAPPED'
        AND a.org_id = $2
      `;
      params = [value, orgId];
      // Apply branch filter only if user doesn't have super access
      if (!hasSuperAccess && branchId) {
        query += ` AND a.branch_id = $3`;
        params.push(branchId);
      }
      query += ` ORDER BY a.text`;
      break;

    case "expiring_between":
      const [startDate, endDate] = value.split(",");
      query = `
        SELECT 
          a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
          a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
          a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
          a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
          b.text as branch_name,
          at.text as asset_type_name,
          CASE 
            WHEN a.expiry_date IS NOT NULL THEN 
              a.expiry_date - CURRENT_DATE
            ELSE NULL
          END as days_until_expiry
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.expiry_date IS NOT NULL
        AND a.expiry_date >= $1
        AND a.expiry_date <= $2
        AND a.current_status != 'SCRAPPED'
        AND a.org_id = $3
      `;
      params = [startDate, endDate, orgId];
      // Apply branch filter only if user doesn't have super access
      if (!hasSuperAccess && branchId) {
        query += ` AND a.branch_id = $4`;
        params.push(branchId);
      }
      query += ` ORDER BY a.expiry_date ASC`;
      break;

    case "no_expiry":
      query = `
        SELECT 
          a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
          a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
          a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
          a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
          b.text as branch_name,
          at.text as asset_type_name
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.expiry_date IS NULL
        AND a.current_status != 'SCRAPPED'
        AND a.org_id = $1
      `;
      params = [orgId];
      // Apply branch filter only if user doesn't have super access
      if (!hasSuperAccess && branchId) {
        query += ` AND a.branch_id = $2`;
        params.push(branchId);
      }
      query += ` ORDER BY a.text`;
      break;

    case "all":
      query = `
        SELECT 
          a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
          a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, a.purchased_cost,
          a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, a.warranty_period,
          a.parent_asset_id, a.group_id, a.org_id, a.created_by, a.created_on, a.changed_by, a.changed_on,
          b.text as branch_name,
          at.text as asset_type_name
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        WHERE a.expiry_date IS NOT NULL
        AND a.current_status != 'SCRAPPED'
        AND a.org_id = $1
      `;
      params = [orgId];
      // Apply branch filter only if user doesn't have super access
      if (!hasSuperAccess && branchId) {
        query += ` AND a.branch_id = $2`;
        params.push(branchId);
      }
      query += ` ORDER BY a.expiry_date ASC`;
      break;

    default:
      throw new Error("Invalid filter type");
  }

  const dbPool = getDb();
  return await dbPool.query(query, params);
};

// WEB MODEL
const createAsset = async (assetData) => {
  const {
    asset_type_id,
    ext_id,
    asset_id, // This might be empty, we'll generate it inside transaction
    text,
    serial_number,
    description,
    branch_id,
    purchase_vendor_id,
    service_vendor_id,
    prod_serv_id,
    maintsch_id,
    purchased_cost,
    purchased_on,
    purchased_by,
    expiry_date,
    current_status,
    warranty_period,
    parent_asset_id,
    group_id,
    org_id,
    created_by,
    // Depreciation fields
    salvage_value,
    useful_life_years,
    depreciation_rate,
    current_book_value,
    accumulated_depreciation,
    last_depreciation_calc_date,
    depreciation_start_date,
  } = assetData;

  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");

    // Generate asset ID inside the transaction
    let finalAssetId = asset_id;
    if (!asset_id) {
      console.log("🔢 Generating asset ID inside transaction...");
      finalAssetId = await generateCustomId("asset", 3);
      console.log("🔢 Generated asset ID:", finalAssetId);
    }

    // Use the serial number as provided and increment the sequence in database
let finalSerialNumber = serial_number;

    console.log(`🔢 Using provided serial number: ${finalSerialNumber}`);

    // Validate that serial number is provided
    if (!finalSerialNumber || finalSerialNumber === "") {
      throw new Error(
        "Serial number is required. Please generate a serial number first.",
      );
    }
    // Extract the last 5 digits from the serial number to update last_gen_seq_no
    if (finalSerialNumber && finalSerialNumber.length >= 5) {
      const last5Digits = finalSerialNumber.slice(-5);
      const sequenceNumber = parseInt(last5Digits);

      if (!isNaN(sequenceNumber)) {
        // Update the last_gen_seq_no in tblAssetTypes to this sequence number
        await client.query(
          'UPDATE "tblAssetTypes" SET last_gen_seq_no = $1 WHERE asset_type_id = $2',
          [sequenceNumber, asset_type_id],
        );
        console.log(
          `🔢 Updated last_gen_seq_no to ${sequenceNumber} for asset type ${asset_type_id}`,
        );
      }
    }

    // Insert asset
    const query = `
      INSERT INTO "tblAssets" (
        asset_id,
        asset_type_id,
        text,
        serial_number,
        description,
        branch_id,
        purchase_vendor_id,
        service_vendor_id,
        prod_serv_id,
        maintsch_id,
        purchased_cost,
        purchased_on,
        purchased_by,
        expiry_date,
        current_status,
        warranty_period,
        parent_asset_id,
        group_id,
        org_id,
        created_by,
        changed_by,
        salvage_value,
        useful_life_years,
        depreciation_rate,
        current_book_value,
        accumulated_depreciation,
        last_depreciation_calc_date,
        depreciation_start_date,
        cost_center_code,
        location,
        insurance_policy_no,
        insurer,
        insured_value,
        insurance_start_date,
        insurance_end_date,
        comprehensive_insurance,
        created_on,
        changed_on
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      )
      RETURNING *
    `;

    const values = [
      finalAssetId,
      asset_type_id,
      text,
      finalSerialNumber,
      description,
      branch_id,
      purchase_vendor_id,
      service_vendor_id,
      prod_serv_id,
      maintsch_id,
      purchased_cost,
      purchased_on,
      purchased_by,
      expiry_date,
      current_status,
      warranty_period,
      parent_asset_id,
      group_id,
      org_id,
      created_by,
      created_by, // changed_by
      salvage_value,
      useful_life_years,
      depreciation_rate,
      current_book_value,
      accumulated_depreciation,
      last_depreciation_calc_date,
      depreciation_start_date,
      assetData.cost_center_code || null,
      assetData.location || null,
      assetData.insurance_policy_no || null,
      assetData.insurer || null,
      assetData.insured_value || null,
      assetData.insurance_start_date || null,
      assetData.insurance_end_date || null,
      assetData.comprehensive_insurance || null,
    ];

    const result = await client.query(query, values);

    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

// Active assignment in selected department:
// - department assignment stores dept_id on tblAssetAssignments
// - employee assignment also stores dept_id; fallback to employee.dept_id
const ACM_DEPT_ASSIGNMENT_EXISTS = (assetAlias, paramIndex) => `
  AND EXISTS (
    SELECT 1
    FROM "tblAssetAssignments" aa_acm
    LEFT JOIN "tblEmployees" e_acm ON e_acm.emp_int_id = aa_acm.employee_int_id
    WHERE aa_acm.asset_id = ${assetAlias}.asset_id
      AND aa_acm.action = 'A'
      AND aa_acm.latest_assignment_flag = true
      AND (
        aa_acm.dept_id = $${paramIndex}
        OR e_acm.dept_id = $${paramIndex}
      )
  )
`;

const ACM_DEPT_ASSIGNMENT_EXISTS_ANY = (assetAlias, paramIndex) => `
  AND EXISTS (
    SELECT 1
    FROM "tblAssetAssignments" aa_acm
    LEFT JOIN "tblEmployees" e_acm ON e_acm.emp_int_id = aa_acm.employee_int_id
    WHERE aa_acm.asset_id = ${assetAlias}.asset_id
      AND aa_acm.action = 'A'
      AND aa_acm.latest_assignment_flag = true
      AND (
        aa_acm.dept_id = ANY($${paramIndex}::text[])
        OR e_acm.dept_id = ANY($${paramIndex}::text[])
      )
  )
`;

function normalizeScopeIds(singleId, ids) {
  if (Array.isArray(ids) && ids.length) {
    return ids.map((id) => String(id).trim()).filter(Boolean);
  }
  if (singleId) return [String(singleId).trim()];
  return [];
}

/** Apply ACM branch + dept assignment filters to an assets query fragment. */
function applyAssetAcmScopeFilters(query, params, paramIndex, {
  hasSuperAccess = false,
  branchId = null,
  deptId = null,
  branchIds = null,
  deptIds = null,
  assetAlias = 'a',
} = {}) {
  const bIds = normalizeScopeIds(branchId, branchIds);
  const dIds = normalizeScopeIds(deptId, deptIds);
  let q = query;
  let i = paramIndex;
  const p = params;

  if (!hasSuperAccess) {
    if (bIds.length === 1) {
      q += ` AND ${assetAlias}.branch_id = $${i}`;
      p.push(bIds[0]);
      i += 1;
    } else if (bIds.length > 1) {
      q += ` AND ${assetAlias}.branch_id = ANY($${i}::text[])`;
      p.push(bIds);
      i += 1;
    } else if (Array.isArray(branchIds)) {
      // Explicit empty ACM branch grant → no rows
      q += ' AND 1=0';
    }
  }

  if (dIds.length === 1) {
    q += ACM_DEPT_ASSIGNMENT_EXISTS(assetAlias, i);
    p.push(dIds[0]);
    i += 1;
  } else if (dIds.length > 1) {
    q += ACM_DEPT_ASSIGNMENT_EXISTS_ANY(assetAlias, i);
    p.push(dIds);
    i += 1;
  }

  return { query: q, params: p, paramIndex: i };
}

// Get total count of assets - supports super access users who can view all branches
const getAssetsCount = async (
  orgId,
  branchId = null,
  hasSuperAccess = false,
  deptId = null,
  scope = {},
) => {
  let query = `
    SELECT COUNT(*) as count
    FROM "tblAssets" a
    WHERE a.org_id = $1
  `;

  const params = [orgId];
  let paramIndex = 2;

  ({ query, paramIndex } = applyAssetAcmScopeFilters(query, params, paramIndex, {
    hasSuperAccess,
    branchId,
    deptId,
    branchIds: scope.branchIds,
    deptIds: scope.deptIds,
  }));

  const dbPool = getDb();
  const result = await dbPool.query(query, params);
  return result.rows[0].count;
};

// Get assets filtered by user's organization and branch
// Get assets by user context - automatically respects super access from req.user.hasSuperAccess
// If hasSuperAccess is true, branch filter is not applied (user sees all branches)
const getAssetsByUserContext = async (
  orgId,
  branchId = null,
  dbConnection = null,
  hasSuperAccess = false,
  deptId = null,
  scope = {},
) => {
  const dbPool = getDb(dbConnection);

  let query = `
    SELECT 
      a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
      a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, 
      a.purchased_cost, a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, 
      a.warranty_period, a.parent_asset_id, a.group_id, a.org_id, 
      a.created_by, a.created_on, a.changed_by, a.changed_on,
      b.text as branch_name,
      at.text as asset_type_name,
      ag.text as group_name
    FROM "tblAssets" a
    LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
    LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
    LEFT JOIN "tblAssetGroup_H" ag ON a.group_id = ag.assetgroup_h_id
    WHERE a.org_id = $1
  `;

  const params = [orgId];
  let paramIndex = 2;

  ({ query, paramIndex } = applyAssetAcmScopeFilters(query, params, paramIndex, {
    hasSuperAccess,
    branchId,
    deptId,
    branchIds: scope.branchIds,
    deptIds: scope.deptIds,
  }));

  query += ` ORDER BY a.created_on DESC`;

  return await dbPool.query(query, params);
};

const ASSETS_LIST_SELECT = `
    SELECT 
      a.asset_id, a.asset_type_id, a.text, a.serial_number, a.description,
      a.branch_id, a.purchase_vendor_id, a.service_vendor_id, a.prod_serv_id, a.maintsch_id, 
      a.purchased_cost, a.purchased_on, a.purchased_by, a.expiry_date, a.current_status, 
      a.warranty_period, a.parent_asset_id, a.group_id, a.org_id, 
      a.created_by, a.created_on, a.changed_by, a.changed_on,
      b.text as branch_name,
      at.text as asset_type_name,
      ag.text as group_name
    FROM "tblAssets" a
    LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
    LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
    LEFT JOIN "tblAssetGroup_H" ag ON a.group_id = ag.assetgroup_h_id
`;

function buildAssetsListFilterClause(
  userOrgId,
  userBranchId,
  additionalFilters = {},
  hasSuperAccess = false,
  deptId = null,
  scope = {},
) {
  let clause = ` WHERE a.org_id = $1`;
  const params = [userOrgId];
  let paramIndex = 2;

  ({ query: clause, paramIndex } = applyAssetAcmScopeFilters(clause, params, paramIndex, {
    hasSuperAccess,
    branchId: userBranchId,
    deptId,
    branchIds: scope.branchIds,
    deptIds: scope.deptIds,
  }));

  if (additionalFilters.asset_type_id) {
    const typeIds = String(additionalFilters.asset_type_id)
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    if (typeIds.length === 1) {
      clause += ` AND a.asset_type_id = $${paramIndex}`;
      params.push(typeIds[0]);
      paramIndex++;
    } else if (typeIds.length > 1) {
      clause += ` AND a.asset_type_id = ANY($${paramIndex}::text[])`;
      params.push(typeIds);
      paramIndex++;
    }
  }

  if (additionalFilters.status) {
    const statuses = String(additionalFilters.status)
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    if (statuses.length === 1) {
      clause += ` AND a.current_status = $${paramIndex}`;
      params.push(statuses[0]);
      paramIndex++;
    } else if (statuses.length > 1) {
      clause += ` AND a.current_status = ANY($${paramIndex}::text[])`;
      params.push(statuses);
      paramIndex++;
    }
  }

  if (additionalFilters.vendor_id) {
    clause += ` AND (a.purchase_vendor_id = $${paramIndex} OR a.service_vendor_id = $${paramIndex})`;
    params.push(additionalFilters.vendor_id);
    paramIndex++;
  }

  if (additionalFilters.search) {
    clause += ` AND (a.text ILIKE $${paramIndex} OR a.serial_number ILIKE $${paramIndex} OR a.description ILIKE $${paramIndex})`;
    params.push(`%${additionalFilters.search}%`);
    paramIndex++;
  }

  if (additionalFilters.exclude_in_maintenance) {
    clause += ` AND NOT EXISTS (
      SELECT 1 FROM "tblAssetMaintSch" ams
      WHERE ams.asset_id = a.asset_id 
        AND ams.org_id = a.org_id
        AND ams.status NOT IN ('CO', 'CA')
    ) AND NOT EXISTS (
      SELECT 1 FROM "tblWFAssetMaintSch_H" wfh
      WHERE wfh.asset_id = a.asset_id 
        AND wfh.org_id = a.org_id
        AND wfh.status NOT IN ('CO', 'CA')
    )`;
  }

  return { clause, params, paramIndex };
}

// Get assets with user context filtering and additional filters - automatically respects super access
// If hasSuperAccess is true, branch filter is not applied (user sees all branches)
const getAssetsByUserContextWithFilters = async (
  userOrgId,
  userBranchId,
  additionalFilters = {},
  dbConnection = null,
  hasSuperAccess = false,
  pagination = null,
  deptId = null,
  scope = {},
) => {
  const dbPool = getDb(dbConnection);
  const { clause, params, paramIndex } = buildAssetsListFilterClause(
    userOrgId,
    userBranchId,
    additionalFilters,
    hasSuperAccess,
    deptId,
    scope,
  );

  let query = `${ASSETS_LIST_SELECT}${clause} ORDER BY a.created_on DESC`;
  const queryParams = [...params];

  if (pagination?.limit != null) {
    query += ` LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
    queryParams.push(pagination.limit, pagination.offset || 0);
  }

  return await dbPool.query(query, queryParams);
};

const countAssetsByUserContextWithFilters = async (
  userOrgId,
  userBranchId,
  additionalFilters = {},
  dbConnection = null,
  hasSuperAccess = false,
  deptId = null,
  scope = {},
) => {
  const dbPool = getDb(dbConnection);
  const { clause, params } = buildAssetsListFilterClause(
    userOrgId,
    userBranchId,
    additionalFilters,
    hasSuperAccess,
    deptId,
    scope,
  );

  const query = `SELECT COUNT(*)::int AS total_count FROM "tblAssets" a${clause}`;
  const result = await dbPool.query(query, params);
  return result.rows[0]?.total_count || 0;
};

module.exports = {
  getAllAssets,
  getAssetById,
  getAssetProperties,
  getAssetsByAssetType,
  getPrinterAssets,
  getAssetsByBranch,
  getAssetsByVendor,
  getAssetsByStatus,
  getAssetsBySerialNumber,
  getAssetsByOrg,
  getInactiveAssetsByAssetType,
  searchAssets,
  getAssetWithDetails,
  insertAsset,
  createAsset,
  updateAsset,
  checkAssetExists,
  checkAssetIdExists,
  checkVendorExists,
  isAssetTypeVendorMaintained,
  checkProdServExists,
  getAssetTypeAssignmentType,
  insertAssetPropValue,
  setLandAreaSqft,
  setTaxDueDate,
  setTaxDueDateForOrg,
  generateAssetId,
  deleteAsset,
  deleteMultipleAssets,
  getPotentialParentAssets,
  getAssetsExpiringWithin30Days,
  getAssetsExpiringWithin30DaysByType,
  getAssetsByExpiryDate,
  getAssetsByUserContext,
  getAssetsByUserContextWithFilters,
  countAssetsByUserContextWithFilters,

  getAssetsCount,
};

// Check existing asset IDs for bulk upload validation
const checkExistingAssetIds = async (assetIds) => {
  const query = `
    SELECT asset_id 
    FROM "tblAssets" 
    WHERE asset_id = ANY($1)
  `;

  const dbPool = getDb();
  return await dbPool.query(query, [assetIds]);
};

// Get reference data for bulk upload validation
const getBulkUploadReferenceData = async () => {
  try {
    // Fetch all reference data in parallel
    const dbPool = getDb();
    const [organizations, assetTypes, branches, vendors, prodServs, users] =
      await Promise.all([
        dbPool.query(
          'SELECT org_id, text as org_name FROM "tblOrgs" WHERE int_status = 1',
        ),
        dbPool.query(
          'SELECT asset_type_id, text as asset_type_name FROM "tblAssetTypes" WHERE int_status = 1',
        ),
        dbPool.query(
          'SELECT branch_id, text as branch_name FROM "tblBranches" WHERE int_status = 1',
        ),
        dbPool.query(
          'SELECT vendor_id, text as vendor_name FROM "tblVendors" WHERE int_status = 1',
        ),
        dbPool.query(
          'SELECT prod_serv_id, text as prod_serv_name FROM "tblProdServs" WHERE int_status = 1',
        ),
        dbPool.query(
          'SELECT user_id, full_name FROM "tblUsers" WHERE int_status = 1',
        ),
      ]);

    return {
      organizations: organizations.rows,
      assetTypes: assetTypes.rows,
      branches: branches.rows,
      vendors: vendors.rows,
      prodServs: prodServs.rows,
      users: users.rows,
    };
  } catch (error) {
    console.error("Error fetching reference data:", error);
    throw error;
  }
};

// Helper function to validate property values against allowed values
const validatePropertyValue = async (
  client,
  assetTypePropId,
  value,
  orgId,
  createdBy = "system",
) => {
  if (!value || value.trim() === "") {
    return { isValid: true, error: null };
  }

  const trimmedValue = value.trim();

  // First, get the actual prop_id from asset_type_prop_id
  const propIdQuery = `
    SELECT prop_id FROM "tblAssetTypeProps" 
    WHERE asset_type_prop_id = $1 AND org_id = $2
  `;

  const propIdResult = await client.query(propIdQuery, [
    assetTypePropId,
    orgId,
  ]);

  if (propIdResult.rows.length === 0) {
    return {
      isValid: false,
      error: `Asset type property ID '${assetTypePropId}' not found for organization '${orgId}'`,
    };
  }

  const actualPropId = propIdResult.rows[0].prop_id;

  // Get all existing property values for this property
  const query = `
    SELECT aplv_id, value FROM "tblAssetPropListValues" 
    WHERE prop_id = $1 AND org_id = $2 AND int_status = 1
    ORDER BY value
  `;

  const result = await client.query(query, [actualPropId, orgId]);
  const existingValues = result.rows;

  // 1. Check for exact case-sensitive match first
  const exactMatch = existingValues.find((row) => row.value === trimmedValue);
  if (exactMatch) {
    return { isValid: true, error: null };
  }

  // 2. Check for case-insensitive match
  const caseInsensitiveMatch = existingValues.find(
    (row) => row.value.toLowerCase() === trimmedValue.toLowerCase(),
  );

  if (caseInsensitiveMatch) {
    // Use the correct case value
    return {
      isValid: true,
      error: null,
      correctedValue: caseInsensitiveMatch.value,
    };
  }

  // 3. No match found - create new property value (this is commit mode)
  const savepoint = `sp_aplv_${String(assetTypePropId).replace(/[^a-zA-Z0-9]/g, "")}`;
  try {
    const { generateCustomIdForClient } = require("../utils/idGenerator");

    // Isolate auto-create so a failed INSERT does not abort the outer bulk transaction
    await client.query(`SAVEPOINT ${savepoint}`);

    // Generate unique APLV ID on the same transaction client
    const aplvId = await generateCustomIdForClient(client, "aplv", 3);

    const insertQuery = `
      INSERT INTO "tblAssetPropListValues" (
        aplv_id,
        prop_id,
        value,
        int_status,
        org_id
      ) VALUES ($1, $2, $3, $4, $5)
      RETURNING aplv_id
    `;

    await client.query(insertQuery, [
      aplvId,
      actualPropId,
      trimmedValue,
      1,
      orgId,
    ]);

    await client.query(`RELEASE SAVEPOINT ${savepoint}`);

    console.log(
      `✅ Auto-created new property value: '${trimmedValue}' for property '${actualPropId}' with ID ${aplvId}`,
    );

    return { isValid: true, error: null };
  } catch (error) {
    try {
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    } catch (_) {
      /* ignore if savepoint missing */
    }
    console.error("Error creating new property value:", error);
    return {
      isValid: false,
      error: `Failed to create new property value '${trimmedValue}' for property '${assetTypePropId}': ${error.message}`,
    };
  }
};

// Helper function to validate property values without requiring a client (for trial upload)
const validatePropertyValueStandalone = async (
  assetTypePropId,
  value,
  orgId,
  createdBy = "system",
  isTrial = true,
) => {
  if (!value || value.trim() === "") {
    return { isValid: true, error: null };
  }

  const trimmedValue = value.trim();

  // First, get the actual prop_id from asset_type_prop_id
  const propIdQuery = `
    SELECT prop_id FROM "tblAssetTypeProps" 
    WHERE asset_type_prop_id = $1 AND org_id = $2
  `;

  const dbPool = getDb();
  const propIdResult = await dbPool.query(propIdQuery, [
    assetTypePropId,
    orgId,
  ]);

  if (propIdResult.rows.length === 0) {
    return {
      isValid: false,
      error: `Asset type property ID '${assetTypePropId}' not found for organization '${orgId}'`,
    };
  }

  const actualPropId = propIdResult.rows[0].prop_id;

  // Get all existing property values for this property
  const query = `
    SELECT aplv_id, value FROM "tblAssetPropListValues" 
    WHERE prop_id = $1 AND org_id = $2 AND int_status = 1
    ORDER BY value
  `;

  const result = await dbPool.query(query, [actualPropId, orgId]);
  const existingValues = result.rows;

  // 1. Check for exact case-sensitive match first
  const exactMatch = existingValues.find((row) => row.value === trimmedValue);
  if (exactMatch) {
    return { isValid: true, error: null };
  }

  // 2. Check for case-insensitive match
  const caseInsensitiveMatch = existingValues.find(
    (row) => row.value.toLowerCase() === trimmedValue.toLowerCase(),
  );

  if (caseInsensitiveMatch) {
    // Show warning but accept it - user typed wrong case
    return {
      isValid: true,
      warning: `Case mismatch: '${trimmedValue}' should be '${caseInsensitiveMatch.value}' for property '${assetTypePropId}'`,
      correctedValue: caseInsensitiveMatch.value,
    };
  }

  // 3. No match found
  if (isTrial) {
    // In trial mode, just indicate that a new value would be created
    return {
      isValid: true,
      info: `Will create new property value: '${trimmedValue}' for property '${assetTypePropId}'`,
      newValue: trimmedValue,
    };
  } else {
    // In commit mode, actually create the new property value
    try {
      const { generateCustomId } = require("../utils/idGenerator");

      // Generate unique APLV ID
      const aplvId = await generateCustomId("aplv", 3);

      const insertQuery = `
        INSERT INTO "tblAssetPropListValues" (
          aplv_id,
          prop_id,
          value,
          int_status,
          org_id
        ) VALUES ($1, $2, $3, $4, $5)
        RETURNING aplv_id
      `;

      await dbPool.query(insertQuery, [
        aplvId,
        actualPropId,
        trimmedValue,
        1,
        orgId,
      ]);

      console.log(
        `✅ Auto-created new property value: '${trimmedValue}' for property '${actualPropId}' with ID ${aplvId}`,
      );

      return {
        isValid: true,
        info: `Auto-created new property value: '${trimmedValue}' for property '${assetTypePropId}'`,
        newValue: trimmedValue,
      };
    } catch (error) {
      console.error("Error creating new property value:", error);
      return {
        isValid: false,
        error: `Failed to create new property value '${trimmedValue}' for property '${assetTypePropId}': ${error.message}`,
      };
    }
  }
};

// Helper function to validate and format dates
const validateAndFormatDate = (dateString) => {
  if (
    !dateString ||
    dateString.trim() === "" ||
    dateString.toLowerCase() === "null"
  ) {
    return null;
  }

  // Check if it's already in YYYY-MM-DD format
  const yyyyMMddRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (yyyyMMddRegex.test(dateString)) {
    // Validate the date
    const date = new Date(dateString);
    if (isNaN(date.getTime())) {
      throw new Error(
        `Invalid date format: ${dateString}. Expected YYYY-MM-DD`,
      );
    }
    return dateString;
  }

  // Check if it's in DD-MM-YYYY format
  const ddMMyyyyRegex = /^\d{2}-\d{2}-\d{4}$/;
  if (ddMMyyyyRegex.test(dateString)) {
    const parts = dateString.split("-");
    const day = parts[0];
    const month = parts[1];
    const year = parts[2];

    // Create date in YYYY-MM-DD format
    const formattedDate = `${year}-${month}-${day}`;
    const date = new Date(formattedDate);

    if (isNaN(date.getTime())) {
      throw new Error(
        `Invalid date format: ${dateString}. Expected DD-MM-YYYY or YYYY-MM-DD`,
      );
    }

    return formattedDate;
  }

  // Try to parse other common formats and convert to YYYY-MM-DD
  const date = new Date(dateString);
  if (isNaN(date.getTime())) {
    throw new Error(
      `Invalid date format: ${dateString}. Expected DD-MM-YYYY or YYYY-MM-DD`,
    );
  }

  // Convert to YYYY-MM-DD format
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

// Bulk upsert assets (insert or update)
const bulkUpsertAssets = async (
  csvData,
  created_by,
  user_org_id = null,
  user_branch_id = null,
) => {
  const dbPool = getDb();
  const client = await dbPool.connect();

  try {
    await client.query("BEGIN");

    let inserted = 0;
    let updated = 0;
    let errors = 0;
    const errorDetails = [];

    // Fetch asset types to get text values
    const assetTypesResult = await client.query(
      'SELECT asset_type_id, text FROM "tblAssetTypes" WHERE int_status = 1',
    );
    const assetTypesMap = {};
    assetTypesResult.rows.forEach((at) => {
      assetTypesMap[at.asset_type_id] = at.text;
    });

    for (let rowIndex = 0; rowIndex < csvData.length; rowIndex++) {
      const row = csvData[rowIndex];
      const rowSavepoint = `sp_asset_row_${rowIndex}`;
      // Declare variables outside try-catch for error handling
      let finalAssetId = row.asset_id;
      let finalSerialNumber = row.serial_number;
      let finalOrgId = null;
      let finalBranchId = null;
      let finalPurchasedBy = null;
      let rowWasUpdate = false;

      // Get asset type text for the 'text' field
      const assetTypeText = assetTypesMap[row.asset_type_id] || "";

      try {
        await client.query(`SAVEPOINT ${rowSavepoint}`);

        const orgBranch = await validateCsvOrgBranch({
          orgId: row.org_id,
          branchId: normalizeBranchId(row.branch_id) || row.branch_id,
          orgRequired: false,
          branchRequired: false,
        });
        finalOrgId = orgBranch.orgId;
        finalBranchId = orgBranch.branchId;

        finalPurchasedBy = row.purchased_by ? String(row.purchased_by).trim() : '';
        if (finalPurchasedBy) {
          const buyer = await client.query(
            'SELECT user_id FROM "tblUsers" WHERE user_id = $1',
            [finalPurchasedBy],
          );
          if (!buyer.rows.length) {
            throw new Error(`purchased_by '${finalPurchasedBy}' does not exist`);
          }
        } else {
          finalPurchasedBy = null;
        }

        // Generate asset_id if not provided (same as Add Assets screen)
        if (!finalAssetId) {
          finalAssetId = await generateCustomId("asset", 3);
          console.log(`🔢 Generated asset ID for bulk upload: ${finalAssetId}`);
        }

        // Generate serial_number if not provided (transaction-safe, row-by-row)
        if (!finalSerialNumber) {
          // Atomically increment sequence within this transaction and get the new value
          const seqResult = await client.query(
            'UPDATE "tblAssetTypes" SET last_gen_seq_no = COALESCE(last_gen_seq_no, 0) + 1 WHERE asset_type_id = $1 RETURNING last_gen_seq_no',
            [row.asset_type_id],
          );
          const nextSequence = parseInt(seqResult.rows[0].last_gen_seq_no);
          const now = new Date();
          const year = now.getFullYear().toString().slice(-2);
          const reversedYear = year.split("").reverse().join("");
          const month = String(now.getMonth() + 1).padStart(2, "0");
          const formattedAssetTypeId = convertAssetTypeToSerialFormat(
            row.asset_type_id,
          );
          finalSerialNumber = `${formattedAssetTypeId}${reversedYear}${month}${String(nextSequence).padStart(5, "0")}`;
          console.log(
            `🔢 Generated serial number for bulk upload (tx-safe): ${finalSerialNumber}`,
          );
        }

        // Validate and format date fields
        const purchasedOn = validateAndFormatDate(row.purchased_on);
        const expiryDate = validateAndFormatDate(row.expiry_date);
        const lastDepreciationCalcDate = validateAndFormatDate(
          row.last_depreciation_calc_date,
        );
        const commissionedDate = validateAndFormatDate(row.commissioned_date);
        // Set depreciation start date to purchase date (like Add Assets screen)
        const depreciationStartDate = purchasedOn;

        // Calculate current book value (same as purchase cost initially, like Add Assets screen)
        const currentBookValue = parseFloat(row.purchased_cost) || 0;
        const accumulatedDepreciation = 0; // Always start with 0
        const depreciationRate = 0; // Will be calculated by depreciation service

        // Check if asset exists
        const existingAsset = await client.query(
          'SELECT asset_id FROM "tblAssets" WHERE asset_id = $1',
          [finalAssetId],
        );

        if (existingAsset.rows.length > 0) {
          // Update existing asset
          await client.query(
            `
            UPDATE "tblAssets" SET
              asset_type_id = $2,
              text = $3,
              serial_number = $4,
              description = $5,
              branch_id = $6,
              purchase_vendor_id = $7,
              prod_serv_id = $8,
              maintsch_id = $9,
              purchased_cost = $10,
              purchased_on = $11,
              purchased_by = $12,
              current_status = $13,
              warranty_period = $14,
              parent_asset_id = $15,
              group_id = $16,
              org_id = $17,
              service_vendor_id = $18,
              expiry_date = $19,
              current_book_value = $20,
              salvage_value = $21,
              accumulated_depreciation = $22,
              useful_life_years = $23,
              last_depreciation_calc_date = $24,
              invoice_no = $25,
              commissioned_date = $26,
              depreciation_start_date = $27,
              project_code = $28,
              grant_code = $29,
              insurance_policy_no = $30,
              gl_account_code = $31,
              cost_center_code = $32,
              depreciation_rate = $33,
              changed_by = $34,
              changed_on = CURRENT_TIMESTAMP
            WHERE asset_id = $1
          `,
            [
              finalAssetId,
              row.asset_type_id,
              assetTypeText,
              finalSerialNumber,
              row.description,
              finalBranchId,
              row.purchase_vendor_id,
              row.service_vendor_id, // Set prod_serv_id same as service_vendor_id (like Add Assets screen)
              row.maintsch_id,
              row.purchased_cost ? parseFloat(row.purchased_cost) : null,
              purchasedOn,
              finalPurchasedBy,
              row.current_status || "Active",
              row.warranty_period,
              row.parent_asset_id,
              row.group_id,
              finalOrgId,
              row.service_vendor_id,
              expiryDate,
              currentBookValue, // Use calculated current book value
              row.salvage_value ? parseFloat(row.salvage_value) : 0,
              accumulatedDepreciation, // Always 0 initially
              row.useful_life_years ? parseInt(row.useful_life_years) : 0,
              lastDepreciationCalcDate,
              row.invoice_no,
              commissionedDate,
              depreciationStartDate,
              row.project_code,
              row.grant_code,
              row.insurance_policy_no,
              row.gl_account_code,
              row.cost_center_code,
              depreciationRate, // Always 0 initially
              created_by,
            ],
          );
          rowWasUpdate = true;
        } else {
          // Insert new asset
          await client.query(
            `
            INSERT INTO "tblAssets" (
              asset_id, asset_type_id, text, serial_number, description,
              branch_id, purchase_vendor_id, prod_serv_id, maintsch_id, purchased_cost,
              purchased_on, purchased_by, current_status, warranty_period,
              parent_asset_id, group_id, org_id, service_vendor_id, expiry_date,
              current_book_value, salvage_value, accumulated_depreciation, useful_life_years,
              last_depreciation_calc_date, invoice_no, commissioned_date, depreciation_start_date,
              project_code, grant_code, insurance_policy_no, gl_account_code, cost_center_code,
              depreciation_rate, created_by, created_on, changed_by, changed_on
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
              $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, CURRENT_TIMESTAMP, $34, CURRENT_TIMESTAMP
            )
          `,
            [
              finalAssetId,
              row.asset_type_id,
              assetTypeText,
              finalSerialNumber,
              row.description,
              finalBranchId,
              row.purchase_vendor_id,
              row.service_vendor_id, // Set prod_serv_id same as service_vendor_id (like Add Assets screen)
              row.maintsch_id,
              row.purchased_cost ? parseFloat(row.purchased_cost) : null,
              purchasedOn,
              finalPurchasedBy,
              row.current_status || "Active",
              row.warranty_period,
              row.parent_asset_id,
              row.group_id,
              finalOrgId,
              row.service_vendor_id,
              expiryDate,
              currentBookValue, // Use calculated current book value
              row.salvage_value ? parseFloat(row.salvage_value) : 0,
              accumulatedDepreciation, // Always 0 initially
              row.useful_life_years ? parseInt(row.useful_life_years) : 0,
              lastDepreciationCalcDate,
              row.invoice_no,
              commissionedDate,
              depreciationStartDate,
              row.project_code,
              row.grant_code,
              row.insurance_policy_no,
              row.gl_account_code,
              row.cost_center_code,
              depreciationRate, // Always 0 initially
              created_by,
            ],
          );
          rowWasUpdate = false;
        }

        // Handle property values (like Add Assets screen)
        if (row.properties && Object.keys(row.properties).length > 0) {
          console.log(
            "Saving property values for asset:",
            finalAssetId,
            row.properties,
          );

          // Validate all property values first
          const propertyValidationErrors = [];
          for (const [propId, value] of Object.entries(row.properties)) {
            if (!propId || !/^ATP/i.test(String(propId).trim())) {
              continue;
            }
            if (value && value.trim() !== "") {
              const validation = await validatePropertyValue(
                client,
                propId,
                value,
                finalOrgId || user_org_id,
                created_by,
              );
              if (!validation.isValid) {
                propertyValidationErrors.push(validation.error);
              }
            }
          }

          // If there are validation errors, throw an error
          if (propertyValidationErrors.length > 0) {
            throw new Error(
              `Property validation failed: ${propertyValidationErrors.join("; ")}`,
            );
          }

          // First, delete existing property values for this asset
          await client.query(
            'DELETE FROM "tblAssetPropValues" WHERE asset_id = $1',
            [finalAssetId],
          );

          // Then insert new property values
          for (const [assetTypePropId, value] of Object.entries(
            row.properties,
          )) {
            if (value && value.trim() !== "") {
              // Get the prop_id from asset_type_prop_id
              const propIdQuery = `
                SELECT prop_id FROM "tblAssetTypeProps" 
                WHERE asset_type_prop_id = $1 AND org_id = $2
              `;

              const propIdResult = await client.query(propIdQuery, [
                assetTypePropId,
                finalOrgId,
              ]);

              if (propIdResult.rows.length > 0) {
                const actualPropId = propIdResult.rows[0].prop_id;

                // Generate a unique apv_id
                const timestamp = Date.now().toString().slice(-6);
                const random = Math.floor(Math.random() * 1000)
                  .toString()
                  .padStart(3, "0");
                const apvId = `APV${timestamp}${random}`;

                await client.query(
                  'INSERT INTO "tblAssetPropValues" (apv_id, asset_id, org_id, asset_type_prop_id, value) VALUES ($1, $2, $3, $4, $5)',
                  [apvId, finalAssetId, finalOrgId, actualPropId, value],
                );
              }
            }
          }
        }

        await client.query(`RELEASE SAVEPOINT ${rowSavepoint}`);
        if (rowWasUpdate) updated++;
        else inserted++;
      } catch (error) {
        try {
          await client.query(`ROLLBACK TO SAVEPOINT ${rowSavepoint}`);
        } catch (_) {
          /* transaction may already be unusable */
        }
        console.error(`Error processing asset ${finalAssetId}:`, error);
        errors++;
        errorDetails.push({
          asset_id: finalAssetId,
          error: error.message,
        });
      }
    }

    if (errors > 0 && inserted === 0 && updated === 0) {
      await client.query("ROLLBACK");
    } else {
      await client.query("COMMIT");
    }

    return {
      totalProcessed: csvData.length,
      inserted,
      updated,
      errors,
      errorDetails,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error in bulk upsert assets:", error);
    throw error;
  } finally {
    client.release();
  }
};

// Export bulk upload functions
module.exports = {
  ...module.exports,
  checkExistingAssetIds,
  getBulkUploadReferenceData,
  bulkUpsertAssets,
  validatePropertyValueStandalone,
};
