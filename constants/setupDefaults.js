const DEFAULT_ASSET_TYPES = [
  {
    id: "AT001",
    name: "Laptop",
    assignmentType: "user",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Personal computing devices assigned to employees."
  },
  {
    id: "AT002",
    name: "Software",
    assignmentType: "user",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: false,
    serialFormat: 1,
    depreciationType: "ND",
    description: "Licensed software subscriptions."
  },
  {
    id: "AT003",
    name: "Furniture",
    assignmentType: "department",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: false,
    serialFormat: 1,
    depreciationType: "SL",
    description: "Office tables, chairs and storage units."
  },
  {
    id: "AT004",
    name: "Generator",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Diesel / electric power generators."
  },
  {
    id: "AT005",
    name: "Mobile Phone",
    assignmentType: "user",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT003",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Corporate mobile phones."
  },
  {
    id: "AT006",
    name: "LCD Monitor",
    assignmentType: "user",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Desktop monitors and display units."
  },
  {
    id: "AT007",
    name: "Projector",
    assignmentType: "department",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Conference room projectors."
  },
  {
    id: "AT008",
    name: "Lift",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Elevators and lifts."
  },
  {
    id: "AT009",
    name: "Lockers",
    assignmentType: "department",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: false,
    serialFormat: 1,
    depreciationType: "SL",
    description: "Employee lockers and storage cabinets."
  },
  {
    id: "AT010",
    name: "Vehicle - Car",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Organizational passenger cars."
  },
  {
    id: "AT011",
    name: "Vehicle - Truck",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT003",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Heavy vehicles for logistics."
  },
  {
    id: "AT012",
    name: "Vehicle - Bus",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT003",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Employee transport buses."
  },
  {
    id: "AT013",
    name: "UPS",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Uninterruptible power supply systems."
  },
  {
    id: "AT014",
    name: "Air Conditioner",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Air conditioning units."
  },
  {
    id: "AT015",
    name: "Fan",
    assignmentType: "department",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: false,
    serialFormat: 1,
    depreciationType: "SL",
    description: "Industrial or ceiling fans."
  },
  {
    id: "AT016",
    name: "Table",
    assignmentType: "department",
    inspectionRequired: false,
    groupRequired: false,
    maintRequired: false,
    serialFormat: 1,
    depreciationType: "SL",
    description: "Workstations and tables."
  },
  {
    id: "AT017",
    name: "CCTV",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Security surveillance equipment."
  },
  {
    id: "AT018",
    name: "Electrical",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Electrical panels, switchgear, transformers, lighting and power distribution."
  },
  {
    id: "AT019",
    name: "Plumbing",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Water supply, drainage, pumps and plumbing fixtures."
  },
  {
    id: "AT020",
    name: "HVAC",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Heating, ventilation, air handling units, chillers and campus climate systems."
  },
  {
    id: "AT021",
    name: "Civil",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Buildings, structures, roads, drainage works and civil fabric."
  },
  {
    id: "AT022",
    name: "Fire Systems",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Fire alarms, extinguishers, hydrants, sprinklers and life-safety systems."
  },
  {
    id: "AT023",
    name: "Campus Infrastructure",
    assignmentType: "department",
    inspectionRequired: true,
    groupRequired: false,
    maintRequired: true,
    maintTypeId: "MT002",
    serialFormat: 1,
    depreciationType: "SL",
    description: "Common physical facilities and systems that support the entire campus rather than a specific piece of equipment."
  }
];

const DEFAULT_PROD_SERVICES = [
  {
    id: "PS001",
    assetTypeId: "AT001",
    brand: "Dell",
    model: "Latitude 7440",
    psType: "Product",
    status: 1,
    description: "High-end business ultrabook."
  },
  {
    id: "PS002",
    assetTypeId: "AT001",
    brand: "HP",
    model: "EliteBook 845",
    psType: "Product",
    status: 1,
    description: "Enterprise-class laptop."
  },
  {
    id: "PS003",
    assetTypeId: "AT001",
    brand: "Lenovo",
    model: "ThinkPad X1 Carbon",
    psType: "Product",
    status: 1,
    description: "Flagship ultra portable."
  },
  {
    id: "PS004",
    assetTypeId: "AT001",
    brand: "Dell",
    model: "ProSupport Plus",
    psType: "Service",
    status: 1,
    description: "Laptop AMC support."
  },
  {
    id: "PS005",
    assetTypeId: "AT002",
    brand: "Microsoft",
    model: "365 E3",
    psType: "Service",
    status: 1,
    description: "Productivity suite subscription."
  },
  {
    id: "PS006",
    assetTypeId: "AT002",
    brand: "Adobe",
    model: "Creative Cloud",
    psType: "Service",
    status: 1,
    description: "Creative suite licenses."
  },
  {
    id: "PS007",
    assetTypeId: "AT004",
    brand: "Kirloskar",
    model: "Green 10kVA",
    psType: "Product",
    status: 1,
    description: "Diesel generator."
  },
  {
    id: "PS008",
    assetTypeId: "AT005",
    brand: "Apple",
    model: "iPhone 15",
    psType: "Product",
    status: 1,
    description: "Executive smartphone."
  },
  {
    id: "PS009",
    assetTypeId: "AT005",
    brand: "Samsung",
    model: "Galaxy S24",
    psType: "Product",
    status: 1,
    description: "Corporate Android device."
  },
  {
    id: "PS010",
    assetTypeId: "AT006",
    brand: "Dell",
    model: "UltraSharp 27",
    psType: "Product",
    status: 1,
    description: "Professional monitor."
  },
  {
    id: "PS011",
    assetTypeId: "AT007",
    brand: "Epson",
    model: "EB-S41",
    psType: "Product",
    status: 1,
    description: "Meeting room projector."
  },
  {
    id: "PS012",
    assetTypeId: "AT008",
    brand: "Otis",
    model: "Gen2",
    psType: "Service",
    status: 1,
    description: "Lift AMC package."
  },
  {
    id: "PS013",
    assetTypeId: "AT010",
    brand: "Toyota",
    model: "Innova Hycross",
    psType: "Product",
    status: 1,
    description: "Corporate fleet car."
  },
  {
    id: "PS014",
    assetTypeId: "AT011",
    brand: "Tata",
    model: "407",
    psType: "Product",
    status: 1,
    description: "Logistics truck."
  },
  {
    id: "PS015",
    assetTypeId: "AT012",
    brand: "Ashok Leyland",
    model: "Viking",
    psType: "Product",
    status: 1,
    description: "Employee transport bus."
  },
  {
    id: "PS016",
    assetTypeId: "AT013",
    brand: "APC",
    model: "Smart-UPS 5kVA",
    psType: "Product",
    status: 1,
    description: "Data center UPS."
  },
  {
    id: "PS017",
    assetTypeId: "AT014",
    brand: "Daikin",
    model: "VRV S",
    psType: "Product",
    status: 1,
    description: "HVAC unit."
  },
  {
    id: "PS018",
    assetTypeId: "AT015",
    brand: "Havells",
    model: "Stealth Air",
    psType: "Product",
    status: 1,
    description: "Ceiling fan."
  },
  {
    id: "PS019",
    assetTypeId: "AT016",
    brand: "Urban Ladder",
    model: "Nova Desk",
    psType: "Product",
    status: 1,
    description: "Workstation table."
  },
  {
    id: "PS020",
    assetTypeId: "AT017",
    brand: "Hikvision",
    model: "DS-2CD2143",
    psType: "Product",
    status: 1,
    description: "Fixed dome camera."
  },
  {
    id: "PS021",
    assetTypeId: "AT018",
    brand: "Generic",
    model: "Electrical System",
    psType: "Product",
    status: 1,
    description: "Campus electrical distribution equipment."
  },
  {
    id: "PS022",
    assetTypeId: "AT019",
    brand: "Generic",
    model: "Plumbing System",
    psType: "Product",
    status: 1,
    description: "Campus plumbing and water systems."
  },
  {
    id: "PS023",
    assetTypeId: "AT020",
    brand: "Generic",
    model: "HVAC System",
    psType: "Product",
    status: 1,
    description: "Campus HVAC plant and air handling."
  },
  {
    id: "PS024",
    assetTypeId: "AT021",
    brand: "Generic",
    model: "Civil Work",
    psType: "Product",
    status: 1,
    description: "Campus civil and structural assets."
  },
  {
    id: "PS025",
    assetTypeId: "AT022",
    brand: "Generic",
    model: "Fire System",
    psType: "Product",
    status: 1,
    description: "Campus fire detection and suppression."
  },
  {
    id: "PS026",
    assetTypeId: "AT023",
    brand: "Generic",
    model: "Campus Infrastructure",
    psType: "Product",
    status: 1,
    description: "Shared campus facilities and supporting systems."
  }
];

const DEFAULT_ORG_SETTINGS = [
  { key: "CURRENCY", value: "INR", description: "Default currency code." },
  { key: "TIMEZONE", value: "IST", description: "Default time zone." },
  { key: "LANGUAGE", value: "EN", description: "Primary language." },
  { key: "DATEFMT", value: "DD-MM-YYYY", description: "Preferred date format." },
  { key: "FY_START", value: "APR", description: "Fiscal year start month." },
  { key: "AUDITLOG", value: "ENABLED", description: "Audit log toggle." },
  { key: "dep_auto_calc", value: "1", description: "Depreciation auto calculation enabled." },
  { key: "asset_inv_doc_size", value: "10", description: "Asset inventory document size limit." },
  { key: "default_doc_size", value: "15", description: "Default document size limit." },
  { key: "dep_calc_freq", value: "Monthly", description: "Depreciation calculation frequency." },
  { key: "printer_asset_type", value: "Printer", description: "Printer asset type identifier." }
];

const DEFAULT_EVENTS = [
  { id: "Eve001", name: "Logging In" },
  { id: "Eve002", name: "Logging Out" },
  { id: "Eve003", name: "Reset Password" },
  { id: "Eve004", name: "History" },
  { id: "Eve005", name: "Create" },
  { id: "Eve006", name: "Delete" },
  { id: "Eve007", name: "Download" },
  { id: "Eve008", name: "Update" },
  { id: "Eve009", name: "Add Document" },
  { id: "Eve010", name: "Save" },
  { id: "Eve011", name: "Cancel" },
  { id: "Eve012", name: "Assign" },
  { id: "Eve013", name: "Unassign" },
  { id: "Eve023", name: "Generate Report" },
  { id: "Eve024", name: "Export Report" }
];

const DEFAULT_APPS = [
  { id: "DASHBOARD", label: "Dashboard" },
  { id: "ASSETS", label: "Assets" },
  { id: "DEPTASSIGNMENT", label: "Department Assignment" },
  { id: "EMPASSIGNMENT", label: "Employee Assignment" },
  { id: "ORGANIZATIONS", label: "Organizations" },
  { id: "ASSETTYPES", label: "Asset Types" },
  { id: "DEPARTMENTS", label: "Departments" },
  { id: "DEPARTMENTSADMIN", label: "Departments Admin" },
  { id: "BRANCHES", label: "Branches" },
  { id: "BRANCHDEPTMAPPING", label: "Branch – Department Mapping" },
  { id: "AUDITATMAPPING", label: "Audit Type – Asset Type Mapping" },
  { id: "UTILITYMASTER", label: "Utility Master" },
  { id: "UTILITYATMAPPING", label: "Utility – Asset Type Mapping" },
  { id: "UTILITYCONSUMPTION", label: "Record Utility Consumption" },
  { id: "CONSUMABLESMASTER", label: "Consumables" },
  { id: "CONSUMABLESINVENTORY", label: "Consumables Inventory" },
  { id: "CONSUMABLESUSAGE", label: "Consumables Usage" },
  { id: "INVENTORYCATEGORY", label: "Category" },
  { id: "ASSETLIFECYCLEREPORT", label: "Asset Lifecycle Report" },
  { id: "ASSETREPORT", label: "Asset Report" },
  { id: "QAAUDITREPORT", label: "QA Audit Report" },
  { id: "ASSETVALUATION", label: "Asset Valuation" },
  { id: "ASSETWORKFLOWHISTORY", label: "Asset Workflow History" },
  { id: "BREAKDOWNHISTORY", label: "Breakdown History" },
  { id: "SLAREPORT", label: "SLA Reports" },
  { id: "MAINTENANCEHISTORY", label: "Maintenance History of Asset" },
  { id: "USAGEBASEDASSETREPORT", label: "Usage Based Asset Report" },
  { id: "AUDITREPORT", label: "Audit Reports" },
  { id: "CONSOLIDATEDASSETREPORT", label: "Consolidated Asset Register" },
  { id: "SLAVENDORPERFORMANCE", label: "SLA & Vendor Performance" },
  { id: "CONSUMABLESREPORT", label: "Consumables Report" },
  { id: "WORKFORCEREPORT", label: "Workforce" },
  { id: "PRODUCTIONAVAILREPORT", label: "Production Availability" },
  { id: "PRODUCTIONDASHBOARD", label: "Production Dashboard" },
  { id: "PRODUCTIONLINES", label: "Production Lines" },
  { id: "MACHAVAIL", label: "Machine Availability" },
  { id: "PRODUCTIONDATA", label: "Production Data Entry" },
  { id: "MAINTENANCESTATUSREPORT", label: "Maintenance Status Report" },
  { id: "UPCOMINGMAINTENANCESCHEDULE", label: "Upcoming Maintenance Schedule" },
  { id: "OUTOFSTOCKREPORT", label: "Stock & Purchase" },
  { id: "PURCHASEREQUIREMENTREPORT", label: "Stock & Purchase" },
  { id: "SPAREPARTSREPORT", label: "Spare Parts Report" },
  { id: "REOPENEDBREAKDOWNS", label: "Reopened Breakdowns" },
  { id: "VENDORS", label: "Vendors" },
  { id: "PRODSERV", label: "Products / Services" },
  { id: "SPAREPARTS", label: "Spare Part Lot" },
  { id: "SPAREPARTSCONFIG", label: "Spare Part Category" },
  { id: "SPAREPARTMASTER", label: "Spare Part" },
  { id: "USERS", label: "Users" },
  { id: "AUDITLOGS", label: "Audit Logs" },
  { id: "AUDITLOGCONFIG", label: "Audit Log Config" },
  { id: "COLUMNACCESSCONFIG", label: "Column Access Config" },
  { id: "BULKUPLOAD", label: "Bulk Upload" },
  { id: "MAINTENANCEAPPROVAL", label: "Maintenance Approval" },
  { id: "SUPERVISORAPPROVAL", label: "Supervisor Approval" },
  { id: "SPAREPARTLIST", label: "Spare Part List" },
  { id: "SPAREPARTISSUE", label: "Spare Part Issue" },
  { id: "SPAREPARTAPPROVAL", label: "Spare Part Approval" },
  { id: "SPAREPARTMGMT", label: "Spare part consumption report" }
];

const DEFAULT_AUDIT_EVENTS = [
  {
    id: "ALC001",
    appId: "ASSETS",
    eventId: "Eve005",
    description: "Asset created",
    reportingRequired: true
  },
  {
    id: "ALC002",
    appId: "ASSETS",
    eventId: "Eve008",
    description: "Asset updated",
    reportingRequired: true
  },
  {
    id: "ALC003",
    appId: "ASSETS",
    eventId: "Eve006",
    description: "Asset deleted",
    reportingRequired: true
  },
  {
    id: "ALC004",
    appId: "USERS",
    eventId: "Eve005",
    description: "User created",
    reportingRequired: true
  },
  {
    id: "ALC005",
    appId: "USERS",
    eventId: "Eve008",
    description: "User updated",
    reportingRequired: false
  },
  {
    id: "ALC006",
    appId: "AUDITLOGS",
    eventId: "Eve007",
    description: "Audit export / download",
    reportingRequired: true
  }
];

const DEFAULT_MAINT_TYPES = [
  { id: "MT001", name: "Subscription Renewal" },
  { id: "MT002", name: "Regular Maintenance" },
  { id: "MT003", name: "Others" },
  { id: "MT004", name: "Break Down" },
  { id: "MT017", name: "Calibration" },
];

const DEFAULT_UOM = [
  { id: "UOM001", name: "Days" },
  { id: "UOM002", name: "Weeks" },
  { id: "UOM003", name: "Months" },
  { id: "UOM004", name: "Years" },
  { id: "UOM005", name: "KMS" },
  // Spare-parts / quantity UOMs (required for spare part category create)
  { id: "UOM006", name: "Piece" },
  // Utility consumption UOMs (tblUtility_H.uom_id)
  { id: "UOM007", name: "kWh" },
  { id: "UOM008", name: "Litre" },
  { id: "UOM009", name: "Cubic Metre" },
  { id: "UOM010", name: "kg" },
  { id: "UOM011", name: "Cylinder" },
  { id: "UOM012", name: "Unit" },
];

/** Inspection checklist response types (Qualitative / Quantitative). */
const DEFAULT_INSP_RES_TYPE_DET = [
  { id: "IRTD_QN_001", name: "Quantitative", expected_value: null, option: null },
  { id: "IRTD_QL_YES_NO_001", name: "Qualitative", expected_value: "Yes", option: "Yes" },
  { id: "IRTD_QL_YES_NO_002", name: "Qualitative", expected_value: "No", option: "No" },
  { id: "IRTD_QL_MULTI_001", name: "Qualitative", expected_value: null, option: "Good" },
  { id: "IRTD_QL_MULTI_002", name: "Qualitative", expected_value: null, option: "Excellent" },
  { id: "IRTD_QL_MULTI_003", name: "Qualitative", expected_value: null, option: "Fair" },
  { id: "IRTD_QL_MULTI_004", name: "Qualitative", expected_value: null, option: "Poor" },
  { id: "IRTD_QL_MULTI_005", name: "Qualitative", expected_value: null, option: "Maybe" },
  { id: "IRTD_QL_MULTI_006", name: "Qualitative", expected_value: null, option: "Not Applicable" },
];

/**
 * Attachment Document Type dropdown defaults (tblDocTypeObjects).
 * Applied on every tenant create even when schema_db reference rows are missing.
 * object_type values must match FE `/doc-type-objects/object-type/...` paths.
 */
const DEFAULT_DOC_TYPE_OBJECTS = [
  { id: "DTO001", object_type: "*", doc_type: "OT", doc_type_text: "others" },
  { id: "DTO002", object_type: "vendor", doc_type: "SL", doc_type_text: "SLA" },
  { id: "DTO003", object_type: "vendor", doc_type: "CT", doc_type_text: "Contract" },
  { id: "DTO004", object_type: "maintenance", doc_type: "BP", doc_type_text: "Before Photos" },
  { id: "DTO005", object_type: "maintenance", doc_type: "AP", doc_type_text: "After Photos" },
  { id: "DTO006", object_type: "maintenance", doc_type: "WO", doc_type_text: "Work Order" },
  { id: "DTO007", object_type: "asset", doc_type: "PO", doc_type_text: "Purchase Order" },
  { id: "DTO008", object_type: "asset", doc_type: "IN", doc_type_text: "Insurance" },
  { id: "DTO009", object_type: "asset", doc_type: "INV", doc_type_text: "Invoice" },
  { id: "DTO010", object_type: "asset", doc_type: "WA", doc_type_text: "Warranty" },
  { id: "DTO011", object_type: "asset group", doc_type: "PO", doc_type_text: "Purchase Order" },
  { id: "DTO012", object_type: "asset group", doc_type: "IN", doc_type_text: "Insurance" },
  { id: "DTO013", object_type: "asset group", doc_type: "INV", doc_type_text: "Invoice" },
  { id: "DTO014", object_type: "asset group", doc_type: "WA", doc_type_text: "Warranty" },
  { id: "DTO015", object_type: "scrap sales", doc_type: "Out", doc_type_text: "Outpass" },
  { id: "DTO016", object_type: "scrap sales", doc_type: "CC", doc_type_text: "Clearance Certificate" },
  { id: "DTO017", object_type: "asset type", doc_type: "CC", doc_type_text: "Clearance Certificate" },
  { id: "DTO018", object_type: "asset", doc_type: "TM", doc_type_text: "Technical Manual" },
  { id: "DTO019", object_type: "inspection certificate", doc_type: "IC", doc_type_text: "Inspection Certificate" },
  { id: "DTO020", object_type: "asset", doc_type: "CL", doc_type_text: "Calibration Certificate" },
  { id: "DTO021", object_type: "asset group", doc_type: "CL", doc_type_text: "Calibration Certificate" },
  { id: "DTO044", object_type: "maintenance", doc_type: "CL", doc_type_text: "Calibration Certificate" },
];

const DEFAULT_MAINT_STATUS = [
  { id: "MS001", name: "Pending" },
  { id: "MS002", name: "In-Progress" },
  { id: "MS003", name: "Cancelled" },
  { id: "MS004", name: "Aborted" },
  { id: "MS005", name: "Completed" }
];

const DEFAULT_ID_SEQUENCES = [
  { tableKey: "asset_type", prefix: "AT", lastNumber: 0 },
  { tableKey: "department", prefix: "DPT", lastNumber: 0 },
  { tableKey: "branch", prefix: "BR", lastNumber: 0 },
  { tableKey: "user", prefix: "USR", lastNumber: 0 },
  { tableKey: "employee", prefix: "EMP", lastNumber: 0 },
  { tableKey: "emp_int_id", prefix: "EMP_INT_", lastNumber: 0 },
  { tableKey: "amsbr", prefix: "AMSBR", lastNumber: 0 },
  { tableKey: "ams", prefix: "AMS", lastNumber: 0 },
  { tableKey: "asset_maint_sch", prefix: "AMS", lastNumber: 0 },
  { tableKey: "prod_serv", prefix: "PS", lastNumber: 0 },
  { tableKey: "jobrole", prefix: "JR", lastNumber: 0 },
  { tableKey: "jobrolenav", prefix: "JRN", lastNumber: 0 },
  { tableKey: "userjobrole", prefix: "UJR", lastNumber: 0 },
  { tableKey: "dept_asset", prefix: "DPTASS", lastNumber: 0 },
  { tableKey: "asset", prefix: "ASS", lastNumber: 0 },
  { tableKey: "asset_group_h", prefix: "AGH", lastNumber: 0 },
  { tableKey: "asset_group_d", prefix: "AGD", lastNumber: 0 },
  { tableKey: "asset_doc", prefix: "AD", lastNumber: 0 },
  { tableKey: "vendor", prefix: "V", lastNumber: 0 },
  { tableKey: "vendor_prod_serv", prefix: "VPS", lastNumber: 0 },
  { tableKey: "org", prefix: "ORG", lastNumber: 0 },
  { tableKey: "aplv", prefix: "APLV", lastNumber: 0 },
  { tableKey: "sp_category", prefix: "SPC", lastNumber: 0 },
  { tableKey: "inventory_category", prefix: "CAT", lastNumber: 0 },
  { tableKey: "inventory_subcategory", prefix: "SCAT", lastNumber: 0 },
  { tableKey: "sp_brand", prefix: "SPB", lastNumber: 0 },
  { tableKey: "sp_model", prefix: "SPBM", lastNumber: 0 },
  { tableKey: "sp_lot_det", prefix: "SPLD", lastNumber: 0 },
  { tableKey: "sp_ind_det", prefix: "SPID", lastNumber: 0 },
  { tableKey: "sp_cat_at_map", prefix: "SPCATM", lastNumber: 0 },
  { tableKey: "vsp_map", prefix: "VSPM", lastNumber: 0 },
  { tableKey: "spare_history", prefix: "SPH", lastNumber: 0 },
  { tableKey: "spare_issue", prefix: "SI", lastNumber: 0 },
  { tableKey: "sp_issue", prefix: "SPI", lastNumber: 0 },
  { tableKey: "spare_store", prefix: "SS", lastNumber: 0 },
  { tableKey: "sp_store", prefix: "SS", lastNumber: 0 },
  { tableKey: "audit_type", prefix: "AUDTP", lastNumber: 0 },
  { tableKey: "audtp", prefix: "AUDTP", lastNumber: 0 },
  { tableKey: "audit_at_mapping", prefix: "AUDATM", lastNumber: 0 },
  { tableKey: "audatm", prefix: "AUDATM", lastNumber: 0 },
  { tableKey: "utility_h", prefix: "UTIL", lastNumber: 0 },
  { tableKey: "ut_consum_type", prefix: "UTCTP", lastNumber: 2 },
  { tableKey: "util_freq", prefix: "uf", lastNumber: 5 },
  { tableKey: "utility_d", prefix: "utild", lastNumber: 0 },
  { tableKey: "at_utility_map", prefix: "ATUM", lastNumber: 0 },
  { tableKey: "util_consumption", prefix: "utcv", lastNumber: 0 },
  { tableKey: "tcert", prefix: "TCERT", lastNumber: 0 },
  { tableKey: "tech_cert", prefix: "TCERT", lastNumber: 0 },
  { tableKey: "etc", prefix: "ETC", lastNumber: 0 },
];

const DEFAULT_JOB_ROLES = [
  {
    id: "JR001",
    name: "System Administrator",
    jobFunction: "Full system access",
    intStatus: 1
  }
];

/**
 * JR001 System Administrator sidebar — default layout for new tenants.
 * Groups use isGroup=true with appId=null; approvals live inside their functional groups.
 */
const DEFAULT_JOB_ROLE_NAV = [
  { id: "JRN001", jobRoleId: "JR001", parentId: null, appId: "DASHBOARD", label: "Dashboard", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN002", jobRoleId: "JR001", parentId: null, appId: "ASSETS", label: "Assets", sequence: 2, accessLevel: "A", isGroup: false },

  { id: "JRN003", jobRoleId: "JR001", parentId: null, appId: null, label: "Asset Assignment", sequence: 3, accessLevel: "A", isGroup: true },
  { id: "JRN010", jobRoleId: "JR001", parentId: "JRN003", appId: "DEPTASSIGNMENT", label: "Department Assignment", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN011", jobRoleId: "JR001", parentId: "JRN003", appId: "EMPASSIGNMENT", label: "Employee Assignment", sequence: 2, accessLevel: "A", isGroup: false },

  // Spare parts (from main) — use JRN014A–G so they do not collide with tenant JRN014=DEPARTMENTS
  { id: "JRN014A", jobRoleId: "JR001", parentId: null, appId: null, label: "Spare Parts", sequence: 4, accessLevel: "A", isGroup: true },
  { id: "JRN014B", jobRoleId: "JR001", parentId: "JRN014A", appId: "SPAREPARTS", label: "Spare Part Lot", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN014D", jobRoleId: "JR001", parentId: "JRN014A", appId: "SPAREPARTLIST", label: "Spare Part List", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN014E", jobRoleId: "JR001", parentId: "JRN014A", appId: "SPAREPARTAPPROVAL", label: "Spare Part Approval", sequence: 3, accessLevel: "A", isGroup: false },
  { id: "JRN014F", jobRoleId: "JR001", parentId: "JRN014A", appId: "SPAREPARTISSUE", label: "Spare Part Issue", sequence: 4, accessLevel: "A", isGroup: false },

  { id: "JRN040", jobRoleId: "JR001", parentId: null, appId: null, label: "Maintenance", sequence: 5, accessLevel: "A", isGroup: true },
  { id: "JRN006", jobRoleId: "JR001", parentId: "JRN040", appId: "SUPERVISORAPPROVAL", label: "Maintenance List", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN022", jobRoleId: "JR001", parentId: "JRN040", appId: "MAINTENANCESCHEDULE", label: "Maintenance Schedule", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN005", jobRoleId: "JR001", parentId: "JRN040", appId: "MAINTENANCEAPPROVAL", label: "Maintenance Approval", sequence: 3, accessLevel: "A", isGroup: false },

  { id: "JRN041", jobRoleId: "JR001", parentId: null, appId: null, label: "Inspection", sequence: 6, accessLevel: "A", isGroup: true },
  { id: "JRN050", jobRoleId: "JR001", parentId: "JRN041", appId: "INSPECTIONVIEW", label: "Inspection List", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN051", jobRoleId: "JR001", parentId: "JRN041", appId: "INSPECTIONFREQUENCY", label: "Inspection Frequency", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN052", jobRoleId: "JR001", parentId: "JRN041", appId: "INSPECTIONCHECKLISTS", label: "Inspection Checklists", sequence: 3, accessLevel: "A", isGroup: false },
  { id: "JRN053", jobRoleId: "JR001", parentId: "JRN041", appId: "ASSETTYPECHECKLISTMAPPING", label: "Asset Type - Inspection CheckList mapping", sequence: 4, accessLevel: "A", isGroup: false },
  { id: "JRN054", jobRoleId: "JR001", parentId: "JRN041", appId: "INSPECTIONAPPROVAL", label: "Inspection Approvals", sequence: 5, accessLevel: "A", isGroup: false },

  { id: "JRN012", jobRoleId: "JR001", parentId: null, appId: null, label: "Reports", sequence: 7, accessLevel: "A", isGroup: true },
  { id: "JRN031", jobRoleId: "JR001", parentId: "JRN012", appId: "ASSETLIFECYCLEREPORT", label: "Asset Lifecycle Report", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN032", jobRoleId: "JR001", parentId: "JRN012", appId: "ASSETREPORT", label: "Asset Report", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN055", jobRoleId: "JR001", parentId: "JRN012", appId: "QAAUDITREPORT", label: "QA Audit Report", sequence: 3, accessLevel: "A", isGroup: false },
  { id: "JRN034", jobRoleId: "JR001", parentId: "JRN012", appId: "ASSETVALUATION", label: "Asset Valuation", sequence: 4, accessLevel: "A", isGroup: false },
  { id: "JRN056", jobRoleId: "JR001", parentId: "JRN012", appId: "ASSETWORKFLOWHISTORY", label: "Asset Workflow History", sequence: 5, accessLevel: "A", isGroup: false },
  { id: "JRN057", jobRoleId: "JR001", parentId: "JRN012", appId: "BREAKDOWNHISTORY", label: "Breakdown History", sequence: 6, accessLevel: "A", isGroup: false },
  { id: "JRN058", jobRoleId: "JR001", parentId: "JRN012", appId: "SLAREPORT", label: "SLA Reports", sequence: 7, accessLevel: "A", isGroup: false },
  { id: "JRN015", jobRoleId: "JR001", parentId: "JRN012", appId: "MAINTENANCEHISTORY", label: "Maintenance History of Asset", sequence: 8, accessLevel: "A", isGroup: false },
  { id: "JRN059", jobRoleId: "JR001", parentId: "JRN012", appId: "USAGEBASEDASSETREPORT", label: "Usage Based Asset Report", sequence: 9, accessLevel: "A", isGroup: false },
  { id: "JRN062", jobRoleId: "JR001", parentId: "JRN012", appId: "AUDITREPORT", label: "Audit Reports", sequence: 10, accessLevel: "A", isGroup: false },
  { id: "JRN063", jobRoleId: "JR001", parentId: "JRN012", appId: "CONSOLIDATEDASSETREPORT", label: "Consolidated Asset Register", sequence: 11, accessLevel: "A", isGroup: false },
  { id: "JRN064", jobRoleId: "JR001", parentId: "JRN012", appId: "SLAVENDORPERFORMANCE", label: "SLA & Vendor Performance", sequence: 12, accessLevel: "A", isGroup: false },
  { id: "JRN065", jobRoleId: "JR001", parentId: "JRN012", appId: "WORKFORCEREPORT", label: "Engineering Team Productivity Report", sequence: 13, accessLevel: "A", isGroup: false },
  { id: "JRN066", jobRoleId: "JR001", parentId: "JRN012", appId: "MAINTENANCESTATUSREPORT", label: "Maintenance Status Report", sequence: 14, accessLevel: "A", isGroup: false },
  { id: "JRN068", jobRoleId: "JR001", parentId: "JRN012", appId: "PURCHASEREQUIREMENTREPORT", label: "Stock & Purchase", sequence: 15, accessLevel: "A", isGroup: false },
  { id: "JRN069", jobRoleId: "JR001", parentId: "JRN012", appId: "SPAREPARTSREPORT", label: "Spare Parts Report", sequence: 16, accessLevel: "A", isGroup: false },
  { id: "JRN069", jobRoleId: "JR001", parentId: "JRN012", appId: "SPAREPARTSREPORT", label: "Spare Parts Report", sequence: 17, accessLevel: "A", isGroup: false },
  { id: "JRN014H", jobRoleId: "JR001", parentId: "JRN012", appId: "SPAREPARTMGMT", label: "Spare part consumption report", sequence: 18, accessLevel: "A", isGroup: false },
  { id: "JRN094", jobRoleId: "JR001", parentId: "JRN012", appId: "CONSUMABLESREPORT", label: "Consumables Report", sequence: 19, accessLevel: "A", isGroup: false },
  { id: "JRN095", jobRoleId: "JR001", parentId: "JRN012", appId: "PRODUCTIONAVAILREPORT", label: "Production Availability", sequence: 20, accessLevel: "A", isGroup: false },

  { id: "JRN100", jobRoleId: "JR001", parentId: null, appId: null, label: "Production", sequence: 14, accessLevel: "A", isGroup: true },
  { id: "JRN101", jobRoleId: "JR001", parentId: "JRN100", appId: "PRODUCTIONDASHBOARD", label: "Production Dashboard", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN102", jobRoleId: "JR001", parentId: "JRN100", appId: "PRODUCTIONLINES", label: "Production Lines", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN103", jobRoleId: "JR001", parentId: "JRN100", appId: "MACHAVAIL", label: "Machine Availability", sequence: 3, accessLevel: "A", isGroup: false },
  { id: "JRN104", jobRoleId: "JR001", parentId: "JRN100", appId: "PRODUCTIONDATA", label: "Production Data Entry", sequence: 4, accessLevel: "A", isGroup: false },
  { id: "JRN105", jobRoleId: "JR001", parentId: null, appId: null, label: "Inventory", sequence: 15, accessLevel: "A", isGroup: true },
  { id: "JRN106", jobRoleId: "JR001", parentId: "JRN105", appId: "INVENTORYCATEGORY", label: "Category", sequence: 1, accessLevel: "A", isGroup: false },

  { id: "JRN042", jobRoleId: "JR001", parentId: null, appId: null, label: "Scrap", sequence: 7, accessLevel: "A", isGroup: true },
  { id: "JRN024", jobRoleId: "JR001", parentId: "JRN042", appId: "SCRAPSALES", label: "Scrap Sales", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN035", jobRoleId: "JR001", parentId: "JRN042", appId: "SCRAPASSETS", label: "Scrap Assets", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN061", jobRoleId: "JR001", parentId: "JRN042", appId: "SCRAPMAINTENANCEAPPROVAL", label: "Scrap Approval", sequence: 3, accessLevel: "A", isGroup: false },

  { id: "JRN070", jobRoleId: "JR001", parentId: null, appId: null, label: "Utilities", sequence: 12, accessLevel: "A", isGroup: true },
  { id: "JRN071", jobRoleId: "JR001", parentId: "JRN070", appId: "UTILITYMASTER", label: "Utility Master", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN072", jobRoleId: "JR001", parentId: "JRN070", appId: "UTILITYATMAPPING", label: "Utility – Asset Type Mapping", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN073", jobRoleId: "JR001", parentId: "JRN070", appId: "UTILITYCONSUMPTION", label: "Record Consumption", sequence: 3, accessLevel: "A", isGroup: false },

  { id: "JRN090", jobRoleId: "JR001", parentId: null, appId: null, label: "Consumables", sequence: 13, accessLevel: "A", isGroup: true },
  { id: "JRN091", jobRoleId: "JR001", parentId: "JRN090", appId: "CONSUMABLESMASTER", label: "Consumables", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN092", jobRoleId: "JR001", parentId: "JRN090", appId: "CONSUMABLESINVENTORY", label: "Consumables Inventory", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN093", jobRoleId: "JR001", parentId: "JRN090", appId: "CONSUMABLESUSAGE", label: "Consumables Usage", sequence: 3, accessLevel: "A", isGroup: false },

  { id: "JRN008", jobRoleId: "JR001", parentId: null, appId: null, label: "Admin Settings", sequence: 8, accessLevel: "A", isGroup: true },
  { id: "JRN023", jobRoleId: "JR001", parentId: "JRN008", appId: "AUDITLOGS", label: "Audit Logs", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN021", jobRoleId: "JR001", parentId: "JRN008", appId: "AUDITLOGCONFIG", label: "Audit Log Config", sequence: 2, accessLevel: "A", isGroup: false },

  { id: "JRN009", jobRoleId: "JR001", parentId: null, appId: null, label: "Master Data", sequence: 9, accessLevel: "A", isGroup: true },
  { id: "JRN800", jobRoleId: "JR001", parentId: "JRN009", appId: "ORGANIZATIONS", label: "Organizations", sequence: 0, accessLevel: "A", isGroup: false },
  { id: "JRN013", jobRoleId: "JR001", parentId: "JRN009", appId: "ASSETTYPES", label: "Asset Types", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN014", jobRoleId: "JR001", parentId: "JRN009", appId: "DEPARTMENTS", label: "Departments", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN016", jobRoleId: "JR001", parentId: "JRN009", appId: "DEPARTMENTSADMIN", label: "Departments Admin", sequence: 3, accessLevel: "A", isGroup: false },
  { id: "JRN017", jobRoleId: "JR001", parentId: "JRN009", appId: "DEPARTMENTSASSET", label: "Departments AssetType", sequence: 4, accessLevel: "A", isGroup: false },
  { id: "JRN018", jobRoleId: "JR001", parentId: "JRN009", appId: "BRANCHES", label: "Branches", sequence: 5, accessLevel: "A", isGroup: false },
  { id: "JRN018A", jobRoleId: "JR001", parentId: "JRN009", appId: "BRANCHDEPTMAPPING", label: "Branch – Department Mapping", sequence: 6, accessLevel: "A", isGroup: false },
  { id: "JRN018B", jobRoleId: "JR001", parentId: "JRN009", appId: "AUDITATMAPPING", label: "Audit Type – Asset Type Mapping", sequence: 7, accessLevel: "A", isGroup: false },
  { id: "JRN019", jobRoleId: "JR001", parentId: "JRN009", appId: "VENDORS", label: "Vendors", sequence: 8, accessLevel: "A", isGroup: false },
  { id: "JRN020", jobRoleId: "JR001", parentId: "JRN009", appId: "PRODSERV", label: "Products/Services", sequence: 9, accessLevel: "A", isGroup: false },
  { id: "JRN014C", jobRoleId: "JR001", parentId: "JRN009", appId: "SPAREPARTSCONFIG", label: "Spare Parts Configuration", sequence: 9, accessLevel: "A", isGroup: false },
  { id: "JRN014G", jobRoleId: "JR001", parentId: "JRN009", appId: "SPAREPARTMASTER", label: "Spare Part", sequence: 10, accessLevel: "A", isGroup: false },
  { id: "JRN028", jobRoleId: "JR001", parentId: "JRN009", appId: "ROLES", label: "Bulk Upload", sequence: 11, accessLevel: "A", isGroup: false },
  { id: "JRN078", jobRoleId: "JR001", parentId: "JRN009", appId: "USERS", label: "User Roles", sequence: 12, accessLevel: "A", isGroup: false },

  { id: "JRN004", jobRoleId: "JR001", parentId: null, appId: "WORKORDERMANAGEMENT", label: "Workorder Management", sequence: 10, accessLevel: "A", isGroup: false },
  { id: "JRN036", jobRoleId: "JR001", parentId: null, appId: "SERIALNUMBERPRINT", label: "Serial Number Print", sequence: 11, accessLevel: "A", isGroup: false },
  { id: "JRN045", jobRoleId: "JR001", parentId: null, appId: "VENDORRENEWALAPPROVAL", label: "Vendor Renewal Approval", sequence: 13, accessLevel: "A", isGroup: false },
  { id: "JRN027", jobRoleId: "JR001", parentId: null, appId: "HR/MANAGERAPPROVAL", label: "HR/Manager Approval", sequence: 14, accessLevel: "A", isGroup: false },

  { id: "JRN043", jobRoleId: "JR001", parentId: null, appId: null, label: "Certificates", sequence: 16, accessLevel: "A", isGroup: true },
  { id: "JRN025", jobRoleId: "JR001", parentId: "JRN043", appId: "CERTIFICATIONS", label: "Certifications", sequence: 1, accessLevel: "A", isGroup: false },
  // Canonical technician/employee cert screen (TECHCERTUPLOAD is a legacy alias of this app_id)
  { id: "JRN047", jobRoleId: "JR001", parentId: "JRN043", appId: "EMPLOYEE TECH CERTIFICATION", label: "Employee Tech Certificate", sequence: 2, accessLevel: "A", isGroup: false },

  { id: "JRN044", jobRoleId: "JR001", parentId: null, appId: null, label: "Report Breakdown", sequence: 17, accessLevel: "A", isGroup: true },
  { id: "JRN007", jobRoleId: "JR001", parentId: "JRN044", appId: "REPORTBREAKDOWN", label: "Report Breakdown", sequence: 1, accessLevel: "A", isGroup: false },
  { id: "JRN049", jobRoleId: "JR001", parentId: "JRN044", appId: "EMPLOYEE REPORT BREAKDOWN", label: "Employee Report Breakdown", sequence: 2, accessLevel: "A", isGroup: false },
  { id: "JRN060", jobRoleId: "JR001", parentId: "JRN044", appId: "REOPENEDBREAKDOWNS", label: "Reopened Breakdowns", sequence: 3, accessLevel: "A", isGroup: false },

  { id: "JRN037", jobRoleId: "JR001", parentId: null, appId: "GROUPASSET", label: "Group Asset", sequence: 25, accessLevel: "A", isGroup: false },
];

/**
 * Vendor SLA master labels (tblsla_desc).
 * Used on Master Data → Vendors SLA dropdowns. Seeded for every new tenant.
 */
const DEFAULT_SLA_DESC = [
  { id: 'SLA-1', description: 'First response' },
  { id: 'SLA-2', description: 'Site Visit' },
  { id: 'SLA-3', description: 'Resolution' },
  { id: 'SLA-4', description: 'Invoice Clearance and so on' },
];

module.exports = {
  DEFAULT_ASSET_TYPES,
  DEFAULT_PROD_SERVICES,
  DEFAULT_ORG_SETTINGS,
  DEFAULT_EVENTS,
  DEFAULT_APPS,
  DEFAULT_AUDIT_EVENTS,
  DEFAULT_MAINT_TYPES,
  DEFAULT_UOM,
  DEFAULT_INSP_RES_TYPE_DET,
  DEFAULT_DOC_TYPE_OBJECTS,
  DEFAULT_SLA_DESC,
  DEFAULT_MAINT_STATUS,
  DEFAULT_ID_SEQUENCES,
  DEFAULT_JOB_ROLES,
  DEFAULT_JOB_ROLE_NAV
};

