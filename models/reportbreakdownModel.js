// Allowed status values (add new ones)
const ALLOWED_STATUSES = [
  "CR", // Created
  "IN", // Initiated
  "CO", // Completed
  "CF", // Confirmed
  "RO", // Reopened
  "AP", "IP", "CA" // others if used
];

// Confirm Employee Report Breakdown (final state with Maintenance Sync)
const confirmEmployeeReportBreakdown = async (abrId, orgId, userId) => {
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");
    
    // 0. Fetch breakdown details to get asset_id and current status
    const res = await client.query(
      `SELECT status, asset_id FROM "tblAssetBRDet" WHERE abr_id = $1 AND org_id = $2`,
      [abrId, orgId]
    );
    if (!res.rows.length) throw new Error("Breakdown not found");
    if (res.rows[0].status === "CF") throw new Error("Already confirmed");
    
    const assetId = res.rows[0].asset_id;

    // 1. Update Breakdown Table (tblAssetBRDet)
    // Set status = 'CF' (Confirmed)
    await client.query(
      `UPDATE "tblAssetBRDet" SET status = 'CF', changed_on = CURRENT_TIMESTAMP WHERE abr_id = $1 AND org_id = $2`,
      [abrId, orgId]
    );

    // 2. CRITICAL: Update Maintenance Table (tblAssetMaintSch) and Workflow Header
    // We search for any maintenance or workflow linked to this breakdown ID
    
    // First, try to find wfamsh_id from workflow details
    const wfRefRes = await client.query(
      `SELECT wfamsh_id FROM "tblWFAssetMaintSch_D" 
       WHERE org_id = $1 AND (notes ILIKE $2 OR notes ILIKE $3)
       LIMIT 1`,
      [orgId, `%${abrId}%`, `%Breakdown-${abrId}%`]
    );
    
    let linkedWfamshId = null;
    if (wfRefRes.rows.length > 0) {
      linkedWfamshId = wfRefRes.rows[0].wfamsh_id;
    }

    // Update maintenance schedule record
    const maintUpdate = await client.query(
      `UPDATE "tblAssetMaintSch" 
       SET status = 'CO', 
           changed_on = CURRENT_TIMESTAMP
       WHERE org_id = $1 AND (
         (asset_id = $2 AND status IN ('IN', 'IP', 'CO', 'AP') AND (notes ILIKE $3 OR wo_id ILIKE $3))
         OR 
         (wfamsh_id = $4 AND status IN ('IN', 'IP', 'CO', 'AP'))
       )
       RETURNING ams_id, wfamsh_id`,
      [orgId, assetId, `%${abrId}%`, linkedWfamshId]
    );

    // Update Workflow Header (This is what shows in Maintenance Approval screen)
    // We update it even if maintUpdate was empty, as long as we have linkedWfamshId or a match
    if (linkedWfamshId) {
      await client.query(
        `UPDATE "tblWFAssetMaintSch_H" 
         SET status = 'CO', changed_on = CURRENT_TIMESTAMP 
         WHERE wfamsh_id = $1 AND org_id = $2`,
        [linkedWfamshId, orgId]
      );
      console.log(`✅ Workflow Header ${linkedWfamshId} specifically synced to CO for Confirmed breakdown ${abrId}`);
    } else if (maintUpdate.rows.length > 0 && maintUpdate.rows[0].wfamsh_id) {
      await client.query(
        `UPDATE "tblWFAssetMaintSch_H" 
         SET status = 'CO', changed_on = CURRENT_TIMESTAMP 
         WHERE wfamsh_id = $1 AND org_id = $2`,
        [maintUpdate.rows[0].wfamsh_id, orgId]
      );
    }
    
    if (maintUpdate.rows.length > 0) {
      console.log(`✅ Maintenance ${maintUpdate.rows[0].ams_id} synced to CO for Confirmed breakdown ${abrId}`);
    }

    await client.query("COMMIT");
    return { success: true };
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in confirmEmployeeReportBreakdown:", err);
    throw err;
  } finally {
    client.release();
  }
};

// Reopen Employee Report Breakdown (cycle restart with Approval Bypass)
const reopenEmployeeReportBreakdown = async (abrId, orgId, userId, notes) => {
  if (!notes || !notes.trim()) throw new Error("Notes are required to reopen");
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");
    
    // 0. Verify breakdown exists and is not already Confirmed
    const res = await client.query(
      `SELECT status, asset_id FROM "tblAssetBRDet" WHERE abr_id = $1 AND org_id = $2`,
      [abrId, orgId]
    );
    if (!res.rows.length) throw new Error("Breakdown not found");
    if (res.rows[0].status === "CF") throw new Error("Cannot reopen a confirmed breakdown");
    
    const assetId = res.rows[0].asset_id;

    // 1. Update Breakdown Table (tblAssetBRDet)
    // Requirement: when user reopens, breakdown goes back to IN (Initiated),
    // while maintenance schedule is marked RO and a BR_Hist line is written.
    await client.query(
      `UPDATE "tblAssetBRDet" 
       SET status = 'IN', 
           reopen_notes = $1,
           changed_on = CURRENT_TIMESTAMP
       WHERE abr_id = $2 AND org_id = $3`,
      [notes, abrId, orgId]
    );

    // 2. Update Maintenance Table (tblAssetMaintSch)
    // Requirement: maintenance schedule should be marked RO (reopened).
    
    // First, find wfamsh_id if possible by searching for the ABR ID in workflow notes
    const wfRefRes = await client.query(
      `SELECT wfamsh_id FROM "tblWFAssetMaintSch_D" 
       WHERE org_id = $1 AND (notes ILIKE $2 OR notes ILIKE $3 OR notes ILIKE $4)
       LIMIT 1`,
      [orgId, `%${abrId}%`, `%Breakdown-${abrId}%`, `%${abrId.replace('ABR', 'ABR-')}%`]
    );
    let linkedWfamshId = wfRefRes.rows[0]?.wfamsh_id || null;

    // Prefer updating by wfamsh_id (fast + exact) to avoid wildcard scans on notes/wo_id.
    const maintUpdate = linkedWfamshId
      ? await client.query(
          `WITH target AS (
             SELECT ams_id, wfamsh_id
             FROM "tblAssetMaintSch"
             WHERE org_id = $2 AND wfamsh_id = $3 AND status IN ('CO', 'CF')
             ORDER BY changed_on DESC NULLS LAST, created_on DESC NULLS LAST
             LIMIT 1
           )
           UPDATE "tblAssetMaintSch" ams
           SET status = 'IN',
               notes = COALESCE(ams.notes, '') || ' [Reopened: ' || $1 || ']',
               changed_on = CURRENT_TIMESTAMP
           FROM target
           WHERE ams.ams_id = target.ams_id
           RETURNING ams.ams_id, ams.wfamsh_id`,
          [notes, orgId, linkedWfamshId],
        )
      : await client.query(
          `WITH target AS (
             SELECT ams_id, wfamsh_id
             FROM "tblAssetMaintSch"
             WHERE org_id = $2
               AND asset_id = $3
               AND status IN ('CO', 'CF')
               AND (wo_id ILIKE $4 OR notes ILIKE $4 OR wo_id ILIKE $5 OR notes ILIKE $5)
             ORDER BY changed_on DESC NULLS LAST, created_on DESC NULLS LAST
             LIMIT 1
           )
           UPDATE "tblAssetMaintSch" ams
           SET status = 'IN',
               notes = COALESCE(ams.notes, '') || ' [Reopened: ' || $1 || ']',
               changed_on = CURRENT_TIMESTAMP
           FROM target
           WHERE ams.ams_id = target.ams_id
           RETURNING ams.ams_id, ams.wfamsh_id`,
          [notes, orgId, assetId, `%${abrId}%`, `%${abrId.replace('ABR', 'ABR-')}%`],
        );

    // 3. Optional: If the maintenance had an associated workflow, keep it as 'CO' (Completed)
    // When reopening a breakdown, the workflow should remain completed; only the breakdown status changes
    const finalWfamshId = linkedWfamshId || (maintUpdate.rows.length > 0 ? maintUpdate.rows[0].wfamsh_id : null);

    if (finalWfamshId) {
      // Workflow status remains 'CO' (Completed) when reopening the breakdown
      // No update needed to workflow header - it stays completed
      console.log(`✅ Workflow Header ${finalWfamshId} status remains CO (Completed) for Reopened breakdown ${abrId}`);
    }

    if (maintUpdate.rows.length > 0) {
      console.log(`✅ Maintenance ${maintUpdate.rows[0].ams_id} set to IN (after reopen)`);
    } else {
      console.warn(`⚠️ No maintenance schedule found to reset for breakdown ${abrId}`);
    }

    // Record reopen in tblAssetMaintSch_BR_Hist
    if (maintUpdate.rows.length > 0) {
      try {
        const brHistModel = require('./assetMaintSchBrHistModel');
        await brHistModel.insertBrHist(
          {
            ams_id: maintUpdate.rows[0].ams_id,
            status: 'RO',
            created_by: userId || 'SYSTEM',
            notes,
          },
          client
        );
      } catch (e) {
        console.error('Error writing tblAssetMaintSch_BR_Hist (reopen):', e.message || e);
      }
    }

    await client.query("COMMIT");
    return { success: true };
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in reopenEmployeeReportBreakdown:", err);
    throw err;
  } finally {
    client.release();
  }
};
const { getDb } = require("../utils/dbContext");
const { peekNextId } = require("../utils/idGenerator");
const msModel = require("./maintenanceScheduleModel");
const { todayIstDate } = require("../utils/istTime");

// Get all reports from reports-view
// Supports super access users who can view all branches
const getAllReports = async (
  orgId,
  branchId = null,
  hasSuperAccess = false,
) => {
  let query = `
    SELECT 
      brd.*,
      a.asset_type_id,
      COALESCE(
        NULLIF(BTRIM(a.description), ''),
        NULLIF(BTRIM(a.text), ''),
        NULLIF(BTRIM(a.serial_number), ''),
        brd.asset_id
      ) AS asset_name,
      a.serial_number,
      COALESCE(
        NULLIF(BTRIM(u.full_name), ''),
        NULLIF(BTRIM(d.text), ''),
        brd.reported_by
      ) AS reported_by_name
    FROM "tblAssetBRDet" brd
    LEFT JOIN "tblAssets" a ON brd.asset_id = a.asset_id
    LEFT JOIN "tblUsers" u ON u.user_id = brd.reported_by
    LEFT JOIN "tblDepartments" d ON d.dept_id = brd.reported_by
    WHERE brd.org_id = $1
  `;

  const params = [orgId];

  // Apply branch filter only if user doesn't have super access
  if (!hasSuperAccess && branchId) {
    query += ` AND a.branch_id = $2`;
    params.push(branchId);
  }

  query += ` ORDER BY brd.created_on DESC, brd.abr_id DESC`;

  const result = await getDb().query(query, params);
  return result.rows;
};

// Reason Codes
const getBreakdownReasonCodes = async (orgId, assetTypeId = null) => {
  let query = "";
  const params = [orgId];

  if (assetTypeId) {
    // If assetTypeId is provided, filter by it and ensure unique atbrrc_id
    query = `
      SELECT DISTINCT ON (atbrrc_id) atbrrc_id, asset_type_id, text, instatus, org_id
      FROM "tblATBRReasonCodes"
      WHERE instatus = '1' AND org_id = $1 AND asset_type_id = $2
      ORDER BY atbrrc_id, text ASC
    `;
    params.push(assetTypeId);
  } else {
    // If no assetTypeId, just get distinct codes (shouldn't happen in normal flow)
    query = `
      SELECT DISTINCT ON (atbrrc_id) atbrrc_id, asset_type_id, text, instatus, org_id
      FROM "tblATBRReasonCodes"
      WHERE instatus = '1' AND org_id = $1
      ORDER BY atbrrc_id, text ASC
    `;
  }

  console.log("Reason codes query:", query);
  console.log("Reason codes params:", params);

  const result = await getDb().query(query, params);
  console.log("Reason codes result:", result.rows.length, "rows");

  return result.rows;
};

// Get upcoming maintenance date for an asset (simplified version)
const getUpcomingMaintenanceDate = async (assetId) => {
  // Get the next maintenance date (including overdue maintenance)
  const query = `
    SELECT act_maint_st_date
    FROM "tblAssetMaintSch"
    WHERE asset_id = $1 
      AND status IN ('IN', 'AP', 'RE')
    ORDER BY act_maint_st_date ASC
    LIMIT 1
  `;

  const result = await getDb().query(query, [assetId]);

  if (result.rows.length > 0) {
    return result.rows[0].act_maint_st_date;
  }

  // If no maintenance found, check workflow maintenance schedules
  const workflowQuery = `
    SELECT act_sch_date
    FROM "tblWFAssetMaintSch_H"
    WHERE asset_id = $1 
      AND status IN ('IN', 'AP', 'IP', 'RE')
    ORDER BY act_sch_date ASC
    LIMIT 1
  `;

  const workflowResult = await getDb().query(workflowQuery, [assetId]);

  return workflowResult.rows.length > 0
    ? workflowResult.rows[0].act_sch_date
    : null;
};

// Get upcoming maintenance date with recommendation for an asset
const getUpcomingMaintenanceWithRecommendation = async (assetId) => {
  const maintenanceDate = await getUpcomingMaintenanceDate(assetId);

  if (!maintenanceDate) {
    return {
      upcoming_maintenance_date: null,
      create_maintenance_recommendation: "Yes", // Default to Yes if no maintenance scheduled
    };
  }

  // Calculate days difference
  const currentDate = new Date();
  const maintenanceDateTime = new Date(maintenanceDate);
  const timeDifference = maintenanceDateTime.getTime() - currentDate.getTime();
  const daysDifference = Math.ceil(timeDifference / (1000 * 3600 * 24));

  // If difference is less than 30 days, recommend "No", otherwise "Yes"
  const recommendation = daysDifference < 30 ? "No" : "Yes";

  return {
    upcoming_maintenance_date: maintenanceDate,
    create_maintenance_recommendation: recommendation,
    days_until_maintenance: daysDifference,
  };
};

// Extracted workflow triggering logic - reusable for both create and update
const triggerBreakdownWorkflow = async (
  client,
  {
    asset_id,
    decision_code,
    reported_by,
    org_id,
    abr_id,
    assetRow,
    existingSchedule,
    description = null,
  },
) => {
  const nowDate = new Date();
  const nowISODateOnly = todayIstDate();
  let maintenanceResult = null;
  const reasonNote = String(description || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
  const breakdownNote = reasonNote
    ? `Breakdown ${abr_id}: ${reasonNote}`
    : `Breakdown ${abr_id}`;

  // Determine if workflow applies (by asset type)
  let hasWorkflow = false;
  if (assetRow && assetRow.asset_type_id) {
    hasWorkflow = await msModel.checkAssetTypeWorkflow(assetRow.asset_type_id);
  }

  const appendWorkOrderNote = (currentWo, suffix) => {
    const base = currentWo ? String(currentWo) : "";
    return base && base.length > 0 ? `${base} - ${suffix}` : `${suffix}`;
  };

  if (decision_code === "BF01") {
    // Prepone: create workflow if required, or direct schedule if no workflow
    // Always create workflow even if existing schedule exists (for approval process)
    if (hasWorkflow) {
      // Create workflow H/D entries for BF01
      // Determine frequency/maint_type if available
      let at_main_freq_id = null;
      let maint_type_id = null;
      if (assetRow && assetRow.asset_type_id) {
        const freqRes = await msModel.getMaintenanceFrequency(
          assetRow.asset_type_id,
        );
        if (freqRes.rows && freqRes.rows.length > 0) {
          at_main_freq_id = freqRes.rows[0].at_main_freq_id;
          maint_type_id = freqRes.rows[0].maint_type_id;
        }
      }
      const wfamsh_id = await msModel.getNextWFAMSHId(client);
      const headerRes = await msModel.insertWorkflowMaintenanceScheduleHeader({
        wfamsh_id,
        at_main_freq_id,
        maint_type_id: "MT004",
        asset_id,
        group_id: null,
        vendor_id: assetRow ? assetRow.service_vendor_id : null,
        pl_sch_date: nowDate,
        act_sch_date: nowDate,
        status: "IP",
        created_by: reported_by,
        org_id,
        branch_code: assetRow ? assetRow.branch_code : null,
        isBreakdown: true,
      }, client);
      // Create first detail step as AP (Approval Pending), others IN (Inactive)
      const seqsRes = await msModel.getWorkflowAssetSequences(
        assetRow.asset_type_id,
      );
      for (let i = 0; i < seqsRes.rows.length; i++) {
        const seq = seqsRes.rows[i];
        const wfamsd_id = await msModel.getNextWFAMSDId(client);
        // Fetch approvers for step
        const jobRolesRes = await msModel.getWorkflowJobRoles(seq.wf_steps_id);
        const firstDetailStatus = i === 0 ? "AP" : "IN";
        // Add BF01 marker to notes to identify this as a prepone breakdown
        const noteText = existingSchedule
          ? `BF01-Breakdown-${abr_id}-ExistingSchedule-${existingSchedule.ams_id}`
          : `BF01-Breakdown-${abr_id}`;
        const deptToUse = jobRolesRes.rows[0]?.dept_id || null;
        await msModel.insertWorkflowMaintenanceScheduleDetail({
          wfamsd_id,
          wfamsh_id: headerRes.rows[0].wfamsh_id,
          job_role_id: jobRolesRes.rows[0]?.job_role_id || null,
          user_id: jobRolesRes.rows[0]?.emp_int_id || null,
          dept_id: deptToUse,
          sequence: seq.seqs_no,
          status: firstDetailStatus,
          notes: noteText,
          created_by: reported_by,
          org_id,
        }, client);
      }
      maintenanceResult = headerRes.rows[0];
    } else if (existingSchedule) {
      // No workflow but existing schedule: update the existing schedule directly
      // Note: wo_id is not updated, only the maintenance date is preponed
      const updateRes = await client.query(
        `UPDATE "tblAssetMaintSch"
         SET act_maint_st_date = $1,
             branch_code = COALESCE($2, branch_code),
             changed_on = CURRENT_TIMESTAMP
         WHERE ams_id = $3
         RETURNING *`,
        [
          nowISODateOnly,
          assetRow ? assetRow.branch_code : null,
          existingSchedule.ams_id,
        ],
      );
      maintenanceResult = updateRes.rows[0];
    } else {
      // No workflow and no existing schedule: create direct schedule in AMS
      const ams_id = await msModel.getNextAMSId();
      const { resolveMaintenanceProvider } = require('../utils/inhouseVendorUtils');
      const provider = await resolveMaintenanceProvider({
        orgId: org_id,
        assetTypeId: assetRow?.asset_type_id || null,
        serviceVendorId: assetRow?.service_vendor_id || null,
        dbPool: client,
      });
      const insertDirectRes = await msModel.insertDirectMaintenanceSchedule({
        ams_id,
        asset_id,
        maint_type_id: "MT004", // Set MT004 for breakdown maintenance
        vendor_id: provider.vendorId,
        at_main_freq_id: provider.atMainFreqId,
        maintained_by: provider.maintainedBy,
        notes: `Breakdown Maintenance - ${abr_id}`,
        status: "IN",
        act_maint_st_date: nowISODateOnly,
        created_by: reported_by,
        org_id,
        emp_int_id: provider.empIntId,
      });
      maintenanceResult = insertDirectRes.rows[0];
    }
  } else if (decision_code === "BF02") {
    // Separate breakdown fix, do not modify existing schedule
    if (hasWorkflow) {
      // Create workflow H/D entries
      let at_main_freq_id = null;
      let maint_type_id = null;
      if (assetRow && assetRow.asset_type_id) {
        const freqRes = await msModel.getMaintenanceFrequency(
          assetRow.asset_type_id,
        );
        if (freqRes.rows && freqRes.rows.length > 0) {
          at_main_freq_id = freqRes.rows[0].at_main_freq_id;
          maint_type_id = freqRes.rows[0].maint_type_id;
        }
      }
      const wfamsh_id = await msModel.getNextWFAMSHId(client);
      const headerRes = await msModel.insertWorkflowMaintenanceScheduleHeader({
        wfamsh_id,
        at_main_freq_id,
        maint_type_id: "MT004",
        asset_id,
        group_id: null,
        vendor_id: assetRow ? assetRow.service_vendor_id : null,
        pl_sch_date: nowDate,
        act_sch_date: nowDate,
        status: "IP",
        created_by: reported_by,
        org_id,
        branch_code: assetRow ? assetRow.branch_code : null,
        isBreakdown: true,
      }, client);
      const seqsRes = await msModel.getWorkflowAssetSequences(
        assetRow.asset_type_id,
      );
      for (let i = 0; i < seqsRes.rows.length; i++) {
        const seq = seqsRes.rows[i];
        const wfamsd_id = await msModel.getNextWFAMSDId(client);
        const jobRolesRes = await msModel.getWorkflowJobRoles(seq.wf_steps_id);
        const deptToUse = jobRolesRes.rows[0]?.dept_id || null;
        await msModel.insertWorkflowMaintenanceScheduleDetail({
          wfamsd_id,
          wfamsh_id: headerRes.rows[0].wfamsh_id,
          job_role_id: jobRolesRes.rows[0]?.job_role_id || null,
          user_id: jobRolesRes.rows[0]?.emp_int_id || null,
          dept_id: deptToUse,
          sequence: seq.seqs_no,
          status: i === 0 ? "AP" : "IN",
          notes: breakdownNote,
          created_by: reported_by,
          org_id,
        }, client);
      }
      maintenanceResult = headerRes.rows[0];
    } else {
      // Create a new AMS line, do not touch existing
      const ams_id = await msModel.getNextAMSId();
      const { resolveMaintenanceProvider } = require('../utils/inhouseVendorUtils');
      const provider = await resolveMaintenanceProvider({
        orgId: org_id,
        assetTypeId: assetRow?.asset_type_id || null,
        serviceVendorId: assetRow?.service_vendor_id || null,
        dbPool: client,
      });
      const insertDirectRes = await msModel.insertDirectMaintenanceSchedule({
        ams_id,
        asset_id,
        maint_type_id: "MT004", // Set MT004 for breakdown maintenance
        vendor_id: provider.vendorId,
        at_main_freq_id: provider.atMainFreqId,
        maintained_by: provider.maintainedBy,
        notes: `Breakdown Maintenance - ${abr_id}${reasonNote ? `: ${reasonNote}` : ''}`,
        status: "IN",
        act_maint_st_date: nowISODateOnly,
        created_by: reported_by,
        org_id,
        emp_int_id: provider.empIntId,
      });
      maintenanceResult = insertDirectRes.rows[0];
    }
  } else if (decision_code === "BF03") {
    // Postpone: Create workflow for approval without immediate changes to schedule
    if (hasWorkflow) {
      // Create workflow for BF03 postpone breakdown
      let at_main_freq_id = null;
      let maint_type_id = null;
      if (assetRow && assetRow.asset_type_id) {
        const freqRes = await msModel.getMaintenanceFrequency(
          assetRow.asset_type_id,
        );
        if (freqRes.rows && freqRes.rows.length > 0) {
          at_main_freq_id = freqRes.rows[0].at_main_freq_id;
          maint_type_id = freqRes.rows[0].maint_type_id;
        }
      }

      const wfamsh_id = await msModel.getNextWFAMSHId(client);

      // Create workflow header with BF03 postpone information
      const noteText = existingSchedule
        ? `BF03-Breakdown-${abr_id}-ExistingSchedule-${existingSchedule.ams_id}`
        : `BF03-Breakdown-${abr_id}`;

      const headerRes = await msModel.insertWorkflowMaintenanceScheduleHeader({
        wfamsh_id,
        at_main_freq_id,
        maint_type_id: "MT004", // Breakdown maintenance
        asset_id,
        group_id: null,
        vendor_id: assetRow ? assetRow.service_vendor_id : null,
        pl_sch_date: nowDate,
        act_sch_date: nowDate,
        status: "IP",
        created_by: reported_by,
        org_id,
        branch_code: assetRow ? assetRow.branch_code : null,
        isBreakdown: true,
      }, client);

      // Create workflow details for each approver
      const seqsRes = await msModel.getWorkflowAssetSequences(
        assetRow.asset_type_id,
      );
      for (let i = 0; i < seqsRes.rows.length; i++) {
        const seq = seqsRes.rows[i];
        const wfamsd_id = await msModel.getNextWFAMSDId(client);
        const jobRolesRes = await msModel.getWorkflowJobRoles(seq.wf_steps_id);
        const firstDetailStatus = i === 0 ? "AP" : "IN";
        const deptToUse = jobRolesRes.rows[0]?.dept_id || null;
        await msModel.insertWorkflowMaintenanceScheduleDetail({
          wfamsd_id,
          wfamsh_id: headerRes.rows[0].wfamsh_id,
          job_role_id: jobRolesRes.rows[0]?.job_role_id || null,
          user_id: jobRolesRes.rows[0]?.emp_int_id || null,
          dept_id: deptToUse,
          sequence: seq.seqs_no,
          status: firstDetailStatus,
          notes: noteText,
          created_by: reported_by,
          org_id,
        }, client);
      }
      maintenanceResult = headerRes.rows[0];
    } else {
      // No workflow: Just return existing schedule without changes
      if (existingSchedule) {
        maintenanceResult = existingSchedule;
      }
    }
  }

  return maintenanceResult;
};

// Create a new breakdown report with workflow integration and schedule handling
const createBreakdownReport = async (breakdownData) => {
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");

    const {
      asset_id,
      atbrrc_id,
      reported_by,
      description,
      decision_code, // BF01 | BF02 | BF03 (optional on create, can be set later)
      org_id,
    } = breakdownData;

    // Validate decision code value if provided
    const validDecisionCodes = ["BF01", "BF02", "BF03"];
    if (decision_code && !validDecisionCodes.includes(decision_code)) {
      throw new Error("Invalid decision code. Must be BF01, BF02, or BF03");
    }

    // Keep decision code empty until user explicitly selects one.
    // This preserves the create->edit workflow where status moves CR -> IN
    // only when decision_code is set/changed in updateBreakdownReport.
    const finalDecisionCode = decision_code || null;

    // Generate a unique sequential abr_id
    const getNextAbrId = async () => {
      return await peekNextId("ABR", '"tblAssetBRDet"', "abr_id", 3);
    };
    const abr_id = await getNextAbrId();

    // Insert breakdown record
    const insertQuery = `
      INSERT INTO "tblAssetBRDet" (
        abr_id,
        asset_id,
        atbrrc_id,
        reported_by,
        is_create_maintenance,
        decision_code,
        status,
        description,
        org_id,
        created_on
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP)
      RETURNING *
    `;
    // If a decision is explicitly selected at create time, move status to Initiated.
    // Otherwise keep Created until decision is selected later in edit flow.
    const initialStatus = decision_code ? "IN" : "CR";

    const insertValues = [
      abr_id,
      asset_id,
      atbrrc_id,
      reported_by,
      false,
      finalDecisionCode,
      initialStatus,
      description,
      org_id,
    ];
    const breakdownInsert = await client.query(insertQuery, insertValues);
    const breakdownRecord = breakdownInsert.rows[0];

    // Helper: fetch asset_type_id and basic info
    const assetQuery = `
      SELECT a.asset_id, a.asset_type_id, a.service_vendor_id, a.org_id, a.branch_id, b.branch_code
      FROM "tblAssets" a
      LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
      WHERE a.asset_id = $1
    `;
    const assetRes = await client.query(assetQuery, [asset_id]);
    const assetRow = assetRes.rows[0] || null;

    // Upcoming maintenance info
    const upcomingMaintenance =
      await getUpcomingMaintenanceWithRecommendation(asset_id);

    // Check existing IN schedule
    const existingSchRes = await client.query(
      `SELECT ams_id, status, act_maint_st_date, wo_id
       FROM "tblAssetMaintSch"
       WHERE asset_id = $1 AND status = 'IN'
       ORDER BY act_maint_st_date ASC
       LIMIT 1`,
      [asset_id],
    );
    const existingSchedule = existingSchRes.rows[0] || null;

    // Trigger workflow only if decision_code was explicitly provided by the user
    // If not provided, it defaults to BF03 but workflow is not triggered (can be set later via update)
    let maintenanceResult = null;
    if (decision_code) {
      maintenanceResult = await triggerBreakdownWorkflow(client, {
        asset_id,
        decision_code: finalDecisionCode,
        reported_by,
        org_id,
        abr_id,
        assetRow,
        existingSchedule,
        description,
      });
    }

    await client.query("COMMIT");

    return {
      breakdown: breakdownRecord,
      maintenance: maintenanceResult,
      upcoming_maintenance: upcomingMaintenance,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in createBreakdownReport:", {
      message: err.message,
      code: err.code,
      detail: err.detail,
      constraint: err.constraint,
      table: err.table,
      column: err.column,
      stack: err.stack,
    });
    throw err;
  } finally {
    client.release();
  }
};

// Update breakdown report
const updateBreakdownReport = async (abrId, updateData) => {
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query("BEGIN");

    const {
      atbrrc_id,
      description,
      reported_by_type,
      decision_code,
      priority,
      reported_by_user_id,
      reported_by_dept_id,
    } = updateData;

    // Validate required fields (decision_code is optional)
    if (!atbrrc_id || !description) {
      throw new Error("Missing required fields: atbrrc_id, description");
    }

    // Validate decision code (only if provided)
    const validDecisionCodes = ["BF01", "BF02", "BF03"];
    if (decision_code && !validDecisionCodes.includes(decision_code)) {
      throw new Error("Invalid decision code. Must be BF01, BF02, or BF03");
    }

    // Get current breakdown to check if decision_code is being set for first time
    const currentQuery = `SELECT * FROM "tblAssetBRDet" WHERE abr_id = $1`;
    const currentResult = await client.query(currentQuery, [abrId]);
    const currentBreakdown = currentResult.rows[0];

    if (!currentBreakdown) {
      throw new Error("Breakdown report not found");
    }

    // Check if decision_code is being set or changed
    // Trigger workflow if:
    // 1. decision_code is being set for the first time (null/empty -> BF01/BF02/BF03), OR
    // 2. decision_code is being changed to a different value, OR
    // 3. legacy default case: CR + BF03 should be treated as "not selected yet"
    //    when user explicitly submits BF03.
    const isDecisionCodeSet = !currentBreakdown.decision_code && decision_code;
    const isDecisionCodeChanged =
      currentBreakdown.decision_code &&
      decision_code &&
      currentBreakdown.decision_code !== decision_code;
    const isLegacyDefaultDecisionSelection =
      currentBreakdown.status === "CR" &&
      currentBreakdown.decision_code === "BF03" &&
      decision_code === "BF03";

    // Determine new status: if decision_code is being set/changed, update status from CR to IN
    // Do not update if status is already CO (Completed) or Reopened
    let newStatus = null;
    if ((isDecisionCodeSet || isDecisionCodeChanged || isLegacyDefaultDecisionSelection) && 
        currentBreakdown.status !== "CO" && 
        currentBreakdown.status !== "RO") {
      newStatus = "IN"; // Initiated
      console.log(`Setting status to "IN" (Initiated) for breakdown ${abrId} as decision code is being set/changed`);
    }

    const updateQuery = `
      UPDATE "tblAssetBRDet" 
      SET 
        atbrrc_id = $1,
        description = $2,
        decision_code = COALESCE($3, decision_code)${newStatus ? ', status = $5' : ''}
      WHERE abr_id = $4
      RETURNING *
    `;

    // Keep existing decision_code when frontend omits it (null/undefined)
    const decisionCodeToPersist = decision_code || null;
    const updateValues = [atbrrc_id, description, decisionCodeToPersist, abrId];
    if (newStatus) {
      updateValues.push(newStatus);
    }

    const result = await client.query(updateQuery, updateValues);
    const updatedBreakdown = result.rows[0];

    if (isDecisionCodeSet || isDecisionCodeChanged || isLegacyDefaultDecisionSelection) {
      console.log(
        `Decision code set for breakdown ${abrId}: ${decision_code} - Triggering workflow`,
      );

      // Fetch asset details for workflow processing
      const assetQuery = `
        SELECT a.asset_id, a.asset_type_id, a.service_vendor_id, a.org_id, a.branch_id, b.branch_code
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        WHERE a.asset_id = $1
      `;
      const assetRes = await client.query(assetQuery, [
        currentBreakdown.asset_id,
      ]);
      const assetRow = assetRes.rows[0] || null;

      // Check for existing maintenance schedule
      const existingSchRes = await client.query(
        `SELECT ams_id, status, act_maint_st_date, wo_id
         FROM "tblAssetMaintSch"
         WHERE asset_id = $1 AND status = 'IN'
         ORDER BY act_maint_st_date ASC
         LIMIT 1`,
        [currentBreakdown.asset_id],
      );
      const existingSchedule = existingSchRes.rows[0] || null;

      // Trigger the workflow
      await triggerBreakdownWorkflow(client, {
        asset_id: currentBreakdown.asset_id,
        decision_code: decision_code,
        reported_by: currentBreakdown.reported_by,
        org_id: currentBreakdown.org_id,
        abr_id: abrId,
        assetRow,
        existingSchedule,
      });

      console.log(`Workflow triggered successfully for breakdown ${abrId}`);
    }

    await client.query("COMMIT");
    return updatedBreakdown;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

// Delete breakdown report and associated workflow/schedule records
const deleteBreakdownReport = async (abrId, orgId) => {
  const dbPool = getDb();
  const client = await dbPool.connect();
  try {
    await client.query('BEGIN');

    // Get breakdown details first
    const breakdownQuery = `SELECT * FROM "tblAssetBRDet" WHERE abr_id = $1 AND org_id = $2`;
    const breakdownResult = await client.query(breakdownQuery, [abrId, orgId]);
    
    if (!breakdownResult.rows.length) {
      throw new Error('Breakdown report not found or access denied');
    }

    const breakdown = breakdownResult.rows[0];
    const asset_id = breakdown.asset_id;

    // Find and delete associated workflow records
    // Check for workflow maintenance schedules created for this breakdown
    // Notes are stored in the detail table (tblWFAssetMaintSch_D), not header
    const workflowQuery = `
      SELECT DISTINCT h.wfamsh_id 
      FROM "tblWFAssetMaintSch_H" h
      INNER JOIN "tblWFAssetMaintSch_D" d ON h.wfamsh_id = d.wfamsh_id
      WHERE h.asset_id = $1 
        AND (d.notes LIKE $2 OR d.notes LIKE $3 OR d.notes LIKE $4)
    `;
    const workflowResult = await client.query(workflowQuery, [
      asset_id,
      `%${abrId}%`,
      `%Breakdown ${abrId}%`,
      `%Breakdown-${abrId}%`
    ]);

    // Delete workflow details first (foreign key constraint)
    for (const wfRow of workflowResult.rows) {
      await client.query(
        `DELETE FROM "tblWFAssetMaintSch_D" WHERE wfamsh_id = $1`,
        [wfRow.wfamsh_id]
      );
    }

    // Delete workflow headers
    for (const wfRow of workflowResult.rows) {
      await client.query(
        `DELETE FROM "tblWFAssetMaintSch_H" WHERE wfamsh_id = $1`,
        [wfRow.wfamsh_id]
      );
    }

    // Find and delete associated maintenance schedules
    // Search by wfamsh_id (linked to workflows we already found) or wo_id pattern
    const wfamshIds = workflowResult.rows.map(r => r.wfamsh_id);
    let scheduleResult = { rows: [] };
    
    if (wfamshIds.length > 0) {
      const scheduleQuery = `
        SELECT ams_id 
        FROM "tblAssetMaintSch" 
        WHERE asset_id = $1 
          AND (wfamsh_id = ANY($2::varchar[]) OR wo_id LIKE $3)
      `;
      scheduleResult = await client.query(scheduleQuery, [
        asset_id,
        wfamshIds,
        `%${abrId}%`
      ]);
    } else {
      // If no workflows found, just search by wo_id pattern
      const scheduleQuery = `
        SELECT ams_id 
        FROM "tblAssetMaintSch" 
        WHERE asset_id = $1 AND wo_id LIKE $2
      `;
      scheduleResult = await client.query(scheduleQuery, [
        asset_id,
        `%${abrId}%`
      ]);
    }

    // Delete maintenance schedules
    for (const schedRow of scheduleResult.rows) {
      await client.query(
        `DELETE FROM "tblAssetMaintSch" WHERE ams_id = $1`,
        [schedRow.ams_id]
      );
    }

    // Finally, delete the breakdown record itself
    const deleteQuery = `DELETE FROM "tblAssetBRDet" WHERE abr_id = $1 AND org_id = $2`;
    await client.query(deleteQuery, [abrId, orgId]);

    await client.query('COMMIT');

    return {
      success: true,
      message: 'Breakdown report deleted successfully',
      deleted: {
        breakdown_id: abrId,
        workflows_deleted: workflowResult.rows.length,
        schedules_deleted: scheduleResult.rows.length
      }
    };
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error in deleteBreakdownReport:', {
      message: err.message,
      code: err.code,
      detail: err.detail,
      stack: err.stack
    });
    throw err;
  } finally {
    client.release();
  }
};

module.exports = {
  getBreakdownReasonCodes,
  getAllReports,
  getUpcomingMaintenanceDate,
  createBreakdownReport,
  updateBreakdownReport,
  confirmEmployeeReportBreakdown,
  reopenEmployeeReportBreakdown,
  deleteBreakdownReport
};
