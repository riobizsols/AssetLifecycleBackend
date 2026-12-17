const itemCatMapModel = require('../models/itemCatMapModel');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

exports.list = async (req, res) => {
  try {
    const orgId = orgOf(req);
    const itemId = req.query?.item_id || req.query?.items_id || null;
    const { data } = await operationalCache.cachedList(
      req,
      'item-cat-map',
      itemId ? `list:${itemId}` : 'list',
      () => itemCatMapModel.listMaps(orgId, itemId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('itemCatMap.list', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to list mappings' });
  }
};

exports.getById = async (req, res) => {
  try {
    const row = await itemCatMapModel.getMapById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Mapping not found' });
    res.json({ success: true, data: row });
  } catch (error) {
    console.error('itemCatMap.getById', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch mapping' });
  }
};

exports.create = async (req, res) => {
  try {
    const cat_id = String(req.body?.cat_id || '').trim();
    const item_id = String(req.body?.item_id || '').trim();
    const subcat_id = req.body?.subcat_id ? String(req.body.subcat_id).trim() : null;
    if (!cat_id) {
      return res.status(400).json({ success: false, error: 'Category is required' });
    }
    if (!item_id) {
      return res.status(400).json({ success: false, error: 'Item is required' });
    }
    const data = await itemCatMapModel.createMap({
      cat_id,
      subcat_id,
      item_id,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Mapping created' });
  } catch (error) {
    console.error('itemCatMap.create', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create mapping' });
  }
};

exports.update = async (req, res) => {
  try {
    const data = await itemCatMapModel.updateMap(
      req.params.id,
      {
        cat_id: req.body?.cat_id,
        subcat_id: req.body?.subcat_id,
        item_id: req.body?.item_id,
        changed_by: userOf(req),
      },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Mapping not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Mapping updated' });
  } catch (error) {
    console.error('itemCatMap.update', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update mapping' });
  }
};

exports.remove = async (req, res) => {
  try {
    const ok = await itemCatMapModel.deleteMap(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Mapping not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Mapping deleted' });
  } catch (error) {
    console.error('itemCatMap.remove', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to delete mapping' });
  }
};
