require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

(async () => {
  const pool = await getTenantPool('ORG004');
  await runWithDb(pool, async () => {
    const emp = await rio.handleChat({
      message: 'Cancel',
      draft: {
        source: 'emp_assign',
        step: 'manage',
        dept_name: 'Plant 2 - Rolling Mill',
      },
      pendingIntent: 'emp_assign',
      userCtx: { orgId: 'ORG004', userId: 'USR004', hasSuperAccess: true },
    });
    const dept = await rio.handleChat({
      message: 'Cancel',
      draft: {
        source: 'dept_assign',
        step: 'asset',
        dept_name: 'Plant 1 - Machining & Fabrication',
      },
      pendingIntent: 'dept_assign',
      userCtx: { orgId: 'ORG004', userId: 'USR004', hasSuperAccess: true },
    });
    console.log('emp', emp.reply);
    console.log('dept', dept.reply);
    if (!/^Thanks for the Plant 2 - Rolling Mill employee assignment\.$/.test(emp.reply)) {
      throw new Error('employee cancel message');
    }
    if (!/^Thanks for the Plant 1 - Machining & Fabrication department assignment\.$/.test(dept.reply)) {
      throw new Error('department cancel message');
    }
  });
  console.log('PASS');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
