const rio = require('../services/rioAssistantService');
const catalog = require('../services/rioModuleCatalog');

const samples = [
  ['i need breakdown history', 'BREAKDOWNHISTORY'],
  ['i need breakdown history report', 'BREAKDOWNHISTORY'],
  ['i need spare part consumption report', 'SPAREPARTMGMT'],
  ['where is demand forecast', 'SPAREPARTMGMT'],
  ['maintenance approval', 'MAINTENANCEAPPROVAL'],
  ['i need machine availability', 'MACHAVAIL'],
  ['open work order management', 'WORKORDERMANAGEMENT'],
  ['spare part approval', 'SPAREPARTAPPROVAL'],
  ['asset health', 'ASSETS'],
  ['scrap assets', 'SCRAPASSETS'],
  ['inspection approval', 'INSPECTIONAPPROVAL'],
  ['vendor renewal', 'VENDORRENEWALAPPROVAL'],
  ['production dashboard', 'PRODUCTIONDASHBOARD'],
  ['Ask Furnace last maintenance', null], // ask, not nav
  ['create maintenance for furnace ASS084', null], // cm
];

let failed = 0;
console.log('catalog modules:', catalog.MODULES.length);
for (const [q, expectId] of samples) {
  const d = rio.detectChatIntent(q);
  const got = d.guide?.id || null;
  let ok;
  if (expectId == null) {
    ok = d.intent !== 'navigate';
  } else {
    ok = d.intent === 'navigate' && got === expectId;
  }
  console.log(`${ok ? 'PASS' : 'FAIL'} [${q}] intent=${d.intent} guide=${got} expect=${expectId}`);
  if (!ok) failed += 1;
}
process.exit(failed ? 1 : 0);
