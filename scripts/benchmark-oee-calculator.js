#!/usr/bin/env node
/**
 * Formula benchmarks for oeeCalculator (no DB required).
 *   node scripts/benchmark-oee-calculator.js
 */
const assert = require('assert');
const oee = require('../services/oeeCalculator');

function almost(a, b, tol = 0.05) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

// Shift duration overnight
assert.strictEqual(oee.shiftDurationMinutes('08:00', '16:00'), 480);
assert.strictEqual(oee.shiftDurationMinutes('16:00', '00:00'), 480);
assert.strictEqual(oee.shiftDurationMinutes('00:00', '08:00'), 480);

// Excel-style day: 8h planned, 30min + 60min + ~59min downtime on Nov 24 evening
{
  const win = oee.dayWindow('2026-11-24');
  const breaks = [
    { break_start: '2026-11-24 18:00:00', break_end: '2026-11-24 18:30:00' },
    { break_start: '2026-11-24 20:00:00', break_end: '2026-11-24 21:00:00' },
    { break_start: '2026-11-24 23:00:00', break_end: '2026-11-24 23:59:00' },
  ];
  const down = oee.downtimeMinutesInWindow(breaks, win.start, win.end);
  almost(down, 30 + 60 + 59, 1);
  const avail = oee.availabilityPercent(8 * 60, down);
  // (480 - 149) / 480 ≈ 68.96%
  almost(avail, ((480 - down) / 480) * 100, 0.1);
}

// No negative when break covers full day
{
  const win = oee.dayWindow('2026-11-26');
  const breaks = [
    { break_start: '2026-11-26 00:00:00', break_end: '2026-11-27 00:00:00' },
  ];
  const down = oee.downtimeMinutesInWindow(breaks, win.start, win.end);
  almost(down, 24 * 60, 1);
  assert.strictEqual(oee.availabilityPercent(8 * 60, down), 0);
}

// Performance / Quality / OEE
{
  const bundle = oee.computeOeeBundle({
    plannedMinutes: 480,
    downtimeMinutes: 48,
    idealCycleTime: 1,
    actualProd: 95,
    defectiveProd: 5,
  });
  // available 432; perf = 95/432*100
  almost(bundle.availability, ((480 - 48) / 480) * 100);
  almost(bundle.performance, (1 * 95 / 432) * 100);
  almost(bundle.quality, (90 / 95) * 100);
  almost(
    bundle.oee,
    (bundle.availability / 100) * (bundle.performance / 100) * (bundle.quality / 100) * 100,
  );
}

// Shift window overnight
{
  const w = oee.shiftWindowOnDate('2026-11-24', '16:00', '00:00');
  assert.ok(w.start < w.end);
  assert.strictEqual(w.start.getHours(), 16);
  assert.strictEqual(w.end.getHours(), 0);
}

console.log('✓ oeeCalculator benchmarks passed');
