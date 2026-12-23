const sparePartManagementModel = require('../models/sparePartManagementModel');
const { getDbFromContext } = require('../utils/dbContext');

/** Extract spc_id from JSON remarks {"spc_id":"..."} or legacy text. */
const SPC_FROM_REMARKS = `
  COALESCE(
    NULLIF(BTRIM((CASE
      WHEN si.remarks ~ '^\\s*\\{' THEN si.remarks::json->>'spc_id'
      ELSE NULL
    END)), ''),
    NULLIF(BTRIM(SUBSTRING(si.remarks FROM 'spc_id[=:]\\s*([^;,\\s}"]+)')), ''),
    ind.spc_id
  )
`;

const FSN_DEMAND_FACTOR = {
  Fast: 1,
  Slow: 0.7,
  'Non-moving': 0,
};

const RISK_ORDER = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Watch: 3,
  Low: 4,
  Overstock: 5,
};

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function ceilQty(n) {
  const v = Number(n || 0);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.ceil(v);
}

function stockoutRisk(fsnClass, daysOfCover, onHand) {
  if (fsnClass === 'Non-moving') {
    return Number(onHand) > 0 ? 'Overstock' : 'Low';
  }
  if (daysOfCover == null) return 'Watch';
  if (daysOfCover < 15) return 'Critical';
  if (daysOfCover < 30) return 'High';
  if (daysOfCover < 60) return 'Medium';
  return 'Low';
}

function reorderAdvice(fsnClass, suggestedReorder, risk) {
  if (fsnClass === 'Non-moving') {
    return Number(suggestedReorder) > 0 ? 'Do not reorder — review dead stock' : 'Hold / review for disposal';
  }
  if (suggestedReorder > 0) {
    if (risk === 'Critical' || risk === 'High') return `Reorder ${suggestedReorder} (cover gap)`;
    return `Plan reorder of ${suggestedReorder}`;
  }
  if (risk === 'Watch') return 'Monitor — little recent issue history';
  return 'Stock covers next 90 days';
}

/**
 * Qty issued (status IE) per spare category in the FSN lookback window.
 */
async function getIssuedQtyBySpc(opts = {}) {
  const db = getDbFromContext();
  const orgId = opts.orgId;
  const thresholdDays = Math.max(1, parseInt(opts.thresholdDays, 10) || 180);
  const params = [orgId, thresholdDays];
  let branchSql = '';
  if (opts.branchId && !opts.hasSuperAccess) {
    params.push(opts.branchId);
    branchSql = ` AND si.branch_id = $${params.length}`;
  }

  const { rows } = await db.query(
    `
    SELECT
      ${SPC_FROM_REMARKS} AS spc_id,
      COALESCE(SUM(si.quantity_issued) FILTER (
        WHERE si.status = 'IE'
          AND si.created_on >= CURRENT_DATE - ($2::int * INTERVAL '1 day')
      ), 0)::numeric AS qty_issued_window,
      COUNT(*) FILTER (
        WHERE si.status = 'IE'
          AND si.created_on >= CURRENT_DATE - ($2::int * INTERVAL '1 day')
      )::int AS issue_txn_window
    FROM "tblSpareIssue" si
    LEFT JOIN "tblSPIndDet" ind ON ind.spid_id = si.spid_id
    WHERE si.org_id = $1
    ${branchSql}
    GROUP BY 1
    HAVING ${SPC_FROM_REMARKS} IS NOT NULL
    `,
    params,
  );

  const map = new Map();
  for (const r of rows) {
    if (!r.spc_id) continue;
    map.set(String(r.spc_id), {
      qty_issued_window: Number(r.qty_issued_window || 0),
      issue_txn_window: Number(r.issue_txn_window || 0),
    });
  }
  return map;
}

function buildForecastRow(base, qtyInfo, thresholdDays) {
  const fsnClass = base.fsn_class || 'Non-moving';
  const onHand = Number(base.on_hand || 0);
  const qtyIssued = Number(qtyInfo?.qty_issued_window || 0);
  const issueTxn = Number(qtyInfo?.issue_txn_window || base.issues_in_analysis_period || 0);
  const factor = FSN_DEMAND_FACTOR[fsnClass] ?? 0.7;
  const dailyRaw = thresholdDays > 0 ? qtyIssued / thresholdDays : 0;
  const dailyRate = round2(dailyRaw * factor);

  const forecast30 = round2(dailyRate * 30);
  const forecast60 = round2(dailyRate * 60);
  const forecast90 = round2(dailyRate * 90);

  let daysOfCover = null;
  if (dailyRate > 0) {
    daysOfCover = round2(onHand / dailyRate);
  } else if (fsnClass === 'Non-moving' && onHand > 0) {
    daysOfCover = null;
  }

  const risk = stockoutRisk(fsnClass, daysOfCover, onHand);
  const suggestedReorder =
    fsnClass === 'Non-moving' ? 0 : ceilQty(forecast90 - onHand);
  const advice = reorderAdvice(fsnClass, suggestedReorder, risk);

  return {
    part_code: base.part_code,
    description: base.description,
    category: base.category,
    uom: base.uom,
    on_hand: onHand,
    fsn_class: fsnClass,
    last_consumption_date: base.last_consumption_date,
    days_since_last_consumption: base.days_since_last_consumption,
    qty_issued_window: round2(qtyIssued),
    issue_txn_window: issueTxn,
    daily_issue_rate: dailyRate,
    demand_factor: factor,
    forecast_30: forecast30,
    forecast_60: forecast60,
    forecast_90: forecast90,
    days_of_cover: daysOfCover,
    stockout_risk: risk,
    suggested_reorder_qty: suggestedReorder,
    suggested_action: advice,
  };
}

/**
 * Spare demand forecast from existing FSN classification + IE issue quantities.
 * Fast: full rate × horizon; Slow: 0.7× rate; Non-moving: ~0 demand / overstock review.
 */
async function getSparePartForecast(opts = {}) {
  const thresholdDays = Math.max(1, parseInt(opts.thresholdDays, 10) || 180);
  const [fsn, qtyMap] = await Promise.all([
    sparePartManagementModel.getSlowNonMovingInventory({
      ...opts,
      thresholdDays,
    }),
    getIssuedQtyBySpc({
      orgId: opts.orgId,
      thresholdDays,
      branchId: opts.branchId || null,
      hasSuperAccess: Boolean(opts.hasSuperAccess),
    }),
  ]);

  const rows = (fsn.rows || [])
    .map((r) => buildForecastRow(r, qtyMap.get(String(r.part_code)), thresholdDays))
    .sort((a, b) => {
      const ra = RISK_ORDER[a.stockout_risk] ?? 9;
      const rb = RISK_ORDER[b.stockout_risk] ?? 9;
      if (ra !== rb) return ra - rb;
      return (b.suggested_reorder_qty || 0) - (a.suggested_reorder_qty || 0);
    });

  const summary = rows.reduce(
    (acc, r) => {
      acc.total += 1;
      if (r.fsn_class === 'Fast') acc.fast += 1;
      else if (r.fsn_class === 'Slow') acc.slow += 1;
      else acc.nonMoving += 1;
      if (r.stockout_risk === 'Critical') acc.critical += 1;
      else if (r.stockout_risk === 'High') acc.high += 1;
      else if (r.stockout_risk === 'Medium') acc.medium += 1;
      else if (r.stockout_risk === 'Overstock') acc.overstock += 1;
      if (r.suggested_reorder_qty > 0) {
        acc.reorderNeeded += 1;
        acc.reorderQtySum += r.suggested_reorder_qty;
      }
      return acc;
    },
    {
      total: 0,
      fast: 0,
      slow: 0,
      nonMoving: 0,
      critical: 0,
      high: 0,
      medium: 0,
      overstock: 0,
      reorderNeeded: 0,
      reorderQtySum: 0,
    },
  );

  return {
    rows,
    summary,
    thresholdDays,
    horizons: [30, 60, 90],
    method:
      'FSN-weighted issue rate: Fast×1, Slow×0.7, Non-moving×0 over lookback; reorder = max(0, forecast_90 − on_hand)',
  };
}

module.exports = {
  getSparePartForecast,
  buildForecastRow,
  stockoutRisk,
};
