/**
 * WhatsApp document sharing is enabled only for organization ORG004.
 * Mirrors the ORG007 gating style used in propertyViewer.js.
 */

const WHATSAPP_SHARE_ORG_ID = 'ORG004';

function normalizeOrgId(value) {
  return String(value || '').trim().toUpperCase();
}

function allowedShareOrgIds() {
  const allowed = new Set(
    String(process.env.WHATSAPP_DOCUMENT_SHARE_ORG_IDS || WHATSAPP_SHARE_ORG_ID)
      .split(',')
      .map(normalizeOrgId)
      .filter(Boolean),
  );
  if (!allowed.size) allowed.add(WHATSAPP_SHARE_ORG_ID);
  return allowed;
}

function resolveUserOrgIds(user = {}) {
  // Do not trust client ACM headers alone — use authenticated user org claims.
  return [
    user.tenant_org_id,
    user.registry_org_id,
    user.org_id,
  ]
    .map(normalizeOrgId)
    .filter(Boolean);
}

function isOrg004WhatsAppShareUser(user) {
  const allowed = allowedShareOrgIds();
  return resolveUserOrgIds(user).some((id) => allowed.has(id));
}

function requireOrg004WhatsAppShare(req, res, next) {
  if (!isOrg004WhatsAppShareUser(req.user)) {
    return res.status(403).json({
      success: false,
      message: 'WhatsApp document sharing is only available for organization ORG004.',
    });
  }
  return next();
}

module.exports = {
  WHATSAPP_SHARE_ORG_ID,
  isOrg004WhatsAppShareUser,
  requireOrg004WhatsAppShare,
};
