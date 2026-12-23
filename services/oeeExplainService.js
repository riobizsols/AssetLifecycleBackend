/**
 * Build grounded OEE context and explain it in simple language.
 * Numbers always come from ALM data. LLM only writes the narrative.
 */

const { getDbFromContext } = require('../utils/dbContext');
const productionModel = require('../models/productionModel');
const { isLlmEnabled, completeJson, getLlmConfig, pingLocalRuntime } = require('./llmGateway');
const { explainFromFacts } = require('./oeeExplainFallback');

const CACHE_TTL_MS = Number(process.env.AI_EXPLAIN_CACHE_TTL_MS || 180000);
const CACHE_MAX = Number(process.env.AI_EXPLAIN_CACHE_MAX || 250);
const GROUNDING_VERSION = 2;
const cache = new Map();
const hits = new Map();
const WINDOW_METRICS = new Set(['downtime', 'downtime_intervals', 'mtbf']);

const SCOPES = new Set(['plant', 'metric', 'machine', 'line', 'downtime', 'report']);
const METRIC_TITLES = {
  oee: 'Overall OEE',
  availability: 'Availability',
  performance: 'Performance',
  quality: 'Quality',
  achievement: 'Target achievement',
  cycle_time: 'Cycle time',
  machine_availability: 'Machine availability',
  first_pass_yield: 'First pass yield',
  scrap_rate: 'Scrap rate',
  rolling_availability: 'Rolling availability',
  downtime: 'Machine downtime',
  downtime_intervals: 'Downtime intervals',
  mtbf: 'MTBF',
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function sanitizeId(value, label) {
  if (value == null || value === '') return null;
  const id = String(value).trim();
  if (!ID_RE.test(id)) throw badRequest(`Invalid ${label}`);
  return id;
}

function sanitizeDate(value, fallback) {
  const raw = String(value || fallback || '').slice(0, 10);
  if (!DATE_RE.test(raw)) throw badRequest('Invalid date. Use YYYY-MM-DD.');
  return raw;
}

function sanitizeTs(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(raw)) {
    throw badRequest('Invalid from/to timestamp');
  }
  return raw.replace('T', ' ');
}

function normalizeBody(body = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const scope = String(body.scope || 'plant').trim();
  if (!SCOPES.has(scope)) throw badRequest('Unsupported explanation scope');

  let metric = String(body.metric || (scope === 'downtime' ? 'downtime' : 'oee')).trim();
  if (!METRIC_TITLES[metric]) throw badRequest('Unsupported metric');

  const date = sanitizeDate(body.date, today);
  const from = sanitizeTs(body.from);
  const to = sanitizeTs(body.to);
  if (from && to && from > to) throw badRequest('from cannot be after to');

  return {
    scope,
    metric,
    date,
    from,
    to,
    asset_id: sanitizeId(body.asset_id, 'asset_id'),
    line_id: sanitizeId(body.line_id, 'line_id'),
    shift_id: sanitizeId(body.shift_id, 'shift_id'),
    filter_line_id: sanitizeId(body.filter_line_id, 'filter_line_id'),
    report_view: body.report_view === 'shift-wise' ? 'shift-wise' : 'day-wise',
    question: String(body.question || '').slice(0, 240),
  };
}

function requestCacheKey(orgId, clean) {
  return JSON.stringify({
    v: GROUNDING_VERSION,
    orgId: orgId || '',
    scope: clean.scope,
    metric: clean.metric,
    date: clean.date,
    from: clean.from,
    to: clean.to,
    asset_id: clean.asset_id,
    line_id: clean.line_id,
    shift_id: clean.shift_id,
    filter_line_id: clean.filter_line_id,
    report_view: clean.report_view,
    question: clean.question,
  });
}

function cacheGet(key) {
  const row = cache.get(key);
  if (!row) return null;
  if (Date.now() > row.expires) {
    cache.delete(key);
    return null;
  }
  return row.value;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
}


function rateLimit(userKey) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const max = Number(process.env.AI_EXPLAIN_MAX_PER_MIN || 20);
  const list = (hits.get(userKey) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    const err = new Error('Too many explanation requests. Please wait a minute and try again.');
    err.status = 429;
    throw err;
  }
  list.push(now);
  hits.set(userKey, list);
}

function minutesBetween(start, end) {
  const a = new Date(start).getTime();
  const b = end ? new Date(end).getTime() : Date.now();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.round((b - a) / 60000);
}

function findMachine(dashboard, assetId) {
  for (const line of dashboard.lines || []) {
    const machine = (line.machines || []).find((m) => m.asset_id === assetId);
    if (machine) return { line, machine };
  }
  return { line: null, machine: null };
}

function findLine(dashboard, lineId) {
  return (dashboard.lines || []).find((l) => l.line_id === lineId) || null;
}

function collectAssetIds(dashboard, { assetId, lineId }) {
  if (assetId) return [assetId];
  if (lineId) {
    const line = findLine(dashboard, lineId);
    return (line?.machines || []).map((m) => m.asset_id);
  }
  const ids = [];
  for (const line of dashboard.lines || []) {
    for (const m of line.machines || []) ids.push(m.asset_id);
  }
  return [...new Set(ids)];
}

function mapDowntime(rows) {
  return (rows || []).slice(0, 30).map((r) => ({
    machaval_id: r.machaval_id,
    asset_id: r.asset_id,
    asset_name: r.asset_name,
    reason: r.reason || null,
    break_start: r.break_start,
    break_end: r.break_end,
    open: r.break_end == null || r.break_end === '',
    minutes: minutesBetween(r.break_start, r.break_end),
    mtbf_minutes: r.mtbf_minutes ?? null,
    mtbf_failures: r.mtbf_failures ?? null,
    mtbf_operating_minutes: r.mtbf_operating_minutes ?? null,
    mtbf_elapsed_minutes: r.mtbf_elapsed_minutes ?? r.mtbf_planned_minutes ?? null,
    mtbf_downtime_minutes: r.mtbf_downtime_minutes ?? null,
  }));
}

function mtbfByMachine(downtime) {
  const byAsset = new Map();
  for (const row of downtime) {
    if (!row.asset_id || byAsset.has(row.asset_id)) continue;
    byAsset.set(row.asset_id, {
      asset_id: row.asset_id,
      asset_name: row.asset_name || row.asset_id,
      mtbf_minutes: row.mtbf_minutes != null ? Number(row.mtbf_minutes) : null,
      mtbf_failures: row.mtbf_failures != null ? Number(row.mtbf_failures) : null,
      mtbf_operating_minutes: row.mtbf_operating_minutes != null ? Number(row.mtbf_operating_minutes) : null,
      mtbf_elapsed_minutes: row.mtbf_elapsed_minutes != null ? Number(row.mtbf_elapsed_minutes) : null,
      mtbf_downtime_minutes: row.mtbf_downtime_minutes != null ? Number(row.mtbf_downtime_minutes) : null,
    });
  }
  return [...byAsset.values()];
}

function uniqueMtbf(downtime, assetId) {
  const rows = mtbfByMachine(downtime).filter((row) => Number.isFinite(row.mtbf_minutes));
  if (assetId) {
    const match = rows.find((row) => row.asset_id === assetId);
    return match ? Math.round(match.mtbf_minutes) : null;
  }
  if (!rows.length) return null;
  return Math.round(rows.reduce((s, row) => s + row.mtbf_minutes, 0) / rows.length);
}

function isWindowExplain(context) {
  return context.scope === 'downtime' || WINDOW_METRICS.has(context.metric);
}

function formulaFor(context) {
  const all = context.formula || {};
  if (context.metric === 'downtime_intervals') {
    return { downtime_intervals: 'Count of downtime records that overlap the selected window' };
  }
  if (context.metric === 'downtime') {
    return { downtime: 'Sum of downtime interval minutes in the selected window' };
  }
  if (context.metric === 'mtbf') {
    return { mtbf: all.mtbf || '(elapsed − downtime) ÷ failures' };
  }
  if (
    context.metric === 'availability' ||
    context.metric === 'machine_availability' ||
    context.metric === 'rolling_availability' ||
    context.scope === 'report'
  ) {
    return { availability: all.availability };
  }
  if (context.metric === 'performance') return { performance: all.performance };
  if (context.metric === 'quality' || context.metric === 'first_pass_yield' || context.metric === 'scrap_rate') {
    return { quality: all.quality };
  }
  if (context.metric === 'achievement') return { achievement: 'actual / target × 100' };
  if (context.metric === 'cycle_time') return { cycle_time: 'Average ideal cycle time on machines with production data' };
  return all;
}

async function loadDowntime({ orgId, assetId, assetIds, date, from, to }) {
  const fromTs = from || `${date} 00:00:00`;
  const toTs = to || `${date} 23:59:59`;
  const rows = await productionModel.listMachAvail({
    orgId,
    assetId: assetId || (assetIds?.length === 1 ? assetIds[0] : undefined),
    from: fromTs,
    to: toTs,
  });
  const filtered = assetIds?.length
    ? (rows || []).filter((r) => assetIds.includes(r.asset_id))
    : rows || [];
  return mapDowntime(filtered);
}

async function loadBreakdowns({ orgId, assetIds }) {
  if (!assetIds.length) return [];
  try {
    const { rows } = await getDbFromContext().query(
      `SELECT brd.abr_id, brd.asset_id, brd.status, brd.description, brd.created_on,
              COALESCE(NULLIF(BTRIM(a.text), ''), brd.asset_id) AS asset_name,
              brc.text AS reason
         FROM "tblAssetBRDet" brd
         LEFT JOIN "tblAssets" a ON a.asset_id = brd.asset_id
         LEFT JOIN "tblATBRReasonCodes" brc ON brc.atbrrc_id = brd.atbrrc_id
        WHERE brd.asset_id = ANY($1::text[])
          AND ($2::text IS NULL OR brd.org_id = $2 OR brd.org_id IS NULL)
        ORDER BY brd.created_on DESC NULLS LAST
        LIMIT 12`,
      [assetIds, orgId || null],
    );
    return rows.map((r) => ({
      abr_id: r.abr_id,
      asset_id: r.asset_id,
      asset_name: r.asset_name,
      status: r.status,
      reason: r.reason || null,
      description: r.description || null,
      created_on: r.created_on,
    }));
  } catch (_) {
    return [];
  }
}

function rollingStats(hours = []) {
  const vals = hours.map((h) => Number(h.oee)).filter((n) => Number.isFinite(n));
  if (!vals.length) return { rolling_min: null, rolling_max: null, rolling_latest: null };
  return {
    rolling_min: Math.min(...vals),
    rolling_max: Math.max(...vals),
    rolling_latest: vals[vals.length - 1],
  };
}

function compactFactsForLlm(context) {
  const downtime = (context.downtime || []).slice(0, 8).map((row) => ({
    asset_name: row.asset_name,
    reason: row.reason,
    minutes: row.minutes,
    open: row.open,
  }));
  const base = {
    metric: context.metric,
    title: context.title,
    scope: context.scope,
    from: context.from,
    to: context.to,
    line_name: context.line_name,
    asset_name: context.asset_name,
    formula: formulaFor(context),
  };

  if (isWindowExplain(context)) {
    const m = context.metrics || {};
    return {
      ...base,
      downtime_intervals: m.downtime_intervals ?? (context.downtime || []).length,
      downtime_minutes: m.downtime_minutes ?? null,
      machines_affected: m.machines_affected ?? null,
      mtbf_minutes: m.mtbf_minutes ?? null,
      mtbf_failures: m.mtbf_failures ?? null,
      mtbf_operating_minutes: m.mtbf_operating_minutes ?? null,
      mtbf_elapsed_minutes: m.mtbf_elapsed_minutes ?? null,
      mtbf_downtime_minutes: m.mtbf_downtime_minutes ?? null,
      mtbf_is_average: !!m.mtbf_is_average,
      mtbf_by_machine: m.mtbf_by_machine || [],
      downtime,
    };
  }

  return {
    ...base,
    date: context.date,
    shift_name: context.shift_name,
    has_production_data: context.has_production_data,
    metrics: context.metrics,
    downtime,
    alerts: (context.alerts || []).slice(0, 6).map((row) => ({
      asset_name: row.asset_name,
      condition: row.condition,
      value: row.value,
    })),
    breakdowns: (context.breakdowns || []).slice(0, 6).map((row) => ({
      asset_name: row.asset_name,
      reason: row.reason,
      status: row.status,
    })),
  };
}

function evidenceFrom(context) {
  const m = context.metrics || {};
  const rows = [];
  const push = (label, value) => {
    if (value == null || value === '') return;
    rows.push({ label, value: String(value) });
  };

  if (isWindowExplain(context)) {
    if (context.from || context.to) {
      push('Window', `${String(context.from || '').slice(0, 16)} → ${String(context.to || '').slice(0, 16)}`);
    } else {
      push('Date', context.date);
    }
    push('Line', context.line_name);
    push('Machine', context.asset_name);
    push('Downtime intervals', m.downtime_intervals ?? context.downtime?.length);
    push('Downtime minutes', m.downtime_minutes != null ? `${m.downtime_minutes} min` : null);
    push('Machines affected', m.machines_affected);
    if (context.metric === 'mtbf') {
      push(
        m.mtbf_is_average ? 'Average MTBF' : 'MTBF',
        m.mtbf_minutes != null ? `${m.mtbf_minutes} min` : 'Not available',
      );
      push('Failures', m.mtbf_failures);
      push('Operating minutes', m.mtbf_operating_minutes != null ? `${Math.round(m.mtbf_operating_minutes)} min` : null);
      push('Elapsed minutes', m.mtbf_elapsed_minutes != null ? `${Math.round(m.mtbf_elapsed_minutes)} min` : null);
    }
    return rows;
  }

  push('Date', context.date);
  if (context.from || context.to) {
    push('Window', `${String(context.from || '').slice(0, 16)} → ${String(context.to || '').slice(0, 16)}`);
  }
  push('Shift', context.shift_name);
  push('Line', context.line_name);
  push('Machine', context.asset_name);
  push('OEE', m.oee != null || m.overall_oee != null ? `${m.oee ?? m.overall_oee}%` : null);
  push('Availability', m.availability != null ? `${m.availability}%` : null);
  push('Performance', m.performance != null ? `${m.performance}%` : null);
  push('Quality', m.quality != null ? `${m.quality}%` : null);
  push('Machine availability', m.machine_availability != null ? `${m.machine_availability}%` : null);
  push('Target achievement', m.achievement_pct != null ? `${m.achievement_pct}%` : null);
  push('Actual / Target', m.actual != null ? `${m.actual} / ${m.target ?? 0}` : null);
  push('Cycle time', m.cycle_time_avg != null ? `${m.cycle_time_avg} min` : null);
  push('Scrap rate', m.scrap_rate != null ? `${m.scrap_rate}%` : null);
  push('First pass yield', m.first_pass_yield != null ? `${m.first_pass_yield}%` : null);
  push('Downtime intervals', context.downtime?.length);
  push('Downtime minutes', m.downtime_minutes != null ? `${m.downtime_minutes} min` : null);
  push('MTBF', m.mtbf_minutes != null ? `${m.mtbf_minutes} min` : null);
  push('Rolling latest', m.rolling_latest != null ? `${m.rolling_latest}%` : null);
  push('Open CBM alerts', context.alerts?.length);
  push('Recent breakdowns', context.breakdowns?.length);
  return rows;
}

async function overlayReportMetrics({ orgId, body, metrics }) {
  const lineId = body.filter_line_id || body.line_id || undefined;
  if (body.report_view === 'shift-wise') {
    const report = await productionModel.shiftWiseReport({
      orgId,
      date: body.date,
      lineId,
    });
    const rows = report?.rows || [];
    const avg = rows.length
      ? rows.reduce((s, r) => s + (Number(r.shiftwise_availability) || 0), 0) / rows.length
      : null;
    const downtimeMinutes = rows.reduce((s, r) => s + (Number(r.downtime_minutes) || 0), 0);
    return {
      metrics: {
        ...metrics,
        availability: avg == null ? metrics.availability : Math.round(avg * 10) / 10,
        machine_availability: avg == null ? metrics.machine_availability : Math.round(avg * 10) / 10,
        downtime_minutes: Math.round(downtimeMinutes),
        report_shifts: rows.length,
      },
      title: 'Shift-wise availability',
    };
  }

  const from = (body.from || body.date).slice(0, 10);
  const to = (body.to || body.date).slice(0, 10);
  const report = await productionModel.dayWiseReport({ orgId, from, to, lineId });
  const rows = report?.rows || [];
  const avg = rows.length
    ? rows.reduce((s, r) => s + (Number(r.daywise_availability) || 0), 0) / rows.length
    : null;
  const downtimeMinutes = rows.reduce((s, r) => s + (Number(r.downtime_minutes) || 0), 0);
  return {
    metrics: {
      ...metrics,
      availability: avg == null ? metrics.availability : Math.round(avg * 10) / 10,
      machine_availability: avg == null ? metrics.machine_availability : Math.round(avg * 10) / 10,
      downtime_minutes: Math.round(downtimeMinutes),
      report_days: rows.length,
    },
    title: 'Day-wise availability',
    from,
    to,
  };
}

async function buildContext({ orgId, body }) {
  const date = body.date;
  const dashboard = await productionModel.getDashboard({
    orgId,
    lineId: body.filter_line_id || undefined,
    date,
    shiftId: body.shift_id || undefined,
  });

  const { scope, metric } = body;
  const assetId = body.asset_id;
  const lineId = body.line_id;

  let title = METRIC_TITLES[metric] || 'Production metric';
  let metrics = {
    overall_oee: dashboard.summary?.overall_oee,
    oee: dashboard.summary?.overall_oee,
    availability: dashboard.summary?.availability,
    performance: dashboard.summary?.performance,
    quality: dashboard.summary?.quality,
    actual: dashboard.production_kpi?.actual,
    target: dashboard.production_kpi?.target,
    achievement_pct: dashboard.production_kpi?.achievement_pct,
    cycle_time_avg: dashboard.production_kpi?.cycle_time_avg,
    machine_availability: dashboard.production_kpi?.machine_availability,
    first_pass_yield: dashboard.production_kpi?.first_pass_yield,
    scrap_rate: dashboard.production_kpi?.scrap_rate,
    ...rollingStats(dashboard.oee_12h || []),
  };
  let assetName = null;
  let lineName = null;
  let hasProductionData = (dashboard.summary?.machines_with_production || 0) > 0;
  let windowFrom = body.from;
  let windowTo = body.to;

  if (scope === 'machine' && assetId) {
    const found = findMachine(dashboard, assetId);
    if (!found.machine) {
      const err = new Error('Machine not found on the selected dashboard filters');
      err.status = 404;
      throw err;
    }
    title = `${found.machine.asset_name} · OEE`;
    assetName = found.machine.asset_name;
    lineName = found.line?.line_name || null;
    hasProductionData = found.machine.has_production_data !== false;
    metrics = {
      ...metrics,
      oee: found.machine.oee ?? null,
      overall_oee: found.machine.oee ?? null,
      availability: found.machine.availability,
      performance: found.machine.performance ?? null,
      quality: found.machine.quality ?? null,
      actual: found.machine.actual_prod,
      target: found.machine.target_prod,
      defective: found.machine.defective_prod,
    };
  } else if (scope === 'line' && lineId) {
    const line = findLine(dashboard, lineId);
    if (!line) {
      const err = new Error('Line not found on the selected dashboard filters');
      err.status = 404;
      throw err;
    }
    title = `${line.line_name} · Line OEE`;
    lineName = line.line_name;
    metrics = {
      ...metrics,
      oee: line.line_oee,
      availability: line.production?.availability,
      performance: line.production?.performance,
      quality: line.production?.quality,
      actual: line.production?.actual,
      target: line.production?.target,
      defective: line.production?.defective,
      scrap_rate: line.production?.scrap_rate,
      achievement_pct: line.production?.achievement_pct,
    };
  } else if (scope === 'metric' || scope === 'report') {
    title = METRIC_TITLES[metric] || title;
  }

  let assetIds = collectAssetIds(dashboard, {
    assetId,
    lineId: lineId || body.filter_line_id,
  });

  let downtime = [];
  const useWindow = scope === 'downtime' || scope === 'report' || metric === 'mtbf' || metric === 'downtime' || metric === 'downtime_intervals' || body.from || body.to;

  if (useWindow) {
    const from = body.from || `${date} 00:00:00`;
    const to = body.to || `${date} 23:59:59`;
    windowFrom = from;
    windowTo = to;
    downtime = await loadDowntime({
      orgId,
      assetId: assetId || undefined,
      assetIds: assetId
        ? [assetId]
        : (lineId || body.filter_line_id ? assetIds : null),
      date,
      from,
      to,
    });
    if (!assetId) {
      const idsFromDown = [...new Set(downtime.map((d) => d.asset_id))];
      if (idsFromDown.length) assetIds = idsFromDown;
    }
    const totalMins = downtime.reduce((s, d) => s + (d.minutes || 0), 0);
    const mtbfRows = mtbfByMachine(downtime);
    const selectedMtbf = assetId
      ? mtbfRows.find((row) => row.asset_id === assetId) || mtbfRows[0] || null
      : mtbfRows.length === 1
        ? mtbfRows[0]
        : null;
    metrics = {
      ...metrics,
      downtime_intervals: downtime.length,
      downtime_minutes: Math.round(totalMins),
      machines_affected: new Set(downtime.map((d) => d.asset_id).filter(Boolean)).size,
      mtbf_minutes: uniqueMtbf(downtime, assetId),
      mtbf_is_average: !assetId && mtbfRows.filter((row) => row.mtbf_minutes != null).length > 1,
      mtbf_by_machine: mtbfRows,
      mtbf_failures: selectedMtbf?.mtbf_failures ?? (downtime.length || null),
      mtbf_operating_minutes: selectedMtbf?.mtbf_operating_minutes ?? null,
      mtbf_elapsed_minutes: selectedMtbf?.mtbf_elapsed_minutes ?? null,
      mtbf_downtime_minutes: selectedMtbf?.mtbf_downtime_minutes ?? null,
    };
    if (metric === 'mtbf') title = assetName ? `${assetName} · MTBF` : 'MTBF';
    else if (metric === 'downtime_intervals') title = 'Downtime intervals';
    else if (scope === 'downtime' || metric === 'downtime') title = 'Machine downtime';
  } else {
    downtime = await loadDowntime({ orgId, assetId, assetIds, date });
  }

  if (scope === 'report') {
    const overlay = await overlayReportMetrics({ orgId, body, metrics });
    metrics = overlay.metrics;
    title = overlay.title;
    if (overlay.from) windowFrom = overlay.from;
    if (overlay.to) windowTo = overlay.to;
  }

  const alerts = (dashboard.top_alerts || []).filter((a) =>
    assetIds.length ? assetIds.includes(a.asset_id) : true,
  );
  const breakdowns = await loadBreakdowns({ orgId, assetIds });

  return {
    scope,
    metric,
    title,
    date,
    from: windowFrom || null,
    to: windowTo || null,
    shift_name: dashboard.shift?.shift_name || null,
    line_name: lineName,
    asset_name: assetName,
    has_production_data: hasProductionData,
    opc_connected: !!dashboard.opc_connected,
    metrics,
    downtime,
    alerts,
    breakdowns,
    rolling_hours: (dashboard.oee_12h || []).slice(-12),
    formula: {
      availability: '(planned − downtime) / planned × 100',
      performance: '(ideal cycle time × actual) / available minutes × 100',
      quality: '(actual − defective) / actual × 100',
      oee: 'Availability × Performance × Quality',
      mtbf: '(elapsed − downtime) ÷ failures',
    },
  };
}

function collectAllowedPercents(context) {
  const allowed = new Set([0, 100]);
  const add = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    allowed.add(Math.round(n));
    allowed.add(Number(n.toFixed(1)));
    allowed.add(Number(n.toFixed(2)));
  };
  const walk = (value) => {
    if (typeof value === 'number') add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(context.metrics);
  walk(context.rolling_hours);
  (context.downtime || []).forEach((row) => add(row.minutes));
  return allowed;
}

function narrativeText(narrative) {
  return [narrative.plain_summary, ...(narrative.why || []), ...(narrative.suggested_checks || [])].join(' ');
}

function normalizeNarrativeText(text) {
  return String(text || '').replace(/(\d),(?=\d{3}\b)/g, '$1');
}

function mentionsNumber(text, value) {
  if (value == null || value === '') return false;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return false;
  return new RegExp(`\\b${n}\\b`).test(normalizeNarrativeText(text));
}

function groundingFailure(narrative, context) {
  const text = normalizeNarrativeText(narrativeText(narrative));
  const allowed = collectAllowedPercents(context);
  const percents = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
  if (!percents.every((p) => [...allowed].some((a) => Math.abs(a - p) < 0.2))) {
    return 'invented percent';
  }

  const metrics = context.metrics || {};
  const downtime = context.downtime || [];
  const missingClaim =
    /\b(not (entered|provided|available|calculated)|cannot be calculated|data is missing|is missing|are missing)\b/i.test(
      text,
    );

  if (context.metric === 'downtime_intervals' || context.metric === 'downtime' || context.metric === 'mtbf') {
    if (/\b(oee|overall equipment effectiveness|performance|quality|scrap rate|first[- ]pass yield|target achievement)\b/i.test(text)) {
      return 'off-metric OEE claim';
    }
  }

  if (context.metric === 'downtime_intervals') {
    if (!mentionsNumber(text, downtime.length)) return 'missing interval count';
    if (missingClaim) return 'false missing-data claim';
    for (const match of text.matchAll(/\b(\d+)\s+(?:downtime\s+)?intervals?\b/gi)) {
      if (Number(match[1]) !== downtime.length) return 'wrong interval count';
    }
  }

  if (context.metric === 'downtime') {
    if (metrics.downtime_minutes != null && !mentionsNumber(text, metrics.downtime_minutes)) {
      return 'missing downtime minutes';
    }
    if (metrics.downtime_minutes != null && missingClaim) return 'false missing-data claim';
    for (const match of text.matchAll(/\b(\d+)(?:\s+|-)minutes?\b/gi)) {
      const n = Number(match[1]);
      const allowedMins = new Set(
        [metrics.downtime_minutes, metrics.mtbf_minutes, ...downtime.map((row) => row.minutes)]
          .filter((v) => v != null)
          .map((v) => Math.round(Number(v))),
      );
      if (!allowedMins.has(n) && n !== downtime.length) return 'wrong minute value';
    }
  }

  if (context.metric === 'mtbf') {
    if (metrics.mtbf_minutes != null) {
      if (!mentionsNumber(text, metrics.mtbf_minutes)) return 'missing MTBF minutes';
      if (missingClaim) return 'false missing-data claim';
      if (/\b(no failures|failures? (are|is) missing|0 failures)\b/i.test(text)) {
        return 'false missing failures';
      }
    } else if (!/\b(not available|no downtime|no failures|cannot be calculated)\b/i.test(text)) {
      return 'MTBF missing but narrative did not say so';
    }
  }

  if (
    !isWindowExplain(context) &&
    context.has_production_data &&
    metrics.oee != null &&
    /\b(production (data|counts) (is|are|was|were) not entered|no production data)\b/i.test(text)
  ) {
    return 'false missing production claim';
  }

  return null;
}

function isNarrativeGrounded(narrative, context) {
  return !groundingFailure(narrative, context);
}

function sanitizeNarrative(json, fallback, context) {
  const why = Array.isArray(json?.why) ? json.why.map((x) => String(x)).filter(Boolean) : [];
  const checks = Array.isArray(json?.suggested_checks)
    ? json.suggested_checks.map((x) => String(x)).filter(Boolean)
    : [];
  const summary = String(json?.plain_summary || '').trim();
  if (!summary) return { narrative: fallback, grounded: false, reason: 'empty summary' };
  const narrative = {
    title: String(json?.title || fallback.title).slice(0, 120),
    plain_summary: summary.slice(0, 900),
    why: (why.length ? why : fallback.why).slice(0, 5),
    suggested_checks: (checks.length ? checks : fallback.suggested_checks).slice(0, 4),
  };
  const reason = groundingFailure(narrative, context);
  if (reason) {
    return { narrative: fallback, grounded: false, reason };
  }
  return { narrative, grounded: true };
}

async function explainOee({ orgId, userId, body }) {
  const clean = normalizeBody(body || {});
  const cacheKey = requestCacheKey(orgId, clean);
  const cached = cacheGet(cacheKey);
  if (cached) return { ...cached, cached: true };

  rateLimit(`${orgId || 'org'}:${userId || 'user'}`);

  const context = await buildContext({ orgId, body: clean });

  const fallback = explainFromFacts(context);
  let narrative = fallback;
  let source = 'rules';
  let model = null;

  if (isLlmEnabled()) {
    try {
      const windowExplain = isWindowExplain(context);
      const result = await completeJson({
        system: [
          'Explain only the metric in facts.metric and facts.title, using ONLY the JSON facts.',
          'Never invent names, percents, counts, reasons, or missing data.',
          'Copy every number exactly as given. Do not add thousand separators and do not calculate a new percent.',
          'If a number is present in the facts, that data is entered. Do not say it is missing or cannot be calculated.',
          windowExplain
            ? 'This is a downtime-window question. Do not mention OEE, performance, quality, scrap, yield, or production counts. Stay on the selected from/to window.'
            : 'Copy a percent only if that exact value is in the facts. Counts such as actual or target are not percents.',
          context.metric === 'downtime_intervals'
            ? 'State the exact downtime_intervals count, the machines, and the reasons in the window.'
            : '',
          context.metric === 'downtime'
            ? 'State the exact downtime_minutes total and the intervals that make that total.'
            : '',
          context.metric === 'mtbf'
            ? 'State the exact mtbf_minutes value. If mtbf_minutes is present, MTBF was calculated from operating minutes and failures. Do not say failures are missing.'
            : '',
          'Keep it short and do not repeat sentences.',
          'Return one JSON object only: {"title":"","plain_summary":"","why":["",""],"suggested_checks":["",""]}.',
          'plain_summary: 2-3 short sentences. why: 3 bullets. suggested_checks: 2 bullets.',
        ]
          .filter(Boolean)
          .join(' '),
        user: JSON.stringify({
          question: clean.question || `Explain ${context.title} and why it looks this way.`,
          facts: compactFactsForLlm(context),
        }),
      });
      const checked = sanitizeNarrative(result.json, fallback, context);
      if (checked.grounded) {
        narrative = checked.narrative;
        source = 'llm';
        model = result.model;
      } else {
        console.warn('[oeeExplain] LLM narrative was ungrounded; using rules fallback:', checked.reason || 'ungrounded');
      }
    } catch (err) {
      console.warn('[oeeExplain] LLM failed, using rules fallback:', err.message || 'LLM unavailable');
    }
  }

  const payload = {
    title: context.title || narrative.title,
    plain_summary: narrative.plain_summary,
    why: narrative.why,
    suggested_checks: narrative.suggested_checks,
    evidence: evidenceFrom(context),
    history: {
      downtime: context.downtime.slice(0, 8),
      breakdowns: isWindowExplain(context) ? [] : context.breakdowns.slice(0, 6),
      alerts: isWindowExplain(context) ? [] : context.alerts.slice(0, 6),
    },
    formula: formulaFor(context),
    source,
    model,
    llm_configured: isLlmEnabled(),
    cached: false,
    disclaimer:
      'Figures come from ALM production, downtime, CBM and breakdown records. This explanation supports investigation; it does not replace shop-floor checks.',
  };

  cacheSet(cacheKey, payload);
  return payload;
}

async function getExplainStatus() {
  const cfg = getLlmConfig();
  const local = cfg.provider === 'local' ? await pingLocalRuntime() : { reachable: null, models: [] };
  return {
    llm_configured: isLlmEnabled(),
    provider: cfg.provider,
    model: cfg.model,
    runtime_reachable: local.reachable,
    runtime_models: local.models,
    fallback: 'rules',
  };
}

module.exports = {
  explainOee,
  getExplainStatus,
  isNarrativeGrounded,
  groundingFailure,
};
