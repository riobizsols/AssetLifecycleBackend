require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');
const catalog = require('../services/rioModuleCatalog');

const CASES = [
  ['can you list out tthe assined assest', 'asset_dashboard'],
  ['show me unassined assets', 'asset_dashboard'],
  ['how many decommisioned assest', 'decommissioned_assets'],
  ['for how many deparment the gokulraj have been assigned', 'employee_assignment'],
  ['how many assets gokulraaj has been assigned', 'employee_assignment'],
  ['listout assigned assets', 'asset_dashboard'],
  ['totl assets by organistion and brnach', 'asset_dashboard'],
];

(async () => {
  console.log('normalize sample:', catalog.normalize('list out tthe assined assest'));
  for (const [q, expect] of CASES) {
    const d = rio.detectChatIntent(q);
    const ok = d.intent === expect ? 'OK' : 'FAIL';
    console.log(ok, expect, '←', d.intent, '|', q);
  }

  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const ctx = {
      orgId: 'ORG004',
      userId: 'USR004',
      empIntId: 'EMP_INT_0004',
      hasSuperAccess: true,
    };
    const r1 = await rio.handleChat({
      message: 'can you list out tthe assined assest',
      userCtx: ctx,
    });
    const r2 = await rio.handleChat({
      message: 'for how many deparment the gokulraj have been assigned',
      userCtx: ctx,
    });
    const r3 = await rio.handleChat({
      message: 'how many decommisioned assest have been',
      userCtx: ctx,
    });

    console.log('list assigned intent', r1.intent, 'count', r1.facts?.assigned_count);
    console.log('gokulraj dept', r2.facts?.employee?.name, r2.facts?.department_count);
    console.log('decomm', r3.intent, r3.facts?.count);

    const ok =
      r1.intent === 'asset_dashboard' &&
      r1.facts?.assigned_count > 0 &&
      r2.intent === 'employee_assignment' &&
      r2.facts?.employee?.name === 'Gokul Raj' &&
      r3.intent === 'decommissioned_assets' &&
      r3.facts?.count > 0;
    console.log(ok ? 'PASS' : 'FAIL');
    process.exit(ok ? 0 : 1);
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
