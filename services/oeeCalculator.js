/**
 * OEE / availability helpers for Production module.
 *
 * Availability % = (planned - downtime) / planned * 100
 * Performance %  = (ideal_cycle_time * actual_prod) / available_minutes * 100
 * Quality %      = (actual_prod - defective_prod) / actual_prod * 100
 * OEE %          = A/100 * P/100 * Q/100 * 100
 *
 * Calendar / shift windows use IST wall-clock so UTC Docker hosts match plant time.
 */

const { parseIstTimestamp } = require('../utils/istTime');

const clampPct = (n) => {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Parse "HH:MM" / "HH:MM:SS" / Date / time string into minutes from midnight. */
function timeToMinutes(value) {
  if (value == null) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.getHours() * 60 + value.getMinutes() + value.getSeconds() / 60;
  }
  const s = String(value).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]) + Number(m[3] || 0) / 60;
}

/** Shift length in minutes (handles overnight). */
function shiftDurationMinutes(startTime, endTime) {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start == null || end == null) return 0;
  let dur = end - start;
  if (dur <= 0) dur += 24 * 60;
  return dur;
}

/**
 * Build [windowStart, windowEnd) Date range for a shift on an IST calendar day.
 * Overnight shifts: start on prodDate, end next calendar day.
 */
function shiftWindowOnDate(prodDate, startTime, endTime) {
  const day = String(prodDate).slice(0, 10);
  const startMin = timeToMinutes(startTime);
  const endMin = timeToMinutes(endTime);
  if (startMin == null || endMin == null) return null;

  const start = parseIstTimestamp(
    `${day} ${pad2(Math.floor(startMin / 60))}:${pad2(Math.round(startMin % 60))}:00`,
  );
  let end = parseIstTimestamp(
    `${day} ${pad2(Math.floor(endMin / 60))}:${pad2(Math.round(endMin % 60))}:00`,
  );
  if (!start || !end) return null;
  if (end <= start) end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

/** Full IST calendar day window [00:00, next 00:00). */
function dayWindow(prodDate) {
  const day = String(prodDate).slice(0, 10);
  const start = parseIstTimestamp(`${day} 00:00:00`);
  if (!start) return { start: new Date(NaN), end: new Date(NaN) };
  // IST has no DST — +24h is next midnight
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

/** Overlap minutes between [aStart,aEnd] and [bStart,bEnd]; never negative. */
function overlapMinutes(aStart, aEnd, bStart, bEnd) {
  const start = Math.max(new Date(aStart).getTime(), new Date(bStart).getTime());
  const end = Math.min(new Date(aEnd).getTime(), new Date(bEnd).getTime());
  if (end <= start) return 0;
  return (end - start) / 60000;
}

/**
 * Sum downtime minutes for breaks overlapping a window.
 * Overlapping / concurrent breaks on the same asset are merged (union)
 * so multiple CBM rules firing together do not double-count machine downtime.
 * @param {Array<{break_start:any, break_end:any}>} breaks
 */
function downtimeMinutesInWindow(breaks, windowStart, windowEnd) {
  if (!Array.isArray(breaks) || !windowStart || !windowEnd) return 0;
  const wStart = new Date(windowStart).getTime();
  const wEnd = new Date(windowEnd).getTime();
  if (!Number.isFinite(wStart) || !Number.isFinite(wEnd) || wEnd <= wStart) return 0;

  const intervals = [];
  const now = Date.now();
  for (const b of breaks) {
    if (!b?.break_start) continue;
    // Open CBM breaks (null end) count through "now" for live availability
    const bStart = new Date(b.break_start).getTime();
    const bEnd = b.break_end == null || b.break_end === ''
      ? now
      : new Date(b.break_end).getTime();
    if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) continue;
    const start = Math.max(bStart, wStart);
    const end = Math.min(bEnd, wEnd);
    if (end > start) intervals.push([start, end]);
  }
  if (!intervals.length) return 0;

  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let totalMs = 0;
  let curStart = intervals[0][0];
  let curEnd = intervals[0][1];
  for (let i = 1; i < intervals.length; i += 1) {
    const [s, e] = intervals[i];
    if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      totalMs += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  totalMs += curEnd - curStart;
  return Math.max(0, totalMs / 60000);
}

function availabilityPercent(plannedMinutes, downtimeMinutes) {
  const planned = Number(plannedMinutes) || 0;
  if (planned <= 0) return 0;
  const down = Math.max(0, Number(downtimeMinutes) || 0);
  return clampPct(((planned - down) / planned) * 100);
}

function performancePercent(idealCycleTime, actualProd, availableMinutes) {
  const avail = Number(availableMinutes) || 0;
  if (avail <= 0) return 0;
  const ideal = Number(idealCycleTime) || 0;
  const actual = Number(actualProd) || 0;
  return clampPct(((ideal * actual) / avail) * 100);
}

function qualityPercent(actualProd, defectiveProd) {
  const actual = Number(actualProd) || 0;
  if (actual <= 0) return 0;
  const defective = Math.max(0, Number(defectiveProd) || 0);
  const good = Math.max(0, actual - defective);
  return clampPct((good / actual) * 100);
}

function oeePercent(availability, performance, quality) {
  const a = (Number(availability) || 0) / 100;
  const p = (Number(performance) || 0) / 100;
  const q = (Number(quality) || 0) / 100;
  return clampPct(a * p * q * 100);
}

function computeOeeBundle({
  plannedMinutes,
  downtimeMinutes,
  idealCycleTime,
  actualProd,
  defectiveProd,
}) {
  const planned = Number(plannedMinutes) || 0;
  const downtime = Math.max(0, Number(downtimeMinutes) || 0);
  const available = Math.max(0, planned - downtime);
  const availability = availabilityPercent(planned, downtime);
  const performance = performancePercent(idealCycleTime, actualProd, available);
  const quality = qualityPercent(actualProd, defectiveProd);
  const oee = oeePercent(availability, performance, quality);
  return {
    planned_minutes: round2(planned),
    downtime_minutes: round2(downtime),
    available_minutes: round2(available),
    availability: round2(availability),
    performance: round2(performance),
    quality: round2(quality),
    oee: round2(oee),
  };
}

module.exports = {
  clampPct,
  round2,
  timeToMinutes,
  shiftDurationMinutes,
  shiftWindowOnDate,
  dayWindow,
  overlapMinutes,
  downtimeMinutesInWindow,
  availabilityPercent,
  performancePercent,
  qualityPercent,
  oeePercent,
  computeOeeBundle,
};
