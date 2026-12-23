/**
 * Full RIO EAM module catalog for chatbot navigation.
 * Covers screens across Assets, Maintenance, Spares, Reports, Production, Admin, etc.
 * Matching is token/alias based — no need to add one regex per question.
 */

function humanizeAppId(appId) {
  return String(appId || '')
    .replace(/[_/]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleFromPath(path) {
  const last = String(path || '')
    .split('/')
    .filter(Boolean)
    .pop();
  return String(last || '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** @type {Array<{id:string,title:string,path:string,how:string,aliases:string[],group:string}>} */
const MODULES = [
  // Core
  { id: 'DASHBOARD', title: 'Dashboard', path: '/dashboard', how: 'Sidebar → Dashboard', group: 'core', aliases: ['home', 'main dashboard'] },
  { id: 'ASSETS', title: 'Assets', path: '/assets', how: 'Sidebar → Assets', group: 'assets', aliases: ['asset list', 'asset master', 'asset health', 'health score'] },
  { id: 'ADDASSET', title: 'Add Asset', path: '/assets/add', how: 'Assets → Add', group: 'assets', aliases: ['create asset', 'new asset'] },
  { id: 'GROUPASSET', title: 'Asset Groups', path: '/group-asset', how: 'Sidebar → Asset Groups', group: 'assets', aliases: ['group asset', 'asset group'] },
  { id: 'DEPTASSIGNMENT', title: 'Assign Department Assets', path: '/assign-department-assets', how: 'Asset Assignment → Department', group: 'assignment', aliases: ['department assignment', 'assign department'] },
  { id: 'EMPASSIGNMENT', title: 'Assign Employee Assets', path: '/assign-employee-assets', how: 'Asset Assignment → Employee', group: 'assignment', aliases: ['employee assignment', 'assign employee'] },
  { id: 'COSTCENTERTRANSFER', title: 'Cost Center Transfer', path: '/cost-center-transfer', how: 'Asset Assignment → Cost Center Transfer', group: 'assignment', aliases: ['cost centre transfer', 'cost center'] },

  // Maintenance
  { id: 'MAINTENANCEAPPROVAL', title: 'Maintenance Approval', path: '/maintenance-approval', how: 'Maintenance → Maintenance Approval', group: 'maintenance', aliases: ['maint approval', 'approve maintenance'] },
  { id: 'SUPERVISORAPPROVAL', title: 'Maintenance List / Supervisor', path: '/maintenance-list', how: 'Maintenance → Maintenance List', group: 'maintenance', aliases: ['maintenance list', 'supervisor approval'] },
  { id: 'MAINTENANCESCHEDULE', title: 'Maintenance Schedule', path: '/maintenance-schedule-view', how: 'Maintenance → Schedule', group: 'maintenance', aliases: ['maint schedule', 'schedule view'] },
  { id: 'WORKORDERMANAGEMENT', title: 'Work Order Management', path: '/workorder-management', how: 'Sidebar → Workorder Management', group: 'maintenance', aliases: ['work order', 'workorder', 'wo management'] },
  { id: 'REPORTBREAKDOWN', title: 'Report Breakdown', path: '/report-breakdown', how: 'Report Breakdown menu', group: 'breakdown', aliases: ['create breakdown', 'raise breakdown', 'breakdown form'] },
  { id: 'EMPLOYEE_REPORT_BREAKDOWN', title: 'Employee Report Breakdown', path: '/employee-report-breakdown', how: 'Report Breakdown → Employee', group: 'breakdown', aliases: ['employee breakdown'] },

  // Inspection
  { id: 'INSPECTIONVIEW', title: 'Inspection', path: '/inspection-view', how: 'Inspection → List / View', group: 'inspection', aliases: ['inspection list', 'inspection view'] },
  { id: 'INSPECTIONAPPROVAL', title: 'Inspection Approval', path: '/inspection-approval', how: 'Inspection → Approval', group: 'inspection', aliases: ['approve inspection'] },

  // Spares
  { id: 'SPAREPARTMGMT', title: 'Spare part consumption report', path: '/spare-part-management', how: 'Reports → Spare part consumption report', group: 'spares', aliases: ['spare consumption', 'spare part consumption', 'consumption report', 'demand forecast', 'fsn', 'slow non moving', 'spare management', 'restock alerts', 'restock', 'reorder alerts'] },
  { id: 'SPAREPARTISSUE', title: 'Spare Part Issue', path: '/spare-part-issue', how: 'Spare Parts → Issue', group: 'spares', aliases: ['issue spare', 'spare issue'] },
  { id: 'SPAREPARTAPPROVAL', title: 'Spare Part Approval', path: '/spare-part-approval', how: 'Spare Parts → Approval', group: 'spares', aliases: ['approve spare', 'spare approval'] },
  { id: 'SPAREPARTLIST', title: 'Spare Part Request / List', path: '/spare-part-list', how: 'Spare Parts → Request', group: 'spares', aliases: ['spare request', 'spare part request', 'spare list'] },
  { id: 'SPAREPARTMASTER', title: 'Spare Part Master', path: '/master-data/spare-part', how: 'Master Data → Spare Part', group: 'spares', aliases: ['spare master', 'spare part master'] },
  { id: 'SPAREPARTS', title: 'Spare Part Lot / Category', path: '/master-data/spare-parts', how: 'Spare Parts → Lot / Master Data', group: 'spares', aliases: ['spare lot', 'spare part lot', 'spare category'] },
  { id: 'SPAREPARTSCONFIG', title: 'Spare Part Category Config', path: '/master-data/spare-parts-configuration', how: 'Master Data → Spare Parts Configuration', group: 'spares', aliases: ['spare configuration'] },
  { id: 'SPAREPARTSREPORT', title: 'Spare Parts Report', path: '/reports/spare-parts-report', how: 'Reports → Spare Parts Report', group: 'reports', aliases: ['spares report'] },
  { id: 'OUTOFSTOCKREPORT', title: 'Purchase Requirement / Out of Stock', path: '/reports/purchase-requirement', how: 'Reports → Purchase Requirement', group: 'reports', aliases: ['out of stock', 'purchase requirement', 'reorder report'] },

  // Reports
  { id: 'BREAKDOWNHISTORY', title: 'Breakdown History', path: '/reports/breakdown-history', how: 'Reports → Breakdown History', group: 'reports', aliases: ['breakdown history', 'breakdown history report', 'history of breakdown'] },
  { id: 'BREAKDOWNREOPENDETAILS', title: 'Breakdown Reopen Details', path: '/reports/breakdown-reopen-details', how: 'Reports → Breakdown Reopen Details', group: 'reports', aliases: ['reopen details', 'breakdown reopen'] },
  { id: 'REOPENEDBREAKDOWNS', title: 'Reopened Breakdowns', path: '/reports/reopened-breakdowns', how: 'Reports → Reopened Breakdowns', group: 'reports', aliases: ['reopened breakdown'] },
  { id: 'MAINTENANCEHISTORY', title: 'Maintenance History', path: '/reports/maintenance-history', how: 'Reports → Maintenance History', group: 'reports', aliases: ['maint history', 'maintenance history report'] },
  { id: 'MAINTENANCESTATUSREPORT', title: 'Maintenance Status Report', path: '/reports/maintenance-status', how: 'Reports → Maintenance Status', group: 'reports', aliases: ['maintenance status'] },
  { id: 'UPCOMINGMAINTENANCESCHEDULE', title: 'Upcoming Maintenance Schedule', path: '/reports/upcoming-maintenance-schedule', how: 'Reports → Upcoming Maintenance', group: 'reports', aliases: ['upcoming maintenance', 'upcoming schedule'] },
  { id: 'ASSETREPORT', title: 'Asset Report', path: '/reports/asset-report', how: 'Reports → Asset Report', group: 'reports', aliases: ['assets report'] },
  { id: 'ASSETLIFECYCLEREPORT', title: 'Asset Lifecycle Report', path: '/reports/asset-lifecycle-report', how: 'Reports → Asset Lifecycle', group: 'reports', aliases: ['lifecycle report', 'asset lifecycle'] },
  { id: 'ASSETVALUATION', title: 'Asset Valuation', path: '/reports/asset-valuation', how: 'Reports → Asset Valuation', group: 'reports', aliases: ['valuation report'] },
  { id: 'ASSETWORKFLOWHISTORY', title: 'Asset Workflow History', path: '/reports/asset-workflow-history', how: 'Reports → Asset Workflow History', group: 'reports', aliases: ['workflow history'] },
  { id: 'USAGEBASEDASSETREPORT', title: 'Usage Based Asset Report', path: '/reports/usage-based-asset', how: 'Reports → Usage Based Asset', group: 'reports', aliases: ['usage based', 'usage report'] },
  { id: 'CONSOLIDATEDASSETREPORT', title: 'Consolidated Asset Register', path: '/reports/consolidated-asset-register', how: 'Reports → Consolidated Asset Register', group: 'reports', aliases: ['consolidated register', 'asset register'] },
  { id: 'SLAREPORT', title: 'SLA Report', path: '/reports/sla-report', how: 'Reports → SLA Report', group: 'reports', aliases: ['sla'] },
  { id: 'SLAVENDORPERFORMANCE', title: 'SLA Vendor Performance', path: '/reports/sla-vendor-performance', how: 'Reports → SLA Vendor Performance', group: 'reports', aliases: ['vendor performance', 'sla vendor'] },
  { id: 'QAAUDITREPORT', title: 'QA Audit Report', path: '/reports/qa-audit-report', how: 'Reports → QA Audit', group: 'reports', aliases: ['qa audit', 'qa report'] },
  { id: 'AUDITREPORT', title: 'Audit Reports', path: '/reports/audit-reports', how: 'Reports → Audit Reports', group: 'reports', aliases: ['audit report'] },
  { id: 'WORKFORCEREPORT', title: 'Workforce Report', path: '/reports/workforce', how: 'Reports → Workforce', group: 'reports', aliases: ['workforce'] },
  { id: 'PRODUCTIONAVAILREPORT', title: 'Production Availability Report', path: '/reports/production-availability', how: 'Reports → Production Availability', group: 'reports', aliases: ['production availability', 'day wise availability', 'day-wise'] },
  { id: 'UTILITYREPORT', title: 'Utility Consumption Report', path: '/reports/utility-consumption', how: 'Reports → Utility Consumption', group: 'reports', aliases: ['utility report', 'utility consumption report'] },
  { id: 'CONSUMABLESREPORT', title: 'Consumables Report', path: '/reports/consumables', how: 'Reports → Consumables', group: 'reports', aliases: ['consumables report'] },

  // Production
  { id: 'PRODUCTIONDASHBOARD', title: 'Production Dashboard', path: '/production/dashboard', how: 'Production → Dashboard', group: 'production', aliases: ['production home'] },
  { id: 'PRODUCTIONLINES', title: 'Production Lines', path: '/production/lines', how: 'Production → Lines', group: 'production', aliases: ['lines'] },
  { id: 'MACHAVAIL', title: 'Machine Availability', path: '/production/machine-availability', how: 'Production → Machine Availability', group: 'production', aliases: ['mtbf', 'machine availability', 'oee', 'downtime'] },
  { id: 'PRODUCTIONDATA', title: 'Production Data Entry', path: '/production/data-entry', how: 'Production → Data Entry', group: 'production', aliases: ['production entry', 'data entry'] },

  // Utilities / Consumables / Inventory
  { id: 'UTILITYMASTER', title: 'Utility Master', path: '/utilities/master', how: 'Utilities → Master', group: 'utilities', aliases: ['utility master'] },
  { id: 'UTILITYATMAPPING', title: 'Utility Asset Type Mapping', path: '/utilities/asset-type-mapping', how: 'Utilities → Asset Type Mapping', group: 'utilities', aliases: ['utility mapping'] },
  { id: 'UTILITYCONSUMPTION', title: 'Utility Consumption', path: '/utilities/consumption', how: 'Utilities → Record Consumption', group: 'utilities', aliases: ['record consumption', 'utility consumption'] },
  { id: 'CONSUMABLESMASTER', title: 'Consumables Master', path: '/consumables/master', how: 'Consumables → Master', group: 'consumables', aliases: ['consumable master'] },
  { id: 'CONSUMABLESINVENTORY', title: 'Consumables Inventory', path: '/consumables/inventory', how: 'Consumables → Inventory', group: 'consumables', aliases: ['consumable inventory'] },
  { id: 'CONSUMABLESUSAGE', title: 'Consumables Usage', path: '/consumables/usage', how: 'Consumables → Usage', group: 'consumables', aliases: ['consumable usage'] },
  { id: 'INVENTORYCATEGORY', title: 'Inventory Category', path: '/inventory/category', how: 'Inventory → Category', group: 'inventory', aliases: ['inventory category'] },

  // Scrap
  { id: 'SCRAPASSETS', title: 'Scrap Assets', path: '/scrap-assets', how: 'Scrap → Assets', group: 'scrap', aliases: ['scrap list', 'scrap asset'] },
  { id: 'SCRAPMAINTENANCEAPPROVAL', title: 'Scrap Approval', path: '/scrap-approval', how: 'Scrap → Approval', group: 'scrap', aliases: ['scrap maintenance approval'] },
  { id: 'SCRAPSALES', title: 'Scrap Sales', path: '/scrap-sales', how: 'Scrap → Sales', group: 'scrap', aliases: ['scrap sale'] },

  // Certificates / Print
  { id: 'CERTIFICATIONS', title: 'Certificates', path: '/certifications', how: 'Certificates menu', group: 'certificates', aliases: ['certificate'] },
  { id: 'TECHCERTUPLOAD', title: 'Technician Certificates', path: '/technician-certificates', how: 'Certificates → Employee Tech Certificate', group: 'certificates', aliases: ['tech certificate', 'technician certificate'] },
  { id: 'HR_MANAGERAPPROVAL', title: 'HR/Manager Approval', path: '/tech-cert-approvals', how: 'Certificates → HR/Manager Approval', group: 'certificates', aliases: ['hr approval', 'manager approval', 'tech cert approval'] },
  { id: 'SERIALNUMBERPRINT', title: 'Serial Number Print', path: '/serial-number-print', how: 'Sidebar → Serial Number Print', group: 'print', aliases: ['serial print', 'print serial'] },
  { id: 'BULKSERIALNUMBERPRINT', title: 'Bulk Serial Number Print', path: '/bulk-serial-number-print', how: 'Admin / Print → Bulk Serial', group: 'print', aliases: ['bulk serial', 'bulk print'] },

  // Vendor
  { id: 'VENDORS', title: 'Vendors', path: '/master-data/vendors', how: 'Master Data → Vendors', group: 'master', aliases: ['vendor master', 'vendor list'] },
  { id: 'VENDORRENEWALAPPROVAL', title: 'Vendor Renewal Approval', path: '/vendor-renewal-approval', how: 'Approvals → Vendor Renewal', group: 'approvals', aliases: ['vendor renewal'] },

  // Master data / Admin
  { id: 'MASTERDATA', title: 'Master Data', path: '/master-data/vendors', how: 'Sidebar → Master Data', group: 'master', aliases: ['masters'] },
  { id: 'ORGANIZATIONS', title: 'Organizations', path: '/master-data/organizations', how: 'Master Data → Organizations', group: 'master', aliases: ['organisation', 'org master'] },
  { id: 'ASSETTYPES', title: 'Asset Types', path: '/master-data/asset-types', how: 'Master Data → Asset Types', group: 'master', aliases: ['asset type'] },
  { id: 'DEPARTMENTS', title: 'Departments', path: '/master-data/departments', how: 'Master Data → Departments', group: 'master', aliases: ['department master'] },
  { id: 'BRANCHES', title: 'Branches', path: '/master-data/branches', how: 'Master Data → Branches', group: 'master', aliases: ['branch master'] },
  { id: 'BRANCHDEPTMAPPING', title: 'Branch–Dept Mapping', path: '/master-data/branch-dept-mapping', how: 'Master Data → Branch Dept Mapping', group: 'master', aliases: ['branch department mapping'] },
  { id: 'AUDITATMAPPING', title: 'Audit Type Mapping', path: '/master-data/audit-type-mapping', how: 'Master Data → Audit Type Mapping', group: 'master', aliases: ['audit mapping'] },
  { id: 'USERS', title: 'Users', path: '/master-data/user-roles', how: 'Master Data → Users', group: 'master', aliases: ['user master', 'user list'] },
  { id: 'USERROLES', title: 'Job Roles', path: '/master-data/job-roles', how: 'Master Data → Job Roles', group: 'master', aliases: ['job role', 'roles'] },
  { id: 'ROLES', title: 'Uploads / Roles', path: '/master-data/uploads', how: 'Master Data → Uploads', group: 'master', aliases: ['uploads'] },
  { id: 'ADMINSETTINGS', title: 'Admin Settings', path: '/admin-settings-view', how: 'Sidebar → Admin Settings', group: 'admin', aliases: ['admin', 'settings'] },
  { id: 'AUDITLOGS', title: 'Audit Logs', path: '/audit-logs-view', how: 'Admin → Audit Logs', group: 'admin', aliases: ['audit log'] },
  { id: 'AUDITLOGCONFIG', title: 'Audit Log Config', path: '/audit-log-config', how: 'Admin → Audit Log Config', group: 'admin', aliases: ['audit config'] },
  { id: 'COLUMNACCESSCONFIG', title: 'Column Access Config', path: '/adminsettings/configuration/data-config', how: 'Admin Settings → Column Access', group: 'admin', aliases: ['column access', 'data config'] },
  { id: 'MAINTENANCECONFIG', title: 'Maintenance Configuration', path: '/adminsettings/configuration/maintenance-config', how: 'Admin → Maintenance Config', group: 'admin', aliases: ['maint config'] },
  { id: 'PROPERTIES', title: 'Properties', path: '/adminsettings/configuration/properties', how: 'Admin → Properties', group: 'admin', aliases: ['property config'] },
  { id: 'BREAKDOWNREASONCODES', title: 'Breakdown Reason Codes', path: '/adminsettings/configuration/breakdown-reason-codes', how: 'Admin → Breakdown Reason Codes', group: 'admin', aliases: ['reason codes', 'breakdown reasons'] },
  { id: 'INSPECTIONCHECKLISTS', title: 'Inspection Checklists', path: '/adminsettings/configuration/inspection-checklists', how: 'Admin → Inspection Checklists', group: 'admin', aliases: ['checklist'] },
  { id: 'INSPECTIONFREQUENCY', title: 'Inspection Frequency', path: '/adminsettings/configuration/inspection-frequency', how: 'Admin → Inspection Frequency', group: 'admin', aliases: ['inspection freq'] },
  { id: 'ASSETTYPECHECKLISTMAPPING', title: 'Asset Type Checklist Mapping', path: '/adminsettings/configuration/asset-type-checklist-mapping', how: 'Admin → Asset Type Checklist Mapping', group: 'admin', aliases: ['checklist mapping'] },
  { id: 'OPCCONFIG', title: 'OPC Configuration', path: '/adminsettings/configuration/opc-configuration', how: 'Admin → OPC Configuration', group: 'admin', aliases: ['opc', 'opc config'] },
  { id: 'JOBMONITOR', title: 'Job Monitor', path: '/adminsettings/configuration/job-monitor', how: 'Admin → Job Monitor', group: 'admin', aliases: ['jobs', 'cron monitor'] },
  { id: 'ONETIMECRON', title: 'One Time Cron', path: '/adminsettings/configuration/one-time-cron', how: 'Admin → One Time Cron', group: 'admin', aliases: ['one time cron'] },
  { id: 'TEXTMESSAGES', title: 'Text Messages', path: '/adminsettings/configuration/text-messages', how: 'Admin → Text Messages', group: 'admin', aliases: ['text message', 'i18n messages'] },
  { id: 'VOICEASSISTANT', title: 'Voice Assistant', path: '/voice-assistant', how: 'Use mic in RIO AI, or Voice Assistant page', group: 'core', aliases: ['voice', 'mic', 'talk to asset'] },
];

const STOP = new Set([
  'a', 'an', 'the', 'i', 'me', 'my', 'to', 'for', 'of', 'in', 'on', 'at', 'and', 'or',
  'need', 'needs', 'want', 'wanted', 'get', 'got', 'show', 'open', 'go', 'please',
  'where', 'how', 'is', 'are', 'do', 'does', 'can', 'could', 'would', 'like', 'take',
  'page', 'screen', 'menu', 'module', 'form', 'the', 'an',
]);

/** Exact / regex typo fixes common in typed + voice STT. */
const TYPO_FIXES = [
  [/\bmaintainence\b/g, 'maintenance'],
  [/\bmaintenence\b/g, 'maintenance'],
  [/\bmaintainance\b/g, 'maintenance'],
  [/\bmaintainence\b/g, 'maintenance'],
  [/\btthe\b/g, 'the'],
  [/\bteh\b/g, 'the'],
  [/\bth\b/g, 'the'],
  [/\bassest\b/g, 'asset'],
  [/\bassests\b/g, 'assets'],
  [/\bassts\b/g, 'assets'],
  [/\basste\b/g, 'asset'],
  [/\bassined\b/g, 'assigned'],
  [/\bassigend\b/g, 'assigned'],
  [/\bassignd\b/g, 'assigned'],
  [/\bassigne\b/g, 'assigned'],
  [/\bunassined\b/g, 'unassigned'],
  [/\bunassigend\b/g, 'unassigned'],
  [/\bun[- ]?assign\b/g, 'unassigned'],
  [/\bdeparment\b/g, 'department'],
  [/\bdepartmant\b/g, 'department'],
  [/\bdepartement\b/g, 'department'],
  [/\bdeptartment\b/g, 'department'],
  [/\bdecommisioned\b/g, 'decommissioned'],
  [/\bdecomissioned\b/g, 'decommissioned'],
  [/\bdecommission\b/g, 'decommissioned'],
  [/\bdecommision\b/g, 'decommissioned'],
  [/\bscraped\b/g, 'scrapped'],
  [/\borganistion\b/g, 'organisation'],
  [/\borganisation\b/g, 'organisation'],
  [/\borganization\b/g, 'organization'],
  [/\bbrnach\b/g, 'branch'],
  [/\bbranh\b/g, 'branch'],
  [/\bbranchn\b/g, 'branch'],
  [/\bhowmany\b/g, 'how many'],
  [/\blistout\b/g, 'list out'],
  [/\bshowme\b/g, 'show me'],
  // Glued name + auxiliary from typing/STT: "rajhas" → "raj has", "gokulrajhave" → "gokulraj have"
  [
    /\b([a-z]{3,})(has|have|was|were)(been)?\b/g,
    (full, pre, aux, been) => {
      const keep = new Set([
        'this',
        'that',
        'what',
        'which',
        'there',
        'where',
        'who',
        'she',
        'he',
        'it',
        'asset',
        'assets',
        'thomas',
        'mahas',
      ]);
      if (keep.has(pre)) return full;
      return `${pre} ${aux}${been ? ` ${been}` : ''}`;
    },
  ],
];

/** Canonical keywords — tokens within edit distance 1–2 snap here (typing/voice noise). */
const FUZZY_KEYWORDS = [
  'assign',
  'assignment',
  'assigned',
  'unassigned',
  'asset',
  'assets',
  'department',
  'departments',
  'decommissioned',
  'scrapped',
  'organisation',
  'organization',
  'branch',
  'branches',
  'department',
  'departments',
  'maintenance',
  'production',
  'employee',
  'list',
  'total',
  'count',
  'dashboard',
  'spare',
  'spares',
  'restock',
  'running',
];

function editDistance(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const prev = new Array(t.length + 1);
  const cur = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j += 1) prev[j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= t.length; j += 1) prev[j] = cur[j];
  }
  return prev[t.length];
}

function fuzzySnapToken(token) {
  const w = String(token || '').toLowerCase();
  if (!w || w.length < 4) return w;
  if (FUZZY_KEYWORDS.includes(w)) return w;
  let best = null;
  let bestDist = 99;
  for (const kw of FUZZY_KEYWORDS) {
    const maxDist = kw.length >= 8 ? 2 : 1;
    if (Math.abs(kw.length - w.length) > maxDist) continue;
    const d = editDistance(w, kw);
    if (d < bestDist && d <= maxDist) {
      bestDist = d;
      best = kw;
      if (d === 0) break;
    }
  }
  return best || w;
}

/**
 * Normalize for intent matching: lowercase, punctuation strip,
 * common typo fixes, and light fuzzy keyword snap (voice/typing noise).
 */
function normalize(value) {
  let s = String(value || '')
    .toLowerCase()
    .replace(/[^\w\s/-]/g, ' ');

  for (const [re, to] of TYPO_FIXES) {
    s = s.replace(re, to);
  }

  s = s
    .split(/\s+/)
    .map((tok) => fuzzySnapToken(tok))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}

function tokensOf(text) {
  return normalize(text)
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t && t.length > 1 && !STOP.has(t));
}

function scoreModule(query, mod) {
  const q = normalize(query);
  const qTokens = tokensOf(query);
  if (!qTokens.length) return 0;

  const title = normalize(mod.title);
  const aliasBlob = normalize([mod.title, ...(mod.aliases || []), mod.group, humanizeAppId(mod.id)].join(' '));
  const pathBits = normalize(String(mod.path || '').replace(/\//g, ' ').replace(/-/g, ' '));

  let score = 0;

  // Exact / phrase hits
  if (title && q.includes(title)) score += 120;
  for (const alias of mod.aliases || []) {
    const a = normalize(alias);
    if (a && q.includes(a)) score += 100;
  }

  // Token overlap
  const titleTokens = new Set(tokensOf(mod.title));
  const aliasTokens = new Set(tokensOf(aliasBlob + ' ' + pathBits));
  for (const tok of qTokens) {
    if (titleTokens.has(tok)) score += 28;
    else if (aliasTokens.has(tok)) score += 18;
    else if (aliasBlob.includes(tok)) score += 10;
  }

  // Prefer more specific multi-token matches
  if (qTokens.length >= 2) {
    const joined = qTokens.join(' ');
    if (title.includes(joined) || aliasBlob.includes(joined)) score += 40;
  }

  // Light penalty for very generic single-token matches like "report"
  if (qTokens.length === 1 && ['report', 'list', 'approval', 'asset', 'spare'].includes(qTokens[0])) {
    score -= 20;
  }

  return score;
}

/**
 * Find best module(s) for a free-text ask ("i need breakdown history report").
 */
function findModules(query, { limit = 5, minScore = 36 } = {}) {
  const scored = MODULES.map((m) => ({
    ...m,
    score: scoreModule(query, m),
  }))
    .filter((m) => m.score >= minScore)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));

  return scored.slice(0, limit);
}

function findBestModule(query) {
  return findModules(query, { limit: 1 })[0] || null;
}

function toNavGuide(mod) {
  if (!mod) return null;
  return {
    id: mod.id,
    title: mod.title,
    path: mod.path,
    how: mod.how || `Open ${mod.title}`,
    score: mod.score,
  };
}

module.exports = {
  MODULES,
  findModules,
  findBestModule,
  toNavGuide,
  normalize,
  editDistance,
  fuzzySnapToken,
  titleFromPath,
};
