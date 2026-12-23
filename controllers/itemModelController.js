const itemModelModel = require('../models/itemModelModel');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

exports.list = async (req, res) => {
  try {
    const orgId = orgOf(req);
    const { data } = await operationalCache.cachedList(req, 'item-models', 'list', () =>
      itemModelModel.listModels(orgId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('itemModel.list', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to list models' });
  }
};

exports.getById = async (req, res) => {
  try {
    const row = await itemModelModel.getModelById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Model not found' });
    res.json({ success: true, data: row });
  } catch (error) {
    console.error('itemModel.getById', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch model' });
  }
};

exports.create = async (req, res) => {
  try {
    const model_name = String(req.body?.model_name || '').trim();
    if (!model_name) {
      return res.status(400).json({ success: false, error: 'Model name is required' });
    }
    const data = await itemModelModel.createModel({
      ...req.body,
      model_name,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Model created' });
  } catch (error) {
    console.error('itemModel.create', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create model' });
  }
};

exports.update = async (req, res) => {
  try {
    const data = await itemModelModel.updateModel(
      req.params.id,
      { ...req.body, changed_by: userOf(req) },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Model not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Model updated' });
  } catch (error) {
    console.error('itemModel.update', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update model' });
  }
};

exports.remove = async (req, res) => {
  try {
    const ok = await itemModelModel.deleteModel(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Model not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Model deleted' });
  } catch (error) {
    console.error('itemModel.remove', error);
    const status = error.status || 500;
    res.status(status).json({ success: false, error: error.message || 'Failed to delete model' });
  }
};
