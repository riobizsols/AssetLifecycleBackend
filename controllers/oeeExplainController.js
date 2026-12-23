const { getEffectiveListContext } = require('../utils/acmAccess');
const oeeExplainService = require('../services/oeeExplainService');

const orgFrom = (req) => getEffectiveListContext(req).orgId || req.user?.org_id || null;
const userFrom = (req) => req.user?.user_id || req.user?.id || null;

exports.status = async (req, res) => {
  try {
    const data = await oeeExplainService.getExplainStatus();
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message || 'Failed to read AI status' });
  }
};

exports.explain = async (req, res) => {
  try {
    if (req.body && JSON.stringify(req.body).length > 4000) {
      return res.status(400).json({ success: false, error: 'Request is too large' });
    }
    const data = await oeeExplainService.explainOee({
      orgId: orgFrom(req),
      userId: userFrom(req),
      body: req.body || {},
    });
    res.json({ success: true, data });
  } catch (err) {
    const status = err.status || 500;
    console.error('[oeeExplain]', err.message);
    res.status(status).json({
      success: false,
      error: err.message || 'Failed to explain metric',
    });
  }
};
