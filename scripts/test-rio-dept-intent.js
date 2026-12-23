const rio = require('../services/rioAssistantService');

const cases = [
  ['Assign an asset to a department', 'dept_assign'],
  ['i would like to assign the branch', 'dept_assign'],
  ['open department assignment', 'navigate'],
  ['list assigned assets', 'asset_dashboard'],
  ['how many assets has gokul raj been assigned', 'employee_assignment'],
];

let failed = false;
for (const [q, expected] of cases) {
  const got = rio.detectChatIntent(q).intent;
  const ok = got === expected;
  console.log(ok ? 'OK' : 'BAD', q, '→', got);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);
