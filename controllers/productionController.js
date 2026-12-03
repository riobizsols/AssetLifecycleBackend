const model = require('../models/productionModel');
const { getEffectiveListContext } = require('../utils/acmAccess');

const orgFrom = (req) => getEffectiveListContext(req).orgId || req.user?.org_id || null;
const userFrom = (req) => req.user?.user_id || req.user?.id || null;

const ok = (res, data) => res.json({ success: true, data });
const fail = (res, err, code = 400) => {
  console.error('[Production]', err.message);
  return res.status(code).json({ success: false, error: err.message || 'Request failed' });
};

const withOrg = (handler, errorCode = 400) => async (req, res) => {
  try {
    await handler(req, res, { org_id: orgFrom(req), user_id: userFrom(req) });
  } catch (err) {
    fail(res, err, errorCode);
  }
};

/* Shifts */
exports.listShifts = withOrg(async (req, res, ctx) => {
  ok(res, await model.listShifts(ctx.org_id));
}, 500);

exports.createShift = withOrg(async (req, res, ctx) => {
  ok(res, await model.createShift({ ...req.body, ...ctx }));
});

exports.updateShift = withOrg(async (req, res, ctx) => {
  ok(res, await model.updateShift(req.params.shiftId, { ...req.body, ...ctx }));
});

exports.deleteShift = withOrg(async (req, res, ctx) => {
  ok(res, await model.deleteShift(req.params.shiftId, ctx.org_id));
});

/* Lines */
exports.listLines = withOrg(async (req, res, ctx) => {
  ok(res, await model.listLines(ctx.org_id));
}, 500);

exports.getLine = withOrg(async (req, res, ctx) => {
  const line = await model.getLine(req.params.lineId, ctx.org_id);
  if (!line) return fail(res, new Error('Line not found'), 404);
  ok(res, line);
}, 500);

exports.createLine = withOrg(async (req, res, ctx) => {
  ok(res, await model.createLine({ ...req.body, ...ctx }));
});

exports.updateLine = withOrg(async (req, res, ctx) => {
  ok(res, await model.updateLine(req.params.lineId, { ...req.body, ...ctx }));
});

exports.deleteLine = withOrg(async (req, res, ctx) => {
  ok(res, await model.deleteLine(req.params.lineId, ctx.org_id));
});

exports.listProductionLineMachines = withOrg(async (req, res, ctx) => {
  ok(res, await model.listProductionLineMachines(ctx.org_id));
}, 500);

/* Mach avail */
exports.listMachAvail = withOrg(async (req, res, ctx) => {
  ok(res, await model.listMachAvail({
    orgId: ctx.org_id,
    assetId: req.query.asset_id,
    from: req.query.from,
    to: req.query.to,
  }));
}, 500);

exports.createMachAvail = withOrg(async (req, res, ctx) => {
  ok(res, await model.createMachAvail({ ...req.body, ...ctx }));
});

exports.updateMachAvail = withOrg(async (req, res, ctx) => {
  ok(res, await model.updateMachAvail(req.params.id, { ...req.body, ...ctx }));
});

exports.deleteMachAvail = withOrg(async (req, res, ctx) => {
  ok(res, await model.deleteMachAvail(req.params.id, ctx.org_id));
});

/* Production data */
exports.listProductionData = withOrg(async (req, res, ctx) => {
  ok(res, await model.listProductionData({
    orgId: ctx.org_id,
    assetId: req.query.asset_id,
    from: req.query.from,
    to: req.query.to,
    shiftId: req.query.shift_id,
  }));
}, 500);

exports.upsertProductionData = withOrg(async (req, res, ctx) => {
  ok(res, await model.upsertProductionData({ ...req.body, ...ctx }));
});

exports.deleteProductionData = withOrg(async (req, res, ctx) => {
  ok(res, await model.deleteProductionData(req.params.pdId, ctx.org_id));
});

/* Reports */
exports.dayWiseReport = withOrg(async (req, res, ctx) => {
  ok(res, await model.dayWiseReport({
    orgId: ctx.org_id,
    from: req.query.from,
    to: req.query.to,
    assetId: req.query.asset_id,
    lineId: req.query.line_id,
  }));
}, 500);

exports.shiftWiseReport = withOrg(async (req, res, ctx) => {
  ok(res, await model.shiftWiseReport({
    orgId: ctx.org_id,
    date: req.query.date,
    assetId: req.query.asset_id,
    lineId: req.query.line_id,
  }));
}, 500);

/* Dashboard */
exports.getDashboard = withOrg(async (req, res, ctx) => {
  ok(res, await model.getDashboard({
    orgId: ctx.org_id,
    lineId: req.query.line_id,
    date: req.query.date,
    shiftId: req.query.shift_id,
  }));
}, 500);
