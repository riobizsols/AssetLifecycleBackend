/**
 * OEE / availability helpers for Production module.
 *
 * Availability % = (planned - downtime) / planned * 100
 * Performance %  = (ideal_cycle_time * actual_prod) / available_minutes * 100
 * Quality %      = (actual_prod - defective_prod) / actual_prod * 100
 * OEE %          = A/100 * P/100 * Q/100 * 100
 */

const clampPct = (n) => {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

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
 * Build [windowStart, windowEnd) Date range for a shift on a calendar day (local wall clock).
 * Overnight shifts: start on prodDate, end next calendar day.
 */
function shiftWindowOnDate(prodDate, startTime, endTime) {
  const day = String(prodDate).slice(0, 10);
  const startMin = timeToMinutes(startTime);
  const endMin = timeToMinutes(endTime);
  if (startMin == null || endMin == null) return null;

  const [y, mo, d] = day.split('-').map(Number);
  const start = new Date(y, mo - 1, d, Math.floor(startMin / 60), Math.round(startMin % 60), 0, 0);
  const end = new Date(y, mo - 1, d, Math.floor(endMin / 60), Math.round(endMin % 60), 0, 0);
  if (end <= start) end.setDate(end.getDate() + 1);
  return { start, end };
}

/** Full calendar day window [00:00, next 00:00). */
function dayWindow(prodDate) {
  const day = String(prodDate).slice(0, 10);
  const [y, mo, d] = day.split('-').map(Number);
  const start = new Date(y, mo - 1, d, 0, 0, 0, 0);
  const end = new Date(y, mo - 1, d + 1, 0, 0, 0, 0);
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
 * @param {Array<{break_start:any, break_end:any}>} breaks
 */
function downtimeMinutesInWindow(breaks, windowStart, windowEnd) {
  if (!Array.isArray(breaks) || !windowStart || !windowEnd) return 0;
  let total = 0;
  for (const b of breaks) {
    if (!b?.break_start) continue;
    // Open CBM breaks (null end) count through "now" for live availability
    const end = b.break_end || new Date();
    total += overlapMinutes(b.break_start, end, windowStart, windowEnd);
  }
  return Math.max(0, total);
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
