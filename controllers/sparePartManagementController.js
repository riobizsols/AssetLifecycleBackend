const sparePartManagementModel = require('../models/sparePartManagementModel');
const spareForecastService = require('../services/spareForecastService');
const spareRestockService = require('../services/spareRestockService');

const getSummary = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const data = await sparePartManagementModel.getSparePartManagementSummary(
      orgId,
      req.user?.branch_id || null,
      Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
    );
    try {
      // Refresh open restock intimations so overview stays current
      const restock = await spareRestockService.syncRestockAlerts({
        orgId,
        branchId: req.user?.branch_id || null,
        hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
      });
      data.restock_alerts_open = restock.summary?.open ?? restock.summary?.total ?? 0;
      data.restock_alerts_critical = restock.summary?.critical || 0;
      data.restock_alerts_warn = restock.summary?.warn || 0;
    } catch (restockErr) {
      console.warn('[SparePartManagement] restock summary skipped:', restockErr.message);
      data.restock_alerts_open = await spareRestockService.getOpenRestockCount(orgId);
    }
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[SparePartManagement] getSummary:', err);
    return res.status(500).json({ error: err.message || 'Failed to load summary' });
  }
};

const getSlowNonMoving = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const data = await sparePartManagementModel.getSlowNonMovingInventory({
      orgId,
      thresholdDays: req.query.threshold_days || req.query.thresholdDays || 180,
      poNumber: req.query.po_number || req.query.poNumber || null,
      invoiceNumber: req.query.invoice_number || req.query.invoiceNumber || null,
      branchId: req.user?.branch_id || null,
      hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
    });
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[SparePartManagement] getSlowNonMoving:', err);
    return res.status(500).json({ error: err.message || 'Failed to load slow/non-moving inventory' });
  }
};

const getConsumption = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const data = await sparePartManagementModel.getSpareConsumption({
      orgId,
      dateFrom: req.query.date_from || req.query.dateFrom || null,
      dateTo: req.query.date_to || req.query.dateTo || null,
      poNumber: req.query.po_number || req.query.poNumber || null,
      invoiceNumber: req.query.invoice_number || req.query.invoiceNumber || null,
      branchId: req.user?.branch_id || null,
      hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
    });
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[SparePartManagement] getConsumption:', err);
    return res.status(500).json({ error: err.message || 'Failed to load spare consumption' });
  }
};

const getEquipmentWise = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const data = await sparePartManagementModel.getEquipmentWiseConsumption({
      orgId,
      dateFrom: req.query.date_from || req.query.dateFrom || null,
      dateTo: req.query.date_to || req.query.dateTo || null,
      assetId: req.query.asset_id || req.query.assetId || null,
      poNumber: req.query.po_number || req.query.poNumber || null,
      invoiceNumber: req.query.invoice_number || req.query.invoiceNumber || null,
      branchId: req.user?.branch_id || null,
      hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
    });
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[SparePartManagement] getEquipmentWise:', err);
    return res.status(500).json({ error: err.message || 'Failed to load equipment-wise consumption' });
  }
};

const getHoldDuration = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const data = await sparePartManagementModel.getHoldDuration({
      orgId,
      dateFrom: req.query.date_from || req.query.dateFrom || null,
      dateTo: req.query.date_to || req.query.dateTo || null,
      poNumber: req.query.po_number || req.query.poNumber || null,
      invoiceNumber: req.query.invoice_number || req.query.invoiceNumber || null,
      branchId: req.user?.branch_id || null,
      hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
    });
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[SparePartManagement] getHoldDuration:', err);
    return res.status(500).json({ error: err.message || 'Failed to load hold duration' });
  }
};

const getForecast = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const data = await spareForecastService.getSparePartForecast({
      orgId,
      thresholdDays: req.query.threshold_days || req.query.thresholdDays || 180,
      poNumber: req.query.po_number || req.query.poNumber || null,
      invoiceNumber: req.query.invoice_number || req.query.invoiceNumber || null,
      branchId: req.user?.branch_id || null,
      hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
    });
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[SparePartManagement] getForecast:', err);
    return res.status(500).json({ error: err.message || 'Failed to load spare forecast' });
  }
};

const getRestockAlerts = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const sync = String(req.query.sync || 'true').toLowerCase() !== 'false';
    const data = await spareRestockService.getRestockAlerts({
      orgId,
      sync,
      thresholdDays: req.query.threshold_days || req.query.thresholdDays || 180,
      branchId: req.user?.branch_id || null,
      hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
      status: req.query.status || 'OPEN,ACKED',
    });
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[SparePartManagement] getRestockAlerts:', err);
    return res.status(500).json({ error: err.message || 'Failed to load restock alerts' });
  }
};

const acknowledgeRestockAlert = async (req, res) => {
  try {
    const orgId = req.user?.org_id;
    if (!orgId) return res.status(401).json({ error: 'Unauthorized' });
    const alertId = req.params.alert_id || req.params.alertId || req.body?.alert_id;
    if (!alertId) return res.status(400).json({ error: 'alert_id is required' });
    const result = await spareRestockService.acknowledgeRestockAlert({
      orgId,
      alertId,
      userId: req.user?.user_id || req.user?.id || null,
    });
    if (!result.ok) return res.status(404).json({ error: result.error || 'Not found' });
    return res.json({ success: true, data: result.alert });
  } catch (err) {
    console.error('[SparePartManagement] acknowledgeRestockAlert:', err);
    return res.status(500).json({ error: err.message || 'Failed to acknowledge alert' });
  }
};

module.exports = {
  getSummary,
  getSlowNonMoving,
  getConsumption,
  getEquipmentWise,
  getHoldDuration,
  getForecast,
  getRestockAlerts,
  acknowledgeRestockAlert,
};
