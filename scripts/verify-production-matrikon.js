#!/usr/bin/env node
/**
 * Benchmark checklist: Matrikon/readings → CBM latch → dashboard red + Top 5;
 * day/shift availability vs hand calc; OEE from production data.
 *
 *   node scripts/verify-production-matrikon.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert');
const { Pool } = require('pg');
const { runWithDb } = require('../utils/dbContext');
const cbmEvaluator = require('../services/cbmEvaluator');
const productionModel = require('../models/productionModel');
const oee = require('../services/oeeCalculator');

const DB = 'manufacturing_db';
const ORG = 'ORG004';
const SERVER = 'OPS001';
const ASSET = 'ASS019';
const TAG_SPINDLE = 'CNC.Spindle Speed';

function tenantUrl(dbName) {
  const base = process.env.TENANT_DATABASE_URL || process.env.DATABASE_URL;
  return base.replace(/\/([^/?]+)(\?.*)?$/i, `/${dbName}$2`);
}

function almost(a, b, tol = 1) {
  assert.ok(Math.abs(Number(a) - Number(b)) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

(async () => {
  const pool = new Pool({ connectionString: tenantUrl(DB), ssl: false });
  try {
    await runWithDb(pool, async () => {
      // Keep OPC "connected" badge green
      await pool.query(
        `UPDATE "tblOpcServers" SET last_seen = NOW() WHERE server_id = $1 AND org_id = $2`,
        [SERVER, ORG],
      );

      // --- 1) Existing latched CBM → red machine + top alerts ---
      const dash1 = await productionModel.getDashboard({ orgId: ORG, date: '2026-11-25' });
      assert.ok(dash1.opc_connected, 'opc_connected should be true after touch');
      const m1 = dash1.lines.flatMap((l) => l.machines).find((m) => m.asset_id === ASSET);
      assert.ok(m1, `${ASSET} should be on a production line`);
      assert.strictEqual(m1.status, 'Alert', `${ASSET} should be Alert when CBM is_met`);
      const line1 = dash1.lines.find((l) => (l.machines || []).some((m) => m.asset_id === ASSET));
      assert.strictEqual(line1.status, 'Alert');
      assert.ok(
        dash1.top_alerts.some((a) => a.asset_id === ASSET && a.is_met),
        'Top 5 alerts should include latched CBM for line asset',
      );
      console.log('✓ dashboard: latched CBM → red machine + Top 5 alerts');

      // --- 2) Matrikon path: POST-equivalent reading above threshold → latch ---
      await pool.query(
        `UPDATE "tblCbm"
            SET is_met = false,
                last_triggered_on = NULL,
                last_evaluated_on = NULL
          WHERE cbm_id = 'CBM010' AND asset_id = $1`,
        [ASSET],
      );

      const results = await cbmEvaluator.evaluateReadings(SERVER, ORG, [
        { tag_full_path: TAG_SPINDLE, value: 7500, quality: 192 },
      ]);
      const hit = results.find((r) => r.cbm_id === 'CBM010');
      assert.ok(hit, 'CBM010 should evaluate for Spindle Speed reading');
      assert.ok(
        ['created', 'still_met', 'skipped'].includes(hit.status),
        `expected create/latch/skip outcome, got ${JSON.stringify(hit)}`,
      );

      const { rows: cbmRows } = await pool.query(
        `SELECT is_met, last_value FROM "tblCbm" WHERE cbm_id = 'CBM010'`,
      );
      assert.ok(cbmRows[0].is_met, 'CBM010 is_met should latch after over-limit reading');
      almost(cbmRows[0].last_value, 7500, 0.01);

      const dash2 = await productionModel.getDashboard({ orgId: ORG, date: '2026-11-25' });
      const m2 = dash2.lines.flatMap((l) => l.machines).find((m) => m.asset_id === ASSET);
      assert.strictEqual(m2.status, 'Alert');
      assert.ok(
        dash2.top_alerts.some((a) => a.cbm_id === 'CBM010' || (a.asset_id === ASSET && a.is_met)),
        'Top alerts should reflect new Spindle Speed latch',
      );
      console.log('✓ Matrikon reading → cbmEvaluator latch → dashboard Alert');

      // --- 3) Day-wise / shift-wise availability hand calc (ASS035 demo breaks) ---
      const day = await productionModel.dayWiseReport({
        orgId: ORG,
        from: '2026-11-25',
        to: '2026-11-25',
        assetId: 'ASS035',
      });
      const dayBucket = (day.rows || []).find((r) => r.date === '2026-11-25') || (day.rows || [])[0];
      const dayRow = (dayBucket?.assets || []).find((a) => a.asset_id === 'ASS035');
      assert.ok(dayRow, 'day-wise row for ASS035');
      // Demo: 30min + 60min = 90min downtime; planned = sum of 3×480 shifts = 1440
      const planned = Number(dayRow.planned_minutes);
      const down = Number(dayRow.downtime_minutes);
      almost(down, 90, 2);
      almost(dayRow.availability, ((planned - down) / planned) * 100, 0.5);
      console.log(`✓ day-wise ASS035: downtime≈${down} avail=${dayRow.availability}%`);

      const shift = await productionModel.shiftWiseReport({
        orgId: ORG,
        date: '2026-11-25',
        assetId: 'ASS035',
      });
      const shBucket = (shift.rows || []).find((r) => r.shift_id === 'SHF001');
      const shA = (shBucket?.assets || []).find((a) => a.asset_id === 'ASS035');
      assert.ok(shA, 'shift-wise SHF001 row for ASS035');
      // Both breaks fall in Shift A 06:00–14:00 → 90 min
      almost(shA.downtime_minutes, 90, 2);
      almost(
        shA.availability,
        ((Number(shA.planned_minutes) - Number(shA.downtime_minutes)) / Number(shA.planned_minutes)) * 100,
        0.5,
      );
      console.log(`✓ shift-wise SHF001 ASS035: downtime≈${shA.downtime_minutes} avail=${shA.availability}%`);

      // --- 4) Performance / Quality / OEE from production data ---
      const pd = await productionModel.listProductionData({
        orgId: ORG,
        from: '2026-11-25',
        to: '2026-11-25',
        assetId: 'ASS035',
      });
      const row = pd[0];
      assert.ok(row, 'production data PDDEMO001');
      const bundle = oee.computeOeeBundle({
        plannedMinutes: 480,
        downtimeMinutes: 90,
        idealCycleTime: row.ideal_cycle_time,
        actualProd: row.actual_prod,
        defectiveProd: row.defective_prod,
      });
      const availMin = 480 - 90;
      almost(bundle.performance, (Number(row.ideal_cycle_time) * Number(row.actual_prod) / availMin) * 100, 0.1);
      almost(
        bundle.quality,
        ((Number(row.actual_prod) - Number(row.defective_prod)) / Number(row.actual_prod)) * 100,
        0.1,
      );
      almost(
        bundle.oee,
        (bundle.availability / 100) * (bundle.performance / 100) * (bundle.quality / 100) * 100,
        0.1,
      );
      console.log(`✓ OEE bundle ASS035: A=${bundle.availability} P=${bundle.performance} Q=${bundle.quality} OEE=${bundle.oee}`);

      console.log('✓ all production / Matrikon benchmarks passed');
    });
  } catch (err) {
    console.error('FAILED:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
    // config/db.js may open a shared pool on import — force exit
    process.exit(process.exitCode || 0);
  }
})();
