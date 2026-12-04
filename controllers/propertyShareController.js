const { getDb } = require("../utils/dbContext");
const { runWithDb } = require("../utils/dbContext");
const {
  getRequestHostname,
  resolveTenantDatabase,
} = require("../utils/tenantAuthResolver");
const { createShareLink, getShareByToken } = require("../models/propertyShareModel");
const { listAssetDocs } = require("../models/assetDocsModel");
const { getPresignedDownloadUrl } = require("../utils/documentStorage");
const { isPropertyViewerOnly, isRealEstateUser } = require("../middlewares/propertyViewer");

const loadSharedProperties = async (orgId, assetIds) => {
  const db = getDb();
  const assets = await db.query(
    `
      SELECT
        a.asset_id,
        COALESCE(NULLIF(BTRIM(a.description), ''), NULLIF(BTRIM(a.text), ''), a.asset_id) AS name,
        a.location,
        a.land_area_sqft,
        a.tax_due_date,
        at.text AS asset_type_name
      FROM "tblAssets" a
      LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
      WHERE a.org_id = $1
        AND a.asset_id = ANY($2::text[])
      ORDER BY name
    `,
    [orgId, assetIds],
  );

  const properties = [];
  for (const asset of assets.rows) {
    const propRes = await db.query(
      `
        SELECT p.property, apv.value
        FROM "tblAssetPropValues" apv
        LEFT JOIN "tblProps" p ON p.prop_id = apv.asset_type_prop_id
        WHERE apv.asset_id = $1
        ORDER BY p.property
      `,
      [asset.asset_id],
    );
    const docsRes = await listAssetDocs(asset.asset_id);
    const files = [];
    for (const doc of docsRes.rows || []) {
      if (doc.is_archived) continue;
      let url = null;
      try {
        url = doc.doc_path ? await getPresignedDownloadUrl(doc.doc_path, 600) : null;
      } catch (error) {
        url = null;
      }
      files.push({
        id: doc.a_d_id,
        name: doc.doc_type_name || doc.doc_type_text || doc.file_name || "File",
        file_name: doc.file_name || "",
        url,
      });
    }
    properties.push({
      asset_id: asset.asset_id,
      name: asset.name,
      location: asset.location || "",
      land_area_sqft: asset.land_area_sqft,
      tax_due_date: asset.tax_due_date,
      asset_type_name: asset.asset_type_name || "",
      details: (propRes.rows || [])
        .filter((row) => row.property && row.value)
        .map((row) => ({ label: row.property, value: row.value })),
      files,
    });
  }
  return properties;
};

const createPropertyShare = async (req, res) => {
  try {
    if (!isRealEstateUser(req.user)) {
      return res.status(403).json({ success: false, message: "Property sharing is not available" });
    }
    if (isPropertyViewerOnly(req.user)) {
      return res.status(403).json({ success: false, message: "Viewers cannot share properties" });
    }
    const assetIds = [...new Set((req.body?.asset_ids || []).map((id) => String(id || "").trim()).filter(Boolean))];
    if (!assetIds.length) {
      return res.status(400).json({ success: false, message: "Select at least one property" });
    }
    const orgId = req.user?.org_id || req.user?.tenant_org_id;
    const owned = await getDb().query(
      `SELECT asset_id FROM "tblAssets" WHERE org_id = $1 AND asset_id = ANY($2::text[])`,
      [orgId, assetIds],
    );
    if (owned.rows.length !== assetIds.length) {
      return res.status(400).json({ success: false, message: "One or more properties were not found" });
    }
    const share = await createShareLink({
      orgId,
      assetIds,
      createdBy: req.user?.user_id,
    });
    return res.status(201).json({ success: true, token: share.token });
  } catch (error) {
    console.error("Error creating property share:", error);
    return res.status(500).json({ success: false, message: "Failed to create the view link" });
  }
};

const exportSelectedProperties = async (req, res) => {
  try {
    if (!isRealEstateUser(req.user)) {
      return res.status(403).json({ success: false, message: "Property download is not available" });
    }
    if (isPropertyViewerOnly(req.user)) {
      return res.status(403).json({ success: false, message: "Viewers cannot download properties" });
    }
    const assetIds = [...new Set((req.body?.asset_ids || []).map((id) => String(id || "").trim()).filter(Boolean))];
    if (!assetIds.length) {
      return res.status(400).json({ success: false, message: "Select at least one property" });
    }
    const orgId = req.user?.org_id || req.user?.tenant_org_id;
    const properties = await loadSharedProperties(orgId, assetIds);
    if (properties.length !== assetIds.length) {
      return res.status(400).json({ success: false, message: "One or more properties were not found" });
    }
    return res.json({ success: true, properties });
  } catch (error) {
    console.error("Error exporting properties:", error);
    return res.status(500).json({ success: false, message: "Failed to prepare the property download" });
  }
};

const getSharedPropertyView = async (req, res) => {
  try {
    const hostname = getRequestHostname(req);
    const resolved = await resolveTenantDatabase({ hostname });
    if (!resolved?.dbPool) {
      return res.status(404).json({ success: false, message: "Shared properties were not found" });
    }
    const properties = await runWithDb(resolved.dbPool, async () => {
      const share = await getShareByToken(String(req.params.token || "").trim());
      if (!share) return null;
      return loadSharedProperties(share.org_id, share.asset_ids || []);
    });
    if (!properties) {
      return res.status(404).json({ success: false, message: "This view link is not valid" });
    }
    return res.json({ success: true, view_only: true, properties });
  } catch (error) {
    console.error("Error loading shared properties:", error);
    return res.status(500).json({ success: false, message: "Failed to open the shared properties" });
  }
};

module.exports = {
  createPropertyShare,
  exportSelectedProperties,
  getSharedPropertyView,
};
