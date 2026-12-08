/**
 * Condition-based monitoring: evaluate live OPC readings against tblCbm rules and,
 * when a rule's condition becomes true, create a CBM maintenance (via the normal
 * approval workflow so vendor/approvers can act) or a direct inspection for the
 * asset that owns the component.
 */
const { getDbFromContext } = require('../utils/dbContext');
const opcModel = require('../models/opcModel');
const productionModel = require('../models/productionModel');
const maintenanceModel = require('../models/maintenanceScheduleModel');
const inspectionModel = require('../models/inspectionScheduleModel');
const operationalCache = require('../utils/operationalCache');
const { todayIstDate } = require('../utils/istTime');

/** Fire-and-forget mobile push when a CBM condition first exceeds. */
const notifyCbmExceedMobile = async (rule, orgId, note, raw) => {
  try {
    const fcmService = require('./fcmService');
    let assetName = rule.asset_name || '';
    if (!assetName && rule.asset_id) {
      const { rows } = await getDb().query(
        `SELECT text AS asset_name FROM "tblAssets" WHERE asset_id = $1 LIMIT 1`,
        [rule.asset_id],
      );
      assetName = rows[0]?.asset_name || rule.asset_id;
    }
    assetName = assetName || 'Machine';
    const title = `Production alert: ${assetName}`;
    const body = (note || `${rule.tag_name || 'Tag'} exceeded`).slice(0, 180);
    await fcmService.sendNotificationToOrgUsers({
      orgId,
      title,
      body,
      notificationType: 'cbm_alert',
      data: {
        notification_type: 'cbm_alert',
        type: 'cbm_alert',
        cbm_id: rule.cbm_id || '',
        asset_id: rule.asset_id || '',
        asset_name: assetName,
        tag_full_path: rule.tag_full_path || '',
        value: raw == null ? '' : String(raw),
        route: '/production/dashboard',
      },
    });
  } catch (err) {
    console.error(`[CBM] mobile notify failed for ${rule.cbm_id}:`, err.message || err);
  }
};

const getDb = () => getDbFromContext();

const CBM_MAINT_TYPE_TEXT = 'CBM Maintenance';
const CREATED_BY = 'CBM';

const toBoolean = (raw) => {
  const s = String(raw).trim().toLowerCase();
  if (['true', '1', '-1', 'on', 'yes'].includes(s)) return true;
  if (['false', '0', 'off', 'no'].includes(s)) return false;
  return null;
};

const conditionMet = (rule, raw) => {
  const family = opcModel.operatorFamily(rule.data_type);
  if (family === 'BOOLEAN') {
    const b = toBoolean(raw);
    if (b === null) return null;
    return rule.operator === 'IS_TRUE' ? b : !b;
  }
  if (family === 'NUMERIC') {
    const v = Number(raw);
    const a = Number(rule.value1);
    const b = Number(rule.value2);
    if (!Number.isFinite(v)) return null;
    switch (rule.operator) {
      case '>': return v > a;
      case '>=': return v >= a;
      case '<': return v < a;
      case '<=': return v <= a;
      case '=': return v === a;
      case '!=': return v !== a;
      case 'BETWEEN': return v >= a && v <= b;
      case 'OUTSIDE': return v < a || v > b;
      default: return null;
    }
  }
  const s = String(raw);
  const target = String(rule.value1 ?? '');
  switch (rule.operator) {
    case 'EQUALS': return s.toLowerCase() === target.toLowerCase();
    case 'NOT_EQUALS': return s.toLowerCase() !== target.toLowerCase();
    case 'CONTAINS': return s.toLowerCase().includes(target.toLowerCase());
    default: return null;
  }
};

const getCbmMaintTypeId = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT maint_type_id FROM "tblMaintTypes"
      WHERE LOWER(TRIM(text)) = LOWER($1) AND COALESCE(int_status, 1) = 1
        AND (org_id = $2 OR org_id IS NULL)
      ORDER BY (org_id = $2) DESC NULLS LAST
      LIMIT 1`,
    [CBM_MAINT_TYPE_TEXT, orgId],
  );
  return rows[0]?.maint_type_id || null;
};

/**
 * Only treat THIS rule's prior trigger as still open.
 * A different tag on the same asset must still be allowed to open its own CBM maintenance;
 * previously any open CBM AMS/WFAMSH on the asset blocked every other rule (no new WO +
 * confusing "maintenance not initiated" when Matrikon exceeded a second threshold).
 */
const findOpenCbmMaintenanceForRule = async (rule, orgId, maintTypeId) => {
  const ref = String(rule.last_trigger_ref || '').trim();
  if (!ref) return null;

  const { rows } = await getDb().query(
    `SELECT ams_id AS ref FROM "tblAssetMaintSch"
      WHERE ams_id = $1 AND asset_id = $2 AND org_id = $3 AND maint_type_id = $4
        AND COALESCE(status, '') NOT IN ('CO', 'CA', 'CF')
     UNION ALL
     SELECT wfamsh_id AS ref FROM "tblWFAssetMaintSch_H"
      WHERE wfamsh_id = $1 AND asset_id = $2 AND org_id = $3 AND maint_type_id = $4
        AND COALESCE(status, '') NOT IN ('CO', 'CA', 'CF')
     LIMIT 1`,
    [ref, rule.asset_id, orgId, maintTypeId],
  );
  return rows[0]?.ref || null;
};

const createCbmMaintenance = async (rule, orgId, note) => {
  const maintTypeId = await getCbmMaintTypeId(orgId);
  if (!maintTypeId) return { status: 'error', message: `Maintenance type "${CBM_MAINT_TYPE_TEXT}" is not set up` };

  const open = await findOpenCbmMaintenanceForRule(rule, orgId, maintTypeId);
  if (open) {
    return { status: 'skipped', message: `CBM maintenance ${open} is already open for ${rule.cbm_id}`, ref: open };
  }

  const assetRes = await getDb().query(
    `SELECT asset_type_id, service_vendor_id, purchase_vendor_id
     FROM "tblAssets" WHERE asset_id = $1 AND org_id = $2`,
    [rule.asset_id, orgId],
  );
  const asset = assetRes.rows[0];
  if (!asset) return { status: 'error', message: `Asset ${rule.asset_id} not found` };
  if (!asset.asset_type_id) {
    return { status: 'error', message: `Asset ${rule.asset_id} has no asset type` };
  }

  // Same path as manual maintenance: WFAMSH (detail AP) + AMS status AP.
  // Vendor / technician can be reviewed on the Maintenance Approval screen.
  // requireWorkflow prevents the no-sequence direct-IN bypass.
  const result = await maintenanceModel.createManualMaintenanceSchedule({
    asset_id: rule.asset_id,
    asset_type_id: asset.asset_type_id,
    org_id: orgId,
    created_by: CREATED_BY,
    maint_type_id: maintTypeId,
    notes: note,
    requireWorkflow: true,
  });

  const ref = result.ams_id || result.wfamsh_id;
  return {
    status: 'created',
    message: result.wfamsh_id
      ? `CBM maintenance ${result.ams_id} submitted for approval (${result.wfamsh_id})`
      : `CBM maintenance ${ref} created`,
    ref,
    ams_id: result.ams_id || null,
    wfamsh_id: result.wfamsh_id || null,
  };
};

const createCbmInspection = async (rule, orgId, note) => {
  const [wf, direct] = await Promise.all([
    inspectionModel.checkExistingWorkflowInspection(rule.asset_id, orgId),
    inspectionModel.checkExistingDirectInspection(rule.asset_id, orgId),
  ]);
  const open = wf.rows[0]?.wfaiish_id || direct.rows[0]?.ais_id;
  if (open) return { status: 'skipped', message: `Inspection ${open} is already open`, ref: open };

  const assetRes = await inspectionModel.getAssetByIdForInspection(rule.asset_id, orgId);
  const asset = assetRes.rows[0];
  if (!asset) return { status: 'error', message: `Asset ${rule.asset_id} is not active` };

  const freqRes = await inspectionModel.getInspectionFrequency(asset.asset_type_id, orgId);
  const frequency = freqRes.rows[0];
  if (!frequency) {
    return { status: 'error', message: `Asset type ${asset.asset_type_id} has no inspection checklist / frequency` };
  }

  const aisId = inspectionModel.generateUniqueId('AIS');
  await inspectionModel.createDirectInspectionSchedule({
    ais_id: aisId,
    aatif_id: frequency.aatif_id,
    asset_id: asset.asset_id,
    vendor_id: asset.vendor_id || null,
    emp_int_id: frequency.emp_int_id || null,
    act_insp_st_date: todayIstDate(),
    status: 'PN',
    created_by: CREATED_BY,
    org_id: orgId,
    branch_code: asset.branch_code,
  });
  await getDb().query(`UPDATE "tblAAT_Insp_Sch" SET notes = $2 WHERE ais_id = $1`, [aisId, note]);

  // Mobile push for assigned technician (same inspection_due path as cron/manual)
  try {
    const workflowNotificationService = require('./workflowNotificationService');
    await workflowNotificationService.notifyInspectionDue({
      ais_id: aisId,
      emp_int_id: frequency.emp_int_id || null,
      asset_id: asset.asset_id,
      org_id: orgId,
    });
  } catch (notificationError) {
    console.error(`[CBM] Inspection due push failed for ${aisId}:`, notificationError?.message || notificationError);
  }

  return { status: 'created', message: `Inspection ${aisId} created`, ref: aisId };
};

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const lastPruneByOrg = new Map();

const pruneReadingLogHourly = async (orgId) => {
  const now = Date.now();
  if (now - (lastPruneByOrg.get(orgId) || 0) < PRUNE_INTERVAL_MS) return;
  lastPruneByOrg.set(orgId, now);
  const removed = await opcModel.pruneReadingLog(orgId);
  if (removed) console.log(`[CBM] Pruned ${removed} reading log rows older than ${opcModel.CBM_LOG_RETENTION_DAYS} days for ${orgId}`);
};

/**
 * readings: [{ tag_full_path, value, quality }] for one server.
 * Returns one result per evaluated rule.
 */
exports.evaluateReadings = async (serverId, orgId, readings) => {
  const byPath = new Map();
  for (const r of readings) {
    const path = String(r?.tag_full_path || '').trim();
    if (!path || r.value === undefined || r.value === null) continue;
    if (r.quality !== undefined && Number(r.quality) !== 192) continue;
    byPath.set(path, r.value);
  }

  const rules = await opcModel.listActiveRulesForPaths(serverId, orgId, [...byPath.keys()]);
  const results = [];

  for (const rule of rules) {
    const raw = byPath.get(rule.tag_full_path);
    const met = conditionMet(rule, raw);
    if (met === null) {
      results.push({ cbm_id: rule.cbm_id, status: 'error', message: `Cannot evaluate value "${raw}"` });
      continue;
    }

    if (!met || rule.is_met) {
      const status = met ? 'still_met' : 'not_met';
      try {
        if (!met) {
          // Condition returned to normal → close open downtime
          await productionModel.closeCbmBreak({
            asset_id: rule.asset_id,
            org_id: orgId,
            cbm_id: rule.cbm_id,
          });
        } else {
          // Still exceeded → keep / heal open downtime row
          const unit = rule.unit ? ` ${rule.unit}` : '';
          const note = `${rule.cbm_id}: ${rule.tag_name} = ${raw}${unit} (${rule.operator} ${[rule.value1, rule.value2].filter((v) => v != null).join(' / ')})`.slice(0, 250);
          await productionModel.openCbmBreak({
            asset_id: rule.asset_id,
            org_id: orgId,
            cbm_id: rule.cbm_id,
            reason: note,
          });
        }
      } catch (err) {
        console.error(`[CBM] ${rule.cbm_id} mach-avail: ${err.message}`);
      }
      await opcModel.saveRuleEvaluation(rule.cbm_id, { value: raw, isMet: met, outcome: status });
      results.push({ cbm_id: rule.cbm_id, status, value: raw });
      continue;
    }

    const unit = rule.unit ? ` ${rule.unit}` : '';
    const note = `${rule.cbm_id}: ${rule.tag_name} = ${raw}${unit} (${rule.operator} ${[rule.value1, rule.value2].filter((v) => v != null).join(' / ')})`.slice(0, 250);

    // First exceed → open downtime immediately (break_start now, break_end null)
    try {
      await productionModel.openCbmBreak({
        asset_id: rule.asset_id,
        org_id: orgId,
        cbm_id: rule.cbm_id,
        reason: note,
      });
    } catch (err) {
      console.error(`[CBM] ${rule.cbm_id} open break: ${err.message}`);
    }

    let outcome;
    try {
      outcome = rule.action_type === 'INSP'
        ? await createCbmInspection(rule, orgId, note)
        : await createCbmMaintenance(rule, orgId, note);
    } catch (err) {
      outcome = { status: 'error', message: err.message };
    }

    // Only latch the condition once something was created or is already open, so errors retry.
    const latched = outcome.status !== 'error';
    await opcModel.saveRuleEvaluation(rule.cbm_id, {
      value: raw,
      isMet: latched,
      conditionMet: true,
      outcome: outcome.status,
      triggerRef: outcome.status === 'created' ? outcome.ref : null,
    });
    if (latched) {
      // First exceed → push to mobile (Production Dashboard). Do not re-notify on still_met.
      notifyCbmExceedMobile(rule, orgId, note, raw).catch(() => {});
    }
    if (outcome.status === 'created') {
      // Inspection / maintenance lists are cached per org
      operationalCache.invalidateOrgCaches(orgId).catch(() => {});
    }
    if (outcome.status === 'error') console.error(`[CBM] ${rule.cbm_id}: ${outcome.message}`);
    results.push({ cbm_id: rule.cbm_id, value: raw, ...outcome });
  }

  if (rules.length) await pruneReadingLogHourly(orgId);
  return results;
};
