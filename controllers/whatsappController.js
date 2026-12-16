const path = require('path');
const { getTenantContext } = require('../utils/tenantRequestContext');
const { normalizeWhatsAppPhone, maskWhatsAppPhone } = require('../utils/whatsappPhone');
const whatsappCloud = require('../services/whatsappCloudService');
const whatsappNotificationService = require('../services/whatsappNotificationService');
const { isOrg004WhatsAppShareUser } = require('../middlewares/org004WhatsAppShare');

const ALLOWED_SHARE_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);

const ALLOWED_SHARE_EXTENSIONS = new Set(['.pdf', '.xlsx', '.xls']);
const MAX_SHARE_BYTES = Number(process.env.WHATSAPP_DOCUMENT_MAX_BYTES || 16 * 1024 * 1024);

function currentUserId(req) {
  return req.user?.user_id || null;
}

function resolveMimeType(file) {
  const mime = String(file?.mimetype || '').toLowerCase().trim();
  if (ALLOWED_SHARE_MIME_TYPES.has(mime)) return mime;
  const ext = path.extname(String(file?.originalname || '')).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.xlsx') {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (ext === '.xls') return 'application/vnd.ms-excel';
  return null;
}

async function getStatus(req, res) {
  try {
    const userId = currentUserId(req);
    const profile = userId
      ? await whatsappNotificationService.getUserWhatsAppProfile(userId)
      : null;
    return res.json({
      success: true,
      data: {
        cloud: whatsappCloud.getConfigStatus(),
        documentShareEnabled: isOrg004WhatsAppShareUser(req.user),
        profile: profile
          ? {
              phone: profile.whatsapp_phone || '',
              phoneMasked: maskWhatsAppPhone(profile.whatsapp_phone),
              optedIn: !!profile.whatsapp_opted_in,
              optedOn: profile.whatsapp_opted_on,
              fallbackPhone: profile.phone || '',
            }
          : null,
      },
    });
  } catch (error) {
    console.error('[WhatsApp] getStatus:', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function updateProfile(req, res) {
  try {
    const userId = currentUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User authentication required' });
    }
    const ctx = getTenantContext() || {};
    const row = await whatsappNotificationService.upsertProfile({
      userId,
      orgId: req.user?.org_id || ctx.registryOrgId,
      phone: req.body?.phone,
      optedIn: req.body?.optedIn,
    });
    return res.json({
      success: true,
      message: row.whatsapp_opted_in
        ? 'WhatsApp notifications enabled'
        : 'WhatsApp notifications disabled',
      data: {
        phone: row.whatsapp_phone || '',
        phoneMasked: maskWhatsAppPhone(row.whatsapp_phone),
        optedIn: !!row.whatsapp_opted_in,
        optedOn: row.whatsapp_opted_on,
      },
    });
  } catch (error) {
    console.error('[WhatsApp] updateProfile:', error.message);
    return res.status(400).json({ success: false, message: error.message });
  }
}

async function sendTest(req, res) {
  try {
    const userId = currentUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User authentication required' });
    }
    const result = await whatsappNotificationService.sendToUser({
      userId,
      title: req.body?.title || 'Test WhatsApp notification',
      body: req.body?.body || 'WhatsApp is connected to Asset Lifecycle. You will receive maintenance and approval alerts here.',
      data: { type: 'test' },
      notificationType: 'test_notification',
    });
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.reason || result.error || 'Failed to send WhatsApp test',
        data: result,
      });
    }
    return res.json({
      success: true,
      message: 'WhatsApp test message sent',
      data: result,
    });
  } catch (error) {
    console.error('[WhatsApp] sendTest:', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function listMessages(req, res) {
  try {
    const userId = currentUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User authentication required' });
    }
    const rows = await whatsappNotificationService.listMessages(userId, req.query?.limit);
    return res.json({ success: true, data: { messages: rows } });
  } catch (error) {
    console.error('[WhatsApp] listMessages:', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
}

/**
 * ORG004-only: upload a PDF/Excel report to WhatsApp media API and send it
 * as a document message to the recipient phone number.
 */
async function shareDocument(req, res) {
  try {
    const userId = currentUserId(req);
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User authentication required' });
    }
    if (!isOrg004WhatsAppShareUser(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'WhatsApp document sharing is only available for organization ORG004.',
      });
    }
    if (!whatsappCloud.isConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'WhatsApp Cloud API is not configured on the server.',
      });
    }

    const phone = normalizeWhatsAppPhone(req.body?.phone || req.body?.to);
    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid WhatsApp mobile number with country code.',
      });
    }

    const file = req.file;
    if (!file?.buffer?.length) {
      return res.status(400).json({
        success: false,
        message: 'A PDF or Excel document is required.',
      });
    }
    if (file.buffer.length > MAX_SHARE_BYTES) {
      return res.status(400).json({
        success: false,
        message: `Document exceeds the maximum size of ${Math.floor(MAX_SHARE_BYTES / (1024 * 1024))} MB.`,
      });
    }

    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    if (!ALLOWED_SHARE_EXTENSIONS.has(ext)) {
      return res.status(400).json({
        success: false,
        message: 'Only PDF (.pdf) and Excel (.xlsx, .xls) files can be shared.',
      });
    }

    const mimeType = resolveMimeType(file);
    if (!mimeType || !ALLOWED_SHARE_MIME_TYPES.has(mimeType)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported file type. Use PDF or Excel.',
      });
    }

    const reportName = String(req.body?.reportName || file.originalname || 'RIO Report').slice(0, 200);
    const filename = String(file.originalname || `report${ext}`).replace(/[^\w.\- ()]/g, '_').slice(0, 200);
    const caption = String(
      req.body?.caption || `RIO Asset Lifecycle report: ${reportName}`,
    ).slice(0, 1024);

    const upload = await whatsappCloud.uploadMedia({
      buffer: file.buffer,
      mimeType,
      filename,
    });
    if (!upload.success) {
      return res.status(502).json({
        success: false,
        message: upload.message || upload.reason || 'Failed to upload document to WhatsApp.',
        data: { error: upload.error || null },
      });
    }

    const send = await whatsappCloud.sendDocumentMessage({
      to: phone,
      mediaId: upload.mediaId,
      filename,
      caption,
    });
    if (!send.success) {
      return res.status(502).json({
        success: false,
        message: send.message || send.reason || 'Failed to send WhatsApp document.',
        data: { mediaId: upload.mediaId, error: send.error || null },
      });
    }

    const wamid = send.data?.messages?.[0]?.id || null;
    const ctx = getTenantContext() || {};
    try {
      await whatsappNotificationService.logMessage({
        messageId: `doc_${Date.now()}_${userId}`,
        userId,
        orgId: req.user?.org_id || ctx.registryOrgId || null,
        direction: 'out',
        phone,
        notificationType: 'document_share',
        title: reportName,
        body: caption,
        payload: {
          filename,
          mimeType,
          reportKey: req.body?.reportKey || null,
          size: file.buffer.length,
        },
        wamid,
        templateName: null,
        status: 'sent',
      });
    } catch (logError) {
      console.warn('[WhatsApp] shareDocument log skipped:', logError.message);
    }

    return res.json({
      success: true,
      message: 'Document shared via WhatsApp successfully.',
      data: {
        wamid,
        mediaId: upload.mediaId,
        phoneMasked: maskWhatsAppPhone(phone),
        filename,
        reportName,
      },
    });
  } catch (error) {
    console.error('[WhatsApp] shareDocument:', error.message);
    return res.status(500).json({ success: false, message: error.message || 'Failed to share document' });
  }
}

module.exports = {
  getStatus,
  updateProfile,
  sendTest,
  listMessages,
  shareDocument,
};
