const catalog = require('../services/rioModuleCatalog');
const rio = require('../services/rioAssistantService');
const dept = require('../services/rioDeptAssignService');

const q = 'Assign an asset to a department';
console.log('normalized', catalog.normalize(q));
console.log('detectDept', dept.detectDeptAssignQuery(q));
console.log('detectChat', rio.detectChatIntent(q));
console.log('norm2', catalog.normalize('i would like to assign the branch'));
console.log('detect2', dept.detectDeptAssignQuery('i would like to assign the branch'));
