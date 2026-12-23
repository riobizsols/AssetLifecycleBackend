const itemBrandModel = require('../models/itemBrandModel');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

exports.list = async (req, res) => {
  try {
    const orgId = orgOf(req);
    const { data } = await operationalCache.cachedList(req, 'item-brands', 'list', () =>
      itemBrandModel.listBrands(orgId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('itemBrand.list', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to list brands' });
  }
};

exports.getById = async (req, res) => {
  try {
    const row = await itemBrandModel.getBrandById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Brand not found' });
    res.json({ success: true, data: row });
  } catch (error) {
    console.error('itemBrand.getById', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch brand' });
  }
};

exports.create = async (req, res) => {
  try {
    const brand_name = String(req.body?.brand_name || '').trim();
    if (!brand_name) {
      return res.status(400).json({ success: false, error: 'Brand name is required' });
    }
    const data = await itemBrandModel.createBrand({
      brand_name,
      item_manufactured: req.body?.item_manufactured,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Brand created' });
  } catch (error) {
    console.error('itemBrand.create', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create brand' });
  }
};

exports.update = async (req, res) => {
  try {
    const data = await itemBrandModel.updateBrand(
      req.params.id,
      {
        brand_name: req.body?.brand_name,
        item_manufactured: req.body?.item_manufactured,
        changed_by: userOf(req),
      },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Brand not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Brand updated' });
  } catch (error) {
    console.error('itemBrand.update', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update brand' });
  }
};

exports.remove = async (req, res) => {
  try {
    const ok = await itemBrandModel.deleteBrand(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Brand not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Brand deleted' });
  } catch (error) {
    console.error('itemBrand.remove', error);
    const status = error.status || 500;
    res.status(status).json({ success: false, error: error.message || 'Failed to delete brand' });
  }
};
