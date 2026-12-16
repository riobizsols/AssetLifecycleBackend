/**
 * Maps ALM notification_type → Meta WhatsApp template name.
 *
 * Procedure:
 * 1. Copy the exact Template Name from Meta Business Manager (WhatsApp → Message templates).
 * 2. Put it in .env as WHATSAPP_TEMPLATE_<NOTIFICATION_TYPE_IN_UPPER_SNAKE>.
 * 3. Restart the backend. The sender resolves type → env → default below.
 *
 * Env wins over the defaults. Defaults match currently approved Meta names.
 */

const DEFAULT_BY_TYPE = {
  // Approvals (Utility button templates — Dec 2026)
  workflow_approval: 'alm_maintenance_approval',
  breakdown_approval: 'breakdown_approval',
  inspection_approval: 'inspection_approval',
  workflow_rejection_reverted: 'maintenance_rejected',

  // Workflow / maintenance
  workflow_escalated: 'workflow_escalated',
  maintenance_due: 'alm_maintenance_due',
  maintenance_completed: 'alm_maintenance_completed',
  maintenance_rejected: 'maintenance_rejected',
  inspection_returned: 'inspection_returned',
  inspection_rejection: 'inspection_returned',
  inspection_due: 'alm_maintenance_due',

  // Assets — include both code aliases and Meta-facing names
  asset_assigned: 'alm_asset_assigned',
  asset_expired: 'alm_asset_expired',
  asset_expiry: 'alm_asset_expiring',
  asset_expiring: 'alm_asset_expiring',
  warranty_expired: 'alm_warranty_expired',
  warranty_expiry: 'alm_warranty_expiring',
  warranty_expiring: 'alm_warranty_expiring',

  // Inventory / org / consumption — include stock notify model aliases
  consumption_missed: 'alm_consumption_missed',
  stock_reorder: 'alm_stock_reorder',
  stock_needs_purchase: 'alm_stock_reorder',
  stock_out: 'alm_stock_out',
  stock_out_of_stock: 'alm_stock_out',
  org_deleted: 'alm_org_deleted',

  // Users / account
  user_assigned: 'alm_role_assigned',
  role_assigned: 'alm_role_assigned',
  account: 'alm_account',
  general: 'alm_account',
  test_notification: 'alm_account',
};

/** How many positional body vars the approved template expects ({{1}}, {{2}}, …). */
const BODY_PARAM_COUNT_BY_TEMPLATE = {
  // New Utility approval / workflow templates (exact Meta names)
  alm_maintenance_approval: 4, // name, asset, role, planned date
  breakdown_approval: 3, // name, asset, role
  inspection_approval: 4, // name, asset, role, planned date
  maintenance_rejected: 4, // name, asset, rejector, reason
  inspection_returned: 3, // name, asset, reason
  workflow_escalated: 3, // name, asset, role
  // Legacy Marketing names (kept for older env overrides)
  maintainence_approval: 4,
  alm_breakdown_approval: 3,
  alm_inspection_approval: 4,
  alm_workflow_escalated: 3,
  alm_maintenance_rejected: 4,
  alm_inspection_returned: 3,
  alm_maintenance_due: 1,
  alm_maintenance_completed: 1,
  alm_asset_assigned: 3,
  // Meta rejected 1-param send for alm_account in live test — expects 2 body vars

  alm_asset_expired: 1,
  alm_asset_expiring: 1,
  alm_warranty_expired: 1,
  alm_warranty_expiring: 1,
  alm_consumption_missed: 1,
  alm_stock_reorder: 2,
  alm_stock_out: 2,
  alm_org_deleted: 1,
  alm_role_assigned: 1,
  alm_account: 2,
};

/** Named body variables (Meta named-parameter templates). */
const NAMED_BODY_PARAMS_BY_TEMPLATE = {
  // Live API expects positional {{1}}/{{2}} for alm_account (not named-only)
};

const APPROVAL_TEMPLATE_TYPES = new Set([
  'workflow_approval',
  'breakdown_approval',
  'inspection_approval',
  'workflow_rejection_reverted',
  'maintenance_rejected',
  'inspection_returned',
  'inspection_rejection',
  'workflow_escalated',
]);

function envKeyForType(notificationType) {
  return `WHATSAPP_TEMPLATE_${String(notificationType || 'general')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')}`;
}

/**
 * Resolve Meta template name for a notification type.
 * Order: type-specific env → default map → WHATSAPP_TEMPLATE_APPROVAL/NOTIFICATION fallback.
 */
function resolveWhatsAppTemplateName(notificationType) {
  const type = String(notificationType || 'general').trim() || 'general';
  const fromEnv = process.env[envKeyForType(type)];
  if (fromEnv && String(fromEnv).trim()) return String(fromEnv).trim();

  if (DEFAULT_BY_TYPE[type]) return DEFAULT_BY_TYPE[type];

  if (APPROVAL_TEMPLATE_TYPES.has(type)) {
    return (
      process.env.WHATSAPP_TEMPLATE_APPROVAL ||
      DEFAULT_BY_TYPE.workflow_approval ||
      'alm_maintenance_approval'
    );
  }

  return process.env.WHATSAPP_TEMPLATE_NOTIFICATION || DEFAULT_BY_TYPE.general || 'alm_account';
}

function isApprovalNotificationType(notificationType) {
  return APPROVAL_TEMPLATE_TYPES.has(String(notificationType || '').trim());
}

function getTemplateBodyParamCount(templateName) {
  const name = String(templateName || '').trim();
  if (BODY_PARAM_COUNT_BY_TEMPLATE[name] != null) {
    return BODY_PARAM_COUNT_BY_TEMPLATE[name];
  }
  return 2;
}

function getTemplateNamedBodyParams(templateName) {
  return NAMED_BODY_PARAMS_BY_TEMPLATE[String(templateName || '').trim()] || null;
}

/**
 * Build body parameters for a template from common notification fields.
 * Returns either { positional: string[] } or { named: { name, text }[] }.
 */
function buildTemplateBodyParams(templateName, fields = {}) {
  const namedKeys = getTemplateNamedBodyParams(templateName);
  const name =
    fields.user_name ||
    fields.full_name ||
    fields.recipient_name ||
    fields.name ||
    '';
  const detail =
    fields.asset_name ||
    fields.spare_part_name ||
    fields.detail ||
    fields.title ||
    fields.body ||
    '';

  if (namedKeys && namedKeys.length) {
    return {
      named: namedKeys.map((key) => ({
        name: key,
        text: key === 'name' ? name || detail || '-' : fields[key] || detail || '-',
      })),
    };
  }

  const count = getTemplateBodyParamCount(templateName);
  const positional = [];
  if (count >= 1) positional.push(name || fields.title || detail || '-');
  if (count >= 2) {
    positional.push(
      fields.asset_name ||
        fields.spare_part_name ||
        fields.detail ||
        fields.body ||
        fields.title ||
        '-',
    );
  }
  if (count >= 3) {
    positional.push(
      fields.job_role ||
        fields.role_name ||
        fields.rejector_name ||
        fields.reason ||
        fields.body ||
        fields.detail ||
        fields.title ||
        'ALM notification',
    );
  }
  if (count >= 4) {
    positional.push(
      fields.planned_date ||
        fields.reason ||
        fields.sequence ||
        fields.org_name ||
        fields.body ||
        'Pending approval',
    );
  }
  return { positional };
}

module.exports = {
  DEFAULT_BY_TYPE,
  APPROVAL_TEMPLATE_TYPES,
  BODY_PARAM_COUNT_BY_TEMPLATE,
  NAMED_BODY_PARAMS_BY_TEMPLATE,
  envKeyForType,
  resolveWhatsAppTemplateName,
  isApprovalNotificationType,
  getTemplateBodyParamCount,
  getTemplateNamedBodyParams,
  buildTemplateBodyParams,
};
