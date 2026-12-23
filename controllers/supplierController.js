const supplierModel = require('../models/supplierModel');
const { ensureSupplierSchema } = require('../utils/ensureSupplierSchema');
const { getDbFromContext } = require('../utils/dbContext');
const operationalCache = require('../utils/operationalCache');

const orgOf = (req) => req.user?.org_id || null;
const userOf = (req) => req.user?.user_id || req.user?.emp_int_id || null;

const ensureSchema = async () => {
  try {
    await ensureSupplierSchema(getDbFromContext());
  } catch (err) {
    console.warn('[supplier] schema ensure:', err.message);
  }
};

exports.list = async (req, res) => {
  try {
    await ensureSchema();
    const orgId = orgOf(req);
    const { data } = await operationalCache.cachedList(req, 'suppliers', 'list', () =>
      supplierModel.listSuppliers(orgId),
    );
    res.json({ success: true, data });
  } catch (error) {
    console.error('supplier.list', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to list suppliers' });
  }
};

exports.getById = async (req, res) => {
  try {
    await ensureSchema();
    const row = await supplierModel.getSupplierById(req.params.id, orgOf(req));
    if (!row) return res.status(404).json({ success: false, error: 'Supplier not found' });
    const items = await supplierModel.listMappedItems(req.params.id, orgOf(req));
    res.json({ success: true, data: { ...row, items } });
  } catch (error) {
    console.error('supplier.getById', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to fetch supplier' });
  }
};

exports.create = async (req, res) => {
  try {
    await ensureSchema();
    const supplier_name = String(req.body?.supplier_name || '').trim();
    if (!supplier_name) {
      return res.status(400).json({ success: false, error: 'Supplier name is required' });
    }
    const data = await supplierModel.createSupplier({
      ...req.body,
      supplier_name,
      org_id: orgOf(req),
      created_by: userOf(req),
    });
    const itemIds = Array.isArray(req.body?.item_ids) ? req.body.item_ids : [];
    if (itemIds.length) {
      await supplierModel.replaceItemMappings(
        data.supplier_id,
        itemIds,
        orgOf(req),
        userOf(req),
      );
    }
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.status(201).json({ success: true, data, message: 'Supplier created' });
  } catch (error) {
    console.error('supplier.create', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to create supplier' });
  }
};

exports.update = async (req, res) => {
  try {
    await ensureSchema();
    const data = await supplierModel.updateSupplier(
      req.params.id,
      { ...req.body, changed_by: userOf(req) },
      orgOf(req),
    );
    if (!data) return res.status(404).json({ success: false, error: 'Supplier not found' });
    if (Array.isArray(req.body?.item_ids)) {
      await supplierModel.replaceItemMappings(
        req.params.id,
        req.body.item_ids,
        orgOf(req),
        userOf(req),
      );
    }
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Supplier updated' });
  } catch (error) {
    console.error('supplier.update', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update supplier' });
  }
};

exports.remove = async (req, res) => {
  try {
    await ensureSchema();
    const ok = await supplierModel.deleteSupplier(req.params.id, orgOf(req));
    if (!ok) return res.status(404).json({ success: false, error: 'Supplier not found' });
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, message: 'Supplier deleted' });
  } catch (error) {
    console.error('supplier.remove', error);
    const status = error.status || 500;
    res.status(status).json({ success: false, error: error.message || 'Failed to delete supplier' });
  }
};

exports.listItems = async (req, res) => {
  try {
    await ensureSchema();
    const data = await supplierModel.listMappedItems(req.params.id, orgOf(req));
    res.json({ success: true, data });
  } catch (error) {
    console.error('supplier.listItems', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to list mapped items' });
  }
};

exports.setItems = async (req, res) => {
  try {
    await ensureSchema();
    const itemIds = Array.isArray(req.body?.item_ids) ? req.body.item_ids : [];
    const data = await supplierModel.replaceItemMappings(
      req.params.id,
      itemIds,
      orgOf(req),
      userOf(req),
    );
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Item mappings updated' });
  } catch (error) {
    console.error('supplier.setItems', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to update mappings' });
  }
};

exports.listForItem = async (req, res) => {
  try {
    await ensureSchema();
    const itemsId = req.params.itemsId;
    const data = await supplierModel.listSuppliersForItem(itemsId, orgOf(req));
    res.json({ success: true, data });
  } catch (error) {
    console.error('supplier.listForItem', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to list item suppliers',
    });
  }
};

exports.setForItem = async (req, res) => {
  try {
    await ensureSchema();
    const supplierIds = Array.isArray(req.body?.supplier_ids) ? req.body.supplier_ids : [];
    const data = await supplierModel.replaceSuppliersForItem(
      req.params.itemsId,
      supplierIds,
      orgOf(req),
      userOf(req),
    );
    operationalCache.invalidateOrgCaches(orgOf(req)).catch(() => {});
    res.json({ success: true, data, message: 'Supplier mappings updated' });
  } catch (error) {
    console.error('supplier.setForItem', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to update supplier mappings',
    });
  }
};
