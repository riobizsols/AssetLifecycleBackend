const { generateCustomId } = require('../utils/idGenerator');
const model = require("../models/assetModel");
const assetsDashboardCache = require("../utils/assetsDashboardCache");
const operationalCache = require("../utils/operationalCache");
const assignmentCache = require("../utils/assignmentCache");
const { resolveAssetBranchId } = require("../utils/branchAccessUtils");
const { findConflictingAssetName } = require("../utils/assetTypeNameValidation");
const scrapAssetsLogger = require("../eventLoggers/scrapAssetsEventLogger");

const respondDuplicateAssetName = (res, existingName) =>
  res.status(409).json({
    error: "Similar asset name exists",
    message: `An asset with a similar name already exists: "${existingName}"`,
    existingName,
  });

const checkDuplicateAssetDescription = async (
  description,
  org_id,
  excludeAssetId = null
) => {
  const trimmed = String(description || "").trim();
  if (!trimmed || !org_id) return null;

  const assets = await model.getAssetsByOrg(org_id);
  return findConflictingAssetName(trimmed, assets.rows, excludeAssetId);
};

const {
    // Generic helpers
    logApiCall,
    logOperationSuccess,
    logOperationError,
    // Detailed flow
    logAssetCreationApiCalled,
    logCheckingVendor,
    logVendorValidated,
    logGeneratingAssetId,
    logAssetIdGenerated,
    logInsertingAssetToDatabase,
    logAssetInsertedToDatabase,
    logInsertingAssetProperties,
    // Specific events
    logAssetCreated,
    logAssetsRetrieved,
    logAssetUpdated,
    logAssetDeleted,
    logUnauthorizedAccess,
    logMissingRequiredFields,
    logInvalidVendor,
    logDuplicateAssetId,
    logAssetCreationError,
    logAssetRetrievalError,
    logAssetUpdateError,
    logAssetDeletionError,
    logDatabaseConstraintViolation
} = require("../eventLoggers/assetEventLogger");
const {
  resolveWarrantyNotification,
  resolveWarrantyNotificationsByAsset,
  createWarrantyNotificationsForAsset,
} = require("../models/assetWarrantyNotifyModel");
const {
  resolveExpiryNotification,
  resolveExpiryNotificationsByAsset,
  createExpiryNotificationsForAsset,
  DEFAULT_ALERT_DAYS,
} = require("../models/assetExpiryNotifyModel");

/** Create warranty alerts when warranty is already expired or within the next 10 days. */
async function maybeCreateWarrantyAlertForAsset({ assetId, orgId, warrantyPeriod }) {
  if (!assetId || !orgId || !warrantyPeriod) return;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const riskWindowEnd = new Date(now);
  riskWindowEnd.setDate(riskWindowEnd.getDate() + 10);
  const parsed =
    warrantyPeriod && !Number.isNaN(new Date(warrantyPeriod).getTime())
      ? new Date(warrantyPeriod)
      : null;
  if (!parsed) return;
  parsed.setHours(0, 0, 0, 0);
  if (parsed > riskWindowEnd) return;
  await createWarrantyNotificationsForAsset({ assetId, orgId });
}

const addAsset = async (req, res) => {
    const startTime = Date.now();
    const userId = req.user?.user_id;
    
    try {
        console.log("Received asset data:", req.body);
        console.log("User info:", req.user);
        
        const {
            asset_type_id,
            asset_id,
            text,
            serial_number,
            description,
            branch_id,
            purchase_vendor_id,
            service_vendor_id,
            prod_serv_id, // Accept prod_serv_id from frontend
            maintsch_id,
            purchased_cost,
            purchased_on,
            purchased_by,
            expiry_date,
            current_status = "Active",
            warranty_period,
            parent_asset_id,
            group_id,
            org_id
        } = req.body;

        // Step 1: Log API called with full request data
        await logAssetCreationApiCalled({
            assetName: text,
            method: req.method,
            url: req.originalUrl,
            userId,
            requestBody: {
                asset_type_id,
                asset_id,
                text,
                serial_number,
                branch_id,
                purchase_vendor_id,
                service_vendor_id,
                purchased_cost,
                purchased_on,
                current_status,
                warranty_period
            }
        });

        if (!req.user || !req.user.user_id) {
            // WARNING: Unauthorized access attempt
            await logUnauthorizedAccess({
                operation: 'creation',
                duration: Date.now() - startTime
            });
            
            return res.status(401).json({ error: "User not authenticated or user_id missing" });
        }

        const created_by = req.user.user_id;

        if (!text) {
            await logMissingRequiredFields({
                text,
                orgId: org_id,
                assetTypeId: asset_type_id,
                userId: created_by,
                duration: Date.now() - startTime
            });
            
            return res.status(400).json({ error: "text is a required field" });
        }

        // Enforce service vendor when asset type maintenance is vendor-managed.
        if (asset_type_id) {
            const vendorMaintained = await model.isAssetTypeVendorMaintained(asset_type_id, org_id);
            if (vendorMaintained && !service_vendor_id) {
                return res.status(400).json({
                    error: "Service vendor is required for vendor-maintained asset types"
                });
            }
        }

        // Step 2: Validate vendors if provided
        if (purchase_vendor_id) {
            await logCheckingVendor({
                vendorId: purchase_vendor_id,
                vendorType: 'purchase',
                userId: created_by
            });
            
            const vendorExists = await model.checkVendorExists(purchase_vendor_id);
            if (vendorExists.rows.length === 0) {
                console.warn("Invalid purchase_vendor_id:", purchase_vendor_id);
                
                // WARNING: Invalid vendor
                await logInvalidVendor({
                    vendorId: purchase_vendor_id,
                    vendorType: 'purchase',
                    assetName: text,
                    userId: created_by,
                    duration: Date.now() - startTime
                });
                
                return res.status(400).json({ error: `Vendor with ID '${purchase_vendor_id}' does not exist` });
            }
            
            await logVendorValidated({
                vendorId: purchase_vendor_id,
                vendorType: 'purchase',
                userId: created_by
            });
        }
        
        if (service_vendor_id) {
            await logCheckingVendor({
                vendorId: service_vendor_id,
                vendorType: 'service',
                userId: created_by
            });
            
            const vendorExists = await model.checkVendorExists(service_vendor_id);
            if (vendorExists.rows.length === 0) {
                console.warn("Invalid service_vendor_id:", service_vendor_id);
                
                // WARNING: Invalid service vendor
                await logInvalidVendor({
                    vendorId: service_vendor_id,
                    vendorType: 'service',
                    assetName: text,
                    userId: created_by,
                    duration: Date.now() - startTime
                });
                
                return res.status(400).json({ error: `Vendor with ID '${service_vendor_id}' does not exist` });
            }
            
            await logVendorValidated({
                vendorId: service_vendor_id,
                vendorType: 'service',
                userId: created_by
            });
        }
        // If you want to re-enable prod_serv_id validation, uncomment and update this block:
        // if (prod_serv_id) {
        //     const prodServExists = await model.checkProdServExists(prod_serv_id);
        //     if (prodServExists.rows.length === 0) {
        //         console.warn("Invalid prod_serv_id:", prod_serv_id);
        //         return res.status(400).json({ error: `Product/Service with ID '${prod_serv_id}' does not exist` });
        //     }
        // }

        // Step 3: Generate or validate asset_id
        let finalAssetId = asset_id;
        if (!asset_id) {
            await logGeneratingAssetId({ userId: created_by });
            finalAssetId = await model.generateAssetId();
            await logAssetIdGenerated({ assetId: finalAssetId, userId: created_by });
        } else {
            const existingAssetId = await model.checkAssetIdExists(asset_id);
            if (existingAssetId.rows.length > 0) {
                // WARNING: Duplicate asset_id
                await logDuplicateAssetId({
                    assetId: asset_id,
                    assetName: text,
                    userId: created_by,
                    duration: Date.now() - startTime
                });
                
                return res.status(409).json({ error: "Asset with this asset_id already exists" });
            }
        }

        const trimmedDescription = String(description || "").trim();

        const resolvedBranchId = branch_id
            ? await resolveAssetBranchId(branch_id, req.user, req.db)
            : null;

        // Prepare asset data (now includes prod_serv_id)
        const assetData = {
            asset_type_id,
            asset_id: finalAssetId,
            text,
            serial_number,
            description: trimmedDescription || null,
            branch_id: resolvedBranchId,
            purchase_vendor_id: purchase_vendor_id || null,
            service_vendor_id: service_vendor_id || null,
            prod_serv_id: prod_serv_id || null, // Use value from frontend
            maintsch_id: maintsch_id || null,
            purchased_cost,
            purchased_on,
            purchased_by: purchased_by || null,
            expiry_date: expiry_date || null,
            current_status,
            warranty_period,
            parent_asset_id,
            group_id,
            // warranty_period: warranty_period || null,
            // parent_id: parent_id || null,
            // group_id: group_id || null,
            org_id,
            created_by
        };

        // Step 4: Insert asset to database
        await logInsertingAssetToDatabase({
            assetId: finalAssetId,
            assetName: text,
            assetData: {
                asset_type_id,
                branch_id,
                purchase_vendor_id,
                service_vendor_id,
                purchased_cost,
                purchased_on,
                current_status,
                warranty_period
            },
            userId: created_by
        });
        
        const result = await model.insertAsset(assetData);
        const { asset_id: insertedAssetId } = result.rows[0];
        
        await logAssetInsertedToDatabase({
            assetId: insertedAssetId,
            assetName: text,
            insertedData: result.rows[0],
            userId: created_by
        });

        // Step 5: Insert properties if any
        if (req.body.properties && Object.keys(req.body.properties).length > 0) {
            const propertyCount = Object.keys(req.body.properties).length;
            
            await logInsertingAssetProperties({
                assetId: insertedAssetId,
                propertyCount,
                properties: req.body.properties,
                userId: created_by
            });
            
            console.log('Saving property values:', req.body.properties);
            for (const [propId, value] of Object.entries(req.body.properties)) {
                if (value) {
                    await model.insertAssetPropValue({
                        asset_id: insertedAssetId,
                        org_id,
                        asset_type_prop_id: propId,
                        value
                    });
                }
            }
        }

        // Auto department assignment from ACM context (same as createAsset)
        try {
            const { getEffectiveListContext } = require('../utils/acmAccess');
            const acmCtx = getEffectiveListContext(req);
            const acmDeptId = acmCtx.deptId || null;
            const assignOrgId = acmCtx.orgId || org_id;
            if (acmDeptId && assignOrgId) {
                const assignmentModel = require('../models/assetAssignmentModel');
                await assignmentModel.insertAssetAssignment({
                    asset_assign_id: `AA${Date.now()}`,
                    dept_id: acmDeptId,
                    asset_id: insertedAssetId,
                    org_id: assignOrgId,
                    employee_int_id: null,
                    action: 'A',
                    action_by: created_by,
                    latest_assignment_flag: true,
                });
            }
        } catch (assignErr) {
            console.warn('Auto dept assignment on addAsset failed:', assignErr.message);
        }

        // Step 6: Asset created successfully (final summary)
        await logAssetCreated({
            assetId: insertedAssetId,
            assetName: text,
            assetTypeId: asset_type_id,
            userId: created_by,
            duration: Date.now() - startTime
        });

        try {
          await maybeCreateWarrantyAlertForAsset({
            assetId: insertedAssetId,
            orgId: org_id || req.user?.org_id,
            warrantyPeriod: warranty_period,
          });
        } catch (warrantyCreateErr) {
          console.error(
            "Failed to create warranty notification on addAsset:",
            warrantyCreateErr.message
          );
        }

        res.status(201).json({
            message: "Asset added successfully",
            asset: result.rows[0]
        });

        assetsDashboardCache.invalidateOrgApiCache(org_id || req.user?.org_id).catch(() => {});

    } catch (err) {
        console.error("Error adding asset:", err);
        
        // Determine if it's a critical error or just an error
        const isDbError = err.code && (err.code.startsWith('23') || err.code.startsWith('42'));
        
        if (isDbError) {
            // CRITICAL: Database constraint violation
            await logDatabaseConstraintViolation({
                assetName: req.body.text,
                assetTypeId: req.body.asset_type_id,
                error: err,
                userId,
                duration: Date.now() - startTime
            });
        } else {
            // ERROR: General creation error
            await logAssetCreationError({
                assetName: req.body.text,
                assetTypeId: req.body.asset_type_id,
                error: err,
                userId,
                duration: Date.now() - startTime
            });
        }
        
        res.status(500).json({
            error: "Internal server error",
            message: err.message,
            details: process.env.NODE_ENV === 'development' ? err.stack : undefined
        });
    }
};


// GET /api/assets - Get all assets (filtered by ACM context / user's org and branch)
const getAllAssets = async (req, res) => {
  const startTime = Date.now();
  const userId = req.user?.user_id;
  
  try {
    const { getEffectiveListContext } = require('../utils/acmAccess');
    const {
      orgId: userOrgId,
      branchId: userBranchId,
      hasSuperAccess,
      deptId,
      branchIds,
      deptIds,
    } = getEffectiveListContext(req);
    const acmScope = { branchIds, deptIds };

    const { data: assets } = await operationalCache.cachedList(
      req,
      'assets',
      'list',
      () => model.getAssetsByUserContext(userOrgId, userBranchId, req.db, hasSuperAccess, deptId, acmScope),
    );
    
    await logAssetsRetrieved({
        operation: 'getAllAssets',
        count: assets.rows?.length || 0,
        userId,
        duration: Date.now() - startTime,
        userOrgId,
        userBranchId
    });
    
    res.json(assets);
  } catch (err) {
    console.error("Error fetching assets:", err);
    
    // ERROR: Failed to fetch assets
    await logAssetRetrievalError({
        operation: 'getAllAssets',
        error: err,
        userId,
        duration: Date.now() - startTime
    });
    
    res.status(500).json({ error: "Failed to fetch assets" });
  }
};


const updateAsset = async (req, res) => {
  const startTime = Date.now();
  const { asset_id } = req.params;
  const userId = req.user?.user_id;
  
  try {
    const existingAssetResult = await model.getAssetById(asset_id);
    const existingAssetRow = existingAssetResult?.rows?.[0] || null;
    if (!existingAssetRow) {
      return res.status(404).json({ error: "Asset not found" });
    }

    // Get user's branch from active ACM context (overlaid on req.user)
    const { getEffectiveListContext } = require('../utils/acmAccess');
    const acmCtx = getEffectiveListContext(req);
    const userBranchId = acmCtx.branchId || req.user?.branch_id || null;
    
    console.log("ACM branch ID for update:", userBranchId);

    const body = req.body || {};
    const pickField = (key) =>
      Object.prototype.hasOwnProperty.call(body, key)
        ? body[key]
        : existingAssetRow[key];

    const {
      warranty_notify_id,
      expiry_notify_id,
    } = body;

    const asset_type_id = pickField('asset_type_id');
    const serial_number = pickField('serial_number');
    const description = Object.prototype.hasOwnProperty.call(body, 'description')
      ? body.description
      : existingAssetRow.description;
    const branch_id = Object.prototype.hasOwnProperty.call(body, 'branch_id')
      ? body.branch_id
      : existingAssetRow.branch_id;
    const purchase_vendor_id = pickField('purchase_vendor_id');
    const service_vendor_id = pickField('service_vendor_id');
    const prod_serv_id = pickField('prod_serv_id');
    const maintsch_id = pickField('maintsch_id');
    const purchased_cost = pickField('purchased_cost');
    const purchased_on = pickField('purchased_on');
    const purchased_by = pickField('purchased_by');
    const expiry_date = pickField('expiry_date');
    const current_status = pickField('current_status');
    const warranty_period = pickField('warranty_period');
    const parent_asset_id = pickField('parent_asset_id');
    const group_id = pickField('group_id');
    const org_id = pickField('org_id');
    const properties = Object.prototype.hasOwnProperty.call(body, 'properties')
      ? body.properties
      : undefined;
    const cost_center_code = pickField('cost_center_code');
    const location = pickField('location');
    const insurance_policy_no = pickField('insurance_policy_no');
    const insurer = pickField('insurer');
    const insured_value = pickField('insured_value');
    const insurance_start_date = pickField('insurance_start_date');
    const insurance_end_date = pickField('insurance_end_date');
    const comprehensive_insurance = pickField('comprehensive_insurance');

    // Log API called
    await logApiCall({
      operation: 'Update Asset',
      method: req.method,
      url: req.originalUrl,
      requestData: {
        asset_id,
        updates: {
          asset_type_id,
          serial_number,
          branch_id,
          purchase_vendor_id,
          service_vendor_id,
          purchased_cost,
          current_status,
          warranty_period
        }
      },
      userId
    });
    
    // Get existing asset to retrieve org_id if not provided
    let finalOrgId = org_id || req.user?.org_id || existingAssetRow.org_id;

    // Enforce service vendor when asset type maintenance is vendor-managed.
    if (Object.prototype.hasOwnProperty.call(body, 'asset_type_id')) {
      const vendorMaintained = await model.isAssetTypeVendorMaintained(asset_type_id, finalOrgId);
      if (vendorMaintained && !service_vendor_id) {
        return res.status(400).json({
          error: "Service vendor is required for vendor-maintained asset types",
        });
      }
    }

    const trimmedDescription =
      Object.prototype.hasOwnProperty.call(body, 'description')
        ? String(description || "").trim()
        : String(existingAssetRow.description || "").trim();
    
    const updatedAsset = await model.updateAsset(asset_id, {
      asset_type_id,
      serial_number,
      description: trimmedDescription || null,
      branch_id,
      purchase_vendor_id,
      service_vendor_id,
      prod_serv_id,
      maintsch_id,
      purchased_cost,
      purchased_on,
      purchased_by,
      expiry_date,
      current_status,
      warranty_period,
      parent_asset_id,
      group_id,
      org_id: finalOrgId,
      properties,
      cost_center_code,
      location,
      insurance_policy_no,
      insurer,
      insured_value,
      insurance_start_date,
      insurance_end_date,
      comprehensive_insurance
    });

    if (!updatedAsset) {
      return res.status(404).json({ error: "Asset not found" });
    }

    // Log success
    await logAssetUpdated({
      assetId: asset_id,
      assetName: updatedAsset.text,
      userId,
      duration: Date.now() - startTime
    });

    // Send notification to assigned user (if any)
    try {
      const notificationService = require('../services/notificationIntegrationService');
      
      // Get asset assignment information
      const assignmentModel = require('../models/assetAssignmentModel');
      const assignmentInfo = await assignmentModel.getLatestAssetAssignment(asset_id);
      
      if (assignmentInfo && assignmentInfo.rows.length > 0) {
        const assignment = assignmentInfo.rows[0];
        const assignedUserId = assignment.employee_user_id;
        
        if (assignedUserId) {
          // Prepare asset data for notification
          const assetData = {
            assetId: asset_id,
            assetName: updatedAsset.text,
            assignedTo: assignedUserId
          };
          
          // Determine what changed for notification context
          const changes = {
            updatedBy: userId,
            updatedAt: new Date().toISOString(),
            fields: Object.keys(req.body).filter(key => req.body[key] !== undefined)
          };
          
          // Send notification asynchronously (non-blocking)
          setImmediate(async () => {
            try {
              await notificationService.notifyAssetUpdated(assetData, assignedUserId, changes);
              console.log(`📱 Asset update notification sent to user ${assignedUserId} for asset ${asset_id}`);
            } catch (notificationError) {
              console.error('❌ Failed to send asset update notification:', notificationError);
            }
          });
        }
      }
    } catch (notificationError) {
      console.error('❌ Error in asset update notification flow:', notificationError);
      // Don't fail the request if notification fails
    }

    if (typeof warranty_period !== "undefined" && Object.prototype.hasOwnProperty.call(body, 'warranty_period')) {
      try {
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const riskWindowEnd = new Date(now);
        riskWindowEnd.setDate(riskWindowEnd.getDate() + 10);

        const parsedWarrantyDate =
          warranty_period && !Number.isNaN(new Date(warranty_period).getTime())
            ? new Date(warranty_period)
            : null;
        if (parsedWarrantyDate) parsedWarrantyDate.setHours(0, 0, 0, 0);

        if (parsedWarrantyDate && parsedWarrantyDate <= riskWindowEnd) {
          // Expired or expiring soon: ensure an active alert exists.
          await createWarrantyNotificationsForAsset({
            assetId: asset_id,
            orgId: finalOrgId || req.user?.org_id,
          });
        } else {
          // Expiry moved outside risk window (or cleared): resolve active alerts.
          if (warranty_notify_id) {
            await resolveWarrantyNotification({
              notifyId: warranty_notify_id,
              orgId: finalOrgId || req.user?.org_id,
            });
          }
          await resolveWarrantyNotificationsByAsset({
            assetId: asset_id,
            orgId: finalOrgId || req.user?.org_id,
          });
        }
      } catch (warrantyResolveError) {
        console.error("Failed to evaluate warranty notification update:", warrantyResolveError.message);
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, 'expiry_date')) {
      try {
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const riskWindowEnd = new Date(now);
        riskWindowEnd.setDate(riskWindowEnd.getDate() + DEFAULT_ALERT_DAYS);

        const parsedExpiryDate =
          expiry_date && !Number.isNaN(new Date(expiry_date).getTime())
            ? new Date(expiry_date)
            : null;
        if (parsedExpiryDate) parsedExpiryDate.setHours(0, 0, 0, 0);

        if (parsedExpiryDate && parsedExpiryDate <= riskWindowEnd) {
          await createExpiryNotificationsForAsset({
            assetId: asset_id,
            orgId: finalOrgId || req.user?.org_id,
          });
        } else {
          if (expiry_notify_id) {
            await resolveExpiryNotification({
              notifyId: expiry_notify_id,
              orgId: finalOrgId || req.user?.org_id,
            });
          }
          await resolveExpiryNotificationsByAsset({
            assetId: asset_id,
            orgId: finalOrgId || req.user?.org_id,
          });
        }
      } catch (expiryResolveError) {
        console.error("Failed to evaluate asset expiry notification update:", expiryResolveError.message);
      }
    }

    res.json(updatedAsset);
    assetsDashboardCache.invalidateOrgApiCache(finalOrgId || req.user?.org_id).catch(() => {});
  } catch (err) {
    console.error("Error updating asset:", err);
    
    // Log error
    await logAssetUpdateError({
      assetId: asset_id,
      error: err,
      userId,
      duration: Date.now() - startTime
    });
    
    res.status(500).json({ error: "Failed to update asset" });
  }
};

// GET /api/assets/type/:asset_type_id - Get assets by asset type
const getAssetsByAssetType = async (req, res) => {
    try {
        const { asset_type_id } = req.params;
        const { excludePrinted } = req.query; // Check if excludePrinted query parameter is provided
        const orgId = req.user?.org_id || null;
        
        // If excludePrinted is 'true' or '1', exclude assets already in print queue
        const shouldExcludePrinted = excludePrinted === 'true' || excludePrinted === '1';
        
        const result = await model.getAssetsByAssetType(asset_type_id, orgId, shouldExcludePrinted);
        res.status(200).json({
            success: true,
            message: "Assets retrieved successfully",
            data: result.rows,
            count: result.rows.length,
            asset_type_id: asset_type_id,
            excludePrinted: shouldExcludePrinted,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        console.error("Error fetching assets by type:", err);
        res.status(500).json({ 
            success: false,
            message: "Failed to fetch assets by type",
            error: err.message 
        });
    }
};

// GET /api/assets/printers - Get printer assets using organization settings
const getPrinterAssets = async (req, res) => {
    try {
        // Check if user is authenticated
        if (!req.user || !req.user.user_id) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized - User not authenticated"
            });
        }
        
        const { getEffectiveListContext } = require('../utils/acmAccess');
        const { orgId: userOrgId, branchId: userBranchId, hasSuperAccess } = getEffectiveListContext(req);
        
        console.log('=== Printer Assets Controller Debug ===');
        console.log('User org_id:', userOrgId);
        console.log('User branch_id:', userBranchId);
        
        if (!userOrgId) {
            console.warn('No org_id found for user, returning empty printer list');
            return res.status(200).json({
                success: true,
                message: "No organization found for user",
                data: [],
                count: 0,
                timestamp: new Date().toISOString()
            });
        }
        
        const { data: printerRows } = await operationalCache.cachedList(
            req,
            'printer-assets',
            'list',
            () => model.getPrinterAssets(userOrgId, userBranchId, hasSuperAccess).then((result) => result.rows || []),
        );
        res.status(200).json({
            success: true,
            message: "Printer assets retrieved successfully",
            data: printerRows,
            count: printerRows.length,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        console.error("Error fetching printer assets:", err);
        console.error("Error stack:", err.stack);
        res.status(500).json({ 
            success: false,
            message: "Failed to fetch printer assets",
            error: err.message 
        });
    }
};

// GET /api/assets/branch/:branch_id - Get assets by branch
const getAssetsByBranch = async (req, res) => {
    try {
        const { branch_id } = req.params;
        const result = await model.getAssetsByBranch(branch_id);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Error fetching assets by branch:", err);
        res.status(500).json({ error: "Failed to fetch assets by branch" });
    }
};

// GET /api/assets/vendor/:vendor_id - Get assets by vendor
const getAssetsByVendor = async (req, res) => {
    try {
        const { vendor_id } = req.params;
        const result = await model.getAssetsByVendor(vendor_id);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Error fetching assets by vendor:", err);
        res.status(500).json({ error: "Failed to fetch assets by vendor" });
    }
};

// GET /api/assets/status/:status - Get assets by status
const getAssetsByStatus = async (req, res) => {
    try {
        const { status } = req.params;
        const result = await model.getAssetsByStatus(status);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Error fetching assets by status:", err);
        res.status(500).json({ error: "Failed to fetch assets by status" });
    }
};

// GET /api/assets/serial/:serial_number - Get assets by serial number
const getAssetsBySerialNumber = async (req, res) => {
    try {
        const { serial_number } = req.params;
        
        if (!serial_number) {
            return res.status(400).json({ error: "Serial number parameter is required" });
        }
        
        const result = await model.getAssetsBySerialNumber(serial_number);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Error fetching assets by serial number:", err);
        res.status(500).json({ error: "Failed to fetch assets by serial number" });
    }
};

// GET /api/assets/expiring-within-30-days - Get assets expiring within 30 days
const getAssetsExpiringWithin30Days = async (req, res) => {
    const startTime = Date.now();
    const userId = req.user?.user_id;
    const { context } = req.query; // SCRAPASSETS or ASSETS
    
    try {
        const { getEffectiveListContext } = require('../utils/acmAccess');
        const { orgId: userOrgId, branchId: userBranchId, hasSuperAccess } = getEffectiveListContext(req);

        if (!userOrgId) {
            return res.status(400).json({ error: "User organization not found" });
        }

        // Context-aware logging for scrap assets
        if (context === 'SCRAPASSETS') {
            scrapAssetsLogger.logGetNearingExpiryApiCalled({
                requestData: { operation: 'get_assets_expiring_within_30_days' },
                userId,
                duration: Date.now() - startTime
            }).catch(err => console.error('Logging error:', err));

            scrapAssetsLogger.logQueryingNearingExpiryAssets({ userId }).catch(err => console.error('Logging error:', err));
        }
        
        const result = await model.getAssetsExpiringWithin30Days(userOrgId, userBranchId, hasSuperAccess);
        
        if (context === 'SCRAPASSETS') {
            scrapAssetsLogger.logNearingExpiryAssetsRetrieved({
                count: result.rows.length,
                userId
            }).catch(err => console.error('Logging error:', err));
        }
        
        res.status(200).json({
            message: `Found ${result.rows.length} assets expiring within 30 days`,
            days: 30,
            count: result.rows.length,
            assets: result.rows
        });
    } catch (err) {
        console.error("Error fetching assets expiring within 30 days:", err);
        if (context === 'SCRAPASSETS') {
            scrapAssetsLogger.logDataRetrievalError({
                operation: 'get_assets_expiring_within_30_days',
                error: err,
                userId
            }).catch(logErr => console.error('Logging error:', logErr));
        }
        res.status(500).json({ error: "Failed to fetch assets expiring within 30 days" });
    }
};

// GET /api/assets/expiry/:filterType - Get assets by expiry date
const getAssetsByExpiryDate = async (req, res) => {
    const startTime = Date.now();
    const userId = req.user?.user_id;
    const { context } = req.query; // SCRAPASSETS or ASSETS
    
    try {
        const { getEffectiveListContext } = require('../utils/acmAccess');
        const { orgId: userOrgId, branchId: userBranchId, hasSuperAccess } = getEffectiveListContext(req);

        if (!userOrgId) {
            return res.status(400).json({ error: "User organization not found" });
        }

        const { filterType } = req.params;
        const { value, days } = req.query;
        
        let filterValue = value;
        
        // Handle different filter types
        switch (filterType) {
            case 'expired':
                // Context-aware logging for scrap assets
                if (context === 'SCRAPASSETS') {
                    scrapAssetsLogger.logGetExpiredAssetsApiCalled({
                        requestData: { operation: 'get_expired_assets' },
                        userId,
                        duration: Date.now() - startTime
                    }).catch(err => console.error('Logging error:', err));

                    scrapAssetsLogger.logQueryingExpiredAssets({ userId }).catch(err => console.error('Logging error:', err));
                }
                
                // Get expired assets
                const expiredResult = await model.getAssetsByExpiryDate('expired', null, userOrgId, userBranchId, hasSuperAccess);
                
                if (context === 'SCRAPASSETS') {
                    scrapAssetsLogger.logExpiredAssetsRetrieved({
                        count: expiredResult.rows.length,
                        userId
                    }).catch(err => console.error('Logging error:', err));
                }
                
                res.status(200).json({
                    message: `Found ${expiredResult.rows.length} expired assets`,
                    filter_type: 'expired',
                    count: expiredResult.rows.length,
                    assets: expiredResult.rows
                });
                break;

            case 'expiring_soon':
                // Get assets expiring soon (default 30 days)
                const daysNumber = parseInt(days) || 30;
                if (isNaN(daysNumber) || daysNumber < 1) {
                    return res.status(400).json({ 
                        error: "Days parameter must be a positive number" 
                    });
                }
                const expiringSoonResult = await model.getAssetsByExpiryDate('expiring_soon', daysNumber, userOrgId, userBranchId, hasSuperAccess);
                res.status(200).json({
                    message: `Found ${expiringSoonResult.rows.length} assets expiring within ${daysNumber} days`,
                    filter_type: 'expiring_soon',
                    days: daysNumber,
                    count: expiringSoonResult.rows.length,
                    assets: expiringSoonResult.rows
                });
                break;

            case 'expiring_on':
                // Get assets expiring on a specific date
                if (!value) {
                    return res.status(400).json({ 
                        error: "Date parameter is required for 'expiring_on' filter" 
                    });
                }
                const expiringOnResult = await model.getAssetsByExpiryDate('expiring_on', value, userOrgId, userBranchId, hasSuperAccess);
                res.status(200).json({
                    message: `Found ${expiringOnResult.rows.length} assets expiring on ${value}`,
                    filter_type: 'expiring_on',
                    date: value,
                    count: expiringOnResult.rows.length,
                    assets: expiringOnResult.rows
                });
                break;

            case 'expiring_between':
                // Get assets expiring between two dates
                if (!value || !value.includes(',')) {
                    return res.status(400).json({ 
                        error: "Date range parameter is required for 'expiring_between' filter (format: startDate,endDate)" 
                    });
                }
                const expiringBetweenResult = await model.getAssetsByExpiryDate('expiring_between', value, userOrgId, userBranchId, hasSuperAccess);
                const [startDate, endDate] = value.split(',');
                res.status(200).json({
                    message: `Found ${expiringBetweenResult.rows.length} assets expiring between ${startDate} and ${endDate}`,
                    filter_type: 'expiring_between',
                    start_date: startDate,
                    end_date: endDate,
                    count: expiringBetweenResult.rows.length,
                    assets: expiringBetweenResult.rows
                });
                break;

            case 'no_expiry':
                // Get assets with no expiry date
                const noExpiryResult = await model.getAssetsByExpiryDate('no_expiry', null, userOrgId, userBranchId, hasSuperAccess);
                res.status(200).json({
                    message: `Found ${noExpiryResult.rows.length} assets with no expiry date`,
                    filter_type: 'no_expiry',
                    count: noExpiryResult.rows.length,
                    assets: noExpiryResult.rows
                });
                break;

            case 'all':
                // Get all assets with expiry date info
                const allResult = await model.getAssetsByExpiryDate('all', null, userOrgId, userBranchId, hasSuperAccess);
                res.status(200).json({
                    message: `Found ${allResult.rows.length} assets with expiry date information`,
                    filter_type: 'all',
                    count: allResult.rows.length,
                    assets: allResult.rows
                });
                break;

            default:
                return res.status(400).json({ 
                    error: "Invalid filter type. Valid types: expired, expiring_soon, expiring_on, expiring_between, no_expiry, all" 
                });
        }
    } catch (err) {
        console.error("Error fetching assets by expiry date:", err);
        res.status(500).json({ error: "Failed to fetch assets by expiry date" });
    }
};

// GET /api/assets/type/:asset_type_id/inactive - Get inactive assets by asset type
const getInactiveAssetsByAssetType = async (req, res) => {
    const startTime = Date.now();
    const userId = req.user?.user_id;
    
    try {
        const { asset_type_id } = req.params;
        const { context } = req.query; // DEPTASSIGNMENT or EMPASSIGNMENT
        
        // Determine which logger to use based on context
        const deptAssignmentLogger = context === 'DEPTASSIGNMENT' ? require('../eventLoggers/deptAssignmentEventLogger') : null;
        const empAssignmentLogger = context === 'EMPASSIGNMENT' ? require('../eventLoggers/empAssignmentEventLogger') : null;
        
        // STEP 1: Log asset type selected (non-blocking, context-aware)
        if (deptAssignmentLogger) {
            deptAssignmentLogger.logAssetTypeSelected({
                assetTypeId: asset_type_id,
                userId
            }).catch(err => console.error('Logging error:', err));
        } else if (empAssignmentLogger) {
            empAssignmentLogger.logAssetTypeSelected({
                assetTypeId: asset_type_id,
                userId
            }).catch(err => console.error('Logging error:', err));
        }
        
        // STEP 2: Log API called (non-blocking, context-aware)
        if (deptAssignmentLogger) {
            deptAssignmentLogger.logApiCall({
                operation: 'getInactiveAssetsByAssetType',
                method: req.method,
                url: req.originalUrl,
                requestData: { asset_type_id },
                userId
            }).catch(err => console.error('Logging error:', err));
        } else if (empAssignmentLogger) {
            empAssignmentLogger.logApiCall({
                operation: 'getInactiveAssetsByAssetType',
                method: req.method,
                url: req.originalUrl,
                requestData: { asset_type_id },
                userId
            }).catch(err => console.error('Logging error:', err));
        }
        
        // STEP 3: Log fetching assets for asset type (non-blocking, context-aware)
        if (deptAssignmentLogger) {
            deptAssignmentLogger.logAssetTypeFiltering({
                deptId: req.query.dept_id || 'unknown',
                assetTypeId: asset_type_id,
                userId
            }).catch(err => console.error('Logging error:', err));
        } else if (empAssignmentLogger) {
            empAssignmentLogger.logAssetTypeFiltering({
                employeeIntId: req.query.employee_int_id || 'unknown',
                assetTypeId: asset_type_id,
                userId
            }).catch(err => console.error('Logging error:', err));
        }
        
        const { getEffectiveListContext, buildAssetListScopeSql } = require('../utils/acmAccess');
        const acmCtx = getEffectiveListContext(req);
        const {
          orgId: userOrgId,
          branchId: acmBranchId,
          hasSuperAccess,
        } = acmCtx;
        
        let assignmentType = null;
        if (context === 'DEPTASSIGNMENT') {
            assignmentType = 'department';
        } else if (context === 'EMPASSIGNMENT') {
            assignmentType = 'user';
        }

        const isAssignmentContext = context === 'DEPTASSIGNMENT' || context === 'EMPASSIGNMENT';

        // Prefer explicit branch from client (assignment screen), else ACM branch.
        // Org-wide ACM (hasSuperAccess) only skips branch when no branch was chosen.
        const requestedBranch = String(req.query.branch_id || '').trim() || null;
        const branchFilter = requestedBranch || (hasSuperAccess ? null : acmBranchId);

        let scopeParamIndex = 3;
        if (assignmentType) scopeParamIndex += 1;
        if (branchFilter) scopeParamIndex += 1;

        const acmScope = isAssignmentContext
            ? { sql: '', params: [] }
            : buildAssetListScopeSql(acmCtx, { startIndex: scopeParamIndex });

        const fetchInactiveRows = async () => {
            const result = await model.getInactiveAssetsByAssetType(
                asset_type_id,
                userOrgId,
                branchFilter,
                assignmentType,
                acmScope.sql,
                acmScope.params,
            );
            return result.rows;
        };

        let rows;
        if (isAssignmentContext) {
            // Include branch in the key — counts differ per assignment-screen branch
            const cacheKey = assignmentCache.scopeKey(
                req,
                'assignment',
                'inactive',
                context,
                asset_type_id,
                branchFilter || 'all-branches',
            );
            const { data } = await assignmentCache.getOrSet(
                cacheKey,
                assignmentCache.getTtlMs(),
                fetchInactiveRows,
            );
            rows = data;
        } else {
            rows = await fetchInactiveRows();
        }

        const count = rows.length;
        const message = count > 0 ? `Inactive Assets : ${count}` : "No inactive assets found for this asset type";
        
        if (deptAssignmentLogger) {
            deptAssignmentLogger.logAvailableAssetsViewed({
                deptId: req.query.dept_id || 'unknown',
                assetCount: count,
                userId,
                duration: Date.now() - startTime
            }).catch(err => console.error('Logging error:', err));
        } else if (empAssignmentLogger) {
            empAssignmentLogger.logAvailableAssetsViewed({
                employeeIntId: req.query.employee_int_id || 'unknown',
                assetCount: count,
                userId,
                duration: Date.now() - startTime
            }).catch(err => console.error('Logging error:', err));
        }
        
        res.status(200).json({
            message: message,
            count: count,
            asset_type_id: asset_type_id,
            data: rows
        });
    } catch (err) {
        console.error("Error fetching inactive assets by asset type:", err);
        res.status(500).json({ error: "Failed to fetch inactive assets by asset type" });
    }
};

// GET /api/assets/org/:org_id - Get assets by organization
const getAssetsByOrg = async (req, res) => {
    try {
        const { org_id } = req.params;
        const result = await model.getAssetsByOrg(org_id);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Error fetching assets by organization:", err);
        res.status(500).json({ error: "Failed to fetch assets by organization" });
    }
};

// GET /api/assets/search?q=searchTerm - Search assets
const searchAssets = async (req, res) => {
    try {
        const { q } = req.query;
        
        if (!q) {
            return res.status(400).json({ error: "Search query parameter 'q' is required" });
        }
        
        const result = await model.searchAssets(q);
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Error searching assets:", err);
        res.status(500).json({ error: "Failed to search assets" });
    }
};

// GET /api/assets - Get assets with query parameters for filtering
const getAssetsWithFilters = async (req, res) => {
    const startTime = Date.now();
    const userId = req.user?.user_id;
    
    try {
        const { 
            asset_type_id, 
            vendor_id, 
            status, 
            search,
            exclude_in_maintenance,
            page: pageParam,
            limit: limitParam,
            all: allParam,
        } = req.query;

        const { getEffectiveListContext } = require('../utils/acmAccess');
        const {
          orgId: userOrgId,
          branchId: userBranchId,
          hasSuperAccess,
          deptId,
          branchIds,
          deptIds,
        } = getEffectiveListContext(req);
        const acmScope = { branchIds, deptIds };

        const additionalFilters = {
            asset_type_id,
            status,
            vendor_id,
            search,
            exclude_in_maintenance: exclude_in_maintenance === 'true' || exclude_in_maintenance === true
        };

        Object.keys(additionalFilters).forEach(key => {
            if (additionalFilters[key] === null || additionalFilters[key] === undefined || additionalFilters[key] === false) {
                delete additionalFilters[key];
            }
        });

        const wantsAll = allParam === 'true' || allParam === true;
        const wantsPagination = !wantsAll && (pageParam != null || limitParam != null);
        const page = Math.max(1, parseInt(pageParam, 10) || 1);
        const limit = Math.min(200, Math.max(1, parseInt(limitParam, 10) || 50));
        const offset = (page - 1) * limit;

        const cacheKey = assetsDashboardCache.scopeKey(
            req,
            'assets',
            'list',
            assetsDashboardCache.hashQuery({
                asset_type_id,
                vendor_id,
                status,
                search,
                exclude_in_maintenance,
                wantsAll,
                wantsPagination,
                page,
                limit,
            }),
        );

        const { data: cachedBody } = await assetsDashboardCache.getOrSet(
            cacheKey,
            assetsDashboardCache.getAssetsListTtlMs(),
            async () => {
                const modelArgs = [
                    userOrgId,
                    userBranchId,
                    additionalFilters,
                    req.db,
                    hasSuperAccess,
                ];

                if (wantsPagination) {
                    const [result, totalCount] = await Promise.all([
                        model.getAssetsByUserContextWithFilters(
                            ...modelArgs,
                            { limit, offset },
                            deptId,
                            acmScope,
                        ),
                        model.countAssetsByUserContextWithFilters(...modelArgs, deptId, acmScope),
                    ]);
                    return {
                        rows: result.rows,
                        pagination: {
                            page,
                            limit,
                            total_count: totalCount,
                            total_pages: Math.ceil(totalCount / limit) || 1,
                        },
                    };
                }

                const result = await model.getAssetsByUserContextWithFilters(
                    ...modelArgs,
                    null,
                    deptId,
                    acmScope,
                );
                return result.rows;
            },
        );

        let responseBody = cachedBody;
        let rows = wantsPagination ? cachedBody.rows : cachedBody;

        // Attach per-asset health score (all tenants; computed for returned rows only)
        try {
            const assetHealthService = require('../services/assetHealthService');
            rows = await assetHealthService.attachHealthScores(rows);
            responseBody = wantsPagination
                ? { ...cachedBody, rows }
                : rows;
        } catch (healthErr) {
            console.warn('[AssetHealth] attach skipped:', healthErr.message);
        }

        logAssetsRetrieved({
            operation: 'getAssetsWithFilters',
            count: rows?.length || 0,
            userId,
            duration: Date.now() - startTime,
            userOrgId,
            userBranchId,
            additionalFilters,
        }).catch(() => {});

        res.status(200).json(responseBody);
    } catch (err) {
        console.error("Error fetching assets with filters:", err);
        
        logAssetRetrievalError({
            operation: 'getAssetsWithFilters',
            error: err,
            userId,
            duration: Date.now() - startTime
        }).catch(() => {});
        
        res.status(500).json({ error: "Failed to fetch assets" });
    }
};

// DELETE /api/assets/:id - Delete single asset
const deleteAsset = async (req, res) => {
  const startTime = Date.now();
  const userId = req.user?.user_id;
  
  try {
    const { asset_id } = req.params;

    // Log API called
    await logApiCall({
      operation: 'Delete Asset',
      method: req.method,
      url: req.originalUrl,
      requestData: { asset_id },
      userId
    });

    // Check if asset exists
    const existingAsset = await model.getAssetById(asset_id);
    if (existingAsset.rows.length === 0) {
      return res.status(404).json({ error: "Asset not found" });
    }

    const assetName = existingAsset.rows[0]?.text;

    // Delete the asset
    const result = await model.deleteAsset(asset_id);
    
    // Log success
    await logAssetDeleted({
      assetId: asset_id,
      assetName,
      userId,
      duration: Date.now() - startTime
    });
    
    res.json({
      message: "Asset deleted successfully",
      deletedAsset: result.rows[0]
    });

    assetsDashboardCache.invalidateOrgApiCache(existingAsset.rows[0]?.org_id || req.user?.org_id).catch(() => {});
  } catch (err) {
    console.error("Error deleting asset:", err);

    // Handle foreign key constraint violations with specific error messages
    if (err.code === '23503') {
      const constraintName = err.constraint;
      const tableName = err.table;
      
      // Map constraint names to user-friendly messages
      const constraintMessages = {
        'tblAssetAssignments': 'This asset is currently assigned to an employee. Please unassign it first.',
        'tblAssetDocs': 'This asset has attached documents. Please delete all documents first.',
        'tblAssetGroup_D': 'This asset is part of an asset group. Please remove it from the group first.',
        'tblAssetMaintSch': 'This asset has maintenance schedules. Please delete all maintenance schedules first.',
        'tblAssetMaintDocs': 'This asset has maintenance documents. Please delete all maintenance documents first.',
        'tblAssetPropValues': 'This asset has property values. Please delete all property values first.',
        'tblAssetScrapDet': 'This asset is in scrap details. Please remove it from scrap details first.',
        'tblAssetDepHist': 'This asset has depreciation history. Please contact administrator.',
        'tblAssetBRDet': 'This asset has breakdown details. Please contact administrator.',
        'tblWFAssetMaintSch_H': 'This asset has workflow maintenance schedules. Please contact administrator.'
      };

      // Get the specific table name from the constraint or error details
      let specificTable = tableName;
      if (!specificTable && constraintName) {
        // Try to extract table name from constraint name
        for (const table of Object.keys(constraintMessages)) {
          if (constraintName.includes(table)) {
            specificTable = table;
            break;
          }
        }
      }

      const errorMessage = constraintMessages[specificTable] || 
        `This asset is referenced by other records in the system. Please remove all references first.`;

      // LOG THE CONSTRAINT VIOLATION BEFORE RETURNING
      await logDatabaseConstraintViolation({
        assetName: req.params.asset_id,
        assetTypeId: null,
        error: err,
        userId,
        duration: Date.now() - startTime
      });

      return res.status(409).json({
        error: "Cannot delete asset",
        message: errorMessage,
        details: {
          assetId: req.params.asset_id,
          constraint: constraintName,
          table: specificTable,
          code: err.code
        },
        suggestion: "Please check the asset's assignments, documents, maintenance schedules, and other related records before attempting to delete."
      });
    }

    // Handle other database errors
    if (err.code === '23502') {
      // LOG BEFORE RETURNING
      await logAssetDeletionError({
        assetId: req.params.asset_id,
        error: err,
        userId,
        duration: Date.now() - startTime
      });
      
      return res.status(400).json({
        error: "Invalid asset data",
        message: "Required fields are missing for asset deletion.",
        code: err.code
      });
    }

    // Log error for other cases
    await logAssetDeletionError({
      assetId: req.params.asset_id,
      error: err,
      userId,
      duration: Date.now() - startTime
    });
    
    // Generic error fallback
    res.status(500).json({ 
      error: "Failed to delete asset",
      message: "An unexpected error occurred while deleting the asset. Please try again.",
      code: err.code || 'UNKNOWN_ERROR'
    });
  }
};

const deleteMultipleAssets = async (req, res) => {
  const startTime = Date.now();
  const userId = req.user?.user_id;
  
  try {
    const { asset_ids } = req.body;

    // Log API called
    await logApiCall({
      operation: 'Delete Multiple Assets',
      method: req.method,
      url: req.originalUrl,
      requestData: { 
        asset_ids,
        count: asset_ids?.length || 0
      },
      userId
    });

    if (!Array.isArray(asset_ids) || asset_ids.length === 0) {
      await logMissingRequiredFields({
        operation: 'deleteMultipleAssets',
        missingFields: ['asset_ids (non-empty array)'],
        userId,
        duration: Date.now() - startTime
      });
      
      return res.status(400).json({ error: "asset_ids must be a non-empty array" });
    }

    // Delete the assets
    const result = await model.deleteMultipleAssets(asset_ids);
    
    // Log success
    await logOperationSuccess({
      operation: 'Delete Multiple Assets',
      requestData: { asset_ids, count: asset_ids.length },
      responseData: { 
        deleted_count: result.rows.length,
        deleted_successfully: true
      },
      duration: Date.now() - startTime,
      userId
    });
    
    res.json({
      message: `${result.rows.length} asset(s) deleted successfully`,
      deletedAssets: result.rows
    });

    // Same as single-delete: bust org API caches so lists/dashboard/reports are not stale for TTL.
    const orgIds = new Set(
      (result.rows || [])
        .map((row) => row?.org_id)
        .filter(Boolean)
        .concat(req.user?.org_id ? [req.user.org_id] : []),
    );
    for (const oid of orgIds) {
      assetsDashboardCache.invalidateOrgApiCache(oid).catch(() => {});
      operationalCache.invalidateOrgCaches(oid).catch(() => {});
      assignmentCache.invalidateOrgCaches(oid).catch(() => {});
    }
  } catch (err) {
    console.error("Error deleting assets:", err);
    
    // Handle foreign key constraint violations with specific error messages
    if (err.code === '23503') {
      const constraintName = err.constraint;
      const tableName = err.table;
      
      // Map constraint names to user-friendly messages
      const constraintMessages = {
        'tblAssetAssignments': 'One or more assets are currently assigned to employees. Please unassign them first.',
        'tblAssetDocs': 'One or more assets have attached documents. Please delete all documents first.',
        'tblAssetGroup_D': 'One or more assets are part of asset groups. Please remove them from groups first.',
        'tblAssetMaintSch': 'One or more assets have maintenance schedules. Please delete all maintenance schedules first.',
        'tblAssetMaintDocs': 'One or more assets have maintenance documents. Please delete all maintenance documents first.',
        'tblAssetPropValues': 'One or more assets have property values. Please delete all property values first.',
        'tblAssetScrapDet': 'One or more assets are in scrap details. Please remove them from scrap details first.',
        'tblAssetDepHist': 'One or more assets have depreciation history. Please contact administrator.',
        'tblAssetBRDet': 'One or more assets have breakdown details. Please contact administrator.',
        'tblWFAssetMaintSch_H': 'One or more assets have workflow maintenance schedules. Please contact administrator.'
      };

      // Get the specific table name from the constraint or error details
      let specificTable = tableName;
      if (!specificTable && constraintName) {
        // Try to extract table name from constraint name
        for (const table of Object.keys(constraintMessages)) {
          if (constraintName.includes(table)) {
            specificTable = table;
            break;
          }
        }
      }

      const errorMessage = constraintMessages[specificTable] || 
        `One or more assets are referenced by other records in the system. Please remove all references first.`;

      // Try to extract specific asset ID from error detail
      const assetIdMatch = err.detail ? err.detail.match(/\((.*?)\)/) : null;
      const specificAssetId = assetIdMatch ? assetIdMatch[1] : null;

      // LOG THE CONSTRAINT VIOLATION BEFORE RETURNING
      await logDatabaseConstraintViolation({
        assetName: req.body.asset_ids?.join(', ') || 'multiple assets',
        assetTypeId: null,
        error: err,
        userId,
        duration: Date.now() - startTime
      });

      return res.status(409).json({
        error: "Cannot delete assets",
        message: errorMessage,
        details: {
          constraint: constraintName,
          table: specificTable,
          code: err.code,
          specificAssetId: specificAssetId
        },
        suggestion: "Please check each asset's assignments, documents, maintenance schedules, and other related records before attempting to delete."
      });
    }

    // Handle other database errors
    if (err.code === '23502') {
      // LOG BEFORE RETURNING
      await logAssetDeletionError({
        assetId: req.body.asset_ids?.join(', ') || 'unknown',
        error: err,
        userId,
        duration: Date.now() - startTime
      });
      
      return res.status(400).json({
        error: "Invalid asset data",
        message: "Required fields are missing for asset deletion.",
        code: err.code
      });
    }

    // Log error for other cases
    await logAssetDeletionError({
      assetId: req.body.asset_ids?.join(', ') || 'unknown',
      error: err,
      userId,
      duration: Date.now() - startTime
    });

    // Generic error fallback
    res.status(500).json({ 
      error: "Failed to delete assets",
      message: "An unexpected error occurred while deleting the assets. Please try again.",
      code: err.code || 'UNKNOWN_ERROR'
    });
  }
};



// GET /api/assets/:id - Get asset by ID
const getAssetById = async (req, res) => {
  const startTime = Date.now();
  const userId = req.user?.user_id;
  
  try {
    const { id } = req.params;
    const { context } = req.query; // DEPTASSIGNMENT or EMPASSIGNMENT
    
    // Determine which logger to use based on context
    const deptAssignmentLogger = context === 'DEPTASSIGNMENT' ? require('../eventLoggers/deptAssignmentEventLogger') : null;
    const empAssignmentLogger = context === 'EMPASSIGNMENT' ? require('../eventLoggers/empAssignmentEventLogger') : null;
    const maintenanceApprovalLogger = context === 'MAINTENANCEAPPROVAL' ? require('../eventLoggers/maintenanceApprovalEventLogger') : null;
    const serialNumberPrintLogger = context === 'SERIALNUMBERPRINT' ? require('../eventLoggers/serialNumberPrintEventLogger') : null;
    
    // Log API called (non-blocking, context-aware)
    if (deptAssignmentLogger) {
      deptAssignmentLogger.logApiCall({
        operation: 'Get Asset Details',
        method: req.method,
        url: req.originalUrl,
        requestData: { asset_id: id },
        userId
      }).catch(err => console.error('Logging error:', err));
    } else if (empAssignmentLogger) {
      empAssignmentLogger.logApiCall({
        operation: 'Get Asset Details',
        method: req.method,
        url: req.originalUrl,
        requestData: { asset_id: id },
        userId
      }).catch(err => console.error('Logging error:', err));
    } else if (maintenanceApprovalLogger) {
      maintenanceApprovalLogger.logApiCall({
        operation: 'Get Asset Details',
        method: req.method,
        url: req.originalUrl,
        requestData: { asset_id: id },
        userId
      }).catch(err => console.error('Logging error:', err));
    } else if (serialNumberPrintLogger) {
      serialNumberPrintLogger.logApiCall({
        operation: 'Get Asset Details',
        method: req.method,
        url: req.originalUrl,
        requestData: { asset_id: id },
        userId
      }).catch(err => console.error('Logging error:', err));
    } else {
      // Default to ASSETS logger (non-blocking)
      logApiCall({
      operation: 'Get Asset By ID',
      method: req.method,
      url: req.originalUrl,
      requestData: { asset_id: id },
      userId
      }).catch(err => console.error('Logging error:', err));
    }
    
    // Use getAssetWithDetails to get complete asset information
    const result = await model.getAssetWithDetails(id);
    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ error: 'Asset not found' });
    }
    
    // Fetch asset properties
    const propertiesResult = await model.getAssetProperties(id);
    const properties = {};
    propertiesResult.rows.forEach(prop => {
      properties[prop.property] = prop.value;
    });
    
    const asset = result.rows[0];
    asset.properties = properties;
    
    // Log success (non-blocking, context-aware)
    if (deptAssignmentLogger) {
      deptAssignmentLogger.logOperationSuccess({
        operation: 'Get Asset Details',
        requestData: { asset_id: id },
        responseData: {
          found: true,
          asset_name: asset.text,
          asset_type_id: asset.asset_type_id,
          current_status: asset.current_status
        },
        duration: Date.now() - startTime,
        userId
      }).catch(err => console.error('Logging error:', err));
    } else if (empAssignmentLogger) {
      empAssignmentLogger.logOperationSuccess({
        operation: 'Get Asset Details',
        requestData: { asset_id: id },
        responseData: {
          found: true,
          asset_name: asset.text,
          asset_type_id: asset.asset_type_id,
          current_status: asset.current_status
        },
        duration: Date.now() - startTime,
        userId
      }).catch(err => console.error('Logging error:', err));
    } else if (maintenanceApprovalLogger) {
      maintenanceApprovalLogger.logOperationSuccess({
        operation: 'Get Asset Details',
        requestData: { asset_id: id },
        responseData: {
          found: true,
          asset_name: asset.text,
          asset_type_id: asset.asset_type_id,
          current_status: asset.current_status
        },
        duration: Date.now() - startTime,
        userId
      }).catch(err => console.error('Logging error:', err));
    } else if (serialNumberPrintLogger) {
      serialNumberPrintLogger.logOperationSuccess({
        operation: 'Get Asset Details',
        requestData: { asset_id: id },
        responseData: {
          found: true,
          asset_name: asset.text,
          asset_type_id: asset.asset_type_id,
          current_status: asset.current_status
        },
        duration: Date.now() - startTime,
        userId
      }).catch(err => console.error('Logging error:', err));
    } else {
      // Default to ASSETS logger (non-blocking)
      logOperationSuccess({
      operation: 'Get Asset By ID',
      requestData: { asset_id: id },
      responseData: {
        found: true,
        asset_name: asset.text,
        asset_type_id: asset.asset_type_id,
        current_status: asset.current_status,
        property_count: Object.keys(properties).length
      },
      duration: Date.now() - startTime,
      userId
      }).catch(err => console.error('Logging error:', err));
    }
    
    res.status(200).json(asset);
  } catch (err) {
    console.error('Error fetching asset by ID:', err);
    
    // Log error
    await logOperationError({
      operation: 'Get Asset By ID',
      requestData: { asset_id: req.params.id },
      error: err,
      duration: Date.now() - startTime,
      userId
    });
    
    res.status(500).json({ error: 'Failed to fetch asset by ID' });
  }
};

// POST /api/assets/add   (WEB CONTROLLER) - Create new asset (new function)
const createAsset = async (req, res) => {
    try {
        console.log("Received asset data:", req.body);
        console.log("User info:", req.user);
        
        const {
            asset_type_id,
            asset_id,
            text,
            serial_number,
            description,
            branch_id,
            purchase_vendor_id,
            service_vendor_id,
            prod_serv_id, // Accept prod_serv_id from frontend
            maintsch_id,
            purchased_cost,
            purchased_on,
            purchased_by,
            expiry_date,
            current_status = "Active",
            warranty_period,
            parent_asset_id,
            group_id,
            org_id,
            // Depreciation fields
            salvage_value,
            useful_life_years,
            current_book_value,
            accumulated_depreciation,
            last_depreciation_calc_date,
            depreciation_start_date,
            // Additional fields
            cost_center, // maps to cost_center_code
            location,
            insurance_policy_number, // maps to insurance_policy_no
            insurer,
            insured_value,
            insurance_start_date,
            insurance_end_date,
            comprehensive_insurance
        } = req.body;

        if (!req.user || !req.user.user_id) {
            return res.status(401).json({ error: "User not authenticated or user_id missing" });
        }

        const created_by = req.user.user_id;

        // Active ACM context is the source of truth for org/branch (ignore user-table home IDs)
        const { getEffectiveListContext } = require('../utils/acmAccess');
        const acmCtx = getEffectiveListContext(req);
        const finalOrgId = acmCtx.orgId || org_id;
        const preferredBranchId = branch_id || acmCtx.branchId || null;

        if (!text || !finalOrgId) {
            return res.status(400).json({ error: "text, and org_id are required fields" });
        }

        const isRealEstateOrg = [req.user?.tenant_org_id, req.user?.org_id, finalOrgId]
            .some((id) => String(id || "").trim().toUpperCase() === "ORG007");

        if (isRealEstateOrg && !String(description || "").trim()) {
            return res.status(400).json({ error: "Asset name is required" });
        }

        // 1 cent = 435.6 sq ft. Stored land area is always square feet.
        const CENT_TO_SQFT = 435.6;
        let landAreaSqft = null;
        if (isRealEstateOrg && String(req.body.land_measurement ?? "").trim()) {
            const measurementText = String(req.body.land_measurement).trim();
            const unit = String(req.body.land_measurement_unit || "sqft").trim().toLowerCase();
            if (!/^\d+(\.\d+)?$/.test(measurementText) || (unit !== "sqft" && unit !== "cent")) {
                return res.status(400).json({ error: "Enter a valid land measurement" });
            }
            const amount = Number(measurementText);
            if (!Number.isFinite(amount) || amount <= 0) {
                return res.status(400).json({ error: "Enter a valid land measurement" });
            }
            const sqft = unit === "cent" ? amount * CENT_TO_SQFT : amount;
            landAreaSqft = Math.round(sqft * 100) / 100;
        }

        let taxDueDate = null;
        if (isRealEstateOrg && String(req.body.tax_due_date ?? "").trim()) {
            const dueText = String(req.body.tax_due_date).trim().slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dueText) || Number.isNaN(new Date(`${dueText}T00:00:00`).getTime())) {
                return res.status(400).json({ error: "Enter a valid tax due date" });
            }
            taxDueDate = dueText;
        }

        // purchase_vendor_id is NOT NULL in tblAssets, except the real-estate org
        // where purchase, vendor, accounting, and insurance are not collected.
        if (!purchase_vendor_id && !isRealEstateOrg) {
            return res.status(400).json({
                error: "Purchase vendor is required"
            });
        }

        // Enforce service vendor when asset type maintenance is vendor-managed.
        if (asset_type_id && !isRealEstateOrg) {
            const vendorMaintained = await model.isAssetTypeVendorMaintained(asset_type_id, finalOrgId);
            if (vendorMaintained && !service_vendor_id) {
                return res.status(400).json({
                    error: "Service vendor is required for vendor-maintained asset types"
                });
            }
        }

        if (purchase_vendor_id) {
            const vendorExists = await model.checkVendorExists(purchase_vendor_id);
            if (vendorExists.rows.length === 0) {
                console.warn("Invalid purchase_vendor_id:", purchase_vendor_id);
                return res.status(400).json({ error: `Vendor with ID '${purchase_vendor_id}' does not exist` });
            }
        }
        
        if (service_vendor_id) {
            const vendorExists = await model.checkVendorExists(service_vendor_id);
            if (vendorExists.rows.length === 0) {
                console.warn("Invalid service_vendor_id:", service_vendor_id);
                return res.status(400).json({ error: `Vendor with ID '${service_vendor_id}' does not exist` });
            }
        }

        // Check and create vendor product service record if prod_serv_id exists
        if (prod_serv_id && purchase_vendor_id) {
            console.log('🔍 Checking vendor product service for prod_serv_id:', prod_serv_id, 'vendor_id:', purchase_vendor_id);
            
            // Use tenant database from request context (set by middleware)
            const dbPool = req.db || require("../config/db");
            // Check if the combination already exists in tblVendorProdService
            const existingVendorProdService = await dbPool.query(
                `SELECT ven_prod_serv_id FROM "tblVendorProdService" 
                 WHERE prod_serv_id = $1 AND vendor_id = $2 AND org_id = $3`,
                [prod_serv_id, purchase_vendor_id, finalOrgId]
            );
            
            if (existingVendorProdService.rows.length === 0) {
                console.log('📝 Creating new vendor product service record...');
                
                const ven_prod_serv_id = await generateCustomId('vendor_prod_serv', 3);
                
                // Insert new vendor product service record
                await dbPool.query(
                    `INSERT INTO "tblVendorProdService" (ven_prod_serv_id, prod_serv_id, vendor_id, org_id)
                     VALUES ($1, $2, $3, $4)`,
                    [ven_prod_serv_id, prod_serv_id, purchase_vendor_id, finalOrgId]
                );
                
                console.log('✅ Created vendor product service record:', ven_prod_serv_id);
            } else {
                console.log('✅ Vendor product service record already exists:', existingVendorProdService.rows[0].ven_prod_serv_id);
            }
        }

        // Generate or validate asset_id
        let finalAssetId = asset_id;
        if (!asset_id) {
            // Asset ID will be generated inside the transaction in the model
            finalAssetId = ''; // Empty string to trigger generation in model
        } else {
            const existingAssetId = await model.checkAssetIdExists(asset_id);
            if (existingAssetId.rows.length > 0) {
                return res.status(409).json({ error: "Asset with this asset_id already exists" });
            }
        }
        
        // Check if an asset with the same serial number already exists
        if (serial_number) {
            const existingSerial = await model.getAssetsBySerialNumber(serial_number);
            if (existingSerial.rows.length > 0) {
                return res.status(409).json({ error: "Asset with this serial number already exists" });
            }
        }

        const conflictingAssetName = await checkDuplicateAssetDescription(
            description,
            finalOrgId
        );
        if (conflictingAssetName) {
            return respondDuplicateAssetName(res, conflictingAssetName);
        }

        const trimmedDescription = String(description || "").trim();
        const resolvedBranchId = await resolveAssetBranchId(preferredBranchId, {
            ...req.user,
            org_id: finalOrgId,
            branch_id: acmCtx.branchId || req.user.branch_id,
        }, req.db);
        
        // Get asset type's depreciation method to calculate correct rate
        let calculatedDepreciationRate = 0;
        let depreciationType = 'SL'; // Default to Straight Line
        
        if (asset_type_id) {
            try {
                // Use tenant database from request context (set by middleware)
                const dbPool = req.db || require("../config/db");
                const assetTypeQuery = `
                    SELECT depreciation_type 
                    FROM "tblAssetTypes" 
                    WHERE asset_type_id = $1
                `;
                const assetTypeResult = await dbPool.query(assetTypeQuery, [asset_type_id]);
                
                if (assetTypeResult.rows.length > 0) {
                    depreciationType = assetTypeResult.rows[0].depreciation_type || 'SL';
                }
                
                console.log('🔍 Asset Type Depreciation Method:', depreciationType);
            } catch (error) {
                console.warn('⚠️ Failed to fetch asset type depreciation method, defaulting to SL:', error.message);
                depreciationType = 'SL';
            }
        }
        
        // Calculate depreciation rate based on the asset type's method
       // Calculate depreciation rate based on the asset type's method
if (useful_life_years && useful_life_years > 0) {
    const cost = parseFloat(purchased_cost) || 0;
    const salvage = parseFloat(salvage_value) || 0;

    if (depreciationType === 'SL') {
        // Straight Line: 100% / useful life years
        calculatedDepreciationRate = (1 / useful_life_years) * 100;

    } else if (depreciationType === 'RB') {
        // Reducing Balance: precise formula to hit salvage value exactly
        if (cost > 0 && salvage >= 0 && salvage < cost) {
            const rate = 1 - Math.pow(salvage / cost, 1 / useful_life_years);
            calculatedDepreciationRate = rate * 100;
        } else {
            calculatedDepreciationRate = 0;
        }

    } else if (depreciationType === 'DD') {
        // Double Declining, adjusted to ensure final year ends at salvage value
        if (cost > 0 && salvage >= 0 && salvage < cost) {
            let rate = (2 / useful_life_years);
            // If standard DDB would go below salvage too early, adjust to RB formula
            const rbRate = 1 - Math.pow(salvage / cost, 1 / useful_life_years);
            if (rbRate < rate) {
                rate = rbRate; // ensures salvage value is respected
            }
            calculatedDepreciationRate = rate * 100;
        } else {
            calculatedDepreciationRate = (2 / useful_life_years) * 100;
        }

    } else {
        calculatedDepreciationRate = 0; // No Depreciation (ND)
    }
}

        
        console.log('🔢 Depreciation Calculation:');
        console.log('  Asset Type ID:', asset_type_id);
        console.log('  Depreciation Method:', depreciationType);
        console.log('  Useful Life Years:', useful_life_years);
        console.log('  Calculated Depreciation Rate:', calculatedDepreciationRate);
        console.log('  Branch ID from request:', preferredBranchId);
        console.log('  Resolved Branch ID:', resolvedBranchId);
        console.log('  ACM Org ID:', finalOrgId);
        
        // Prepare asset data (now includes prod_serv_id and depreciation fields)
        const assetData = {
            asset_type_id,
            asset_id: finalAssetId,
            text,
            serial_number,
            description: trimmedDescription || null,
            branch_id: resolvedBranchId,
            purchase_vendor_id: purchase_vendor_id || null,
            service_vendor_id: service_vendor_id || null,
            prod_serv_id: prod_serv_id || null, // Use value from frontend
            maintsch_id: maintsch_id || null,
            purchased_cost,
            purchased_on,
            purchased_by: purchased_by || null,
            expiry_date: expiry_date || null,
            current_status,
            warranty_period,
            parent_asset_id,
            group_id,
            org_id: finalOrgId,
            created_by,
            // Depreciation fields
            salvage_value: parseFloat(salvage_value) || 0,
            useful_life_years: parseInt(useful_life_years) || 5,
            depreciation_rate: calculatedDepreciationRate,
            current_book_value: parseFloat(current_book_value) || parseFloat(purchased_cost) || 0,
            accumulated_depreciation: parseFloat(accumulated_depreciation) || 0,
            last_depreciation_calc_date: last_depreciation_calc_date || null,
            depreciation_start_date: depreciation_start_date || purchased_on,
            // Additional fields mapping to DB
            cost_center_code: cost_center || null,
            location: location || null,
            insurance_policy_no: insurance_policy_number || null,
            insurer: insurer || null,
            insured_value: insured_value ? parseFloat(insured_value) : null,
            insurance_start_date: insurance_start_date || null,
            insurance_end_date: insurance_end_date || null,
            comprehensive_insurance: comprehensive_insurance || null
        };

        // Use tenant database from request context (set by middleware)
        const dbPool = req.db || require("../config/db");
        // Start a transaction to ensure atomicity
        const client = await dbPool.connect();
        
        try {
            await client.query('BEGIN');
            
            // Insert asset using the new createAsset function
            const result = await model.createAsset(assetData);
            const { asset_id: insertedAssetId } = result.rows[0];

            // No need to increment sequence since we're now using the actual serial numbers
            console.log(`✅ Asset created successfully with serial number: ${serial_number}`);

            // Insert properties if any
            if (req.body.properties && Object.keys(req.body.properties).length > 0) {
                console.log('Saving property values:', req.body.properties);
                for (const [propId, value] of Object.entries(req.body.properties)) {
                    if (value) {
                        await model.insertAssetPropValue({
                            asset_id: insertedAssetId,
                            org_id: finalOrgId,
                            asset_type_prop_id: propId,
                            value
                        });
                    }
                }
            }

            if (landAreaSqft != null) {
                await model.setLandAreaSqft(insertedAssetId, landAreaSqft);
            }

            if (taxDueDate) {
                await model.setTaxDueDate(insertedAssetId, taxDueDate);
            }

            // When ACM context is department-scoped, map the new asset to that dept
            // so it appears in Assets lists filtered by department assignment.
            const acmDeptId = acmCtx.deptId || null;
            if (acmDeptId) {
                const asset_assign_id = `AA${Date.now()}`;
                await client.query(
                    `INSERT INTO "tblAssetAssignments" (
                        asset_assign_id, dept_id, asset_id, org_id, employee_int_id,
                        action, action_on, action_by, latest_assignment_flag
                     ) VALUES ($1, $2, $3, $4, NULL, 'A', CURRENT_TIMESTAMP, $5, true)`,
                    [asset_assign_id, acmDeptId, insertedAssetId, finalOrgId, created_by]
                );
                console.log(
                    `✅ Auto-assigned asset ${insertedAssetId} to ACM dept ${acmDeptId} (${asset_assign_id})`
                );
            }

            await client.query('COMMIT');

            try {
              await maybeCreateWarrantyAlertForAsset({
                assetId: insertedAssetId,
                orgId: finalOrgId || req.user?.org_id,
                warrantyPeriod: warranty_period,
              });
            } catch (warrantyCreateErr) {
              console.error(
                "Failed to create warranty notification on createAsset:",
                warrantyCreateErr.message
              );
            }
            
            res.status(201).json({
                message: "Asset added successfully",
                asset: result.rows[0]
            });

            assetsDashboardCache.invalidateOrgApiCache(finalOrgId || req.user?.org_id).catch(() => {});
            try {
                const assignmentCache = require('../utils/assignmentCache');
                assignmentCache.invalidateOrgCaches(finalOrgId || req.user?.org_id).catch(() => {});
            } catch (_) { /* optional */ }
            
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }

    } catch (err) {
        console.error("Error adding asset:", err);
        if (err?.code === '23502' && err?.column === 'purchase_vendor_id') {
            return res.status(400).json({
                error: "Purchase vendor is required"
            });
        }
        res.status(500).json({
            error: "Internal server error",
            message: err.message,
            details: process.env.NODE_ENV === 'development' ? err.stack : undefined
        });
    }
};

// GET /api/assets/expiring-30-days-by-type - Get assets expiring within 30 days grouped by asset type
const getAssetsExpiringWithin30DaysByType = async (req, res) => {
    const startTime = Date.now();
    const userId = req.user?.user_id;
    const { context } = req.query; // SCRAPASSETS or ASSETS
    
    try {
        const { getEffectiveListContext } = require('../utils/acmAccess');
        const { orgId: userOrgId, branchId: userBranchId, hasSuperAccess } = getEffectiveListContext(req);

        if (!userOrgId) {
            return res.status(400).json({ error: "User organization not found" });
        }

        const result = await model.getAssetsExpiringWithin30DaysByType(userOrgId, userBranchId, hasSuperAccess);
        
        // Calculate total count
        const totalCount = result.rows.reduce((sum, type) => sum + parseInt(type.asset_count), 0);
        
        res.status(200).json({
            message: `Found ${totalCount} assets expiring within 30 days across ${result.rows.length} asset types`,
            days: 30,
            total_count: totalCount,
            asset_types_count: result.rows.length,
            asset_types: result.rows
        });
    } catch (err) {
        console.error("Error fetching assets expiring within 30 days by type:", err);
        res.status(500).json({ error: "Failed to fetch assets expiring within 30 days by type" });
    }
};

// WEB CONTROLLER
const getPotentialParentAssets = async (req, res) => {
  const { asset_type_id } = req.params;
  try {
    const assets = await model.getPotentialParentAssets(asset_type_id);
    res.json(assets.rows);
  } catch (err) {
    console.error("Error fetching potential parent assets:", err);
    res.status(500).json({ error: "Failed to fetch potential parent assets" });
  }
};

// GET /api/assets/count - Get total count of assets
const getAssetsCount = async (req, res) => {
  const startTime = Date.now();
  const userId = req.user?.user_id;
  
  try {
    const { getEffectiveListContext } = require('../utils/acmAccess');
    const {
      orgId: userOrgId,
      branchId: userBranchId,
      hasSuperAccess,
      deptId,
      branchIds,
      deptIds,
    } = getEffectiveListContext(req);

    // Get count with ACM / user context filtering
    const count = await model.getAssetsCount(userOrgId, userBranchId, hasSuperAccess, deptId, {
      branchIds,
      deptIds,
    });
    
    res.json({
      success: true,
      count: count,
      message: "Total assets count retrieved successfully",
      userContext: {
        orgId: userOrgId,
        branchId: userBranchId
      }
    });
  } catch (err) {
    console.error("Error fetching assets count:", err);
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch assets count",
      message: err.message 
    });
  }
};

// GET /api/assets/assigned - Get count of assigned assets
const getAssignedAssetsCount = async (req, res) => {
  try {
    const { getEffectiveListContext } = require('../utils/acmAccess');
    const { orgId: userOrgId, branchId: userBranchId, hasSuperAccess } = getEffectiveListContext(req);
    
    // Debug: Check total assignments with different conditions
    const debugQuery = `
      SELECT 
        COUNT(DISTINCT CASE WHEN aa.action = 'A' AND aa.latest_assignment_flag = true THEN a.asset_id END) as assigned_with_flag,
        COUNT(DISTINCT CASE WHEN aa.action = 'A' THEN a.asset_id END) as assigned_all,
        COUNT(DISTINCT a.asset_id) as total_assets_with_assignments,
        COUNT(*) as total_assignment_records
      FROM "tblAssets" a
      INNER JOIN "tblAssetAssignments" aa ON a.asset_id = aa.asset_id
      WHERE a.org_id = $1
      ${!hasSuperAccess && userBranchId ? 'AND a.branch_id = $2' : ''}
    `;
    const debugParams = (!hasSuperAccess && userBranchId) ? [userOrgId, userBranchId] : [userOrgId];
    
    // Use tenant database from request context (set by middleware)
    const dbPool = req.db || require("../config/db");
    const debugResult = await dbPool.query(debugQuery, debugParams);
    console.log('🔍 [Assigned Assets Debug]', {
      userOrgId,
      userBranchId,
      hasSuperAccess,
      debugCounts: debugResult.rows[0]
    });

    let query = `
      SELECT COUNT(DISTINCT a.asset_id) as count
      FROM "tblAssets" a
      INNER JOIN "tblAssetAssignments" aa ON a.asset_id = aa.asset_id
      WHERE aa.action = 'A' 
      AND aa.latest_assignment_flag = true
      AND a.org_id = $1
    `;
    const params = [userOrgId];

    // Apply branch filter only if user doesn't have super access
    if (!hasSuperAccess && userBranchId) {
      query += ` AND a.branch_id = $2`;
      params.push(userBranchId);
    }

    const result = await dbPool.query(query, params);
    const count = parseInt(result.rows[0].count) || 0;

    res.json({
      success: true,
      count: count,
      message: "Assigned assets count retrieved successfully",
      debug: process.env.NODE_ENV === 'development' ? {
        userOrgId,
        userBranchId,
        debugCounts: debugResult.rows[0]
      } : undefined
    });
  } catch (err) {
    console.error("Error fetching assigned assets count:", err);
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch assigned assets count",
      message: err.message 
    });
  }
};

// GET /api/assets/under-maintenance - Get count of assets under maintenance
const getUnderMaintenanceAssetsCount = async (req, res) => {
  try {
    const { getEffectiveListContext } = require('../utils/acmAccess');
    const { orgId: userOrgId, branchId: userBranchId, hasSuperAccess } = getEffectiveListContext(req);
    
    // Debug: Check different ways assets can be under maintenance
    const debugQuery = `
      SELECT 
        COUNT(DISTINCT CASE WHEN a.current_status = 'Under Maintenance' THEN a.asset_id END) as status_under_maintenance,
        COUNT(DISTINCT CASE WHEN ams.status = 'IN' THEN a.asset_id END) as has_active_maintenance_schedule,
        COUNT(DISTINCT CASE WHEN wfh.status IN ('IN', 'IP') THEN a.asset_id END) as has_active_workflow_maintenance,
        COUNT(DISTINCT CASE WHEN (ams.status = 'IN' OR wfh.status IN ('IN', 'IP') OR a.current_status = 'Under Maintenance') THEN a.asset_id END) as total_under_maintenance,
        COUNT(DISTINCT a.asset_id) as total_assets
      FROM "tblAssets" a
      LEFT JOIN "tblAssetMaintSch" ams ON a.asset_id = ams.asset_id AND ams.status = 'IN' AND ams.org_id = $1
      LEFT JOIN "tblWFAssetMaintSch_H" wfh ON a.asset_id = wfh.asset_id AND wfh.status IN ('IN', 'IP') AND wfh.org_id = $1
      WHERE a.org_id = $1
      ${!hasSuperAccess && userBranchId ? 'AND a.branch_id = $2' : ''}
    `;
    const debugParams = (!hasSuperAccess && userBranchId) ? [userOrgId, userBranchId] : [userOrgId];
    
    // Use tenant database from request context (set by middleware)
    const dbPool = req.db || require("../config/db");
    const debugResult = await dbPool.query(debugQuery, debugParams);
    console.log('🔍 [Under Maintenance Assets Debug]', {
      userOrgId,
      userBranchId,
      hasSuperAccess,
      debugCounts: debugResult.rows[0]
    });

    // Count assets that have active maintenance schedules (status = 'IN' in tblAssetMaintSch)
    // OR active workflow maintenance (status IN ('IN', 'IP') in tblWFAssetMaintSch_H)
    // OR current_status = 'Under Maintenance' (for backward compatibility)
    let query = `
      SELECT COUNT(DISTINCT a.asset_id) as count
      FROM "tblAssets" a
      LEFT JOIN "tblAssetMaintSch" ams ON a.asset_id = ams.asset_id 
        AND ams.status = 'IN' 
        AND ams.org_id = $1
      LEFT JOIN "tblWFAssetMaintSch_H" wfh ON a.asset_id = wfh.asset_id 
        AND wfh.status IN ('IN', 'IP') 
        AND wfh.org_id = $1
      WHERE a.org_id = $1
        AND (ams.asset_id IS NOT NULL 
             OR wfh.asset_id IS NOT NULL 
             OR a.current_status = 'Under Maintenance')
    `;
    const params = [userOrgId];

    // Apply branch filter only if user doesn't have super access
    if (!hasSuperAccess && userBranchId) {
      query += ` AND a.branch_id = $2`;
      params.push(userBranchId);
    }

    const result = await dbPool.query(query, params);
    const count = parseInt(result.rows[0].count) || 0;

    res.json({
      success: true,
      count: count,
      message: "Under maintenance assets count retrieved successfully",
      debug: process.env.NODE_ENV === 'development' ? {
        userOrgId,
        userBranchId,
        debugCounts: debugResult.rows[0]
      } : undefined
    });
  } catch (err) {
    console.error("Error fetching under maintenance assets count:", err);
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch under maintenance assets count",
      message: err.message 
    });
  }
};

// GET /api/assets/dashboard-summary - Get comprehensive dashboard summary with overlaps
const getDashboardSummary = async (req, res) => {
  try {
    const { getEffectiveListContext, buildAssetListScopeSql } = require('../utils/acmAccess');
    const acmCtx = getEffectiveListContext(req);
    const { orgId: userOrgId, branchId: userBranchId } = acmCtx;

    const cacheKey = assetsDashboardCache.scopeKey(req, 'dashboard', 'summary');
    const { data: payload } = await assetsDashboardCache.getOrSet(
      cacheKey,
      assetsDashboardCache.getDashboardTtlMs(),
      async () => {
        const scope = buildAssetListScopeSql(acmCtx, { startIndex: 2 });
        const summaryQuery = `
      WITH asset_status AS (
        SELECT DISTINCT a.asset_id,
          CASE WHEN aa.asset_id IS NOT NULL AND aa.action = 'A' AND aa.latest_assignment_flag = true 
               THEN 1 ELSE 0 END as is_assigned,
          CASE WHEN (ams.asset_id IS NOT NULL 
                    OR wfh.asset_id IS NOT NULL 
                    OR a.current_status = 'Under Maintenance')
               THEN 1 ELSE 0 END as is_under_maintenance,
          CASE WHEN (a.current_status = 'Decommissioned' 
                    OR a.current_status = 'SCRAPPED' 
                    OR asd.asd_id IS NOT NULL)
               THEN 1 ELSE 0 END as is_decommissioned
        FROM "tblAssets" a
        LEFT JOIN "tblAssetAssignments" aa ON a.asset_id = aa.asset_id 
          AND aa.action = 'A' 
          AND aa.latest_assignment_flag = true
        LEFT JOIN "tblAssetMaintSch" ams ON a.asset_id = ams.asset_id 
          AND ams.status = 'IN' 
          AND ams.org_id = $1
        LEFT JOIN "tblWFAssetMaintSch_H" wfh ON a.asset_id = wfh.asset_id 
          AND wfh.status IN ('IN', 'IP') 
          AND wfh.org_id = $1
        LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
        WHERE a.org_id = $1
          ${scope.sql}
      )
      SELECT 
        COUNT(*) as total_assets,
        SUM(is_assigned) as assigned_count,
        SUM(is_under_maintenance) as under_maintenance_count,
        SUM(is_decommissioned) as decommissioned_count,
        SUM(CASE WHEN is_assigned = 1 AND is_under_maintenance = 1 THEN 1 ELSE 0 END) as assigned_and_maintenance,
        SUM(CASE WHEN is_assigned = 1 AND is_decommissioned = 1 THEN 1 ELSE 0 END) as assigned_and_decommissioned,
        SUM(CASE WHEN is_under_maintenance = 1 AND is_decommissioned = 1 THEN 1 ELSE 0 END) as maintenance_and_decommissioned,
        SUM(CASE WHEN is_assigned = 1 AND is_under_maintenance = 1 AND is_decommissioned = 1 THEN 1 ELSE 0 END) as all_three,
        SUM(CASE WHEN is_assigned = 0 AND is_under_maintenance = 0 AND is_decommissioned = 0 THEN 1 ELSE 0 END) as none
      FROM asset_status
    `;
        const params = [userOrgId, ...scope.params];
        const dbPool = req.db || require("../config/db");
        const result = await dbPool.query(summaryQuery, params);
        const summary = result.rows[0];

        return {
          success: true,
          summary: {
            total_assets: parseInt(summary.total_assets) || 0,
            assigned: parseInt(summary.assigned_count) || 0,
            under_maintenance: parseInt(summary.under_maintenance_count) || 0,
            decommissioned: parseInt(summary.decommissioned_count) || 0,
            overlaps: {
              assigned_and_maintenance: parseInt(summary.assigned_and_maintenance) || 0,
              assigned_and_decommissioned: parseInt(summary.assigned_and_decommissioned) || 0,
              maintenance_and_decommissioned: parseInt(summary.maintenance_and_decommissioned) || 0,
              all_three: parseInt(summary.all_three) || 0
            },
            none: parseInt(summary.none) || 0
          },
          message: "Dashboard summary retrieved successfully",
          userContext: {
            orgId: userOrgId,
            branchId: userBranchId
          }
        };
      },
    );

    res.json(payload);
  } catch (err) {
    console.error("Error fetching dashboard summary:", err);
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch dashboard summary",
      message: err.message 
    });
  }
};

// GET /api/assets/decommissioned - Get count of decommissioned assets
const getDecommissionedAssetsCount = async (req, res) => {
  try {
    const { getEffectiveListContext } = require('../utils/acmAccess');
    const { orgId: userOrgId, branchId: userBranchId, hasSuperAccess } = getEffectiveListContext(req);
    
    // Debug: Check breakdown of decommissioned/scrapped assets
    const debugQuery = `
      SELECT 
        COUNT(DISTINCT CASE WHEN a.current_status = 'Decommissioned' THEN a.asset_id END) as decommissioned_status,
        COUNT(DISTINCT CASE WHEN a.current_status = 'SCRAPPED' THEN a.asset_id END) as scrapped_status,
        COUNT(DISTINCT CASE WHEN asd.asd_id IS NOT NULL THEN a.asset_id END) as has_scrap_record,
        COUNT(DISTINCT CASE WHEN a.current_status = 'Decommissioned' OR a.current_status = 'SCRAPPED' OR asd.asd_id IS NOT NULL THEN a.asset_id END) as total_decommissioned,
        COUNT(DISTINCT a.asset_id) as total_assets
      FROM "tblAssets" a
      LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
      WHERE a.org_id = $1
      ${!hasSuperAccess && userBranchId ? 'AND a.branch_id = $2' : ''}
    `;
    const debugParams = (!hasSuperAccess && userBranchId) ? [userOrgId, userBranchId] : [userOrgId];
    
    // Use tenant database from request context (set by middleware)
    const dbPool = req.db || require("../config/db");
    const debugResult = await dbPool.query(debugQuery, debugParams);
    console.log('🔍 [Decommissioned Assets Debug]', {
      userOrgId,
      userBranchId,
      hasSuperAccess,
      debugCounts: debugResult.rows[0]
    });

    let query = `
      SELECT COUNT(DISTINCT a.asset_id) as count
      FROM "tblAssets" a
      LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
      WHERE (a.current_status = 'Decommissioned' OR a.current_status = 'SCRAPPED' OR asd.asd_id IS NOT NULL)
      AND a.org_id = $1
    `;
    const params = [userOrgId];

    // Apply branch filter only if user doesn't have super access
    if (!hasSuperAccess && userBranchId) {
      query += ` AND a.branch_id = $2`;
      params.push(userBranchId);
    }

    const result = await dbPool.query(query, params);
    const count = parseInt(result.rows[0].count) || 0;

    res.json({
      success: true,
      count: count,
      message: "Decommissioned assets count retrieved successfully",
      debug: process.env.NODE_ENV === 'development' ? {
        userOrgId,
        userBranchId,
        debugCounts: debugResult.rows[0]
      } : undefined
    });
  } catch (err) {
    console.error("Error fetching decommissioned assets count:", err);
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch decommissioned assets count",
      message: err.message 
    });
  }
};

// GET /api/assets/department-distribution - Get department-wise asset distribution
const getDepartmentWiseAssetDistribution = async (req, res) => {
  try {
    const dbPool = req.db || require("../config/db");
    const { getEffectiveListContext } = require('../utils/acmAccess');
    const acmCtx = getEffectiveListContext(req);
    const {
      orgId: userOrgId,
      branchId: userBranchId,
      hasSuperAccess,
      deptId,
      branchIds,
      deptIds,
    } = acmCtx;
    const effectiveBranchIds = (branchIds?.length ? branchIds : (userBranchId ? [userBranchId] : []))
      .map(String);
    const effectiveDeptIds = (deptIds?.length ? deptIds : (deptId ? [deptId] : []))
      .map(String);

    const cacheKey = assetsDashboardCache.scopeKey(req, 'dashboard', 'dept-dist');
    const { data: payload } = await assetsDashboardCache.getOrSet(
      cacheKey,
      assetsDashboardCache.getDashboardTtlMs(),
      async () => {
        const params = [userOrgId];
        let paramIndex = 2;

        let query = `
      SELECT 
        COALESCE(d.text, 'Unknown') as department_name,
        COUNT(DISTINCT CASE WHEN a.asset_id IS NOT NULL THEN a.asset_id END) as asset_count
      FROM "tblDepartments" d
      LEFT JOIN "tblAssetAssignments" aa ON d.dept_id = aa.dept_id
        AND aa.action = 'A' 
        AND aa.latest_assignment_flag = true
      LEFT JOIN "tblAssets" a ON aa.asset_id = a.asset_id
        AND a.org_id = $1
    `;

        if (!hasSuperAccess && effectiveBranchIds.length === 1) {
          params.push(effectiveBranchIds[0]);
          query += ` AND a.branch_id = $${paramIndex}`;
          paramIndex++;
        } else if (!hasSuperAccess && effectiveBranchIds.length > 1) {
          params.push(effectiveBranchIds);
          query += ` AND a.branch_id = ANY($${paramIndex}::text[])`;
          paramIndex++;
        } else if (!hasSuperAccess && Array.isArray(branchIds)) {
          query += ' AND 1=0';
        }

        query += `
      WHERE d.org_id = $1
        AND d.int_status = 1
    `;

        if (effectiveDeptIds.length === 1) {
          params.push(effectiveDeptIds[0]);
          query += ` AND d.dept_id = $${paramIndex}`;
          paramIndex++;
        } else if (effectiveDeptIds.length > 1) {
          params.push(effectiveDeptIds);
          query += ` AND d.dept_id = ANY($${paramIndex}::text[])`;
          paramIndex++;
        }

        if (!hasSuperAccess && effectiveBranchIds.length === 1) {
          query += ` AND EXISTS (
            SELECT 1 FROM "tblBR_DEPT" bd
            WHERE bd.dept_id = d.dept_id AND bd.branch_id = $2 AND bd.int_status = 1
          )`;
        } else if (!hasSuperAccess && effectiveBranchIds.length > 1) {
          query += ` AND EXISTS (
            SELECT 1 FROM "tblBR_DEPT" bd
            WHERE bd.dept_id = d.dept_id AND bd.branch_id = ANY($2::text[]) AND bd.int_status = 1
          )`;
        }

        query += `
      GROUP BY d.text
      ORDER BY asset_count DESC, d.text ASC
    `;

        let unassignedQuery = `
      SELECT COUNT(DISTINCT a.asset_id) as unassigned_count
      FROM "tblAssets" a
      LEFT JOIN "tblAssetAssignments" aa ON a.asset_id = aa.asset_id 
        AND aa.action = 'A' 
        AND aa.latest_assignment_flag = true
      WHERE a.org_id = $1
        AND (aa.asset_id IS NULL OR aa.dept_id IS NULL)
    `;

        const unassignedParams = [userOrgId];
        // Dept-scoped ACM users should not see org-wide unassigned assets
        let unassignedCount = 0;
        if (!effectiveDeptIds.length) {
          if (!hasSuperAccess && effectiveBranchIds.length === 1) {
            unassignedQuery += ` AND a.branch_id = $2`;
            unassignedParams.push(effectiveBranchIds[0]);
          } else if (!hasSuperAccess && effectiveBranchIds.length > 1) {
            unassignedQuery += ` AND a.branch_id = ANY($2::text[])`;
            unassignedParams.push(effectiveBranchIds);
          }
          const unassignedResult = await dbPool.query(unassignedQuery, unassignedParams);
          unassignedCount = parseInt(unassignedResult.rows[0]?.unassigned_count || 0);
        }

        const result = await dbPool.query(query, params);

        const departments = result.rows.map(row => ({
          name: row.department_name,
          value: parseInt(row.asset_count) || 0
        }));

        if (unassignedCount > 0) {
          departments.push({
            name: 'Unassigned',
            value: unassignedCount
          });
        }

        return {
          success: true,
          data: departments,
          message: "Department-wise asset distribution retrieved successfully",
          userContext: {
            orgId: userOrgId,
            branchId: userBranchId
          }
        };
      },
    );

    res.json(payload);
  } catch (err) {
    console.error("Error fetching department-wise asset distribution:", err);
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch department-wise asset distribution",
      message: err.message 
    });
  }
};

// GET /api/assets/top-5-asset-types - Get top 5 asset types by count
const getTop5AssetTypes = async (req, res) => {
  try {
    const dbPool = req.db || require("../config/db");
    const { getEffectiveListContext, buildAssetListScopeSql } = require('../utils/acmAccess');
    const acmCtx = getEffectiveListContext(req);
    const { orgId: userOrgId, branchId: userBranchId } = acmCtx;

    const cacheKey = assetsDashboardCache.scopeKey(req, 'dashboard', 'top5');
    const { data: payload } = await assetsDashboardCache.getOrSet(
      cacheKey,
      assetsDashboardCache.getDashboardTtlMs(),
      async () => {
        const scope = buildAssetListScopeSql(acmCtx, { startIndex: 2 });

        const query = `
      SELECT 
        at.asset_type_id,
        at.text as asset_type_name,
        COUNT(DISTINCT a.asset_id) as asset_count
      FROM "tblAssetTypes" at
      LEFT JOIN "tblAssets" a ON at.asset_type_id = a.asset_type_id
        AND a.org_id = $1
        ${scope.sql}
      WHERE at.org_id = $1
        AND at.int_status = 1
      GROUP BY at.asset_type_id, at.text
      ORDER BY asset_count DESC, at.text ASC
      LIMIT 5
    `;

        const result = await dbPool.query(query, [userOrgId, ...scope.params]);

        const assetTypes = result.rows.map(row => ({
          asset_type_id: row.asset_type_id,
          name: row.asset_type_name,
          count: parseInt(row.asset_count) || 0
        }));

        return {
          success: true,
          data: assetTypes,
          message: "Top 5 asset types retrieved successfully",
          userContext: {
            orgId: userOrgId,
            branchId: userBranchId
          }
        };
      },
    );

    res.json(payload);
  } catch (err) {
    console.error("Error fetching top 5 asset types:", err);
    res.status(500).json({ 
      success: false,
      error: "Failed to fetch top 5 asset types",
      message: err.message 
    });
  }
};

/** GET /api/assets/:id/health — factor breakdown for one asset (all tenants) */
const getAssetHealth = async (req, res) => {
  try {
    const assetId = req.params.id || req.params.asset_id;
    if (!assetId) {
      return res.status(400).json({ success: false, error: 'asset id required' });
    }
    const assetHealthService = require('../services/assetHealthService');
    const detail = await assetHealthService.getAssetHealthDetail(assetId);
    if (!detail) {
      return res.status(404).json({ success: false, error: 'Health score not available' });
    }
    return res.status(200).json({ success: true, data: detail });
  } catch (err) {
    console.error('[AssetHealth] detail failed:', err);
    return res.status(500).json({ success: false, error: err.message || 'Failed to compute health' });
  }
};

module.exports = {
  getAllAssets,
  addAsset,
  createAsset,
  updateAsset,
  getPotentialParentAssets,
  getAssetById,
  getAssetHealth,
  getAssetsByAssetType,
  getPrinterAssets,
  getAssetsByBranch,
  getAssetsByVendor,
  getAssetsByStatus,
  getAssetsBySerialNumber,
  getAssetsExpiringWithin30Days,
  getAssetsByExpiryDate,
  getAssetsExpiringWithin30DaysByType,
  getInactiveAssetsByAssetType,
  getAssetsByOrg,
  searchAssets,
  getAssetsWithFilters,
  deleteAsset,
  deleteMultipleAssets,
  getAssetsCount,
  getAssignedAssetsCount,
  getUnderMaintenanceAssetsCount,
  getDecommissionedAssetsCount,
  getDashboardSummary,
  getDepartmentWiseAssetDistribution,
  getTop5AssetTypes
};
