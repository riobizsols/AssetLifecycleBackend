/**
 * Spare restock watch — often-moving (Fast) + category min/reorder levels.
 * Scans on-hand vs thresholds, persists OPEN alerts, clears when stock recovers.
 */
const { getDbFromContext } = require('../utils/dbContext');
const spareForecastService = require('./spareForecastService');
const stockStatusNotifyModel = require('../models/stockStatusNotifyModel');
const { generateCustomId } = require('../utils/idGenerator');

function getDb() {
  return getDbFromContext();
}

function numOrNull(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

let ensurePromise = null;
async function ensureRestockAlertTable() {
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    const db = getDb();
    await db.query(`
      CREATE TABLE IF NOT EXISTS "tblSpareRestockAlert" (
        alert_id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        spc_id TEXT NOT NULL,
        severity TEXT NOT NULL,
        on_hand INTEGER NOT NULL DEFAULT 0,
        minimum_stock NUMERIC,
        re_order_level NUMERIC,
        fsn_class TEXT,
        suggested_qty INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'OPEN',
        first_seen_on TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_on TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        acked_on TIMESTAMPTZ,
        acked_by TEXT,
        UNIQUE (org_id, spc_id)
      )
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_spare_restock_alert_org_status
        ON "tblSpareRestockAlert" (org_id, status, severity)
    `);
  })().catch((err) => {
    ensurePromise = null;
    throw err;
  });
  return ensurePromise;
}

/**
 * Live evaluate which categories need restock intimation.
 */
async function evaluateRestockNeeds(opts = {}) {
  const db = getDb();
  const orgId = opts.orgId;
  const thresholdDays = Math.max(1, parseInt(opts.thresholdDays, 10) || 180);
  const params = [orgId, thresholdDays];
  let branchSql = '';
  if (opts.branchId && !opts.hasSuperAccess) {
    params.push(opts.branchId);
    branchSql = ` AND (c.branch_id IS NULL OR c.branch_id = $${params.length})`;
  }

  const { rows: catRows } = await db.query(
    `
    WITH stock AS (
      SELECT
        ind.spc_id,
        COUNT(*) FILTER (WHERE COALESCE(ind.is_used, 0) = 0)::int AS on_hand
      FROM "tblSPIndDet" ind
      WHERE ind.org_id = $1 AND ind.spc_id IS NOT NULL
      GROUP BY ind.spc_id
    ),
    last_issue AS (
      SELECT
        COALESCE(
          NULLIF(BTRIM((CASE
            WHEN si.remarks ~ '^\\s*\\{' THEN si.remarks::json->>'spc_id'
            ELSE NULL
          END)), ''),
          ind.spc_id
        ) AS spc_id,
        MAX(si.created_on) FILTER (WHERE si.status = 'IE') AS last_issue_on
      FROM "tblSpareIssue" si
      LEFT JOIN "tblSPIndDet" ind ON ind.spid_id = si.spid_id
      WHERE si.org_id = $1
      GROUP BY 1
    )
    SELECT
      c.spc_id AS part_code,
      COALESCE(c.text, c.spc_id) AS description,
      COALESCE(NULLIF(BTRIM(c.uom), ''), u.uom) AS uom,
      c.minimum_stock,
      c.re_order_level,
      COALESCE(s.on_hand, 0)::int AS on_hand,
      li.last_issue_on::date AS last_consumption_date,
      CASE
        WHEN li.last_issue_on IS NULL THEN NULL
        ELSE (CURRENT_DATE - li.last_issue_on::date)
      END AS days_since_last_consumption,
      CASE
        WHEN li.last_issue_on IS NULL THEN 'Non-moving'
        WHEN (CURRENT_DATE - li.last_issue_on::date) > $2 THEN 'Non-moving'
        WHEN (CURRENT_DATE - li.last_issue_on::date) > GREATEST(30, ($2::int / 2)) THEN 'Slow'
        ELSE 'Fast'
      END AS fsn_class
    FROM "tblSPCategory" c
    LEFT JOIN stock s ON s.spc_id = c.spc_id
    LEFT JOIN last_issue li ON li.spc_id = c.spc_id
    LEFT JOIN "tblUom" u ON u.uom_id = NULLIF(BTRIM(c.uom), '')
    WHERE c.org_id = $1
      AND COALESCE(c.int_status, 1) = 1
      ${branchSql}
    ORDER BY c.text ASC NULLS LAST
    `,
    params,
  );

  // Forecast risk for Fast movers without configured levels
  let forecastByPart = new Map();
  try {
    const forecast = await spareForecastService.getSparePartForecast({
      orgId,
      thresholdDays,
      branchId: opts.branchId || null,
      hasSuperAccess: Boolean(opts.hasSuperAccess),
    });
    for (const r of forecast.rows || []) {
      forecastByPart.set(String(r.part_code), r);
    }
  } catch (_) {
    forecastByPart = new Map();
  }

  const alerts = [];
  for (const row of catRows) {
    const onHand = Number(row.on_hand) || 0;
    const minStock = numOrNull(row.minimum_stock);
    const reorder = numOrNull(row.re_order_level);
    const fsn = row.fsn_class || 'Non-moving';
    const fc = forecastByPart.get(String(row.part_code));
    const reasons = [];
    let severity = null;

    if (onHand <= 0) {
      severity = 'critical';
      reasons.push('Out of stock');
    } else if (minStock != null && minStock > 0 && onHand <= minStock) {
      severity = 'critical';
      reasons.push(`At/below minimum stock (${onHand} ≤ ${minStock})`);
    } else if (reorder != null && reorder > 0 && onHand <= reorder) {
      severity = 'warn';
      reasons.push(`At/below reorder level (${onHand} ≤ ${reorder})`);
    }

    // Often-moving (Fast) with forecast Critical/High and no level hit yet
    if (
      !severity &&
      fsn === 'Fast' &&
      fc &&
      (fc.stockout_risk === 'Critical' || fc.stockout_risk === 'High') &&
      Number(fc.suggested_reorder_qty || 0) > 0
    ) {
      severity = fc.stockout_risk === 'Critical' ? 'critical' : 'warn';
      reasons.push(
        `Fast-moving: ${fc.stockout_risk} stockout risk (cover ${fc.days_of_cover ?? 'n/a'}d)`,
      );
    }

    if (!severity) continue;

    const target =
      minStock != null && minStock > 0
        ? minStock
        : reorder != null && reorder > 0
          ? reorder
          : Number(fc?.forecast_90 || 0);
    const suggestedQty = Math.max(
      0,
      Math.ceil(target - onHand),
      Number(fc?.suggested_reorder_qty || 0),
    );

    alerts.push({
      part_code: row.part_code,
      description: row.description,
      uom: row.uom,
      on_hand: onHand,
      minimum_stock: minStock,
      re_order_level: reorder,
      fsn_class: fsn,
      stockout_risk: fc?.stockout_risk || null,
      days_of_cover: fc?.days_of_cover ?? null,
      suggested_qty: suggestedQty,
      severity,
      reason: reasons.join('; '),
      last_consumption_date: row.last_consumption_date,
      days_since_last_consumption: row.days_since_last_consumption,
    });
  }

  const severityOrder = { critical: 0, warn: 1 };
  alerts.sort(
    (a, b) =>
      (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9) ||
      (a.fsn_class === 'Fast' ? 0 : 1) - (b.fsn_class === 'Fast' ? 0 : 1) ||
      a.on_hand - b.on_hand ||
      String(a.description || '').localeCompare(String(b.description || '')),
  );

  const summary = {
    total: alerts.length,
    critical: alerts.filter((a) => a.severity === 'critical').length,
    warn: alerts.filter((a) => a.severity === 'warn').length,
    fast: alerts.filter((a) => a.fsn_class === 'Fast').length,
    suggested_qty_sum: alerts.reduce((s, a) => s + (a.suggested_qty || 0), 0),
  };

  return { rows: alerts, summary, thresholdDays };
}

/**
 * Persist evaluated alerts: upsert OPEN, clear recovered, keep ACKED until stock recovers.
 */
async function syncRestockAlerts(opts = {}) {
  await ensureRestockAlertTable();
  const db = getDb();
  const orgId = opts.orgId;
  const evaluated = await evaluateRestockNeeds(opts);
  const nowIds = new Set(evaluated.rows.map((r) => String(r.part_code)));

  for (const row of evaluated.rows) {
    const existing = await db.query(
      `SELECT alert_id, status FROM "tblSpareRestockAlert" WHERE org_id = $1 AND spc_id = $2`,
      [orgId, row.part_code],
    );
    if (existing.rows.length) {
      const prev = existing.rows[0];
      const nextStatus = prev.status === 'ACKED' ? 'ACKED' : 'OPEN';
      await db.query(
        `
        UPDATE "tblSpareRestockAlert"
           SET severity = $3,
               on_hand = $4,
               minimum_stock = $5,
               re_order_level = $6,
               fsn_class = $7,
               suggested_qty = $8,
               reason = $9,
               status = $10,
               last_seen_on = NOW(),
               acked_on = CASE WHEN $10 = 'OPEN' THEN NULL ELSE acked_on END,
               acked_by = CASE WHEN $10 = 'OPEN' THEN NULL ELSE acked_by END
         WHERE org_id = $1 AND spc_id = $2
        `,
        [
          orgId,
          row.part_code,
          row.severity,
          row.on_hand,
          row.minimum_stock,
          row.re_order_level,
          row.fsn_class,
          row.suggested_qty,
          row.reason,
          nextStatus,
        ],
      );
    } else {
      let alertId;
      try {
        alertId = await generateCustomId('spare_restock_alert', 4);
      } catch (_) {
        alertId = `SRA${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1000)}`;
      }
      await db.query(
        `
        INSERT INTO "tblSpareRestockAlert"
          (alert_id, org_id, spc_id, severity, on_hand, minimum_stock, re_order_level,
           fsn_class, suggested_qty, reason, status, first_seen_on, last_seen_on)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'OPEN',NOW(),NOW())
        `,
        [
          alertId,
          orgId,
          row.part_code,
          row.severity,
          row.on_hand,
          row.minimum_stock,
          row.re_order_level,
          row.fsn_class,
          row.suggested_qty,
          row.reason,
        ],
      );
    }
  }

  // Clear alerts that recovered
  const openRows = await db.query(
    `SELECT spc_id FROM "tblSpareRestockAlert" WHERE org_id = $1 AND status IN ('OPEN','ACKED')`,
    [orgId],
  );
  for (const r of openRows.rows) {
    if (!nowIds.has(String(r.spc_id))) {
      await db.query(
        `
        UPDATE "tblSpareRestockAlert"
           SET status = 'CLEARED', last_seen_on = NOW(), reason = COALESCE(reason,'') || ' · stock recovered'
         WHERE org_id = $1 AND spc_id = $2 AND status IN ('OPEN','ACKED')
        `,
        [orgId, r.spc_id],
      );
    }
  }

  // Push / inbox notifications for Fast movers at reorder + min / out-of-stock
  let notifications = null;
  try {
    notifications = await stockStatusNotifyModel.ensureStockStatusNotificationsForOrg({
      orgId,
    });
  } catch (err) {
    console.warn('[SpareRestock] stock notification sync skipped:', err.message);
  }

  const alerts = await getRestockAlerts({ ...opts, sync: false });
  return { ...alerts, notifications };
}

async function getRestockAlerts(opts = {}) {
  await ensureRestockAlertTable();
  if (opts.sync !== false) {
    return syncRestockAlerts(opts);
  }

  const db = getDb();
  const orgId = opts.orgId;
  const statusFilter = String(opts.status || 'OPEN,ACKED')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  const { rows } = await db.query(
    `
    SELECT
      a.alert_id,
      a.spc_id AS part_code,
      COALESCE(c.text, a.spc_id) AS description,
      COALESCE(NULLIF(BTRIM(c.uom), ''), a.fsn_class) AS uom_hint,
      c.uom,
      a.severity,
      a.on_hand,
      a.minimum_stock,
      a.re_order_level,
      a.fsn_class,
      a.suggested_qty,
      a.reason,
      a.status,
      a.first_seen_on,
      a.last_seen_on,
      a.acked_on,
      a.acked_by
    FROM "tblSpareRestockAlert" a
    LEFT JOIN "tblSPCategory" c ON c.spc_id = a.spc_id AND c.org_id = a.org_id
    WHERE a.org_id = $1
      AND a.status = ANY($2::text[])
    ORDER BY
      CASE a.severity WHEN 'critical' THEN 0 ELSE 1 END,
      CASE a.fsn_class WHEN 'Fast' THEN 0 WHEN 'Slow' THEN 1 ELSE 2 END,
      a.on_hand ASC,
      a.last_seen_on DESC
    `,
    [orgId, statusFilter],
  );

  const mapped = rows.map((r) => ({
    alert_id: r.alert_id,
    part_code: r.part_code,
    description: r.description,
    uom: r.uom,
    severity: r.severity,
    on_hand: Number(r.on_hand) || 0,
    minimum_stock: numOrNull(r.minimum_stock),
    re_order_level: numOrNull(r.re_order_level),
    fsn_class: r.fsn_class,
    suggested_qty: Number(r.suggested_qty) || 0,
    reason: r.reason,
    status: r.status,
    first_seen_on: r.first_seen_on,
    last_seen_on: r.last_seen_on,
    acked_on: r.acked_on,
    acked_by: r.acked_by,
  }));

  const summary = {
    total: mapped.length,
    critical: mapped.filter((a) => a.severity === 'critical').length,
    warn: mapped.filter((a) => a.severity === 'warn').length,
    fast: mapped.filter((a) => a.fsn_class === 'Fast').length,
    open: mapped.filter((a) => a.status === 'OPEN').length,
    acked: mapped.filter((a) => a.status === 'ACKED').length,
    suggested_qty_sum: mapped.reduce((s, a) => s + (a.suggested_qty || 0), 0),
  };

  return { rows: mapped, summary, thresholdDays: opts.thresholdDays || 180 };
}

async function acknowledgeRestockAlert({ orgId, alertId, userId }) {
  await ensureRestockAlertTable();
  const db = getDb();
  const { rows } = await db.query(
    `
    UPDATE "tblSpareRestockAlert"
       SET status = 'ACKED', acked_on = NOW(), acked_by = $3, last_seen_on = NOW()
     WHERE org_id = $1 AND alert_id = $2 AND status = 'OPEN'
     RETURNING *
    `,
    [orgId, alertId, userId || null],
  );
  if (!rows.length) {
    return { ok: false, error: 'Alert not found or already handled' };
  }
  return { ok: true, alert: rows[0] };
}

async function getOpenRestockCount(orgId) {
  try {
    await ensureRestockAlertTable();
    const db = getDb();
    const { rows } = await db.query(
      `
      SELECT COUNT(*)::int AS qty
        FROM "tblSpareRestockAlert"
       WHERE org_id = $1 AND status = 'OPEN'
      `,
      [orgId],
    );
    return rows[0]?.qty || 0;
  } catch (_) {
    return 0;
  }
}

module.exports = {
  evaluateRestockNeeds,
  syncRestockAlerts,
  getRestockAlerts,
  acknowledgeRestockAlert,
  getOpenRestockCount,
  ensureRestockAlertTable,
};
