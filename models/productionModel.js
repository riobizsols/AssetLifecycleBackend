const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId } = require('../utils/idGenerator');
const { ensureProductionSchema } = require('../utils/ensureProductionSchema');
const oee = require('../services/oeeCalculator');
const {
  formatIstTimestamp,
  todayIstDate,
  toIstDateString,
  parseIstTimestamp,
  IST_TZ,
} = require('../utils/istTime');

const getDb = () => getDbFromContext();

async function ensure() {
  await ensureProductionSchema(getDb());
}

const orgFilter = (alias, orgId, params) => {
  if (!orgId) return { sql: '', params };
  params.push(orgId);
  return { sql: ` AND ${alias}.org_id = $${params.length}`, params };
};

/** IST wall-clock timestamp for Postgres `timestamp` columns (production uses IST). */
function formatLocalSqlTimestamp(value) {
  return formatIstTimestamp(value instanceof Date ? value : new Date(value));
}

/** Calendar date YYYY-MM-DD in IST. */
function localDateISO(value = new Date()) {
  if (value == null) return todayIstDate();
  if (value instanceof Date) return toIstDateString(value) || todayIstDate();
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return toIstDateString(s) || todayIstDate();
}

/** IST hour label HH:00 for a Date. */
function istHourLabel(value) {
  const d = value instanceof Date ? value : new Date(value);
  const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TZ,
    hour: '2-digit',
    hour12: false,
  }).format(d);
  return `${hour === '24' ? '00' : hour}:00`;
}

/**
 * Align to the start of the current IST hour as an absolute Date, then step by hours.
 */
function istHourFloor(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  let hour = get('hour');
  if (hour === '24') hour = '00';
  return parseIstTimestamp(`${get('year')}-${get('month')}-${get('day')} ${hour}:00:00`);
}

/** Normalize tblMachAvail rows so naive timestamps are treated as IST wall-clock. */
function normalizeBreaksIst(rows) {
  return (rows || []).map((b) => ({
    ...b,
    break_start: parseIstTimestamp(b.break_start) || b.break_start,
    break_end: b.break_end == null ? null : parseIstTimestamp(b.break_end) || b.break_end,
  }));
}

/**
 * Pick the best production row for an asset on the dashboard date.
 * Prefer exact shift, then unassigned, then any row for that date
 * (so P/Q still show when counts were saved under another shift).
 */
function pickProductionRow(rowsForAsset, selectedShiftId) {
  if (!rowsForAsset?.length) return null;
  if (selectedShiftId) {
    const exact = rowsForAsset.find((p) => p.shift_id === selectedShiftId);
    if (exact) return exact;
    const unassigned = rowsForAsset.find((p) => !p.shift_id);
    if (unassigned) return unassigned;
  }
  return rowsForAsset[0];
}

function hasProductionCounts(pd) {
  return pd && (pd.actual_prod != null || pd.ideal_cycle_time != null);
}

/* -------------------- Shifts -------------------- */
exports.listShifts = async (orgId) => {
  await ensure();
  const params = [];
  const f = orgFilter('s', orgId, params);
  const { rows } = await getDb().query(
    `SELECT s.* FROM "tblShifts" s
     WHERE COALESCE(s.int_status, 1) = 1 ${f.sql}
     ORDER BY s.shift_start_time ASC`,
    params,
  );
  return rows;
};

exports.createShift = async ({ shift_name, shift_start_time, shift_end_time, org_id, user_id }) => {
  await ensure();
  const shift_id = await generateCustomId('shift', 3);
  await getDb().query(
    `INSERT INTO "tblShifts"
       (shift_id, shift_name, shift_start_time, shift_end_time, org_id, int_status, created_by, created_on, changed_by, changed_on)
     VALUES ($1,$2,$3::time,$4::time,$5,1,$6,NOW(),$6,NOW())`,
    [shift_id, shift_name, shift_start_time, shift_end_time, org_id, user_id],
  );
  return exports.getShift(shift_id, org_id);
};

exports.getShift = async (shiftId, orgId) => {
  await ensure();
  const params = [shiftId];
  const f = orgFilter('s', orgId, params);
  const { rows } = await getDb().query(
    `SELECT s.* FROM "tblShifts" s WHERE s.shift_id = $1 ${f.sql}`,
    params,
  );
  return rows[0] || null;
};

exports.updateShift = async (shiftId, { shift_name, shift_start_time, shift_end_time, int_status, org_id, user_id }) => {
  await ensure();
  await getDb().query(
    `UPDATE "tblShifts" SET
       shift_name = COALESCE($2, shift_name),
       shift_start_time = COALESCE($3::time, shift_start_time),
       shift_end_time = COALESCE($4::time, shift_end_time),
       int_status = COALESCE($5, int_status),
       changed_by = $6, changed_on = NOW()
     WHERE shift_id = $1 AND ($7::text IS NULL OR org_id = $7)`,
    [shiftId, shift_name, shift_start_time, shift_end_time, int_status, user_id, org_id || null],
  );
  return exports.getShift(shiftId, org_id);
};

exports.deleteShift = async (shiftId, orgId) => {
  await ensure();
  await getDb().query(
    `UPDATE "tblShifts" SET int_status = 0, changed_on = NOW()
     WHERE shift_id = $1 AND ($2::text IS NULL OR org_id = $2)`,
    [shiftId, orgId || null],
  );
  return { shift_id: shiftId, deleted: true };
};

/* -------------------- Production Lines -------------------- */
exports.listLines = async (orgId) => {
  await ensure();
  const params = [];
  const f = orgFilter('l', orgId, params);
  const { rows } = await getDb().query(
    `SELECT l.*,
       (SELECT COUNT(*)::int FROM "tblProductionLineAsset" pla
         WHERE pla.line_id = l.line_id) AS asset_count
     FROM "tblProductionLine" l
     WHERE COALESCE(l.int_status, 1) = 1 ${f.sql}
     ORDER BY l.line_name ASC`,
    params,
  );
  return rows;
};

exports.getLine = async (lineId, orgId) => {
  await ensure();
  const params = [lineId];
  const f = orgFilter('l', orgId, params);
  const { rows } = await getDb().query(
    `SELECT l.* FROM "tblProductionLine" l WHERE l.line_id = $1 ${f.sql}`,
    params,
  );
  if (!rows[0]) return null;
  const assets = await exports.listLineAssets(lineId, orgId);
  return { ...rows[0], assets };
};

exports.createLine = async ({ line_name, description, org_id, user_id, asset_ids = [] }) => {
  await ensure();
  const line_id = await generateCustomId('production_line', 3);
  await getDb().query(
    `INSERT INTO "tblProductionLine"
       (line_id, line_name, description, org_id, int_status, created_by, created_on, changed_by, changed_on)
     VALUES ($1,$2,$3,$4,1,$5,NOW(),$5,NOW())`,
    [line_id, line_name, description || null, org_id, user_id],
  );
  if (Array.isArray(asset_ids) && asset_ids.length) {
    await exports.setLineAssets(line_id, asset_ids, org_id, user_id);
  }
  return exports.getLine(line_id, org_id);
};

exports.updateLine = async (lineId, { line_name, description, int_status, org_id, user_id, asset_ids }) => {
  await ensure();
  await getDb().query(
    `UPDATE "tblProductionLine" SET
       line_name = COALESCE($2, line_name),
       description = COALESCE($3, description),
       int_status = COALESCE($4, int_status),
       changed_by = $5, changed_on = NOW()
     WHERE line_id = $1 AND ($6::text IS NULL OR org_id = $6)`,
    [lineId, line_name, description, int_status, user_id, org_id || null],
  );
  if (Array.isArray(asset_ids)) {
    await exports.setLineAssets(lineId, asset_ids, org_id, user_id);
  }
  return exports.getLine(lineId, org_id);
};

exports.deleteLine = async (lineId, orgId) => {
  await ensure();
  await getDb().query(
    `UPDATE "tblProductionLine" SET int_status = 0, changed_on = NOW()
     WHERE line_id = $1 AND ($2::text IS NULL OR org_id = $2)`,
    [lineId, orgId || null],
  );
  return { line_id: lineId, deleted: true };
};

exports.listLineAssets = async (lineId, orgId) => {
  await ensure();
  const params = [lineId];
  let sql = `
    SELECT pla.pla_id, pla.line_id, pla.asset_id, pla.sequence, pla.org_id,
           a.text AS asset_name, a.serial_number, a.asset_type_id, at.text AS asset_type_name
      FROM "tblProductionLineAsset" pla
      JOIN "tblAssets" a ON a.asset_id = pla.asset_id
      LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
     WHERE pla.line_id = $1`;
  if (orgId) {
    params.push(orgId);
    sql += ` AND pla.org_id = $${params.length}`;
  }
  sql += ` ORDER BY pla.sequence ASC, a.text ASC`;
  const { rows } = await getDb().query(sql, params);
  return rows;
};

/** Distinct assets assigned to any active production line (for downtime / production pickers). */
exports.listProductionLineMachines = async (orgId) => {
  await ensure();
  const params = [];
  let sql = `
    SELECT DISTINCT ON (a.asset_id)
           a.asset_id, a.text AS asset_name, a.text, a.serial_number,
           a.asset_type_id, at.text AS asset_type_name
      FROM "tblProductionLineAsset" pla
      JOIN "tblProductionLine" l ON l.line_id = pla.line_id AND COALESCE(l.int_status, 1) = 1
      JOIN "tblAssets" a ON a.asset_id = pla.asset_id
      LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
     WHERE 1=1`;
  if (orgId) {
    params.push(orgId);
    sql += ` AND pla.org_id = $${params.length} AND (l.org_id = $${params.length} OR l.org_id IS NULL)`;
  }
  sql += ` ORDER BY a.asset_id, a.text ASC`;
  const { rows } = await getDb().query(sql, params);
  rows.sort((x, y) => String(x.asset_name || '').localeCompare(String(y.asset_name || '')));
  return rows;
};

exports.setLineAssets = async (lineId, assetIds, orgId, userId) => {
  await ensure();
  await getDb().query(`DELETE FROM "tblProductionLineAsset" WHERE line_id = $1`, [lineId]);
  let seq = 1;
  for (const assetId of assetIds.filter(Boolean)) {
    const pla_id = await generateCustomId('production_line_asset', 3);
    await getDb().query(
      `INSERT INTO "tblProductionLineAsset"
         (pla_id, line_id, asset_id, sequence, org_id, created_by, created_on, changed_by, changed_on)
       VALUES ($1,$2,$3,$4,$5,$6,NOW(),$6,NOW())`,
      [pla_id, lineId, assetId, seq++, orgId, userId],
    );
  }
  return exports.listLineAssets(lineId, orgId);
};

/* -------------------- Machine Availability -------------------- */
exports.listMachAvail = async ({ orgId, assetId, from, to } = {}) => {
  await ensure();
  const params = [];
  let sql = `
    SELECT m.*, a.text AS asset_name, a.serial_number
      FROM "tblMachAvail" m
      JOIN "tblAssets" a ON a.asset_id = m.asset_id
     WHERE 1=1`;
  if (orgId) {
    params.push(orgId);
    sql += ` AND m.org_id = $${params.length}`;
  }
  if (assetId) {
    params.push(assetId);
    sql += ` AND m.asset_id = $${params.length}`;
  }
  if (from) {
    params.push(from);
    // Open breaks (null end) stay visible while overlapping the window
    sql += ` AND (m.break_end IS NULL OR m.break_end >= $${params.length}::timestamp)`;
  }
  if (to) {
    params.push(to);
    sql += ` AND m.break_start <= $${params.length}::timestamp`;
  }
  sql += ` ORDER BY m.break_start DESC`;
  const { rows } = await getDb().query(sql, params);

  // MTBF per asset (24/7 calendar basis):
  // - Past completed days: full 24h
  // - Today / incomplete end day: only up to current time (no future hours)
  // MTBF = (elapsed − downtime) / failures
  const fromDate = from ? String(from).slice(0, 10) : localDateISO();
  const toDate = to ? String(to).slice(0, 10) : fromDate;
  const { winStart, winEnd, elapsedMinutes } = oee.mtbfElapsedWindow(fromDate, toDate, new Date());

  const byAsset = new Map();
  for (const row of rows) {
    const id = row.asset_id;
    if (!byAsset.has(id)) byAsset.set(id, []);
    byAsset.get(id).push(row);
  }

  const mtbfByAsset = new Map();
  for (const [id, assetRows] of byAsset.entries()) {
    const failures = assetRows.length;
    const downtime = oee.downtimeMinutesInWindow(assetRows, winStart, winEnd);
    const operating = Math.max(0, elapsedMinutes - downtime);
    const mtbf = oee.mtbfMinutes(operating, failures);
    mtbfByAsset.set(id, {
      mtbf_minutes: mtbf,
      mtbf_operating_minutes: oee.round2(operating),
      mtbf_failures: failures,
      mtbf_elapsed_minutes: oee.round2(elapsedMinutes),
      mtbf_planned_minutes: oee.round2(elapsedMinutes),
      mtbf_downtime_minutes: oee.round2(downtime),
    });
  }

  return rows.map((row) => ({
    ...row,
    ...(mtbfByAsset.get(row.asset_id) || {
      mtbf_minutes: null,
      mtbf_operating_minutes: null,
      mtbf_failures: 0,
      mtbf_planned_minutes: null,
      mtbf_downtime_minutes: null,
    }),
  }));
};

exports.createMachAvail = async ({ asset_id, break_start, break_end, reason, org_id, user_id, source_ref }) => {
  await ensure();
  if (break_end != null && break_end !== '' && new Date(break_end) <= new Date(break_start)) {
    throw new Error('break_end must be after break_start');
  }
  const machaval_id = await generateCustomId('mach_avail', 3);
  const endTs = break_end != null && break_end !== '' ? break_end : null;
  await getDb().query(
    `INSERT INTO "tblMachAvail"
       (machaval_id, asset_id, break_start, break_end, reason, source_ref, org_id, created_by, created_on, changed_by, changed_on)
     VALUES ($1,$2,$3::timestamp,$4::timestamp,$5,$6,$7,$8,NOW(),$8,NOW())`,
    [machaval_id, asset_id, break_start, endTs, reason || null, source_ref || null, org_id, user_id],
  );
  const { rows } = await getDb().query(`SELECT * FROM "tblMachAvail" WHERE machaval_id = $1`, [machaval_id]);
  return rows[0];
};

/** Open a CBM-linked downtime row (break_end null). Idempotent per asset+cbm while open. */
exports.openCbmBreak = async ({ asset_id, org_id, cbm_id, reason, user_id = 'CBM' }) => {
  await ensure();
  if (!asset_id || !org_id || !cbm_id) return null;
  const { rows: existing } = await getDb().query(
    `SELECT * FROM "tblMachAvail"
      WHERE asset_id = $1 AND org_id = $2 AND source_ref = $3 AND break_end IS NULL
      ORDER BY break_start DESC
      LIMIT 1`,
    [asset_id, org_id, cbm_id],
  );
  if (existing[0]) return existing[0];

  const machaval_id = await generateCustomId('mach_avail', 3);
  await getDb().query(
    `INSERT INTO "tblMachAvail"
       (machaval_id, asset_id, break_start, break_end, reason, source_ref, org_id, created_by, created_on, changed_by, changed_on)
     VALUES ($1,$2,NOW(),NULL,$3,$4,$5,$6,NOW(),$6,NOW())`,
    [machaval_id, asset_id, (reason || `CBM ${cbm_id}`).slice(0, 255), cbm_id, org_id, user_id],
  );
  const { rows } = await getDb().query(`SELECT * FROM "tblMachAvail" WHERE machaval_id = $1`, [machaval_id]);
  return rows[0] || null;
};

/** Close open CBM downtime when condition returns to normal. */
exports.closeCbmBreak = async ({ asset_id, org_id, cbm_id, user_id = 'CBM' }) => {
  await ensure();
  if (!asset_id || !org_id || !cbm_id) return null;
  const { rows } = await getDb().query(
    `UPDATE "tblMachAvail"
        SET break_end = NOW(), changed_by = $4, changed_on = NOW()
      WHERE asset_id = $1 AND org_id = $2 AND source_ref = $3 AND break_end IS NULL
      RETURNING *`,
    [asset_id, org_id, cbm_id, user_id],
  );
  return rows[0] || null;
};

exports.updateMachAvail = async (id, { asset_id, break_start, break_end, reason, org_id, user_id }) => {
  await ensure();
  await getDb().query(
    `UPDATE "tblMachAvail" SET
       asset_id = COALESCE($2, asset_id),
       break_start = COALESCE($3::timestamp, break_start),
       break_end = COALESCE($4::timestamp, break_end),
       reason = COALESCE($5, reason),
       changed_by = $6, changed_on = NOW()
     WHERE machaval_id = $1 AND ($7::text IS NULL OR org_id = $7)`,
    [id, asset_id, break_start, break_end, reason, user_id, org_id || null],
  );
  const { rows } = await getDb().query(`SELECT * FROM "tblMachAvail" WHERE machaval_id = $1`, [id]);
  return rows[0] || null;
};

exports.deleteMachAvail = async (id, orgId) => {
  await ensure();
  await getDb().query(
    `DELETE FROM "tblMachAvail" WHERE machaval_id = $1 AND ($2::text IS NULL OR org_id = $2)`,
    [id, orgId || null],
  );
  return { machaval_id: id, deleted: true };
};

/* -------------------- Production Data -------------------- */
exports.listProductionData = async ({ orgId, assetId, from, to, shiftId } = {}) => {
  await ensure();
  const params = [];
  let sql = `
    SELECT p.*, a.text AS asset_name, s.shift_name
      FROM "tblProductionData" p
      JOIN "tblAssets" a ON a.asset_id = p.asset_id
      LEFT JOIN "tblShifts" s ON s.shift_id = p.shift_id
     WHERE 1=1`;
  if (orgId) {
    params.push(orgId);
    sql += ` AND p.org_id = $${params.length}`;
  }
  if (assetId) {
    params.push(assetId);
    sql += ` AND p.asset_id = $${params.length}`;
  }
  if (shiftId) {
    params.push(shiftId);
    sql += ` AND p.shift_id = $${params.length}`;
  }
  if (from) {
    params.push(from);
    sql += ` AND p.prod_date >= $${params.length}::date`;
  }
  if (to) {
    params.push(to);
    sql += ` AND p.prod_date <= $${params.length}::date`;
  }
  sql += ` ORDER BY p.prod_date DESC, a.text ASC`;
  const { rows } = await getDb().query(sql, params);
  return rows;
};

exports.upsertProductionData = async (payload) => {
  await ensure();
  const {
    asset_id, prod_date, shift_id, ideal_cycle_time, target_prod, actual_prod, defective_prod, org_id, user_id, pd_id,
  } = payload;

  if (pd_id) {
    await getDb().query(
      `UPDATE "tblProductionData" SET
         asset_id = COALESCE($2, asset_id),
         prod_date = COALESCE($3::date, prod_date),
         shift_id = COALESCE($4, shift_id),
         ideal_cycle_time = COALESCE($5, ideal_cycle_time),
         target_prod = COALESCE($6, target_prod),
         actual_prod = COALESCE($7, actual_prod),
         defective_prod = COALESCE($8, defective_prod),
         changed_by = $9, changed_on = NOW()
       WHERE pd_id = $1`,
      [pd_id, asset_id, prod_date, shift_id, ideal_cycle_time, target_prod, actual_prod, defective_prod, user_id],
    );
    const { rows } = await getDb().query(`SELECT * FROM "tblProductionData" WHERE pd_id = $1`, [pd_id]);
    return rows[0];
  }

  const existing = await getDb().query(
    `SELECT pd_id FROM "tblProductionData"
      WHERE asset_id = $1 AND prod_date = $2::date
        AND COALESCE(shift_id,'') = COALESCE($3,'')`,
    [asset_id, prod_date, shift_id || null],
  );
  if (existing.rows[0]) {
    return exports.upsertProductionData({ ...payload, pd_id: existing.rows[0].pd_id });
  }

  const id = await generateCustomId('production_data', 3);
  await getDb().query(
    `INSERT INTO "tblProductionData"
       (pd_id, asset_id, prod_date, shift_id, ideal_cycle_time, target_prod, actual_prod, defective_prod,
        org_id, created_by, created_on, changed_by, changed_on)
     VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,NOW(),$10,NOW())`,
    [
      id, asset_id, prod_date, shift_id || null, ideal_cycle_time, target_prod, actual_prod,
      defective_prod ?? 0, org_id, user_id,
    ],
  );
  const { rows } = await getDb().query(`SELECT * FROM "tblProductionData" WHERE pd_id = $1`, [id]);
  return rows[0];
};

exports.deleteProductionData = async (pdId, orgId) => {
  await ensure();
  await getDb().query(
    `DELETE FROM "tblProductionData" WHERE pd_id = $1 AND ($2::text IS NULL OR org_id = $2)`,
    [pdId, orgId || null],
  );
  return { pd_id: pdId, deleted: true };
};

/* -------------------- Reports -------------------- */
async function loadBreaks(orgId, assetIds, fromTs, toTs) {
  if (!assetIds.length) return [];
  const params = [assetIds, fromTs, toTs];
  let sql = `
    SELECT * FROM "tblMachAvail"
     WHERE asset_id = ANY($1::text[])
       AND (break_end IS NULL OR break_end >= $2::timestamp)
       AND break_start <= $3::timestamp`;
  if (orgId) {
    params.push(orgId);
    sql += ` AND org_id = $${params.length}`;
  }
  const { rows } = await getDb().query(sql, params);
  return rows;
}

exports.dayWiseReport = async ({ orgId, from, to, assetId, lineId } = {}) => {
  await ensure();
  const assets = await resolveAssets({ orgId, assetId, lineId });
  const assetIds = assets.map((a) => a.asset_id);
  const fromDate = from || new Date().toISOString().slice(0, 10);
  const toDate = to || fromDate;

  const shifts = await exports.listShifts(orgId);
  const plannedPerDay = shifts.length
    ? shifts.reduce((sum, s) => sum + oee.shiftDurationMinutes(s.shift_start_time, s.shift_end_time), 0)
    : 8 * 60;

  // IST calendar bounds as naive SQL timestamps (session TZ = Asia/Kolkata)
  const dayStart = `${fromDate} 00:00:00`;
  const toParts = String(toDate).slice(0, 10).split('-').map(Number);
  const nextUtc = new Date(Date.UTC(toParts[0], toParts[1] - 1, toParts[2] + 1));
  const dayEndExclusive = `${nextUtc.getUTCFullYear()}-${String(nextUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(nextUtc.getUTCDate()).padStart(2, '0')} 00:00:00`;
  const breaks = normalizeBreaksIst(
    await loadBreaks(orgId, assetIds, dayStart, dayEndExclusive),
  );

  const now = new Date();
  const days = [];
  const cursorParts = String(fromDate).slice(0, 10).split('-').map(Number);
  const lastParts = String(toDate).slice(0, 10).split('-').map(Number);
  let cursorUtc = Date.UTC(cursorParts[0], cursorParts[1] - 1, cursorParts[2]);
  const lastUtc = Date.UTC(lastParts[0], lastParts[1] - 1, lastParts[2]);
  while (cursorUtc <= lastUtc) {
    const cur = new Date(cursorUtc);
    const dateStr = `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(cur.getUTCDate()).padStart(2, '0')}`;
    const win = oee.dayWindow(dateStr);
    // Availability still uses full planned day; MTBF elapsed caps today at now
    const mtbfWin = oee.capWindowAtNow(win.start, win.end, now);

    const perAsset = assets.map((asset) => {
      const assetBreaks = breaks.filter((b) => b.asset_id === asset.asset_id);
      const downtime = oee.downtimeMinutesInWindow(assetBreaks, win.start, win.end);
      const availability = oee.availabilityPercent(plannedPerDay, downtime);

      const mtbfDowntime = oee.downtimeMinutesInWindow(assetBreaks, mtbfWin.start, mtbfWin.end);
      const failures = oee.failureCountInWindow(assetBreaks, mtbfWin.start, mtbfWin.end);
      const operating = Math.max(0, mtbfWin.elapsedMinutes - mtbfDowntime);
      const mtbf = oee.mtbfMinutes(operating, failures);

      return {
        asset_id: asset.asset_id,
        asset_name: asset.asset_name,
        planned_minutes: oee.round2(plannedPerDay),
        downtime_minutes: oee.round2(downtime),
        available_minutes: oee.round2(Math.max(0, plannedPerDay - downtime)),
        availability: oee.round2(availability),
        mtbf_minutes: mtbf,
        mtbf_operating_minutes: oee.round2(operating),
        mtbf_failures: failures,
        mtbf_elapsed_minutes: oee.round2(mtbfWin.elapsedMinutes),
        mtbf_downtime_minutes: oee.round2(mtbfDowntime),
      };
    });

    const avgAvail = perAsset.length
      ? perAsset.reduce((s, r) => s + r.availability, 0) / perAsset.length
      : 0;
    const dayDown = perAsset.reduce((s, r) => s + (Number(r.downtime_minutes) || 0), 0);

    days.push({
      date: dateStr,
      planned_minutes: oee.round2(plannedPerDay),
      downtime_minutes: oee.round2(dayDown),
      daywise_availability: oee.round2(avgAvail),
      assets: perAsset,
    });
    cursorUtc += 24 * 60 * 60 * 1000;
  }

  return { from: fromDate, to: toDate, planned_minutes_per_day: plannedPerDay, rows: days };
};

exports.shiftWiseReport = async ({ orgId, date, assetId, lineId } = {}) => {
  await ensure();
  const assets = await resolveAssets({ orgId, assetId, lineId });
  const assetIds = assets.map((a) => a.asset_id);
  const prodDate = date || new Date().toISOString().slice(0, 10);
  const shifts = await exports.listShifts(orgId);

  const windows = shifts.map((s) => ({
    shift: s,
    window: oee.shiftWindowOnDate(prodDate, s.shift_start_time, s.shift_end_time),
    planned: oee.shiftDurationMinutes(s.shift_start_time, s.shift_end_time),
  })).filter((w) => w.window);

  let minStart = null;
  let maxEnd = null;
  for (const w of windows) {
    if (!minStart || w.window.start < minStart) minStart = w.window.start;
    if (!maxEnd || w.window.end > maxEnd) maxEnd = w.window.end;
  }
  const breaks = minStart && maxEnd
    ? normalizeBreaksIst(
      await loadBreaks(
        orgId,
        assetIds,
        formatLocalSqlTimestamp(minStart),
        formatLocalSqlTimestamp(maxEnd),
      ),
    )
    : [];

  const now = new Date();
  const rows = windows.map(({ shift, window, planned }) => {
    // Availability uses full shift window; MTBF elapsed caps an in-progress shift at now
    const mtbfWin = oee.capWindowAtNow(window.start, window.end, now);

    const perAsset = assets.map((asset) => {
      const assetBreaks = breaks.filter((b) => b.asset_id === asset.asset_id);
      const downtime = oee.downtimeMinutesInWindow(assetBreaks, window.start, window.end);
      const availability = oee.availabilityPercent(planned, downtime);

      const mtbfDowntime = oee.downtimeMinutesInWindow(assetBreaks, mtbfWin.start, mtbfWin.end);
      const failures = oee.failureCountInWindow(assetBreaks, mtbfWin.start, mtbfWin.end);
      const operating = Math.max(0, mtbfWin.elapsedMinutes - mtbfDowntime);
      const mtbf = oee.mtbfMinutes(operating, failures);

      return {
        asset_id: asset.asset_id,
        asset_name: asset.asset_name,
        planned_minutes: oee.round2(planned),
        downtime_minutes: oee.round2(downtime),
        available_minutes: oee.round2(Math.max(0, planned - downtime)),
        availability: oee.round2(availability),
        mtbf_minutes: mtbf,
        mtbf_operating_minutes: oee.round2(operating),
        mtbf_failures: failures,
        mtbf_elapsed_minutes: oee.round2(mtbfWin.elapsedMinutes),
        mtbf_downtime_minutes: oee.round2(mtbfDowntime),
      };
    });
    const avgAvail = perAsset.length
      ? perAsset.reduce((s, r) => s + r.availability, 0) / perAsset.length
      : 0;
    const shiftDown = perAsset.reduce((s, r) => s + (Number(r.downtime_minutes) || 0), 0);
    return {
      shift_id: shift.shift_id,
      shift_name: shift.shift_name,
      shift_start_time: shift.shift_start_time,
      shift_end_time: shift.shift_end_time,
      planned_minutes: oee.round2(planned),
      downtime_minutes: oee.round2(shiftDown),
      shiftwise_availability: oee.round2(avgAvail),
      assets: perAsset,
    };
  });

  return { date: prodDate, rows };
};

async function resolveAssets({ orgId, assetId, lineId }) {
  if (assetId) {
    const { rows } = await getDb().query(
      `SELECT asset_id, text AS asset_name FROM "tblAssets" WHERE asset_id = $1`,
      [assetId],
    );
    return rows;
  }
  if (lineId) {
    return exports.listLineAssets(lineId, orgId);
  }
  const params = [];
  let sql = `
    SELECT DISTINCT a.asset_id, a.text AS asset_name
      FROM "tblProductionLineAsset" pla
      JOIN "tblAssets" a ON a.asset_id = pla.asset_id
      JOIN "tblProductionLine" l ON l.line_id = pla.line_id AND COALESCE(l.int_status,1)=1
     WHERE 1=1`;
  if (orgId) {
    params.push(orgId);
    sql += ` AND pla.org_id = $${params.length}`;
  }
  sql += ` ORDER BY a.text ASC`;
  const { rows } = await getDb().query(sql, params);
  return rows;
}

/* -------------------- Dashboard -------------------- */
exports.getDashboard = async ({ orgId, lineId, date, shiftId } = {}) => {
  await ensure();
  const prodDate = date || localDateISO();
  const lines = lineId
    ? [await exports.getLine(lineId, orgId)].filter(Boolean)
    : await exports.listLines(orgId);

  const shifts = await exports.listShifts(orgId);
  const shift = shiftId
    ? shifts.find((s) => s.shift_id === shiftId) || shifts[0]
    : shifts[0];
  const planned = shift
    ? oee.shiftDurationMinutes(shift.shift_start_time, shift.shift_end_time)
    : 8 * 60;
  const window = shift
    ? oee.shiftWindowOnDate(prodDate, shift.shift_start_time, shift.shift_end_time)
    : oee.dayWindow(prodDate);

  const allAssetIds = [];
  for (const line of lines) {
    const assets = line.assets || (await exports.listLineAssets(line.line_id, orgId));
    line.assets = assets;
    assets.forEach((a) => allAssetIds.push(a.asset_id));
  }

  const breaks = window
    ? normalizeBreaksIst(
      await loadBreaks(
        orgId,
        [...new Set(allAssetIds)],
        formatLocalSqlTimestamp(window.start),
        formatLocalSqlTimestamp(window.end),
      ),
    )
    : [];

  // Load all rows for the date (no shift filter). Match preferred shift per asset below
  // so null-shift Data Entry rows still feed Performance / Quality.
  const prodData = await exports.listProductionData({
    orgId,
    from: prodDate,
    to: prodDate,
  });
  const prodRowsByAsset = new Map();
  for (const p of prodData) {
    if (!prodRowsByAsset.has(p.asset_id)) prodRowsByAsset.set(p.asset_id, []);
    prodRowsByAsset.get(p.asset_id).push(p);
  }
  const selectedShiftId = shift?.shift_id || null;
  const prodByAsset = new Map();
  for (const [assetId, rows] of prodRowsByAsset) {
    const picked = pickProductionRow(rows, selectedShiftId);
    if (picked) prodByAsset.set(assetId, picked);
  }

  // CBM / OPC alerts
  let topAlerts = [];
  let metByAsset = new Set();
  let opcConnected = false;
  let tagTrends = [];
  let oee12h = [];

  try {
    const servers = await getDb().query(
      `SELECT server_id, server_name, last_seen,
              (last_seen IS NOT NULL AND last_seen > NOW() - INTERVAL '5 minutes') AS is_fresh
         FROM "tblOpcServers"
        WHERE ($1::text IS NULL OR org_id = $1) AND COALESCE(int_status,1)=1
        ORDER BY last_seen DESC NULLS LAST LIMIT 5`,
      [orgId || null],
    );
    // Use DB clock for freshness — avoids Node vs Postgres timezone skew on timestamp columns
    opcConnected = servers.rows.some((s) => s.is_fresh);

    if (allAssetIds.length) {
      // Drop stuck alerts whose linked maintenance/inspection is already done
      try {
        const cbmEvaluator = require('../services/cbmEvaluator');
        await cbmEvaluator.healStaleLatches({
          orgId,
          assetIds: [...new Set(allAssetIds)],
        });
      } catch (healErr) {
        console.error('[dashboard] CBM healStaleLatches:', healErr.message || healErr);
      }

      const cbm = await getDb().query(
        `SELECT c.cbm_id, c.asset_id, c.is_met, c.last_value, c.last_evaluated_on, c.last_triggered_on,
                c.operator, c.value1, c.value2, c.condition,
                ct.tag_full_path, a.text AS asset_name
           FROM "tblCbm" c
           LEFT JOIN "tblCompTags" ct ON ct.ct_id = c.ct_id
           LEFT JOIN "tblAssets" a ON a.asset_id = c.asset_id
          WHERE c.asset_id = ANY($1::text[])
            AND COALESCE(c.int_status,1)=1
          ORDER BY c.is_met DESC NULLS LAST, c.last_evaluated_on DESC NULLS LAST
          LIMIT 50`,
        [[...new Set(allAssetIds)]],
      );
      // Only currently exceeded rules — never pad with OK history (mobile treated those as active)
      topAlerts = cbm.rows
        .filter((r) => !!r.is_met)
        .slice(0, 8)
        .map((r) => ({
          cbm_id: r.cbm_id,
          asset_id: r.asset_id,
          asset_name: r.asset_name,
          tag_full_path: r.tag_full_path,
          value: r.last_value,
          operator: r.operator,
          value1: r.value1,
          value2: r.value2,
          condition: r.condition,
          is_met: true,
          severity: 'alert',
          evaluated_on: r.last_evaluated_on,
        }));
      metByAsset = new Set(topAlerts.map((r) => r.asset_id));

      try {
        const logs = await getDb().query(
          `SELECT recorded_on, tag_full_path, value, asset_id
             FROM "tblCbmReadingLog"
            WHERE asset_id = ANY($1::text[])
              AND recorded_on >= NOW() - INTERVAL '12 hours'
            ORDER BY recorded_on ASC
            LIMIT 2000`,
          [[...new Set(allAssetIds)]],
        );
        tagTrends = logs.rows;
      } catch (_) {
        tagTrends = [];
      }
    }
  } catch (_) {
    /* OPC tables may be missing in some tenants */
  }

  const linePayloads = [];
  const machineOeeSamples = [];
  let sumA = 0;
  let sumP = 0;
  let sumQ = 0;
  let sumOee = 0;
  let availCount = 0;
  let pqCount = 0;
  let totalActual = 0;
  let totalTarget = 0;
  let totalDefective = 0;
  let cycleSum = 0;
  let cycleN = 0;

  for (const line of lines) {
    const machines = [];
    let alertCount = 0;
    let lineOeeSum = 0;
    let lineN = 0;
    let linePqN = 0;
    let lineActual = 0;
    let lineTarget = 0;
    let lineDefective = 0;
    let lineAvailSum = 0;
    let linePerfSum = 0;
    let lineQualSum = 0;
    let lineWithProd = 0;

    for (const asset of line.assets || []) {
      const assetBreaks = breaks.filter((b) => b.asset_id === asset.asset_id);
      const downtime = window
        ? oee.downtimeMinutesInWindow(assetBreaks, window.start, window.end)
        : 0;
      const pd = prodByAsset.get(asset.asset_id) || {};
      const withProd = hasProductionCounts(pd);
      const bundle = oee.computeOeeBundle({
        plannedMinutes: planned,
        downtimeMinutes: downtime,
        idealCycleTime: withProd ? pd.ideal_cycle_time : null,
        actualProd: withProd ? pd.actual_prod : null,
        defectiveProd: withProd ? pd.defective_prod : null,
      });
      // Availability always from downtime; P/Q/OEE only when production counts exist.
      const machineMetrics = {
        ...bundle,
        performance: withProd ? bundle.performance : null,
        quality: withProd ? bundle.quality : null,
        oee: withProd ? bundle.oee : null,
      };
      const isAlert = metByAsset.has(asset.asset_id);
      if (isAlert) alertCount += 1;
      const actualN = Number(pd.actual_prod) || 0;
      const targetN = Number(pd.target_prod) || 0;
      const defectiveN = Number(pd.defective_prod) || 0;
      machines.push({
        asset_id: asset.asset_id,
        asset_name: asset.asset_name || asset.asset_id,
        asset_type_name: asset.asset_type_name,
        status: isAlert ? 'Alert' : 'Running',
        actual_prod: actualN,
        target_prod: targetN,
        defective_prod: defectiveN,
        has_production_data: withProd,
        ...machineMetrics,
      });
      if (withProd && machineOeeSamples.length < 8) {
        machineOeeSamples.push({
          asset_id: asset.asset_id,
          asset_name: asset.asset_name || asset.asset_id,
          ...machineMetrics,
        });
      }
      lineN += 1;
      lineAvailSum += bundle.availability;
      lineActual += actualN;
      lineTarget += targetN;
      lineDefective += defectiveN;
      sumA += bundle.availability;
      availCount += 1;

      // Performance / Quality / OEE need production counts — do not dilute with empty machines.
      if (withProd) {
        lineOeeSum += bundle.oee;
        linePerfSum += bundle.performance;
        lineQualSum += bundle.quality;
        linePqN += 1;
        lineWithProd += 1;
        sumP += bundle.performance;
        sumQ += bundle.quality;
        sumOee += bundle.oee;
        pqCount += 1;
        if (pd.ideal_cycle_time != null) {
          cycleSum += Number(pd.ideal_cycle_time) || 0;
          cycleN += 1;
        }
      }
      totalActual += actualN;
      totalTarget += targetN;
      totalDefective += defectiveN;
    }

    const good = Math.max(0, lineActual - lineDefective);
    linePayloads.push({
      line_id: line.line_id,
      line_name: line.line_name,
      description: line.description,
      line_oee: linePqN ? oee.round2(lineOeeSum / linePqN) : 0,
      alert_count: alertCount,
      status: alertCount > 0 ? 'Alert' : 'Normal',
      machine_count: machines.length,
      machines,
      production: {
        actual: oee.round2(lineActual),
        target: oee.round2(lineTarget),
        defective: oee.round2(lineDefective),
        good: oee.round2(good),
        achievement_pct: lineTarget > 0 ? oee.round2((lineActual / lineTarget) * 100) : 0,
        scrap_rate: lineActual > 0 ? oee.round2((lineDefective / lineActual) * 100) : 0,
        quality_pct: lineActual > 0 ? oee.round2((good / lineActual) * 100) : 0,
        machines_with_data: lineWithProd,
        availability: lineN ? oee.round2(lineAvailSum / lineN) : 0,
        performance: linePqN ? oee.round2(linePerfSum / linePqN) : 0,
        quality: linePqN ? oee.round2(lineQualSum / linePqN) : 0,
      },
    });
  }

  // Rolling availability in IST — today: last 12 IST hours; historical date: full IST day (12×2h).
  const todayStr = localDateISO();
  const uniqueAssetIds = [...new Set(allAssetIds)];
  const isHistorical = prodDate < todayStr;
  let rollingStart;
  let rollingEnd;
  let bucketMs;
  let bucketPlanned;
  if (isHistorical) {
    rollingStart = parseIstTimestamp(`${prodDate} 00:00:00`);
    rollingEnd = new Date(rollingStart.getTime() + 24 * 60 * 60 * 1000);
    bucketMs = 2 * 60 * 60 * 1000;
    bucketPlanned = 120;
  } else {
    const hourFloor = istHourFloor(new Date());
    // End of current IST hour
    rollingEnd = new Date(hourFloor.getTime() + 60 * 60 * 1000);
    rollingStart = new Date(rollingEnd.getTime() - 12 * 60 * 60 * 1000);
    bucketMs = 60 * 60 * 1000;
    bucketPlanned = 60;
  }

  let rollingBreaks = [];
  try {
    rollingBreaks = uniqueAssetIds.length
      ? normalizeBreaksIst(
        await loadBreaks(
          orgId,
          uniqueAssetIds,
          formatLocalSqlTimestamp(rollingStart),
          formatLocalSqlTimestamp(rollingEnd),
        ),
      )
      : [];
  } catch (_) {
    rollingBreaks = [];
  }

  for (let i = 0; i < 12; i += 1) {
    const bucketStart = new Date(rollingStart.getTime() + i * bucketMs);
    const bucketEnd = new Date(bucketStart.getTime() + bucketMs);
    const machineCount = Math.max(uniqueAssetIds.length, 1);
    let downSum = 0;
    for (const assetId of uniqueAssetIds) {
      const assetBreaks = rollingBreaks.filter((b) => b.asset_id === assetId);
      downSum += Math.min(
        bucketPlanned,
        oee.downtimeMinutesInWindow(assetBreaks, bucketStart, bucketEnd),
      );
    }
    const avgDown = downSum / machineCount;
    const avail = oee.availabilityPercent(bucketPlanned, avgDown);
    oee12h.push({
      hour: bucketStart.toISOString(),
      label: istHourLabel(bucketStart),
      timezone: 'IST',
      oee: oee.round2(avail),
      availability: oee.round2(avail),
      downtime_minutes: oee.round2(avgDown),
    });
  }

  const avgAvail = (n) => (availCount ? oee.round2(n / availCount) : 0);
  const avgPq = (n) => (pqCount ? oee.round2(n / pqCount) : 0);
  const fpy = totalActual > 0
    ? oee.round2(((totalActual - totalDefective) / totalActual) * 100)
    : 0;
  const scrapRate = totalActual > 0
    ? oee.round2((totalDefective / totalActual) * 100)
    : 0;

  return {
    as_of: new Date().toISOString(),
    date: prodDate,
    shift: shift || null,
    opc_connected: opcConnected,
    summary: {
      production_lines: linePayloads.length,
      total_machines: allAssetIds.length,
      machines_with_production: pqCount,
      monitored_tags: tagTrends.length ? new Set(tagTrends.map((t) => t.tag_full_path)).size : topAlerts.length,
      overall_oee: avgPq(sumOee),
      availability: avgAvail(sumA),
      performance: avgPq(sumP),
      quality: avgPq(sumQ),
    },
    lines: linePayloads,
    machine_oee: machineOeeSamples,
    production_kpi: {
      actual: totalActual,
      target: totalTarget,
      achievement_pct: totalTarget > 0 ? oee.round2((totalActual / totalTarget) * 100) : 0,
      cycle_time_avg: cycleN ? oee.round2(cycleSum / cycleN) : null,
      machine_availability: avgAvail(sumA),
      first_pass_yield: fpy,
      scrap_rate: scrapRate,
    },
    top_alerts: topAlerts,
    oee_12h: oee12h,
    tag_trends: tagTrends.slice(-500),
    line_oee_comparison: linePayloads.map((l) => ({
      line_id: l.line_id,
      line_name: l.line_name,
      oee: l.line_oee,
      availability: l.production?.availability ?? 0,
      performance: l.production?.performance ?? 0,
      quality: l.production?.quality ?? 0,
    })),
    line_production_summary: linePayloads.map((l) => ({
      line_id: l.line_id,
      line_name: l.line_name,
      status: l.status,
      machine_count: l.machine_count,
      alert_count: l.alert_count,
      line_oee: l.line_oee,
      ...(l.production || {}),
    })),
  };
};
