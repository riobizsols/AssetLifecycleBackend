const inventoryCategoryModel = require('../models/inventoryCategoryModel');

const orgFrom = (req) =>
  req.user?.org_id || req.user?.tenant_org_id || req.query.orgId || req.body?.org_id || null;

const userFrom = (req) => req.user?.user_id || req.user?.id || null;

const ok = (res, data, message) => res.json({ success: true, ...(message ? { message } : {}), data });

const fail = (res, err, fallbackStatus = 400) => {
  console.error('[InventoryCategory]', err.message);
  const status = err.status || (err.code === '23505' ? 409 : fallbackStatus);
  const message =
    err.code === '23505'
      ? 'A category with this name or code already exists'
      : err.message || 'Request failed';
  return res.status(status).json({ success: false, error: message });
};

exports.listCategories = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const activeOnly =
      String(req.query.activeOnly || '').toLowerCase() === 'true' ||
      req.query.activeOnly === '1';
    const rows = await inventoryCategoryModel.listCategories({ orgId, activeOnly });
    return ok(res, rows);
  } catch (err) {
    return fail(res, err, 500);
  }
};

exports.getCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventoryCategoryModel.getCategory(req.params.catId, orgId);
    if (!row) return res.status(404).json({ success: false, error: 'Category not found' });
    return ok(res, row);
  } catch (err) {
    return fail(res, err, 500);
  }
};

exports.createCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventoryCategoryModel.createCategory({
      ...req.body,
      org_id: orgId,
      user_id: userFrom(req),
    });
    return ok(res, row, 'Category created');
  } catch (err) {
    return fail(res, err);
  }
};

exports.updateCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventoryCategoryModel.updateCategory(req.params.catId, {
      ...req.body,
      org_id: orgId,
      user_id: userFrom(req),
    });
    return ok(res, row, 'Category updated');
  } catch (err) {
    return fail(res, err);
  }
};

exports.deleteCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventoryCategoryModel.softDeleteCategory(
      req.params.catId,
      orgId,
      userFrom(req),
    );
    if (!row) return res.status(404).json({ success: false, error: 'Category not found' });
    return ok(res, row, 'Category deactivated');
  } catch (err) {
    return fail(res, err);
  }
};
