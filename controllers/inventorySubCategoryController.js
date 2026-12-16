const inventorySubCategoryModel = require('../models/inventorySubCategoryModel');

const orgFrom = (req) =>
  req.user?.org_id || req.user?.tenant_org_id || req.query.orgId || req.body?.org_id || null;

const userFrom = (req) => req.user?.user_id || req.user?.id || null;

const ok = (res, data, message) => res.json({ success: true, ...(message ? { message } : {}), data });

const fail = (res, err, fallbackStatus = 400) => {
  console.error('[InventorySubCategory]', err.message);
  const status = err.status || (err.code === '23505' ? 409 : fallbackStatus);
  const message =
    err.code === '23505'
      ? 'A sub category with this name already exists for the selected category'
      : err.message || 'Request failed';
  return res.status(status).json({ success: false, error: message });
};

exports.listSubCategories = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const activeOnly =
      String(req.query.activeOnly || '').toLowerCase() === 'true' ||
      req.query.activeOnly === '1';
    const rows = await inventorySubCategoryModel.listSubCategories({
      orgId,
      catId: req.query.catId || req.query.cat_id || null,
      activeOnly,
    });
    return ok(res, rows);
  } catch (err) {
    return fail(res, err, 500);
  }
};

exports.getSubCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventorySubCategoryModel.getSubCategory(req.params.subcatId, orgId);
    if (!row) return res.status(404).json({ success: false, error: 'Sub category not found' });
    return ok(res, row);
  } catch (err) {
    return fail(res, err, 500);
  }
};

exports.createSubCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventorySubCategoryModel.createSubCategory({
      ...req.body,
      org_id: orgId,
      user_id: userFrom(req),
    });
    return ok(res, row, 'Sub category created');
  } catch (err) {
    return fail(res, err);
  }
};

exports.updateSubCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventorySubCategoryModel.updateSubCategory(req.params.subcatId, {
      ...req.body,
      org_id: orgId,
      user_id: userFrom(req),
    });
    return ok(res, row, 'Sub category updated');
  } catch (err) {
    return fail(res, err);
  }
};

exports.deleteSubCategory = async (req, res) => {
  try {
    const orgId = orgFrom(req);
    if (!orgId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const row = await inventorySubCategoryModel.softDeleteSubCategory(
      req.params.subcatId,
      orgId,
      userFrom(req),
    );
    if (!row) return res.status(404).json({ success: false, error: 'Sub category not found' });
    return ok(res, row, 'Sub category deactivated');
  } catch (err) {
    return fail(res, err);
  }
};
