/**
 * Validate spare demand forecast from FSN + issue qty.
 * Usage: node scripts/test-spare-forecast.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const forecast = require('../services/spareForecastService');

const ORG = process.env.WHATSAPP_TEST_ORG_ID || 'ORG004';

async function main() {
  const pool = await getTenantPool(ORG);
  await runWithDb(pool, async () => {
    const data = await forecast.getSparePartForecast({
      orgId: ORG,
      thresholdDays: 180,
      hasSuperAccess: true,
    });

    console.log('thresholdDays:', data.thresholdDays);
    console.log('method:', data.method);
    console.log('summary:', JSON.stringify(data.summary, null, 2));
    console.log('\npart_code\tfsn\ton_hand\tqty_win\trate\tf30\tf90\tcover\trisk\treorder');
    for (const r of (data.rows || []).slice(0, 20)) {
      console.log(
        [
          r.part_code,
          r.fsn_class,
          r.on_hand,
          r.qty_issued_window,
          r.daily_issue_rate,
          r.forecast_30,
          r.forecast_90,
          r.days_of_cover ?? '—',
          r.stockout_risk,
          r.suggested_reorder_qty,
        ].join('\t'),
      );
    }

    const byClass = { Fast: null, Slow: null, 'Non-moving': null };
    for (const r of data.rows || []) {
      if (!byClass[r.fsn_class]) byClass[r.fsn_class] = r;
    }
    console.log('\nSample per FSN class:');
    for (const [cls, r] of Object.entries(byClass)) {
      if (!r) {
        console.log(`  ${cls}: (none)`);
        continue;
      }
      console.log(
        `  ${cls}: ${r.part_code} risk=${r.stockout_risk} f90=${r.forecast_90} reorder=${r.suggested_reorder_qty} factor=${r.demand_factor}`,
      );
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
