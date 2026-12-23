const rioAssistantService = require('../services/rioAssistantService');

function ok(res, data, status = 200) {
  return res.status(status).json({ success: true, data });
}

function fail(res, error, status = 400) {
  return res.status(status).json({
    success: false,
    error: error?.message || String(error || 'Request failed'),
  });
}

function userCtx(req) {
  return {
    userId: req.user?.user_id,
    empIntId: req.user?.emp_int_id,
    orgId: req.user?.org_id || req.headers['x-org-id'] || null,
    branchId: req.user?.branch_id || null,
    hasSuperAccess: Boolean(req.user?.hasSuperAccess || req.user?.is_super_admin),
  };
}

/** POST /api/rio-assistant/chat */
exports.chat = async (req, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    const action = req.body?.action || null;
    if (!message && !action) {
      return fail(res, new Error('message or action is required'));
    }

    const data = await rioAssistantService.handleChat({
      message,
      action,
      lang: req.body?.lang || req.body?.language || null,
      assetId: req.body?.asset_id || req.body?.selected_asset_id || null,
      choiceBranchId: req.body?.branch_id || req.body?.selected_branch_id || null,
      deptId: req.body?.dept_id || req.body?.selected_dept_id || null,
      employeeId: req.body?.employee_id || null,
      empIntIdChoice: req.body?.emp_int_id || req.body?.employee_int_id || null,
      assetAssignId: req.body?.asset_assign_id || null,
      reasonId: req.body?.reason_id || null,
      draft: req.body?.draft || null,
      pendingIntent: req.body?.pending_intent || null,
      userCtx: userCtx(req),
    });

    return ok(res, data, action === 'confirm_cm' ? 201 : 200);
  } catch (err) {
    console.error('[RIO AI] chat failed:', err);
    return fail(res, err, 500);
  }
};

/** GET /api/rio-assistant/suggestions */
exports.suggestions = async (_req, res) => {
  try {
    return ok(res, {
      suggestions: rioAssistantService.QUICK_SUGGESTIONS,
      guides: rioAssistantService.NAV_GUIDES.map((g) => ({
        id: g.id,
        title: g.title,
        path: g.path,
        how: g.how,
      })),
    });
  } catch (err) {
    return fail(res, err, 500);
  }
};
