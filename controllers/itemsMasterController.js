const itemsMasterModel = require('../models/itemsMasterModel');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

exports.list = async (req, res) => {
  try {
    const orgId = orgOf(req);
    const { data } = await operationalCache.cachedList(req, 'items-master', 'list', () =>
      itemsMasterModel.listItems(orgId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('itemsMaster.list', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to list items' });
  }
};

exports.getById = async (req, res) => {
  try {
    const row = await itemsMasterModel.getItemById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Item not found' });
    res.json({ success: true, data: row });
  } catch (error) {
    console.error('itemsMaster.getById', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch item' });
  }
};

exports.create = async (req, res) => {
  try {
    const item_name = String(req.body?.item_name || '').trim();
    if (!item_name) {
      return res.status(400).json({ success: false, error: 'Item name is required' });
    }
    const data = await itemsMasterModel.createItem({
      ...req.body,
      item_name,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Item created' });
  } catch (error) {
    console.error('itemsMaster.create', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create item' });
  }
};

exports.update = async (req, res) => {
  try {
    const data = await itemsMasterModel.updateItem(
      req.params.id,
      { ...req.body, changed_by: userOf(req) },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Item not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Item updated' });
  } catch (error) {
    console.error('itemsMaster.update', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update item' });
  }
};

exports.remove = async (req, res) => {
  try {
    const ok = await itemsMasterModel.deleteItem(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Item not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Item deleted' });
  } catch (error) {
    console.error('itemsMaster.remove', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to delete item' });
  }
};

exports.listTypes = async (req, res) => {
  try {
    const data = await itemsMasterModel.listItemTypes(orgOf(req));
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.createType = async (req, res) => {
  try {
    const item_code = String(req.body?.item_code || '').trim();
    if (!item_code) return res.status(400).json({ success: false, error: 'Item type code is required' });
    const data = await itemsMasterModel.createItemType({
      item_code,
      description: req.body?.description || item_code,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.listUoms = async (req, res) => {
  try {
    const data = await itemsMasterModel.listUoms(orgOf(req));
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.createUom = async (req, res) => {
  try {
    const uom_name = String(req.body?.uom_name || '').trim();
    if (!uom_name) return res.status(400).json({ success: false, error: 'UOM name is required' });
    const data = await itemsMasterModel.createUom({
      uom_name,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.listManufacturers = async (req, res) => {
  try {
    const data = await itemsMasterModel.listManufacturers(orgOf(req));
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.createManufacturer = async (req, res) => {
  try {
    const manufacturer_name = String(req.body?.manufacturer_name || '').trim();
    if (!manufacturer_name) {
      return res.status(400).json({ success: false, error: 'Manufacturer name is required' });
    }
    const data = await itemsMasterModel.createManufacturer({
      manufacturer_name,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.listModels = async (req, res) => {
  try {
    const data = await itemsMasterModel.listModels(orgOf(req), {
      ibrand_id: req.query.ibrand_id,
      item_man_id: req.query.item_man_id,
    });
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.createModel = async (req, res) => {
  try {
    const data = await itemsMasterModel.createModel({
      model_name: req.body?.model_name,
      ibrand_id: req.body?.ibrand_id,
      item_man_id: req.body?.item_man_id,
      description: req.body?.description,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
