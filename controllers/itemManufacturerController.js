const itemManufacturerModel = require('../models/itemManufacturerModel');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

exports.list = async (req, res) => {
  try {
    const orgId = orgOf(req);
    const { data } = await operationalCache.cachedList(req, 'item-manufacturers', 'list', () =>
      itemManufacturerModel.listManufacturers(orgId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('itemManufacturer.list', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to list manufacturers',
    });
  }
};

exports.getById = async (req, res) => {
  try {
    const row = await itemManufacturerModel.getManufacturerById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Manufacturer not found' });
    res.json({ success: true, data: row });
  } catch (error) {
    console.error('itemManufacturer.getById', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch manufacturer',
    });
  }
};

exports.create = async (req, res) => {
  try {
    const manufacturer_name = String(
      req.body?.manufacturer_name || req.body?.manufacturer || '',
    ).trim();
    if (!manufacturer_name) {
      return res.status(400).json({ success: false, error: 'Manufacturer name is required' });
    }
    const data = await itemManufacturerModel.createManufacturer({
      manufacturer_name,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Manufacturer created' });
  } catch (error) {
    console.error('itemManufacturer.create', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to create manufacturer',
    });
  }
};

exports.update = async (req, res) => {
  try {
    const manufacturer_name =
      req.body?.manufacturer_name != null
        ? req.body.manufacturer_name
        : req.body?.manufacturer;
    const data = await itemManufacturerModel.updateManufacturer(
      req.params.id,
      {
        manufacturer_name,
        changed_by: userOf(req),
      },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Manufacturer not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Manufacturer updated' });
  } catch (error) {
    console.error('itemManufacturer.update', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to update manufacturer',
    });
  }
};

exports.remove = async (req, res) => {
  try {
    const ok = await itemManufacturerModel.deleteManufacturer(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Manufacturer not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Manufacturer deleted' });
  } catch (error) {
    console.error('itemManufacturer.remove', error);
    const status = error.status || 500;
    res.status(status).json({
      success: false,
      error: error.message || 'Failed to delete manufacturer',
    });
  }
};
