/**
 * Per-asset health score for all RIO tenants.
 * Factors: CBM/OPC, breakdowns, maintenance compliance, inspections,
 * age/life, utilisation (downtime), open work. Missing data → neutral + renormalize.
 */
const { getDbFromContext } = require('../utils/dbContext');

function getDb() {
  return getDbFromContext();
}

function clamp(n, min = 0, max = 100) {
  const v = Number(n);
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function round1(n) {
  return Math.round(Number(n) * 10) / 10;
}

function bandFor(score) {
  if (score >= 80) return 'good';
  if (score >= 60) return 'fair';
  if (score >= 40) return 'poor';
  return 'critical';
}

const WEIGHTS = {
  cbm: 0.25,
  breakdowns: 0.2,
  maintenance: 0.15,
  inspections: 0.15,
  age: 0.1,
  utilisation: 0.1,
  open_work: 0.05,
};

function isMissingRelation(err) {
  return (
    err &&
    (err.code === '42P01' ||
      err.code === '42703' ||
      /does not exist/i.test(String(err.message || '')))
  );
}

async function safeQuery(sql, params) {
  try {
    return await getDb().query(sql, params);
  } catch (err) {
    if (isMissingRelation(err)) return { rows: [], missing: true };
    throw err;
  }
}

function daysBetween(a, b = new Date()) {
  const d1 = new Date(a);
  const d2 = new Date(b);
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) return null;
  return (d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24);
}

/**
 * Load aggregate signals for many assets in few queries.
 */
async function loadSignals(assetIds) {
  const ids = (assetIds || []).filter(Boolean);
  const empty = {
    assets: new Map(),
    breakdowns: new Map(),
    maint: new Map(),
    inspections: new Map(),
    cbm: new Map(),
    downtime: new Map(),
  };
  if (!ids.length) return empty;

  const assetsRes = await safeQuery(
    `SELECT asset_id, purchased_on, expiry_date, current_status, created_on
       FROM "tblAssets"
      WHERE asset_id = ANY($1::text[])`,
    [ids],
  );
  for (const row of assetsRes.rows) empty.assets.set(row.asset_id, row);

  const brRes = await safeQuery(
    `SELECT asset_id,
            COUNT(*) FILTER (
              WHERE COALESCE(status, '') NOT IN ('CO', 'CF', 'CA', 'CL')
            )::int AS open_count,
            COUNT(*) FILTER (
              WHERE created_on >= CURRENT_TIMESTAMP - INTERVAL '90 days'
            )::int AS last_90d
       FROM "tblAssetBRDet"
      WHERE asset_id = ANY($1::text[])
      GROUP BY asset_id`,
    [ids],
  );
  for (const row of brRes.rows) empty.breakdowns.set(row.asset_id, row);

  const maintRes = await safeQuery(
    `SELECT asset_id,
            COUNT(*) FILTER (
              WHERE COALESCE(status, '') NOT IN ('CO', 'CF', 'CA', 'CL')
            )::int AS open_count,
            COUNT(*) FILTER (
              WHERE COALESCE(status, '') NOT IN ('CO', 'CF', 'CA', 'CL')
                AND act_maint_st_date IS NOT NULL
                AND act_maint_st_date::date < CURRENT_DATE
            )::int AS overdue_count
       FROM "tblAssetMaintSch"
      WHERE asset_id = ANY($1::text[])
      GROUP BY asset_id`,
    [ids],
  );
  for (const row of maintRes.rows) empty.maint.set(row.asset_id, row);

  // Workflow overdue (planned in past, not complete)
  const wfRes = await safeQuery(
    `SELECT asset_id,
            COUNT(*) FILTER (
              WHERE COALESCE(status, '') NOT IN ('CO', 'CF', 'CA', 'CL')
                AND COALESCE(pl_sch_date, act_sch_date) IS NOT NULL
                AND COALESCE(pl_sch_date, act_sch_date)::date < CURRENT_DATE
            )::int AS wf_overdue
       FROM "tblWFAssetMaintSch_H"
      WHERE asset_id = ANY($1::text[])
      GROUP BY asset_id`,
    [ids],
  );
  for (const row of wfRes.rows) {
    const cur = empty.maint.get(row.asset_id) || { open_count: 0, overdue_count: 0 };
    cur.wf_overdue = row.wf_overdue || 0;
    empty.maint.set(row.asset_id, cur);
  }

  const inspRes = await safeQuery(
    `SELECT asset_id,
            COUNT(*) FILTER (
              WHERE COALESCE(status, '') IN ('IN', 'IP', 'PN', 'AP', 'UA')
                AND act_insp_st_date IS NOT NULL
                AND act_insp_st_date::date < CURRENT_DATE
            )::int AS overdue_count,
            COUNT(*) FILTER (
              WHERE COALESCE(trigger_maintenance, false) = true
                AND COALESCE(act_insp_end_date, act_insp_st_date, created_on)
                    >= CURRENT_TIMESTAMP - INTERVAL '180 days'
            )::int AS trigger_maint_180d
       FROM "tblAAT_Insp_Sch"
      WHERE asset_id = ANY($1::text[])
      GROUP BY asset_id`,
    [ids],
  );
  for (const row of inspRes.rows) empty.inspections.set(row.asset_id, row);

  const cbmRes = await safeQuery(
    `SELECT asset_id,
            COUNT(*) FILTER (WHERE COALESCE(is_met, false) = true)::int AS met_count,
            COUNT(*)::int AS rule_count
       FROM "tblCbm"
      WHERE asset_id = ANY($1::text[])
        AND COALESCE(int_status, 1) = 1
      GROUP BY asset_id`,
    [ids],
  );
  for (const row of cbmRes.rows) empty.cbm.set(row.asset_id, row);

  const openCbmBreaks = await safeQuery(
    `SELECT asset_id, COUNT(*)::int AS open_breaks
       FROM "tblMachAvail"
      WHERE asset_id = ANY($1::text[])
        AND break_end IS NULL
        AND source_ref IS NOT NULL
      GROUP BY asset_id`,
    [ids],
  );
  for (const row of openCbmBreaks.rows) {
    const cur = empty.cbm.get(row.asset_id) || { met_count: 0, rule_count: 0 };
    cur.open_breaks = row.open_breaks || 0;
    empty.cbm.set(row.asset_id, cur);
  }

  const downRes = await safeQuery(
    `SELECT asset_id,
            COALESCE(SUM(
              EXTRACT(EPOCH FROM (
                LEAST(COALESCE(break_end, NOW()), NOW())
                - GREATEST(break_start, NOW() - INTERVAL '30 days')
              )) / 60.0
            ), 0)::float AS downtime_minutes_30d
       FROM "tblMachAvail"
      WHERE asset_id = ANY($1::text[])
        AND break_start < NOW()
        AND (break_end IS NULL OR break_end >= NOW() - INTERVAL '30 days')
      GROUP BY asset_id`,
    [ids],
  );
  for (const row of downRes.rows) empty.downtime.set(row.asset_id, row);

  return empty;
}

function scoreFactors(assetId, signals) {
  const asset = signals.assets.get(assetId) || {};
  const br = signals.breakdowns.get(assetId) || { open_count: 0, last_90d: 0 };
  const maint = signals.maint.get(assetId) || { open_count: 0, overdue_count: 0, wf_overdue: 0 };
  const insp = signals.inspections.get(assetId) || { overdue_count: 0, trigger_maint_180d: 0 };
  const cbm = signals.cbm.get(assetId) || { met_count: 0, rule_count: 0, open_breaks: 0 };
  const down = signals.downtime.get(assetId) || { downtime_minutes_30d: 0 };

  const factors = {};

  // CBM / OPC — only weigh if rules exist; else omit
  if ((cbm.rule_count || 0) > 0 || (cbm.open_breaks || 0) > 0) {
    factors.cbm = {
      weight: WEIGHTS.cbm,
      score: clamp(100 - (cbm.met_count || 0) * 40 - (cbm.open_breaks || 0) * 20),
      detail: `${cbm.met_count || 0} active condition(s), ${cbm.open_breaks || 0} open CBM downtime`,
    };
  }

  factors.breakdowns = {
    weight: WEIGHTS.breakdowns,
    score: clamp(100 - (br.open_count || 0) * 25 - (br.last_90d || 0) * 8),
    detail: `${br.open_count || 0} open breakdown(s), ${br.last_90d || 0} in last 90 days`,
  };

  const overdue = (maint.overdue_count || 0) + (maint.wf_overdue || 0);
  factors.maintenance = {
    weight: WEIGHTS.maintenance,
    score: clamp(100 - overdue * 30 - Math.max(0, (maint.open_count || 0) - overdue) * 10),
    detail: `${overdue} overdue, ${maint.open_count || 0} open maintenance`,
  };

  factors.inspections = {
    weight: WEIGHTS.inspections,
    score: clamp(100 - (insp.overdue_count || 0) * 35 - (insp.trigger_maint_180d || 0) * 15),
    detail: `${insp.overdue_count || 0} overdue inspection(s), ${insp.trigger_maint_180d || 0} trigger(s) in 180d`,
  };

  // Age / life
  let ageScore = 100;
  let ageDetail = 'No purchase/expiry dates';
  const daysToExpiry = asset.expiry_date
    ? (new Date(asset.expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    : null;
  const ageYears = asset.purchased_on
    ? daysBetween(asset.purchased_on, new Date()) / 365
    : asset.created_on
      ? daysBetween(asset.created_on, new Date()) / 365
      : null;

  if (daysToExpiry != null) {
    if (daysToExpiry < 0) {
      ageScore = clamp(25 + Math.max(-25, daysToExpiry)); // past expiry
      ageDetail = `Past expiry (${Math.abs(Math.round(daysToExpiry))}d)`;
    } else if (daysToExpiry <= 30) {
      ageScore = 55;
      ageDetail = `Expires in ${Math.round(daysToExpiry)}d`;
    } else if (daysToExpiry <= 90) {
      ageScore = 75;
      ageDetail = `Expires in ${Math.round(daysToExpiry)}d`;
    } else {
      ageScore = 95;
      ageDetail = `Expires in ${Math.round(daysToExpiry)}d`;
    }
  } else if (ageYears != null) {
    if (ageYears >= 15) ageScore = 45;
    else if (ageYears >= 10) ageScore = 60;
    else if (ageYears >= 5) ageScore = 80;
    else ageScore = 95;
    ageDetail = `Age ~${ageYears.toFixed(1)} years`;
  }
  if (/scrap|inactive|decommission/i.test(String(asset.current_status || ''))) {
    ageScore = Math.min(ageScore, 30);
    ageDetail = `${ageDetail}; status ${asset.current_status}`;
  }
  factors.age = { weight: WEIGHTS.age, score: clamp(ageScore), detail: ageDetail };

  // Utilisation via downtime last 30d (30d = 43200 minutes)
  const downMins = Math.max(0, Number(down.downtime_minutes_30d) || 0);
  const downPct = (downMins / (30 * 24 * 60)) * 100;
  factors.utilisation = {
    weight: WEIGHTS.utilisation,
    score: clamp(100 - downPct * 1.5),
    detail: `Downtime last 30d: ${Math.round(downMins)} min (${downPct.toFixed(1)}%)`,
  };

  factors.open_work = {
    weight: WEIGHTS.open_work,
    score: clamp(100 - (maint.open_count || 0) * 12),
    detail: `${maint.open_count || 0} open maintenance work item(s)`,
  };

  return factors;
}

function combineFactors(factors) {
  const entries = Object.entries(factors || {});
  if (!entries.length) {
    return { health_score: 100, health_band: 'good', factors: {} };
  }
  const weightSum = entries.reduce((s, [, f]) => s + (f.weight || 0), 0) || 1;
  let score = 0;
  const out = {};
  for (const [key, f] of entries) {
    const w = (f.weight || 0) / weightSum;
    score += w * (f.score ?? 100);
    out[key] = {
      score: round1(f.score),
      weight: round1(w * 100),
      detail: f.detail,
    };
  }
  const health_score = round1(clamp(score));
  return { health_score, health_band: bandFor(health_score), factors: out };
}

async function computeHealthForAssets(assetIds) {
  const ids = [...new Set((assetIds || []).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;

  // Chunk to keep ANY() queries reasonable
  const chunkSize = 100;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const signals = await loadSignals(chunk);
    for (const id of chunk) {
      const factors = scoreFactors(id, signals);
      map.set(id, combineFactors(factors));
    }
  }
  return map;
}

async function attachHealthScores(rows) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const ids = rows.map((r) => r.asset_id).filter(Boolean);
  const scores = await computeHealthForAssets(ids);
  return rows.map((row) => {
    const h = scores.get(row.asset_id) || {
      health_score: 100,
      health_band: 'good',
      factors: {},
    };
    return {
      ...row,
      health_score: h.health_score,
      health_band: h.health_band,
    };
  });
}

async function getAssetHealthDetail(assetId) {
  if (!assetId) return null;
  const scores = await computeHealthForAssets([assetId]);
  const h = scores.get(assetId);
  if (!h) return null;
  return {
    asset_id: assetId,
    ...h,
    computed_on: new Date().toISOString(),
  };
}

module.exports = {
  WEIGHTS,
  bandFor,
  computeHealthForAssets,
  attachHealthScores,
  getAssetHealthDetail,
};
