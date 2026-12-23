const itemAttributeModel = require('../models/itemAttributeModel');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

exports.list = async (req, res) => {
  try {
    const orgId = orgOf(req);
    const itemsId = req.query?.items_id || null;
    const { data } = await operationalCache.cachedList(
      req,
      'item-attributes',
      itemsId ? `list:${itemsId}` : 'list',
      () => itemAttributeModel.listItemAttributes(orgId, itemsId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('itemAttribute.list', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to list item attributes',
    });
  }
};

exports.getById = async (req, res) => {
  try {
    const row = await itemAttributeModel.getItemAttributeById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Item attribute not found' });
    res.json({ success: true, data: row });
  } catch (error) {
    console.error('itemAttribute.getById', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch item attribute',
    });
  }
};

exports.create = async (req, res) => {
  try {
    const items_id = String(req.body?.items_id || '').trim();
    const attribute_id = String(req.body?.attribute_id || '').trim();
    if (!items_id) {
      return res.status(400).json({ success: false, error: 'Item is required' });
    }
    if (!attribute_id) {
      return res.status(400).json({ success: false, error: 'Attribute is required' });
    }
    const data = await itemAttributeModel.createItemAttribute({
      items_id,
      attribute_id,
      attribute_value: req.body?.attribute_value,
      uom_id: req.body?.uom_id || null,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Item attribute created' });
  } catch (error) {
    console.error('itemAttribute.create', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to create item attribute',
    });
  }
};

exports.update = async (req, res) => {
  try {
    const data = await itemAttributeModel.updateItemAttribute(
      req.params.id,
      {
        items_id: req.body?.items_id,
        attribute_id: req.body?.attribute_id,
        attribute_value: req.body?.attribute_value,
        uom_id: req.body?.uom_id,
        changed_by: userOf(req),
      },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Item attribute not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Item attribute updated' });
  } catch (error) {
    console.error('itemAttribute.update', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to update item attribute',
    });
  }
};

exports.remove = async (req, res) => {
  try {
    const ok = await itemAttributeModel.deleteItemAttribute(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Item attribute not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Item attribute deleted' });
  } catch (error) {
    console.error('itemAttribute.remove', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to delete item attribute',
    });
  }
};
