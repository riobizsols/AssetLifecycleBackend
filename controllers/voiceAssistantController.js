const voiceAssistantService = require('../services/voiceAssistantService');
const assistantLanguage = require('../services/assistantLanguage');

function ok(res, data, status = 200) {
  return res.status(status).json({ success: true, data });
}

function fail(res, error, status = 400) {
  return res.status(status).json({
    success: false,
    error: error?.message || String(error || 'Request failed'),
  });
}

function ctx(req) {
  return {
    userId: req.user?.user_id,
    empIntId: req.user?.emp_int_id,
    orgId: req.user?.org_id || req.headers['x-org-id'] || null,
  };
}

/** POST /api/voice/intent — classify transcript */
exports.detectIntent = async (req, res) => {
  try {
    const transcript = String(req.body?.transcript || '').trim();
    if (!transcript) return fail(res, new Error('transcript is required'));
    return ok(res, {
      transcript,
      ...voiceAssistantService.detectIntent(transcript),
    });
  } catch (err) {
    return fail(res, err, 500);
  }
};

/** POST /api/voice/ask — talk to asset / Q&A */
exports.ask = async (req, res) => {
  try {
    const transcript = String(req.body?.transcript || '').trim();
    if (!transcript) return fail(res, new Error('transcript is required'));
    const lang = assistantLanguage.detectLang(transcript, req.body?.lang || req.body?.language);
    const bridged = assistantLanguage.bridgeForIntent(transcript);
    const { orgId } = ctx(req);
    const result = await voiceAssistantService.handleAsk({
      transcript: bridged || transcript,
      assetId: req.body?.asset_id || null,
      orgId,
    });
    if (lang === 'ta' && result?.spoken_reply) {
      result.spoken_reply = assistantLanguage.localizeAssetAskReply(result.spoken_reply);
      if (result.message) {
        result.message = assistantLanguage.localizeAssetAskReply(result.message);
      }
    }
    result.lang = lang;
    return ok(res, result);
  } catch (err) {
    console.error('[Voice] ask failed:', err);
    return fail(res, err, 500);
  }
};

/** POST /api/voice/cm/draft — build corrective maintenance draft from speech */
exports.draftCm = async (req, res) => {
  try {
    const transcript = String(req.body?.transcript || '').trim();
    if (!transcript) return fail(res, new Error('transcript is required'));
    const lang = assistantLanguage.detectLang(transcript, req.body?.lang || req.body?.language);
    const bridged = assistantLanguage.bridgeForIntent(transcript);
    const { userId, empIntId, orgId } = ctx(req);
    const result = await voiceAssistantService.buildCmDraft({
      transcript: bridged || transcript,
      assetId: req.body?.asset_id || null,
      orgId,
      userId,
      empIntId,
    });
    if (lang === 'ta') {
      if (result.confirm_prompt) {
        result.confirm_prompt = assistantLanguage.buildTamilReply(
          'create_cm',
          result.confirm_prompt,
        );
      }
      if (result.message) {
        result.message = assistantLanguage.localizeAssetAskReply(result.message);
      }
      if (result.error) {
        result.error = assistantLanguage.localizeAssetAskReply(result.error);
      }
    }
    result.lang = lang;
    return ok(res, result);
  } catch (err) {
    console.error('[Voice] cm draft failed:', err);
    return fail(res, err, 500);
  }
};

/** POST /api/voice/cm/confirm — create breakdown/CM after user confirms */
exports.confirmCm = async (req, res) => {
  try {
    const draft = req.body?.draft;
    if (!draft) return fail(res, new Error('draft is required'));
    const { userId, empIntId, orgId } = ctx(req);
    const result = await voiceAssistantService.confirmCmCreate(draft, {
      userId,
      empIntId,
      orgId,
    });
    return ok(res, result, 201);
  } catch (err) {
    console.error('[Voice] cm confirm failed:', err);
    return fail(res, err, 500);
  }
};

/** GET /api/voice/assets/search?q= */
exports.searchAssets = async (req, res) => {
  try {
    const q = String(req.query?.q || '').trim();
    if (!q) return ok(res, []);
    const { orgId } = ctx(req);
    const rows = await voiceAssistantService.searchAssetsByPhrase(q, { orgId, limit: 12 });
    return ok(res, rows);
  } catch (err) {
    return fail(res, err, 500);
  }
};
