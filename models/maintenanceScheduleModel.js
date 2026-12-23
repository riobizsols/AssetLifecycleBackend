const { generateCustomId, generateCustomIdForClient } = require('../utils/idGenerator');
const db = require("../config/db");
const { getDbFromContext } = require("../utils/dbContext");
const brHistModel = require("./assetMaintSchBrHistModel");
const { todayIstDate } = require('../utils/istTime');

// Helper function to get database connection (tenant pool or default)
const getDb = () => getDbFromContext();
const { ensureAssetTypeRequirementColumns } = require("./assetTypeModel");

const ensureActualDowntimeColumn = async (dbPool = getDb()) => {
  await dbPool.query(`
    ALTER TABLE "tblAssetMaintSch"
    ADD COLUMN IF NOT EXISTS actual_downtime DECIMAL(10,2)
  `);
};

/**
 * Legacy tenants stored AMS created_on as TIME (time-of-day only).
 * List UI formats it as a date, so those cells render blank.
 * Promote to timestamp and rebuild values from workflow/schedule date + time.
 */
const ensureCreatedOnTimestampColumn = async (dbPool = getDb()) => {
  const { rows } = await dbPool.query(`
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tblAssetMaintSch'
      AND column_name = 'created_on'
  `);
  const dataType = String(rows[0]?.data_type || '').toLowerCase();
  if (!dataType) return;
  if (dataType !== 'time without time zone' && dataType !== 'time with time zone') {
    return;
  }

  await dbPool.query(`
    ALTER TABLE "tblAssetMaintSch"
    ADD COLUMN IF NOT EXISTS created_on_ts timestamp without time zone
  `);

  await dbPool.query(`
    UPDATE "tblAssetMaintSch" ams
    SET created_on_ts = (
      CASE
        WHEN ams.created_on IS NULL THEN NULL
        ELSE (
          COALESCE(wfh.created_on::date, ams.act_maint_st_date::date, CURRENT_DATE)
          + ams.created_on
        )
      END
    )
    FROM "tblWFAssetMaintSch_H" wfh
    WHERE wfh.wfamsh_id = ams.wfamsh_id
      AND ams.created_on_ts IS NULL
  `);

  await dbPool.query(`
    UPDATE "tblAssetMaintSch" ams
    SET created_on_ts = (
      CASE
        WHEN ams.created_on IS NULL THEN NULL
        ELSE (COALESCE(ams.act_maint_st_date::date, CURRENT_DATE) + ams.created_on)
      END
    )
    WHERE ams.created_on_ts IS NULL
  `);

  await dbPool.query(`
    ALTER TABLE "tblAssetMaintSch"
    DROP COLUMN created_on
  `);
  await dbPool.query(`
    ALTER TABLE "tblAssetMaintSch"
    RENAME COLUMN created_on_ts TO created_on
  `);
  await dbPool.query(`
    ALTER TABLE "tblAssetMaintSch"
    ALTER COLUMN created_on SET DEFAULT CURRENT_TIMESTAMP
  `).catch(() => {});
};

const parseActualDowntime = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error('Actual downtime must be a valid number of hours (0 or greater)');
  }
  return value;
};

/** Normalize parsed text to tblAssetBRDet.abr_id (e.g. ABR001). */
function normalizeAbrId(raw) {
  if (raw == null || raw === "") return null;
  let s = String(raw).trim().toUpperCase();
  if (!s) return null;
  if (s.startsWith("ABR")) return s;
  if (/^[0-9]+$/.test(s)) return `ABR${s.padStart(3, "0")}`;
  return s;
}

/** Breakdown maintenance or any AMS row clearly tied to an ABR (wo_id / notes / workflow). */
function shouldSyncBreakdownDetail(row) {
  if (!row) return false;
  const mt = String(row.maint_type_id || "")
    .trim()
    .toUpperCase();
  if (mt === "MT004") return true;
  if (row.wfamsh_id && row.asset_id) return true;
  if (row.wo_id && /ABR[0-9]+/i.test(String(row.wo_id))) return true;
  if (row.notes && /ABR[0-9]+/i.test(String(row.notes))) return true;
  return false;
}

/**
 * Same idea as approvalDetailModel breakdown lookup: tie ABR to this workflow + asset.
 */
async function resolveAbrFromWorkflowAndAsset(dbPool, asset_id, wfamsh_id, orgId) {
  if (!asset_id || !wfamsh_id || !orgId) return null;
  const r = await dbPool.query(
    `SELECT brd.abr_id
     FROM "tblAssetBRDet" brd
     WHERE brd.asset_id = $1
       AND brd.org_id = $2
       AND brd.decision_code IN ('BF01', 'BF02', 'BF03')
       AND (
         EXISTS (
           SELECT 1 FROM "tblWFAssetMaintSch_D" wfd
           WHERE wfd.wfamsh_id = $3
             AND wfd.org_id = $2
             AND wfd.notes ILIKE '%' || brd.abr_id || '%'
         )
         OR EXISTS (
           SELECT 1 FROM "tblWFAssetMaintSch_H" wfh
           WHERE wfh.wfamsh_id = $3
             AND wfh.org_id = $2
             AND wfh.maint_type_id = 'MT004'
         )
       )
     ORDER BY brd.created_on DESC
     LIMIT 1`,
    [asset_id, orgId, wfamsh_id],
  );
  return r.rows.length ? normalizeAbrId(r.rows[0].abr_id) : null;
}

// 1. Get asset types that have maintenance frequencies configured (tblATMaintFreq)
const getAssetTypesRequiringMaintenance = async () => {
  const query = `
        SELECT DISTINCT at.asset_type_id, at.text, at.org_id
        FROM "tblAssetTypes" at
        INNER JOIN "tblATMaintFreq" mf
          ON mf.asset_type_id = at.asset_type_id AND mf.org_id = at.org_id
        WHERE at.int_status = 1
        ORDER BY at.asset_type_id
    `;

  const dbPool = getDb();

  return await dbPool.query(query);
};

// 1a. Fetch usage-based maintenance configuration from org settings
const getUsageBasedMaintenanceSettings = async () => {
  const query = `
        SELECT org_id, key, value
        FROM "tblOrgSettings"
        WHERE key IN ('at_id_usage_based', 'at_ub_lead_time')
           OR key ~* '^AT[0-9]+$'
    `;

  const dbPool = getDb();

  return await dbPool.query(query);
};

// 2. Get assets for a specific asset type
const getAssetsByAssetType = async (asset_type_id) => {
  const query = `
        SELECT 
            a.asset_id,
            a.asset_type_id,
            a.purchased_on,
            a.service_vendor_id,
            a.org_id,
            a.text as asset_name,
            a.branch_id,
            a.group_id,
            b.branch_code
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        WHERE a.asset_type_id = $1
        ORDER BY a.asset_id
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [asset_type_id]);
};

// 2a. Get assets in a group by group_id
const getAssetsByGroupId = async (group_id) => {
  const query = `
        SELECT 
            a.asset_id,
            a.asset_type_id,
            a.purchased_on,
            a.service_vendor_id,
            a.org_id,
            a.text as asset_name,
            a.branch_id,
            a.group_id,
            b.branch_code
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        WHERE a.group_id = $1
        ORDER BY a.purchased_on ASC
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [group_id]);
};

// 2b. Get all unique groups for an asset type
const getGroupsByAssetType = async (asset_type_id) => {
  const query = `
        SELECT DISTINCT
            a.group_id,
            COUNT(a.asset_id) as asset_count
        FROM "tblAssets" a
        WHERE a.asset_type_id = $1
          AND a.group_id IS NOT NULL
        GROUP BY a.group_id
        HAVING COUNT(a.asset_id) > 0
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [asset_type_id]);
};

// 2c. Check existing workflow maintenance schedules for a group
const checkExistingWorkflowMaintenanceSchedulesForGroup = async (group_id) => {
  const query = `
        SELECT 
            wfamsh_id,
            group_id,
            status,
            act_sch_date,
            pl_sch_date
        FROM "tblWFAssetMaintSch_H"
        WHERE group_id = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [group_id]);
};

// 2d. Check existing maintenance schedules for assets in a group
const checkExistingMaintenanceSchedulesForGroup = async (group_id) => {
  const query = `
        SELECT 
            ams.ams_id,
            ams.asset_id,
            ams.status,
            ams.act_maint_st_date,
            ams.act_main_end_date
        FROM "tblAssetMaintSch" ams
        INNER JOIN "tblAssets" a ON ams.asset_id = a.asset_id
        WHERE a.group_id = $1
        ORDER BY ams.created_on DESC
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [group_id]);
};

// 2e. Get earliest purchase date for a group
const getEarliestPurchaseDateForGroup = async (group_id) => {
  const query = `
        SELECT MIN(purchased_on) as earliest_purchase_date
        FROM "tblAssets"
        WHERE group_id = $1
    `;

  const dbPool = getDb();

  const result = await dbPool.query(query, [group_id]);
  return result.rows[0]?.earliest_purchase_date;
};

// 2f. Get latest maintenance date for a group (from both workflow and direct schedules)
const getLatestMaintenanceDateForGroup = async (group_id) => {
  const query = `
        SELECT 
            MAX(COALESCE(workflow_dates.max_date, direct_dates.max_date)) as latest_maintenance_date
        FROM (
            SELECT MAX(act_sch_date) as max_date
            FROM "tblWFAssetMaintSch_H"
            WHERE group_id = $1 AND status IN ('CO', 'CA')
        ) workflow_dates,
        (
            SELECT MAX(COALESCE(ams.act_main_end_date, ams.act_maint_st_date)) as max_date
            FROM "tblAssetMaintSch" ams
            INNER JOIN "tblAssets" a ON ams.asset_id = a.asset_id
            WHERE a.group_id = $1 AND ams.status IN ('CO', 'CA')
        ) direct_dates
    `;

  const dbPool = getDb();

  const result = await dbPool.query(query, [group_id]);
  return result.rows[0]?.latest_maintenance_date;
};

// On-demand rows (is_recurring=false) have null frequency/uom and are not cron-scheduled.
const isCronSchedulableFrequency = (frequency) => {
  if (!frequency) return false;
  if (frequency.is_recurring === false) return false;
  if (frequency.frequency == null || frequency.uom == null) return false;
  return true;
};

// 3. Get maintenance frequency for asset type
const getMaintenanceFrequency = async (asset_type_id) => {
  const query = `
        SELECT 
            at_main_freq_id,
            asset_type_id,
            maint_type_id,
            frequency,
            uom,
            is_recurring
        FROM "tblATMaintFreq"
        WHERE asset_type_id = $1
        ORDER BY at_main_freq_id
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [asset_type_id]);
};

// 4. Check existing maintenance schedules for an asset
const checkExistingMaintenanceSchedules = async (asset_id) => {
  const query = `
        SELECT 
            ams_id,
            asset_id,
            status,
            act_maint_st_date,
            act_main_end_date
        FROM "tblAssetMaintSch"
        WHERE asset_id = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [asset_id]);
};

// 5. Check existing workflow maintenance schedules for an asset
const checkExistingWorkflowMaintenanceSchedules = async (asset_id) => {
  const query = `
        SELECT 
            wfamsh_id,
            asset_id,
            status,
            act_sch_date
        FROM "tblWFAssetMaintSch_H"
        WHERE asset_id = $1
        ORDER BY created_on DESC
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [asset_id]);
};

// 6. Get workflow asset sequences for asset type
const getWorkflowAssetSequences = async (asset_type_id) => {
  const query = `
        SELECT 
            wf_at_seqs_id,
            asset_type_id,
            wf_steps_id,
            seqs_no,
            org_id
        FROM "tblWFATSeqs"
        WHERE asset_type_id = $1
        ORDER BY seqs_no
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [asset_type_id]);
};

// 7. Get workflow job roles for workflow step
const getWorkflowJobRoles = async (wf_steps_id) => {
  const query = `
        SELECT 
            wf_job_role_id,
            wf_steps_id,
            job_role_id,
            emp_int_id
        FROM "tblWFJobRole"
        WHERE wf_steps_id = $1
        ORDER BY wf_job_role_id
    `;

  const dbPool = getDb();

  return await dbPool.query(query, [wf_steps_id]);
};

// 8. Generate next WFAMSH_ID
const getNextWFAMSHId = async (dbClient = null) => {
  if (dbClient) return generateCustomIdForClient(dbClient, 'wfamsh', 3);
  return generateCustomId('wfamsh', 3);
};

// 9. Generate next WFAMSD_ID
const getNextWFAMSDId = async (dbClient = null) => {
  if (dbClient) return generateCustomIdForClient(dbClient, 'wfamsd', 3);
  return generateCustomId('wfamsd', 3);
};

// 10. Insert workflow maintenance schedule header
const insertWorkflowMaintenanceScheduleHeader = async (scheduleData, dbClient = null) => {
  const {
    wfamsh_id,
    at_main_freq_id,
    maint_type_id,
    asset_id,
    group_id,
    vendor_id,
    pl_sch_date,
    act_sch_date,
    status,
    created_by,
    org_id,
    branch_code,
    isBreakdown = false,
  } = scheduleData;

  const query = `
        INSERT INTO "tblWFAssetMaintSch_H" (
            "wfamsh_id",
            at_main_freq_id,
            maint_type_id,
            asset_id,
            group_id,
            vendor_id,
            pl_sch_date,
            act_sch_date,
            status,
            created_by,
            created_on,
            changed_by,
            changed_on,
        org_id,
        branch_code,
        emp_int_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CURRENT_TIMESTAMP, NULL, NULL, $11, $12, $13)
        RETURNING *
    `;

  // Only set MT004 when explicitly coming from breakdown screen (isBreakdown)
  const headerMaintTypeId = isBreakdown ? "MT004" : maint_type_id;

  // Determine emp_int_id to save: prefer provided value, otherwise
  // fetch from tblATMaintFreq only when the frequency is maintained in-house
  const runner = dbClient || getDb();

  let empIntToSave = null;
  if (scheduleData.emp_int_id) {
    empIntToSave = scheduleData.emp_int_id;
  } else if (at_main_freq_id) {
    try {
      const freqRes = await runner.query(
        `SELECT maintained_by, emp_int_id FROM "tblATMaintFreq" WHERE at_main_freq_id = $1 AND org_id = $2 LIMIT 1`,
        [at_main_freq_id, org_id]
      );
      if (freqRes.rows.length > 0) {
        const freq = freqRes.rows[0];
        const maintained = (freq.maintained_by || '').toString().toLowerCase().replace(/\s|-/g, '');
        if (maintained && maintained.includes('inhouse')) {
          empIntToSave = freq.emp_int_id || null;
        }
      }
    } catch (err) {
      console.error('Failed to lookup at_main_freq emp_int_id:', err);
    }
  }

  const values = [
    wfamsh_id,
    at_main_freq_id,
    headerMaintTypeId,
    asset_id,
    group_id,
    vendor_id,
    pl_sch_date,
    act_sch_date,
    status,
    created_by,
    org_id,
    branch_code,
    empIntToSave,
  ];

  return await runner.query(query, values);
};

/**
 * When a workflow is created the first step is AP (action required / pending).
 * Later steps get an AP history row only after the previous person approves —
 * write that same pending row for the first approver at create time.
 */
const insertPendingApprovalHistory = async (detail, dbClient = null) => {
  if (!detail || String(detail.status || '').toUpperCase() !== 'AP') return null;
  if (!detail.wfamsd_id || !detail.wfamsh_id) return null;

  const runner = dbClient || getDb();
  const wfamhisId = dbClient
    ? await generateCustomIdForClient(dbClient, 'wfamhis', 3)
    : await generateCustomId('wfamhis', 3);
  const actionBy = String(detail.created_by || 'SYSTEM').substring(0, 20);

  await runner.query(
    `
      INSERT INTO "tblWFAssetMaintHist" (
        wfamhis_id, wfamsh_id, wfamsd_id, action_by, action_on, action, notes, org_id
      ) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5, $6, $7)
    `,
    [
      wfamhisId,
      detail.wfamsh_id,
      detail.wfamsd_id,
      actionBy,
      'AP',
      detail.notes || null,
      detail.org_id || null,
    ],
  );
  return wfamhisId;
};

// 11. Insert workflow maintenance schedule detail
const insertWorkflowMaintenanceScheduleDetail = async (detailData, dbClient = null) => {
  const {
    wfamsd_id,
    wfamsh_id,
    job_role_id,
    user_id,
    dept_id,
    sequence,
    status,
    notes,
    created_by,
    org_id,
  } = detailData;

  const query = `
        INSERT INTO "tblWFAssetMaintSch_D" (
            wfamsd_id,
            wfamsh_id,
            job_role_id,
            user_id,
            dept_id,
            sequence,
            status,
            notes,
            created_by,
            created_on,
            changed_by,
            changed_on,
            org_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP, NULL, NULL, $10)
        RETURNING *
    `;

  const values = [
    wfamsd_id,
    wfamsh_id,
    job_role_id,
    user_id,
    dept_id,
    sequence,
    status,
    notes,
    created_by,
    org_id,
  ];

  const runner = dbClient || getDb();
  const result = await runner.query(query, values);

  try {
    await insertPendingApprovalHistory(
      {
        ...detailData,
        status,
        wfamsd_id,
        wfamsh_id,
        notes,
        created_by,
        org_id,
      },
      dbClient,
    );
  } catch (historyError) {
    console.error(
      `Failed to insert first-approver history for ${wfamsd_id}:`,
      historyError,
    );
  }

  // Send push notification for new workflow detail
  try {
    const workflowNotificationService = require("../services/workflowNotificationService");

    // Check if this is a breakdown-related workflow
    const isBreakdown =
      notes &&
      (notes.includes("BF01-Breakdown") ||
        notes.includes("BF03-Breakdown") ||
        notes.includes("breakdown"));

    if (isBreakdown) {
      await workflowNotificationService.notifyBreakdownWorkflowDetail(
        detailData,
        notes,
      );
    } else {
      await workflowNotificationService.notifyNewWorkflowDetail(detailData);
    }

    console.log(`Push notification triggered for workflow detail ${wfamsd_id}`);
  } catch (notificationError) {
    // Log error but don't fail the main operation
    console.error(
      "Error sending push notification for workflow detail:",
      notificationError,
    );
  }

  return result;
};

const deleteWorkflowMaintenanceScheduleHeader = async (wfamsh_id) => {
  const dbPool = getDb();
  return dbPool.query(
    `DELETE FROM "tblWFAssetMaintSch_H" WHERE wfamsh_id = $1 RETURNING wfamsh_id`,
    [wfamsh_id],
  );
};

// 12. Calculate planned schedule date based on frequency and UOM
const calculatePlannedScheduleDate = (purchasedDate, frequency, uom) => {
  if (frequency == null || uom == null) {
    throw new Error('Cannot calculate planned schedule date: frequency and uom are required');
  }

  const date = new Date(purchasedDate);

  switch (String(uom).toLowerCase()) {
    case "days":
      date.setDate(date.getDate() + frequency);
      break;
    case "weeks":
      date.setDate(date.getDate() + frequency * 7);
      break;
    case "months":
      date.setMonth(date.getMonth() + frequency);
      break;
    case "years":
      date.setFullYear(date.getFullYear() + frequency);
      break;
    default:
      // Default to days
      date.setDate(date.getDate() + frequency);
  }

  return date;
};

// 13. Check if maintenance is due
const isMaintenanceDue = (lastMaintenanceDate, frequency, uom) => {
  const today = new Date();
  const nextMaintenanceDate = calculatePlannedScheduleDate(
    lastMaintenanceDate,
    frequency,
    uom,
  );

  return today >= nextMaintenanceDate;
};

// 14. Get cumulative asset usage since a specific date
const getAssetUsageSinceDate = async (asset_id, sinceDate) => {
  const query = `
        SELECT COALESCE(SUM(usage_counter), 0) AS total_usage
        FROM "tblAssetUsageReg"
        WHERE asset_id = $1
          AND created_on >= $2
    `;

  const dbPool = getDb();

  const result = await dbPool.query(query, [asset_id, sinceDate]);
  const totalUsage = result.rows[0]?.total_usage;

  return totalUsage !== undefined && totalUsage !== null
    ? Number(totalUsage)
    : 0;
};

// Get all maintenance schedules from tblAssetMaintSch
const getAllMaintenanceSchedules = async (orgId = "ORG001", acmCtx = {}) => {
  const { buildAssetListScopeSql } = require('../utils/acmAccess');
  const dbPool = getDb();
  await ensureAssetTypeRequirementColumns(dbPool);
  await ensureCreatedOnTimestampColumn(dbPool);
  let query = `
        SELECT 
            ams.*,
            a.asset_type_id,
            a.serial_number,
            a.description as asset_description,
            at.text as asset_type_name,
            at.required_maint,
            at.required_spare_parts,
            mt.text as maintenance_type_name,
            COALESCE(mt.hours_required, 0)::numeric as hours_required,
            v.vendor_name,
            -- Calculate days until due (if act_maint_st_date is in the future)
            CASE 
                WHEN ams.act_maint_st_date > CURRENT_DATE THEN 
                    EXTRACT(DAY FROM (ams.act_maint_st_date - CURRENT_DATE))
                ELSE 0
            END as days_until_due
        FROM "tblAssetMaintSch" ams
        INNER JOIN "tblAssets" a ON ams.asset_id = a.asset_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        LEFT JOIN "tblMaintTypes" mt ON ams.maint_type_id = mt.maint_type_id
        LEFT JOIN "tblVendors" v ON ams.vendor_id = v.vendor_id
        WHERE ams.org_id = $1 AND a.org_id = $1
    `;

  const params = [orgId];
  const scope = buildAssetListScopeSql(acmCtx, { assetAlias: 'a', startIndex: 2 });
  query += scope.sql;
  params.push(...scope.params);

  query += ` ORDER BY ams.created_on DESC, ams.ams_id DESC`;

  const result = await dbPool.query(query, params);
  return result;
};

// Get maintenance schedule details by ID from tblAssetMaintSch
const getMaintenanceScheduleById = async (
  amsId,
  orgId = "ORG001",
  acmCtx = {},
) => {
  const { buildAssetListScopeSql } = require('../utils/acmAccess');

  let query = `
        SELECT 
            ams.*,
            COALESCE(a.asset_type_id, 'N/A') as asset_type_id,
            COALESCE(at.text, 'Unknown Asset Type') as asset_type_name,
            -- Get group_id from workflow header if this is a group maintenance
            wfh.group_id,
            -- Get group name if this is a group maintenance
            ag.text as group_name,
            -- Get group asset count
            (SELECT COUNT(*) FROM "tblAssetGroup_D" WHERE assetgroup_h_id = wfh.group_id) as group_asset_count,
            COALESCE(mt.hours_required, 0)::numeric as hours_required
        FROM "tblAssetMaintSch" ams
        LEFT JOIN "tblAssets" a ON ams.asset_id = a.asset_id
        LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
        LEFT JOIN "tblWFAssetMaintSch_H" wfh ON ams.wfamsh_id = wfh.wfamsh_id AND wfh.org_id = ams.org_id
        LEFT JOIN "tblAssetGroup_H" ag ON wfh.group_id = ag.assetgroup_h_id
        LEFT JOIN "tblMaintTypes" mt ON ams.maint_type_id = mt.maint_type_id
        WHERE ams.ams_id = $1 AND ams.org_id = $2 AND a.org_id = $2
    `;

  const params = [amsId, orgId];
  const scope = buildAssetListScopeSql(acmCtx, { assetAlias: 'a', startIndex: 3 });
  query += scope.sql;
  params.push(...scope.params);

  const dbPool = getDb();
  await ensureActualDowntimeColumn(dbPool);
  const result = await dbPool.query(query, params);

  // If this is a group maintenance, fetch all assets in the group
  if (result.rows.length > 0) {
    const record = result.rows[0];

    // Prefer schedule emp_int_id; fall back to workflow header technician for in-house work
    let headerEmp = null;
    if (record.wfamsh_id) {
      try {
        const headerRes = await dbPool.query(
          `SELECT emp_int_id
           FROM "tblWFAssetMaintSch_H"
           WHERE wfamsh_id = $1 AND org_id = $2
           LIMIT 1`,
          [record.wfamsh_id, orgId],
        );
        headerEmp = headerRes.rows[0] || null;
      } catch (_) {
        /* optional */
      }
    }

    // The asset type's current frequency setting wins over values captured when the
    // schedule was created (a type can be switched from vendor to in-house later).
    let currentFreq = null;
    try {
      const freqRes = await dbPool.query(
        `SELECT maintained_by, emp_int_id
         FROM "tblATMaintFreq"
         WHERE org_id = $1
           AND (at_main_freq_id = $2 OR asset_type_id = $3)
           AND NULLIF(BTRIM(maintained_by), '') IS NOT NULL
         ORDER BY (at_main_freq_id = $2) DESC NULLS LAST
         LIMIT 1`,
        [orgId, record.at_main_freq_id || null, record.asset_type_id || null],
      );
      currentFreq = freqRes.rows[0] || null;
    } catch (_) {
      /* optional */
    }

    const { isInhouseMaintainedBy } = require('../utils/inhouseVendorUtils');
    const currentMaintainedBy = currentFreq?.maintained_by || null;
    const maintainedBy = currentMaintainedBy || record.maintained_by || null;
    // Treat as in-house when maintained_by says so, OR when a header technician is assigned
    // without an explicit vendor-maintained flag.
    const isInhouse = currentMaintainedBy
      ? !String(currentMaintainedBy).toLowerCase().includes('vendor')
      : isInhouseMaintainedBy(maintainedBy) ||
        (!String(maintainedBy || '').toLowerCase().includes('vendor') &&
          Boolean(headerEmp?.emp_int_id || record.emp_int_id));
    const resolvedEmpId =
      record.emp_int_id ||
      (isInhouse ? headerEmp?.emp_int_id || currentFreq?.emp_int_id : null) ||
      null;

    record.is_inhouse = isInhouse;
    record.current_maintained_by = currentMaintainedBy;
    record.header_emp_int_id = headerEmp?.emp_int_id || null;

    if (isInhouse && resolvedEmpId) {
      const { resolveTechnicianFromEmp } = require('../utils/technicianResolveUtils');
      const tech = await resolveTechnicianFromEmp(resolvedEmpId, dbPool);
      record.emp_int_id = resolvedEmpId;
      record.technician_autofilled = true;
      record.technician_autofill_source = 'employee';
      if (!record.technician_name || String(record.technician_name).trim() === '') {
        record.technician_name = tech.technician_name || record.technician_name;
      } else if (tech.technician_name) {
        // Prefer live employee name for in-house technicians
        record.technician_name = tech.technician_name;
      }
      if (!record.technician_email || String(record.technician_email).trim() === '') {
        record.technician_email = tech.technician_email || record.technician_email;
      } else if (tech.technician_email) {
        record.technician_email = tech.technician_email;
      }
      if (!record.technician_phno || String(record.technician_phno).trim() === '') {
        record.technician_phno = tech.technician_phno || record.technician_phno;
      } else if (tech.technician_phno) {
        record.technician_phno = tech.technician_phno;
      }

      // Persist so workforce report and future loads see proper emp + contact fields
      try {
        await dbPool.query(
          `UPDATE "tblAssetMaintSch"
           SET emp_int_id = COALESCE(emp_int_id, $1),
               technician_name = COALESCE(NULLIF(BTRIM($2), ''), technician_name),
               technician_email = COALESCE(NULLIF(BTRIM($3), ''), technician_email),
               technician_phno = COALESCE(NULLIF(BTRIM($4), ''), technician_phno)
           WHERE ams_id = $5 AND org_id = $6`,
          [
            resolvedEmpId,
            record.technician_name,
            record.technician_email,
            record.technician_phno,
            amsId,
            orgId,
          ],
        );
      } catch (persistErr) {
        console.warn('Could not persist in-house technician onto schedule:', persistErr.message);
      }
    } else if (!isInhouse) {
      // Vendor-based: auto-fill name / email / phone from vendor contact when empty
      let vendorIdForTech = record.vendor_id || null;
      if (record.wfamsh_id) {
        try {
          const headerVendor = await dbPool.query(
            `SELECT vendor_id
             FROM "tblWFAssetMaintSch_H"
             WHERE wfamsh_id = $1 AND org_id = $2
             LIMIT 1`,
            [record.wfamsh_id, orgId],
          );
          if (headerVendor.rows[0]?.vendor_id) {
            vendorIdForTech = headerVendor.rows[0].vendor_id;
          }
        } catch (_) {
          /* optional */
        }
      }

      const needsVendorFill =
        !record.technician_name ||
        String(record.technician_name).trim() === '' ||
        !record.technician_email ||
        String(record.technician_email).trim() === '' ||
        !record.technician_phno ||
        String(record.technician_phno).trim() === '';

      if (vendorIdForTech && needsVendorFill) {
        const { resolveVendorContactTech } = require('../utils/technicianResolveUtils');
        const vendorTech = await resolveVendorContactTech(vendorIdForTech, dbPool);
        if (!record.technician_name || String(record.technician_name).trim() === '') {
          record.technician_name = vendorTech.technician_name || record.technician_name;
        }
        if (!record.technician_email || String(record.technician_email).trim() === '') {
          record.technician_email = vendorTech.technician_email || record.technician_email;
        }
        if (!record.technician_phno || String(record.technician_phno).trim() === '') {
          record.technician_phno = vendorTech.technician_phno || record.technician_phno;
        }
        record.technician_autofilled = Boolean(
          record.technician_name || record.technician_email || record.technician_phno,
        );
        record.technician_autofill_source = 'vendor';
        record.vendor_id = record.vendor_id || vendorIdForTech;

        try {
          await dbPool.query(
            `UPDATE "tblAssetMaintSch"
             SET vendor_id = COALESCE(vendor_id, $1),
                 technician_name = COALESCE(NULLIF(BTRIM($2), ''), technician_name),
                 technician_email = COALESCE(NULLIF(BTRIM($3), ''), technician_email),
                 technician_phno = COALESCE(NULLIF(BTRIM($4), ''), technician_phno)
             WHERE ams_id = $5 AND org_id = $6`,
            [
              vendorIdForTech,
              record.technician_name,
              record.technician_email,
              record.technician_phno,
              amsId,
              orgId,
            ],
          );
        } catch (persistErr) {
          console.warn('Could not persist vendor contact onto schedule:', persistErr.message);
        }
      } else {
        record.technician_autofilled = false;
      }
    } else {
      record.technician_autofilled = false;
    }

    const groupId = record.group_id;

    // Check if this is a group maintenance by checking group_id from workflow header
    if (groupId) {
      console.log(
        `Detected group maintenance for maintenance schedule ${amsId}, group_id: ${groupId}`,
      );

      // Fetch all assets in the group
      const groupAssetsQuery = `
                SELECT 
                    a.asset_id,
                    a.text as asset_name,
                    a.serial_number,
                    a.description,
                    a.service_vendor_id,
                    a.branch_id,
                    b.branch_code
                FROM "tblAssets" a
                LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
                WHERE a.group_id = $1 AND a.org_id = $2
                ORDER BY a.text ASC
            `;

      const groupAssetsResult = await dbPool.query(groupAssetsQuery, [
        groupId,
        orgId,
      ]);
      record.group_assets = groupAssetsResult.rows;
      record.is_group_maintenance = true;
      record.group_asset_count = groupAssetsResult.rows.length;

      console.log(
        `Found ${record.group_asset_count} assets in group ${groupId}`,
      );
    } else {
      record.group_assets = [];
      record.is_group_maintenance = false;
      record.group_asset_count = 0;
    }
  }

  return result;
};

// Update maintenance schedule in tblAssetMaintSch
const updateMaintenanceSchedule = async (amsId, updateData, orgId) => {
  const {
    notes,
    status,
    po_number,
    invoice,
    technician_name,
    technician_email,
    technician_phno,
    cost,
    hours_spent,
    maint_notes,
    actual_downtime,
    changed_by,
    changed_on,
  } = updateData;

  // Empty string from the client must not wipe notes (we store "Breakdown Maintenance - ABR…" for linking).
  const notesForUpdate =
    notes === undefined || notes === null
      ? null
      : String(notes).trim() === ""
        ? null
        : notes;

  // Calendar end date in IST at midday so UTC serialization does not shift the day
  // (midnight IST == previous calendar day in UTC).
  const currentDate = `${todayIstDate()} 12:00:00`;
  const dbPool = getDb();
  await ensureActualDowntimeColumn(dbPool);
  const actualDowntimeHours = parseActualDowntime(actual_downtime);

  // If technician fields are empty but emp_int_id exists, fill name/email/phone from employee
  let resolvedName = technician_name;
  let resolvedEmail = technician_email;
  let resolvedPhone = technician_phno;
  const needsResolve =
    (!resolvedName || String(resolvedName).trim() === "") ||
    (!resolvedEmail || String(resolvedEmail).trim() === "") ||
    (!resolvedPhone || String(resolvedPhone).trim() === "");
  if (needsResolve) {
    const existing = await dbPool.query(
      `SELECT emp_int_id, technician_name, technician_email, technician_phno
       FROM "tblAssetMaintSch" WHERE ams_id = $1 AND org_id = $2 LIMIT 1`,
      [amsId, orgId]
    );
    const row = existing.rows[0];
    if (row?.emp_int_id) {
      const { resolveTechnicianFromEmp } = require("../utils/technicianResolveUtils");
      const tech = await resolveTechnicianFromEmp(row.emp_int_id, dbPool);
      if (!resolvedName || String(resolvedName).trim() === "") {
        resolvedName = tech.technician_name || row.technician_name || null;
      }
      if (!resolvedEmail || String(resolvedEmail).trim() === "") {
        resolvedEmail = tech.technician_email || row.technician_email || null;
      }
      if (!resolvedPhone || String(resolvedPhone).trim() === "") {
        resolvedPhone = tech.technician_phno || row.technician_phno || null;
      }
    }
  }

  const query = `
        UPDATE "tblAssetMaintSch"
        SET
            notes = COALESCE($2, notes),
            status = COALESCE($3, status),
            act_main_end_date = $4,
            po_number = COALESCE($5, po_number),
            invoice = COALESCE($6, invoice),
            technician_name = COALESCE($7, technician_name),
            technician_email = COALESCE($8, technician_email),
            technician_phno = COALESCE($9, technician_phno),
            cost = COALESCE($10, cost),
            hours_spent = COALESCE($11, hours_spent),
            maint_notes = COALESCE($12, maint_notes),
            actual_downtime = $13,
            changed_by = $14,
            changed_on = $15
        WHERE ams_id = $1 AND org_id = $16
        RETURNING *
    `;

  const values = [
    amsId,
    notesForUpdate,
    status,
    currentDate, // Automatically set to current date
    po_number,
    invoice,
    resolvedName,
    resolvedEmail,
    resolvedPhone,
    cost,
    hours_spent,
    maint_notes,
    actualDowntimeHours,
    changed_by,
    changed_on,
    orgId,
  ];

  const result = await dbPool.query(query, values);

  // Record status change history for breakdown maintenance schedules (MT004)
  if (result.rows.length > 0) {
    const row = result.rows[0];
    try {
      if (
        String(row.maint_type_id || "")
          .trim()
          .toUpperCase() === "MT004" &&
        updateData?.status
      ) {
        await brHistModel.insertBrHist({
          ams_id: row.ams_id,
          status: updateData.status,
          created_by: updateData.changed_by || updateData.created_by || "system",
          notes: updateData.notes || null,
        });
      }
    } catch (e) {
      console.error("Error writing tblAssetMaintSch_BR_Hist (status change):", e.message || e);
    }
  }

  // Mirror maintenance status to linked tblAssetBRDet when this schedule is breakdown-related
  if (updateData?.status && result.rows.length > 0) {
    const row = result.rows[0];
    if (shouldSyncBreakdownDetail(row)) {
      try {
        await syncBreakdownStatus(row, orgId, updateData.status);
      } catch (err) {
        console.error("Error syncing tblAssetBRDet from maintenance status:", err);
      }
    }
  }

  // CBM: when maintenance is completed/cancelled, clear latched production alerts
  if (updateData?.status && result.rows.length > 0) {
    const terminal = ['CO', 'CA', 'CF'].includes(String(updateData.status).trim().toUpperCase());
    if (terminal) {
      const row = result.rows[0];
      try {
        const cbmEvaluator = require('../services/cbmEvaluator');
        await cbmEvaluator.clearAlertsForCompletedWork({ ref: row.ams_id, orgId });
        if (row.wfamsh_id) {
          await cbmEvaluator.clearAlertsForCompletedWork({ ref: row.wfamsh_id, orgId });
        }
      } catch (err) {
        console.error('[CBM] clear alert after maintenance status:', err.message || err);
      }
    }
  }

  return result;
};

// Sync linked tblAssetBRDet.status from supervisor maintenance status (same codes: IN, IP, CO, CA, ...)
const syncBreakdownStatus = async (maintenanceRecord, orgId, maintenanceStatus) => {
  const dbPool = getDb();
  let breakdownId = null;

  // 0. Strong link: same AMS row's wo_id contains this asset's breakdown id
  if (maintenanceRecord.ams_id) {
    const linkRes = await dbPool.query(
      `SELECT d.abr_id
       FROM "tblAssetMaintSch" ams
       INNER JOIN "tblAssetBRDet" d ON d.asset_id = ams.asset_id AND d.org_id = ams.org_id
       WHERE ams.ams_id = $1 AND ams.org_id = $2
         AND ams.wo_id IS NOT NULL
         AND ams.wo_id ILIKE '%' || d.abr_id || '%'
       ORDER BY d.created_on DESC
       LIMIT 1`,
      [maintenanceRecord.ams_id, orgId],
    );
    if (linkRes.rows.length > 0) {
      breakdownId = normalizeAbrId(linkRes.rows[0].abr_id);
    }
  }

  // 1. Try to find in notes
  if (!breakdownId && maintenanceRecord.notes) {
    console.log("[SYNC] Resolving abr_id from notes", {
      ams_id: maintenanceRecord.ams_id,
      org_id: orgId,
      notes: maintenanceRecord.notes,
    });
    const match = maintenanceRecord.notes.match(
      /(?:Breakdown(?:\s+Maintenance)?\s*[–\-\s:]*|BF0[1-3]-Breakdown-)([A-Z0-9]+)/i,
    );
    if (match && match[1]) {
      breakdownId = normalizeAbrId(match[1]);
    }
    if (!breakdownId) {
      const abrOnly = maintenanceRecord.notes.match(/ABR[0-9]+/i);
      if (abrOnly) breakdownId = normalizeAbrId(abrOnly[0]);
    }
    if (breakdownId) {
      console.log("[SYNC] abr_id resolved from notes", {
        ams_id: maintenanceRecord.ams_id,
        abr_id: breakdownId,
      });
    }
  }

  // 2. Try to find in wo_id (format: WO-WFAMSH_01-ABR001)
  if (!breakdownId && maintenanceRecord.wo_id) {
    console.log("[SYNC] Resolving abr_id from wo_id", {
      ams_id: maintenanceRecord.ams_id,
      org_id: orgId,
      wo_id: maintenanceRecord.wo_id,
    });
    const match = maintenanceRecord.wo_id.match(/ABR[0-9]+/i);
    if (match) {
      breakdownId = normalizeAbrId(match[0]);
    }
    if (breakdownId) {
      console.log("[SYNC] abr_id resolved from wo_id", {
        ams_id: maintenanceRecord.ams_id,
        abr_id: breakdownId,
      });
    } else {
      console.log("[SYNC] No ABR pattern found in wo_id", {
        ams_id: maintenanceRecord.ams_id,
        wo_id: maintenanceRecord.wo_id,
      });
    }
  }

  // 3. Try to find via workflow details if wfamsh_id is present (scan all steps)
  if (!breakdownId && maintenanceRecord.wfamsh_id) {
    const wfQuery = `
      SELECT notes 
      FROM "tblWFAssetMaintSch_D" 
      WHERE wfamsh_id = $1 AND org_id = $2 
      AND (notes ILIKE '%Breakdown%' OR notes ILIKE '%ABR%')
      ORDER BY sequence ASC
    `;
    const wfRes = await dbPool.query(wfQuery, [
      maintenanceRecord.wfamsh_id,
      orgId,
    ]);
    for (const r of wfRes.rows) {
      if (!r.notes) continue;
      const m1 = r.notes.match(/ABR[-\s]*([A-Z0-9]+)/i);
      if (m1) {
        breakdownId = normalizeAbrId(m1[1]);
        break;
      }
    }
  }

  // 3b. Workflow + asset join (matches approval-detail breakdown resolution)
  if (!breakdownId && maintenanceRecord.asset_id && maintenanceRecord.wfamsh_id) {
    breakdownId = await resolveAbrFromWorkflowAndAsset(
      dbPool,
      maintenanceRecord.asset_id,
      maintenanceRecord.wfamsh_id,
      orgId,
    );
  }

  // 4. FALLBACK: Search for the most recent non-completed breakdown for this asset
  // Highly effective if the notes were overwritten during the approval process.
  if (!breakdownId && maintenanceRecord.asset_id && (maintenanceRecord.maint_type_id === 'MT004' || maintenanceRecord.wo_id?.includes('ABR'))) {
    console.log(`[SYNC] Fallback search for breakdown ID for asset ${maintenanceRecord.asset_id}...`);
    const fbRes = await dbPool.query(
      `SELECT abr_id FROM "tblAssetBRDet" 
       WHERE asset_id = $1 AND org_id = $2 AND status NOT IN ('CO', 'CA', 'CF')
       ORDER BY created_on DESC LIMIT 1`,
      [maintenanceRecord.asset_id, orgId]
    );
    if (fbRes.rows.length > 0) {
      breakdownId = normalizeAbrId(fbRes.rows[0].abr_id);
      console.log(`[SYNC] Fallback found breakdown ID: ${breakdownId}`);
    }
  }

  if (breakdownId) {
    console.log(
      `Found linked Breakdown ID ${breakdownId} for maintenance ${maintenanceRecord.ams_id}. Syncing tblAssetBRDet status to ${maintenanceStatus}...`,
    );
    const updateBreakdownQuery = `
      UPDATE "tblAssetBRDet"
      SET status = $3,
          changed_on = CURRENT_TIMESTAMP
      WHERE abr_id = $1 AND org_id = $2
      RETURNING *
    `;
    await dbPool.query(updateBreakdownQuery, [breakdownId, orgId, maintenanceStatus]);
    return true;
  }
  console.warn("[SYNC] tblAssetBRDet not updated — could not resolve abr_id", {
    ams_id: maintenanceRecord.ams_id,
    org_id: orgId,
    maint_type_id: maintenanceRecord.maint_type_id,
    wfamsh_id: maintenanceRecord.wfamsh_id,
    wo_id: maintenanceRecord.wo_id,
    has_notes: !!maintenanceRecord.notes,
  });
  return false;
};

// Check if asset type requires workflow
const checkAssetTypeWorkflow = async (asset_type_id) => {
  const query = `
        SELECT COUNT(*) as workflow_count
        FROM "tblWFATSeqs"
        WHERE asset_type_id = $1
    `;

  const dbPool = getDb();

  const result = await dbPool.query(query, [asset_type_id]);
  return result.rows[0].workflow_count > 0;
};

// Generate next AMS_ID for direct maintenance schedules
const getNextAMSId = async () => generateCustomId('ams', 3);

// Generate work order ID for maintenance schedule
const generateWorkOrderId = (
  ams_id,
  wfamsh_id = null,
  abr_id = null,
  breakdown_reason = null,
) => {
  if (wfamsh_id && abr_id) {
    // Format: WO-{WFAMSH_ID}-{ABR_ID}-{BREAKDOWN_REASON}
    let workOrderId = `WO-${wfamsh_id}-${abr_id}`;
    if (breakdown_reason) {
      workOrderId = `${workOrderId}-${breakdown_reason.substring(0, 20).replace(/\s/g, "_")}`;
    }
    return workOrderId;
  } else {
    // Format: WO-{AMS_ID} for direct schedules
    return `WO-${ams_id}`;
  }
};

// Insert direct maintenance schedule (bypassing workflow)
const insertDirectMaintenanceSchedule = async (scheduleData) => {
  const {
    ams_id,
    asset_id,
    maint_type_id,
    vendor_id,
    at_main_freq_id,
    maintained_by,
    notes,
    status,
    act_maint_st_date,
    created_by,
    org_id,
    branch_code,
    emp_int_id = null,
  } = scheduleData;

  // Auto-generate work order ID
  const wo_id = generateWorkOrderId(ams_id);

  // If branch_code not provided, fetch it from asset
  let finalBranchCode = branch_code;
  const dbPool = getDb();
  if (!finalBranchCode && asset_id) {
    const branchQuery = `
            SELECT b.branch_code
            FROM "tblAssets" a
            LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
            WHERE a.asset_id = $1
        `;

    const branchResult = await dbPool.query(branchQuery, [asset_id]);
    if (branchResult.rows.length > 0) {
      finalBranchCode = branchResult.rows[0].branch_code;
    }
  }

  let techName = null;
  let techEmail = null;
  let techPhone = null;
  if (emp_int_id) {
    try {
      const { resolveTechnicianFromEmp } = require('../utils/technicianResolveUtils');
      const tech = await resolveTechnicianFromEmp(emp_int_id, dbPool);
      techName = tech.technician_name || null;
      techEmail = tech.technician_email || null;
      techPhone = tech.technician_phno || null;
    } catch (_) { /* optional */ }
  }

  const query = `
        INSERT INTO "tblAssetMaintSch" (
            ams_id,
            wfamsh_id,
            wo_id,
            asset_id,
            maint_type_id,
            vendor_id,
            at_main_freq_id,
            maintained_by,
            notes,
            status,
            act_maint_st_date,
            created_by,
            created_on,
            org_id,
            branch_code,
            emp_int_id,
            technician_name,
            technician_email,
            technician_phno
        ) VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP, $12, $13, $14, $15, $16, $17)
        RETURNING *
    `;

  const values = [
    ams_id,
    wo_id,
    asset_id,
    maint_type_id,
    vendor_id,
    at_main_freq_id,
    maintained_by,
    notes,
    status,
    act_maint_st_date,
    created_by,
    org_id,
    finalBranchCode,
    emp_int_id,
    techName,
    techEmail,
    techPhone,
  ];

  return await dbPool.query(query, values);
};

// Create manual maintenance schedule (with workflow).
// Optional overrides (used by CBM and similar): maint_type_id, notes, requireWorkflow.
const createManualMaintenanceSchedule = async (scheduleData) => {
  const {
    asset_id,
    asset_type_id,
    org_id,
    created_by,
    maint_type_id: maintTypeOverride = null,
    notes: notesOverride = null,
    requireWorkflow = false,
  } = scheduleData;

  const dbPool = getDb();
  const client = await dbPool.connect();

  try {
    await client.query("BEGIN");

    const assetQuery = `
            SELECT 
                a.asset_id,
                a.asset_type_id,
                a.service_vendor_id,
                a.org_id,
                a.branch_id,
                b.branch_code,
                a.purchased_on
            FROM "tblAssets" a
            LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
            WHERE a.asset_id = $1 AND a.org_id = $2
        `;
    const assetResult = await client.query(assetQuery, [asset_id, org_id]);

    if (assetResult.rows.length === 0) {
      throw new Error("Asset not found");
    }

    const asset = assetResult.rows[0];

    const workflowSeqResult = await client.query(
      `SELECT 1 FROM "tblWFATSeqs"
       WHERE asset_type_id = $1 AND org_id = $2
       LIMIT 1`,
      [asset_type_id, org_id],
    );
    const hasWorkflow = workflowSeqResult.rows.length > 0;

    // No workflow sequences: insert directly into tblAssetMaintSch (frequency from tblATMaintFreq)
    // CBM / approval-required callers must set requireWorkflow so this bypass is refused.
    if (!hasWorkflow) {
      if (requireWorkflow) {
        throw new Error(
          `No maintenance approval workflow configured for asset type ${asset_type_id}. CBM maintenance requires approval.`,
        );
      }
      const amsId = await generateCustomIdForClient(client, 'ams', 3);

      const freqQuery = `
                SELECT at_main_freq_id, maint_type_id
                FROM "tblATMaintFreq"
                WHERE asset_type_id = $1 AND org_id = $2
                  AND COALESCE(int_status, 1) = 1
                ORDER BY at_main_freq_id ASC
                LIMIT 1
            `;
      const freqResult = await client.query(freqQuery, [asset_type_id, org_id]);
      if (freqResult.rows.length === 0) {
        throw new Error("No active maintenance frequency configured for this asset type");
      }
      const atMainFreqId = freqResult.rows[0].at_main_freq_id;
      const maintTypeId = maintTypeOverride || freqResult.rows[0].maint_type_id || "MT002";

      const { resolveMaintenanceProvider } = require('../utils/inhouseVendorUtils');
      const provider = await resolveMaintenanceProvider({
        orgId: org_id,
        atMainFreqId,
        assetTypeId: asset_type_id,
        serviceVendorId: asset.service_vendor_id,
        dbPool: client,
      });
      const maintainedBy = provider.maintainedBy;
      const empIntToSave = provider.empIntId;
      const scheduleVendorId = provider.vendorId;

      const directInsertQuery = `
                INSERT INTO "tblAssetMaintSch" (
                    ams_id,
                    wfamsh_id,
                    wo_id,
                    asset_id,
                    maint_type_id,
                    vendor_id,
                    at_main_freq_id,
                    maintained_by,
                    notes,
                    status,
                    act_maint_st_date,
                    created_by,
                    created_on,
                    org_id,
                    branch_code,
                    emp_int_id
                ) VALUES ($1, NULL, NULL, $2, $3, $4, $5, $6, $7, 'IN', $8, $9, CURRENT_TIMESTAMP, $10, $11, $12)
                RETURNING *
            `;
      await client.query(directInsertQuery, [
        amsId,
        asset_id,
        maintTypeId,
        scheduleVendorId,
        atMainFreqId,
        maintainedBy,
        notesOverride,
        todayIstDate(),
        created_by,
        org_id,
        asset.branch_code,
        empIntToSave,
      ]);

      await client.query("COMMIT");
      return {
        success: true,
        ams_id: amsId,
        wfamsh_id: null,
        detailsCreated: 0,
        directInsert: true,
      };
    }

    // Workflow sequences configured: use approval workflow
    // Check for workflow sequences
    const sequencesResult = await client.query(
      `SELECT wf_at_seqs_id, asset_type_id, wf_steps_id, seqs_no, org_id
             FROM "tblWFATSeqs"
             WHERE asset_type_id = $1 AND org_id = $2
             ORDER BY CAST(seqs_no AS INTEGER) ASC`,
      [asset_type_id, org_id],
    );

    if (sequencesResult.rows.length === 0) {
      throw new Error("No workflow sequences configured for this asset type");
    }

    const sequences = sequencesResult.rows;

    // Generate IDs within transaction
    // Generate WFAMSH ID - use a more reliable query
    const wfamshQuery = `
            SELECT "wfamsh_id" 
            FROM "tblWFAssetMaintSch_H" 
            WHERE "wfamsh_id" ~ '^WFAMSH_[0-9]+$'
            ORDER BY CAST(SUBSTRING("wfamsh_id" FROM 8) AS INTEGER) DESC 
            LIMIT 1
        `;
    const wfamshResult = await client.query(wfamshQuery);
    let wfamshId;
    if (wfamshResult.rows.length === 0) {
      // Check if any records exist at all (might have different format)
      const checkQuery = `SELECT "wfamsh_id" FROM "tblWFAssetMaintSch_H" ORDER BY "wfamsh_id" DESC LIMIT 1`;
      const checkResult = await client.query(checkQuery);
      if (checkResult.rows.length === 0) {
        wfamshId = await getNextWFAMSHId(client);
      } else {
        const lastId = checkResult.rows[0].wfamsh_id;
        const match = lastId.match(/\d+/);
        if (match) {
          const nextNum = parseInt(match[0]) + 1;
          wfamshId = await getNextWFAMSHId(client);
        } else {
          wfamshId = await getNextWFAMSHId(client);
        }
      }
    } else {
      const lastId = wfamshResult.rows[0].wfamsh_id;
      const match = lastId.match(/\d+/);
      if (match) {
        const nextNum = parseInt(match[0]) + 1;
        wfamshId = await getNextWFAMSHId(client);
      } else {
        wfamshId = await getNextWFAMSHId(client);
      }
    }

    // Generate AMS ID
    const amsId = await generateCustomIdForClient(client, 'ams', 3);

    // Prefer active frequency (and its maint type) — inactive soft-deleted rows must not win.
    const freqQuery = `
            SELECT at_main_freq_id, maint_type_id
            FROM "tblATMaintFreq"
            WHERE asset_type_id = $1 AND org_id = $2
              AND COALESCE(int_status, 1) = 1
            ORDER BY at_main_freq_id ASC
            LIMIT 1
        `;
    const freqResult = await client.query(freqQuery, [asset_type_id, org_id]);
    const atMainFreqId =
      freqResult.rows.length > 0 ? freqResult.rows[0].at_main_freq_id : null;
    const maintTypeId =
      maintTypeOverride ||
      (freqResult.rows.length > 0 && freqResult.rows[0].maint_type_id) ||
      "MT002";

    // Frequency decides in-house vs vendor — never asset.service_vendor_id
    const { resolveMaintenanceProvider } = require('../utils/inhouseVendorUtils');
    const provider = await resolveMaintenanceProvider({
      orgId: org_id,
      atMainFreqId,
      assetTypeId: asset_type_id,
      serviceVendorId: asset.service_vendor_id,
      dbPool: client,
    });
    const maintainedBy = provider.maintainedBy;
    const headerEmpInt = provider.empIntId;
    const scheduleVendorId = provider.vendorId;

    // Verify the generated ID doesn't already exist (handle race conditions)
    let idExists = true;
    let attempts = 0;
    while (idExists && attempts < 10) {
      const checkIdQuery = `SELECT "wfamsh_id" FROM "tblWFAssetMaintSch_H" WHERE "wfamsh_id" = $1`;
      const checkResult = await client.query(checkIdQuery, [wfamshId]);
      if (checkResult.rows.length === 0) {
        idExists = false;
      } else {
        // ID exists, generate next one
        const match = wfamshId.match(/\d+/);
        if (match) {
          const nextNum = parseInt(match[0]) + 1;
          wfamshId = await getNextWFAMSHId(client);
        } else {
          wfamshId = await getNextWFAMSHId(client);
        }
        attempts++;
      }
    }

    if (idExists) {
      throw new Error(
        "Unable to generate unique WFAMSH ID after multiple attempts",
      );
    }

    const headerQuery = `
            INSERT INTO "tblWFAssetMaintSch_H" (
                "wfamsh_id",
                at_main_freq_id,
                maint_type_id,
                asset_id,
                group_id,
                vendor_id,
                pl_sch_date,
                act_sch_date,
                status,
                created_by,
                created_on,
                changed_by,
                changed_on,
                org_id,
                branch_code,
                emp_int_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CURRENT_TIMESTAMP, NULL, NULL, $11, $12, $13)
            RETURNING *
        `;

    await client.query(headerQuery, [
      wfamshId,
      atMainFreqId,
      maintTypeId,
      asset_id,
      null, // group_id
      scheduleVendorId,
      todayIstDate(), // pl_sch_date (IST)
      null, // act_sch_date
      "IN", // status
      created_by,
      org_id,
      asset.branch_code,
      headerEmpInt,
    ]);

    // Create workflow details — first sequence that has job roles gets AP
    const sequencesWithRoles = [];
    for (const seq of sequences) {
      const jobRolesResult = await client.query(
        `SELECT wf_job_role_id, wf_steps_id, job_role_id, emp_int_id
                 FROM "tblWFJobRole"
                 WHERE wf_steps_id = $1
                 ORDER BY wf_job_role_id ASC`,
        [seq.wf_steps_id],
      );
      if (jobRolesResult.rows.length === 0) continue;
      sequencesWithRoles.push({ seq, jobRoles: jobRolesResult.rows });
    }

    const minSeq = sequencesWithRoles.length
      ? Math.min(...sequencesWithRoles.map(({ seq }) => Number(seq.seqs_no)))
      : null;
    let detailCreated = 0;
    // Notify after COMMIT so mobile open lands on committed approval rows
    const pendingApprovalNotifications = [];

    for (const { seq, jobRoles } of sequencesWithRoles) {
      for (const jr of jobRoles) {
        // Generate WFAMSD ID within transaction
        const wfamsdQuery = `
                    SELECT wfamsd_id 
                    FROM "tblWFAssetMaintSch_D" 
                    ORDER BY CAST(SUBSTRING(wfamsd_id FROM '\\d+$') AS BIGINT) DESC 
                    LIMIT 1
                `;
        const wfamsdResult = await client.query(wfamsdQuery);
        let wfamsdId;
        if (wfamsdResult.rows.length === 0) {
          wfamsdId = await getNextWFAMSDId(client);
        } else {
          const lastId = wfamsdResult.rows[0].wfamsd_id;
          const match = lastId.match(/\d+/);
          if (match) {
            const nextNum = parseInt(match[0]) + 1;
            wfamsdId = await getNextWFAMSDId(client);
          } else {
            wfamsdId = await getNextWFAMSDId(client);
          }
        }

        const status = Number(seq.seqs_no) === minSeq ? "AP" : "IN";

        // Insert workflow detail (using client for transaction)
        const detailQuery = `
                    INSERT INTO "tblWFAssetMaintSch_D" (
                        wfamsd_id,
                        wfamsh_id,
                        job_role_id,
                        user_id,
                        dept_id,
                        sequence,
                        status,
                        notes,
                        created_by,
                        created_on,
                        changed_by,
                        changed_on,
                        org_id
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP, NULL, NULL, $10)
                    RETURNING *
                `;

        await client.query(detailQuery, [
          wfamsdId,
          wfamshId,
          jr.job_role_id,
          null, // user_id
          null, // dept_id (department removed from tblWFJobRole)
          Number(seq.seqs_no),
          status,
          null, // notes
          created_by,
          org_id,
        ]);

        try {
          await insertPendingApprovalHistory(
            {
              wfamsd_id: wfamsdId,
              wfamsh_id: wfamshId,
              status,
              notes: null,
              created_by,
              org_id,
            },
            client,
          );
        } catch (historyError) {
          console.error(
            `Failed to insert first-approver history for ${wfamsdId}:`,
            historyError,
          );
        }

        if (status === "AP") {
          pendingApprovalNotifications.push({
            wfamsd_id: wfamsdId,
            wfamsh_id: wfamshId,
            job_role_id: jr.job_role_id,
            status,
            sequence: Number(seq.seqs_no),
            org_id,
            created_by,
            notes: notesOverride,
          });
        }

        detailCreated++;
      }
    }

    // Create maintenance record in tblAssetMaintSch with status 'AP'
    const insertMaintSchQuery = `
            INSERT INTO "tblAssetMaintSch" (
                ams_id,
                wfamsh_id,
                wo_id,
                asset_id,
                maint_type_id,
                vendor_id,
                at_main_freq_id,
          maintained_by,
                notes,
                status,
                act_maint_st_date,
                created_by,
                created_on,
                org_id,
          branch_code,
          emp_int_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CURRENT_TIMESTAMP, $13, $14, $15)
            ON CONFLICT (ams_id) DO UPDATE SET
                wfamsh_id = EXCLUDED.wfamsh_id,
                status = EXCLUDED.status,
                changed_by = EXCLUDED.created_by,
                changed_on = CURRENT_TIMESTAMP
            RETURNING *
        `;

    const maintSchParams = [
      amsId,
      wfamshId,
      null, // wo_id - will be generated after approval
      asset_id,
      maintTypeId,
      scheduleVendorId,
      atMainFreqId,
      maintainedBy,
      notesOverride, // notes (CBM trigger note, etc.)
      "AP", // Status: Approval Pending
      todayIstDate(), // act_maint_st_date (IST)
      created_by,
      org_id,
      asset.branch_code,
      headerEmpInt,
    ];

    const maintSchResult = await client.query(
      insertMaintSchQuery,
      maintSchParams,
    );

    await client.query("COMMIT");

    // Mobile FCM: same workflow_approval path as scheduled maintenance (CBM + manual)
    if (pendingApprovalNotifications.length) {
      try {
        const workflowNotificationService = require("../services/workflowNotificationService");
        for (const detailData of pendingApprovalNotifications) {
          try {
            await workflowNotificationService.notifyNewWorkflowDetail(detailData);
            console.log(
              `Push notification triggered for manual/CBM workflow detail ${detailData.wfamsd_id}`,
            );
          } catch (notificationError) {
            console.error(
              `Error sending push for workflow detail ${detailData.wfamsd_id}:`,
              notificationError,
            );
          }
        }
      } catch (notificationError) {
        console.error(
          "Error loading workflow notification service after manual/CBM create:",
          notificationError,
        );
      }
    }

    return {
      success: true,
      ams_id: amsId,
      wfamsh_id: wfamshId,
      detailsCreated: detailCreated,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

module.exports = {
  getAssetTypesRequiringMaintenance,
  getUsageBasedMaintenanceSettings,
  getAssetsByAssetType,
  getAssetsByGroupId,
  getGroupsByAssetType,
  getMaintenanceFrequency,
  isCronSchedulableFrequency,
  checkExistingMaintenanceSchedules,
  checkExistingWorkflowMaintenanceSchedules,
  checkExistingWorkflowMaintenanceSchedulesForGroup,
  checkExistingMaintenanceSchedulesForGroup,
  getEarliestPurchaseDateForGroup,
  getLatestMaintenanceDateForGroup,
  getWorkflowAssetSequences,
  getWorkflowJobRoles,
  getNextWFAMSHId,
  getNextWFAMSDId,
  insertWorkflowMaintenanceScheduleHeader,
  insertWorkflowMaintenanceScheduleDetail,
  deleteWorkflowMaintenanceScheduleHeader,
  calculatePlannedScheduleDate,
  isMaintenanceDue,
  getAssetUsageSinceDate,
  getAllMaintenanceSchedules,
  getMaintenanceScheduleById,
  updateMaintenanceSchedule,
  checkAssetTypeWorkflow,
  getNextAMSId,
  generateWorkOrderId,
  insertDirectMaintenanceSchedule,
  createManualMaintenanceSchedule,
  syncBreakdownStatus,
};
