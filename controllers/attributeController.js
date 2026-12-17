const attributeModel = require('../models/attributeModel');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

const ALLOWED_DATATYPES = new Set(['Int', 'Decimal', 'Text']);

exports.list = async (req, res) => {
  try {
    const orgId = orgOf(req);
    const { data } = await operationalCache.cachedList(req, 'attributes', 'list', () =>
      attributeModel.listAttributes(orgId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('attribute.list', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to list attributes' });
  }
};

exports.getById = async (req, res) => {
  try {
    const row = await attributeModel.getAttributeById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Attribute not found' });
    res.json({ success: true, data: row });
  } catch (error) {
    console.error('attribute.getById', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch attribute' });
  }
};

exports.create = async (req, res) => {
  try {
    const attribute_name = String(req.body?.attribute_name || '').trim();
    if (!attribute_name) {
      return res.status(400).json({ success: false, error: 'Attribute name is required' });
    }
    let datatype = req.body?.datatype ? String(req.body.datatype).trim() : null;
    if (datatype && !ALLOWED_DATATYPES.has(datatype)) {
      return res.status(400).json({
        success: false,
        error: 'Datatype must be Int, Decimal, or Text',
      });
    }
    const data = await attributeModel.createAttribute({
      attribute_name,
      datatype,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Attribute created' });
  } catch (error) {
    console.error('attribute.create', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create attribute' });
  }
};

exports.update = async (req, res) => {
  try {
    let datatype = req.body?.datatype;
    if (datatype != null) {
      datatype = String(datatype).trim();
      if (datatype && !ALLOWED_DATATYPES.has(datatype)) {
        return res.status(400).json({
          success: false,
          error: 'Datatype must be Int, Decimal, or Text',
        });
      }
    }
    const data = await attributeModel.updateAttribute(
      req.params.id,
      {
        attribute_name: req.body?.attribute_name,
        datatype,
        changed_by: userOf(req),
      },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Attribute not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Attribute updated' });
  } catch (error) {
    console.error('attribute.update', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update attribute' });
  }
};

exports.remove = async (req, res) => {
  try {
    const ok = await attributeModel.deleteAttribute(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Attribute not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Attribute deleted' });
  } catch (error) {
    console.error('attribute.remove', error);
    const status = error.status || 500;
    res.status(status).json({ success: false, error: error.message || 'Failed to delete attribute' });
  }
};
