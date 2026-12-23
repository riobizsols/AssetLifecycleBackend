const express = require("express");
require("./utils/pgTimestampUtc");
const cors = require("cors");
const { PORT, CORS_ORIGINS } = require("./config/environment");
const authRoutes = require("./routes/authRoutes");
const accountDeletionRoutes = require("./routes/accountDeletionRoutes");
const jobRoleRoutes = require("./routes/jobRoleRoutes");
const jobRoleNavigationRoutes = require("./routes/jobRoleNavigationRoutes");
const userRoutes = require("./routes/userRoutes");
const departmentRoutes = require("./routes/departmentRoutes");
const branchRoutes = require("./routes/branchRoutes");
const deptAdminRoutes = require("./routes/deptAdminRoutes");
const deptAssetTypeRoutes = require("./routes/deptAssetTypeRoutes");
const vendorsRoutes = require("./routes/vendorsRoutes");
const prodServRoutes = require("./routes/prodServRoutes");
const asset_typeRoutes = require("./routes/asset_typeRoute");
const assetRoutes = require("./routes/assetRoutes");
const assetAssignmentRoutes = require("./routes/assetAssignmentRoute");
const assetUsageRoutes = require("./routes/assetUsageRoutes");
const assetGroupRoutes = require("./routes/assetGroupRoutes");
const groupAssetRoutes = require("./routes/groupAssetRoutes");
const sparePartsRoutes = require("./routes/sparePartsRoutes");
const vendorProdServiceRoutes = require("./routes/vendorProdServiceRoutes");
const orgRoutes = require("./routes/orgRoutes");
const acmRoutes = require("./routes/acmRoutes");
const propertiesRoutes = require("./routes/propertiesRoutes");
const breakdownReasonCodesRoutes = require("./routes/breakdownReasonCodesRoutes");
const maintenanceFrequencyRoutes = require("./routes/maintenanceFrequencyRoutes");
const inspectionRoutes = require("./routes/inspectionRoutes");
const uomRoutes = require("./routes/uomRoutes");
const employeeRoutes = require("./routes/employeeRoutes");
const maintTypeRoutes = require("./routes/maintTypeRoutes");
const maintenanceScheduleRoutes = require("./routes/maintenanceScheduleRoutes");
const serialNumberRoutes = require("./routes/serialNumberRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const approvalDetailRoutes = require("./routes/approvalDetailRoutes");
const reportbreakdownRoutes = require("./routes/reportbreakdownRoutes");
const checklistRoutes = require("./routes/checklistRoutes");
const cronRoutes = require("./routes/cronRoutes");
const navigationRoutes = require("./routes/navigationRoutes");
const assetScrapRoutes = require("./routes/assetScrapRoutes");
const scrapMaintenanceRoutes = require("./routes/scrapMaintenanceRoutes");
const depreciationRoutes = require("./routes/depreciationRoutes");
const cronJobRoutes = require("./routes/cronJobRoutes");
const scrapAssetsByTypeRoutes = require("./routes/scrapAssetsByTypeRoutes");
const scrapSalesRoutes = require("./routes/scrapSalesRoutes");
const workOrderRoutes = require("./routes/workOrderRoutes");
const assetDocsRoutes = require("./routes/assetDocsRoutes");
const assetRegisterRoutes = require("./routes/assetRegisterRoutes");
const assetLifecycleRoutes = require("./routes/assetLifecycleRoutes");
const assetValuationRoutes = require("./routes/assetValuationRoutes");
const assetGroupDocsRoutes = require("./routes/assetGroupDocsRoutes");
const assetTypeDocsRoutes = require("./routes/assetTypeDocsRoutes");
const vendorDocsRoutes = require("./routes/vendorDocsRoutes");
const vendorSLARecordsRoutes = require("./routes/vendorSLARecordsRoutes");
const vendorRenewalRoutes = require("./routes/vendorRenewalRoutes");
const assetMaintDocsRoutes = require("./routes/assetMaintDocsRoutes");
const scrapSalesDocsRoutes = require("./routes/scrapSalesDocsRoutes");
const docTypeObjectRoutes = require("./routes/docTypeObjectRoutes");
const maintenanceHistoryRoutes = require("./routes/maintenanceHistoryRoutes");
const assetWorkflowHistoryRoutes = require("./routes/assetWorkflowHistoryRoutes");
const breakdownHistoryRoutes = require("./routes/breakdownHistoryRoutes");
const assetSerialPrintRoutes = require("./routes/assetSerialPrintRoutes");
const appEventsRoutes = require("./routes/appEventsRoutes");
const auditLogRoutes = require("./routes/auditLogRoutes");
const statusCodesRoutes = require("./routes/statusCodesRoutes");
const auditLogConfigRoutes = require("./routes/auditLogConfigRoutes");
const columnAccessConfigRoutes = require("./routes/columnAccessConfigRoutes");
const fcmRoutes = require("./routes/fcmRoutes");
const CronService = require("./services/cronService");
const { connectRedis, quitRedis } = require("./config/redis");
const setupWizardRoutes = require("./routes/setupWizardRoutes");
const tenantSetupRoutes = require("./routes/tenantSetupRoutes");
const zohoAccessRequestRoutes = require("./routes/zohoAccessRequestRoutes");
const slaRoutes = require("./routes/slaRoutes");
const slaReportRoutes = require("./routes/slaReportRoutes");
const auditReportRoutes = require("./routes/auditReportRoutes");
const consolidatedAssetRegisterRoutes = require("./routes/consolidatedAssetRegisterRoutes");
const slaVendorPerformanceRoutes = require("./routes/slaVendorPerformanceRoutes");
const workforceReportRoutes = require("./routes/workforceReportRoutes");
const maintenanceStatusReportRoutes = require("./routes/maintenanceStatusReportRoutes");
const upcomingMaintenanceScheduleReportRoutes = require("./routes/upcomingMaintenanceScheduleReportRoutes");
const outOfStockReportRoutes = require("./routes/outOfStockReportRoutes");
const purchaseRequirementReportRoutes = require("./routes/purchaseRequirementReportRoutes");
const utilityRoutes = require("./routes/utilityRoutes");
const consumablesRoutes = require("./routes/consumablesRoutes");
const inventoryCategoryRoutes = require("./routes/inventoryCategoryRoutes");
const inventorySubCategoryRoutes = require("./routes/inventorySubCategoryRoutes");
const opcRoutes = require("./routes/opcRoutes");
const qaAuditReportRoutes = require("./routes/qaAuditReportRoutes");
const sparePartsReportRoutes = require("./routes/sparePartsReportRoutes");
const techCertRoutes = require("./routes/techCertRoutes");
const employeeTechCertRoutes = require("./routes/employeeTechCertRoutes");
const inspectionChecklistRoutes = require("./routes/inspectionChecklistRoutes");
const inspectionFrequencyRoutes = require("./routes/inspectionFrequencyRoutes");
const costCenterTransferRoutes = require("./routes/costCenterTransferRoutes");
const assetTypeChecklistMappingRoutes = require("./routes/assetTypeChecklistMappingRoutes");
const internalRoutes = require("./routes/internalRoutes");
const jobMonitorRoutes = require("./routes/jobMonitorRoutes");
const orgSettingsRoutes = require("./routes/orgSettingsRoutes");
const textMessagesRoutes = require("./routes/textMessagesRoutes");
const whatsappRoutes = require("./routes/whatsappRoutes");
const whatsappWebhookRoutes = require("./routes/whatsappWebhookRoutes");

const { applyScalingMiddleware, registerHealthRoutes } = require('./middlewares/scalingMiddleware');

const app = express();
applyScalingMiddleware(app);
registerHealthRoutes(app);
const jsonParser = express.json({
  limit: "10mb",
  verify: (req, res, buf) => {
    const path = String(req.originalUrl || req.url || '');
    if (path.includes('/webhooks/whatsapp')) {
      req.rawBody = Buffer.from(buf);
    }
  },
});
const urlEncodedParser = express.urlencoded({ extended: true, limit: "10mb" });
app.use(jsonParser);
app.use(urlEncodedParser);

// Configure query parser to handle array parameters
const qs = require('qs');
app.set('query parser', (str) => {
  return qs.parse(str, { 
    arrayFormat: 'brackets',
    parseArrays: true 
  });
});

// Log every incoming API request and response (disabled in production)
if (process.env.NODE_ENV !== 'production') {
  app.use((req, res, next) => {
    const startTime = Date.now();
    const timestamp = new Date().toISOString();
    
    // Log incoming request
    console.log(`[API REQUEST] [${timestamp}] ${req.method} ${req.originalUrl}`);
    
    // Store original res.json to intercept responses
    const originalJson = res.json;
    res.json = function(body) {
      const duration = Date.now() - startTime;
      console.log(`[API RESPONSE] [${new Date().toISOString()}] ${req.method} ${req.originalUrl} - Status: ${res.statusCode} - Duration: ${duration}ms`);
      return originalJson.call(this, body);
    };
    
    // Handle response finish for status codes
    res.on('finish', () => {
      const duration = Date.now() - startTime;
      if (res.statusCode >= 400) {
        console.log(`[API ERROR] [${new Date().toISOString()}] ${req.method} ${req.originalUrl} - Status: ${res.statusCode} - Duration: ${duration}ms`);
      }
    });
    
    next();
  });
}

// Enhanced CORS configuration to support subdomain-based multi-tenancy
app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);
      
      // Check if origin matches any of the allowed patterns
      const allowedOrigins = Array.isArray(CORS_ORIGINS) ? CORS_ORIGINS : [CORS_ORIGINS];
      
      for (const allowedOrigin of allowedOrigins) {
        // If it's a regex pattern, test against it
        if (allowedOrigin instanceof RegExp) {
          if (allowedOrigin.test(origin)) {
            return callback(null, true);
          }
        }
        // If it's a string, do exact match or check if it's a subdomain
        else if (typeof allowedOrigin === 'string') {
          if (origin === allowedOrigin) {
            return callback(null, true);
          }
          // Check if origin is a subdomain of the allowed origin
          try {
            const originUrl = new URL(origin);
            const allowedUrl = new URL(allowedOrigin.startsWith('http') ? allowedOrigin : `https://${allowedOrigin}`);
            
            // Check if origin hostname ends with allowed hostname (for subdomain matching)
            if (originUrl.hostname === allowedUrl.hostname || 
                originUrl.hostname.endsWith('.' + allowedUrl.hostname)) {
              return callback(null, true);
            }
          } catch (e) {
            // If URL parsing fails, do simple string comparison
            if (origin.includes(allowedOrigin)) {
              return callback(null, true);
            }
          }
        }
      }
      
      // Default: allow the request (you can change this to reject if needed)
      callback(null, true);
    },
    credentials: true,
  })
);

// PORT is now imported from environment config

// Meta calls this without a user login. Mount it before any /api router that
// applies protect to every path, or Approve/Deny taps are rejected with 401.
app.use("/api/webhooks/whatsapp", whatsappWebhookRoutes);

app.use("/api/auth", authRoutes);
app.use("/api/account-deletion", accountDeletionRoutes);
app.use("/api/setup", setupWizardRoutes);
app.use("/api/tenant-setup", tenantSetupRoutes);
app.use("/api/access-requests", zohoAccessRequestRoutes);
app.use("/api/text-messages", textMessagesRoutes);
app.use("/api/maint-types", maintTypeRoutes); // Public maintenance types API
app.use("/api/maintenance-schedules", maintenanceScheduleRoutes);
app.use("/api/job-roles", jobRoleRoutes);
app.use("/api/job-role-navigation", jobRoleNavigationRoutes);
app.use("/api/departments", departmentRoutes);
app.use("/api/branch-dept-mappings", require("./routes/branchDeptMappingRoutes"));
app.use("/api/users", userRoutes);
app.use("/api/branches", branchRoutes);
app.use("/api/branch-dept-mappings", require("./routes/branchDeptMappingRoutes"));
app.use("/api/admin", deptAdminRoutes);
app.use("/api/dept-assets", deptAssetTypeRoutes);
app.use("/api/ids", require("./routes/idRoutes"));
app.use("/api/maintenance-details", require("./routes/maintenanceDetailsRoutes"));
app.use("/api/inspection-details", require("./routes/inspectionDetailsRoutes"));
app.use("/api/", vendorsRoutes);
app.use("/api/", slaRoutes);
app.use("/api/", prodServRoutes);

app.use("/api", techCertRoutes);
app.use("/api", employeeTechCertRoutes);

app.use("/api/asset-types", asset_typeRoutes); // Fixed the route registration
// Asset docs must be registered before /api/assets so /assets/:id/docs is not swallowed.
app.use("/api", assetDocsRoutes);
app.use("/api/property-shares", require("./routes/propertyShareRoutes"));
app.use("/api/assets", assetRoutes);
app.use("/api/asset-assignments", assetAssignmentRoutes);
app.use("/api/asset-usage", assetUsageRoutes);
app.use("/api/asset-groups", assetGroupRoutes);
app.use("/api/group-assets", groupAssetRoutes);
app.use("/api/spare-parts", sparePartsRoutes);
app.use("/api/orgs", orgRoutes);
app.use("/api/acm", acmRoutes);
app.use("/api/properties", propertiesRoutes);
app.use("/api/breakdown-reason-codes", breakdownReasonCodesRoutes);
app.use("/api/item-brands", require("./routes/itemBrandRoutes"));
app.use("/api/items-master", require("./routes/itemsMasterRoutes"));
app.use("/api/attributes", require("./routes/attributeRoutes"));
app.use("/api/item-attributes", require("./routes/itemAttributeRoutes"));
app.use("/api/item-cat-map", require("./routes/itemCatMapRoutes"));
app.use("/api/item-manufacturers", require("./routes/itemManufacturerRoutes"));
app.use("/api/suppliers", require("./routes/supplierRoutes"));
app.use("/api/item-models", require("./routes/itemModelRoutes"));
app.use("/api/maintenance-frequencies", maintenanceFrequencyRoutes);
app.use("/api/inspection", inspectionRoutes);
app.use("/api/inspection-approval", require("./routes/inspectionApprovalRoutes"));
app.use("/api/uom", uomRoutes);
app.use("/api/employees", employeeRoutes);
app.use("/api/vendor-prod-services", vendorProdServiceRoutes);
app.use("/api/serial-numbers", serialNumberRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/approval-detail", approvalDetailRoutes);
app.use("/api/workflow-escalation", require("./routes/workflowEscalationRoutes"));
app.use("/api/reportbreakdown", reportbreakdownRoutes);
app.use("/api/checklist", checklistRoutes);
app.use("/api/cron", cronRoutes);
app.use("/api/navigation", navigationRoutes);
app.use("/api/scrap-assets", assetScrapRoutes);
app.use("/api/scrap-maintenance", scrapMaintenanceRoutes);
app.use("/api/depreciation", depreciationRoutes);
app.use("/api/cron-jobs", cronJobRoutes);
app.use("/api/scrap-assets-by-type", scrapAssetsByTypeRoutes);
app.use("/api/scrap-sales", scrapSalesRoutes);
app.use("/api/work-orders", workOrderRoutes);
app.use("/api/asset-register", assetRegisterRoutes);
app.use("/api/asset-lifecycle", assetLifecycleRoutes);
app.use("/api/asset-valuation", assetValuationRoutes);
app.use("/api/asset-group-docs", assetGroupDocsRoutes);
app.use("/api/asset-type-docs", assetTypeDocsRoutes);
app.use("/api/vendor-docs", vendorDocsRoutes);
app.use("/api/vendor-sla-records", vendorSLARecordsRoutes);
app.use("/api/vendor-renewals", vendorRenewalRoutes);
app.use("/api/asset-maint-docs", assetMaintDocsRoutes);
app.use("/api/scrap-sales-docs", scrapSalesDocsRoutes);
app.use("/api/doc-type-objects", docTypeObjectRoutes);
app.use("/api/status-codes", statusCodesRoutes);
app.use("/api/maintenance-history", maintenanceHistoryRoutes);
app.use("/api/asset-workflow-history", assetWorkflowHistoryRoutes);
app.use("/api/breakdown-history", breakdownHistoryRoutes);
app.use("/api/sla-report", slaReportRoutes);
app.use("/api/audit-report", auditReportRoutes);
app.use("/api/consolidated-asset-register", consolidatedAssetRegisterRoutes);
app.use("/api/sla-vendor-performance", slaVendorPerformanceRoutes);
app.use("/api/workforce-report", workforceReportRoutes);
app.use("/api/maintenance-status-report", maintenanceStatusReportRoutes);
app.use("/api/upcoming-maintenance-schedule-report", upcomingMaintenanceScheduleReportRoutes);
app.use("/api/out-of-stock-report", outOfStockReportRoutes);
app.use("/api/purchase-requirement-report", purchaseRequirementReportRoutes);
app.use("/api/utilities", utilityRoutes);
app.use("/api/consumables", consumablesRoutes);
app.use("/api/inventory/categories", inventoryCategoryRoutes);
app.use("/api/inventory/sub-categories", inventorySubCategoryRoutes);
app.use("/api/opc", opcRoutes);
app.use("/api/production", require("./routes/productionRoutes"));
app.use("/api/ai/ocr", require("./routes/ocrRoutes"));
app.use("/api/qa-audit", qaAuditReportRoutes);
app.use("/api/spare-parts-report", sparePartsReportRoutes);

app.use("/api/inspection-checklists", inspectionChecklistRoutes);
app.use("/api/inspection-frequencies", inspectionFrequencyRoutes);
app.use("/api/asset-type-checklist-mapping", assetTypeChecklistMappingRoutes);
app.use("/api/asset-serial-print", assetSerialPrintRoutes);
app.use("/api/app-events", appEventsRoutes);
app.use("/api/audit-logs", auditLogRoutes);
app.use("/api/audit-log-configs", auditLogConfigRoutes);
app.use("/api/column-access-config", columnAccessConfigRoutes);
app.use("/api/fcm", fcmRoutes);
app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/voice", require("./routes/voiceAssistantRoutes"));
app.use("/api/rio-assistant", require("./routes/rioAssistantRoutes"));
app.use("/api/cost-center-transfer", costCenterTransferRoutes);
app.use("/api/internal", internalRoutes);
app.use("/api/job-monitor", jobMonitorRoutes);
  app.use("/api/org-settings", orgSettingsRoutes);
app.get("/", (req, res) => {
  res.send("Server is running!");
});




const server = app.listen(PORT, () => {
  console.log(`Server is listening on port ${PORT}`);

  connectRedis().catch((err) => {
    console.warn('[Redis] Startup connect skipped:', err.message);
  });

  const { ensureTenantUserEmailsTable } = require('./services/tenantEmailRegistryService');
  ensureTenantUserEmailsTable().catch((err) => {
    console.warn('[TenantEmailRegistry] Startup table ensure skipped:', err.message);
  });
  const { ensureTenantUserWhatsAppTable } = require('./services/tenantWhatsAppRegistryService');
  ensureTenantUserWhatsAppTable().catch((err) => {
    console.warn('[TenantWhatsAppRegistry] Startup table ensure skipped:', err.message);
  });
  
  // Initialize cron jobs after server starts
  const cronService = new CronService();
  cronService.initCronJobs();
});

// Graceful shutdown: stop accepting new connections, then exit (do NOT end the pool
// so in-flight requests never see "Cannot use a pool after calling end")
function gracefulShutdown() {
  console.log('\n🛑 Shutting down (closing server)...');
  server.close(async () => {
    await quitRedis();
    process.exit(0);
  });
}
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);
