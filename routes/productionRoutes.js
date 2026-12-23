const express = require('express');
const router = express.Router();
const { protect } = require('../middlewares/authMiddleware');
const ctrl = require('../controllers/productionController');
const oeeExplainCtrl = require('../controllers/oeeExplainController');

router.use(protect);

router.get('/shifts', ctrl.listShifts);
router.post('/shifts', ctrl.createShift);
router.put('/shifts/:shiftId', ctrl.updateShift);
router.delete('/shifts/:shiftId', ctrl.deleteShift);

router.get('/lines', ctrl.listLines);
router.get('/line-machines', ctrl.listProductionLineMachines);
router.get('/lines/:lineId', ctrl.getLine);
router.post('/lines', ctrl.createLine);
router.put('/lines/:lineId', ctrl.updateLine);
router.delete('/lines/:lineId', ctrl.deleteLine);

router.get('/mach-avail', ctrl.listMachAvail);
router.post('/mach-avail', ctrl.createMachAvail);
router.put('/mach-avail/:id', ctrl.updateMachAvail);
router.delete('/mach-avail/:id', ctrl.deleteMachAvail);

router.get('/production-data', ctrl.listProductionData);
router.post('/production-data', ctrl.upsertProductionData);
router.put('/production-data/:pdId', (req, res, next) => {
  req.body = { ...req.body, pd_id: req.params.pdId };
  return ctrl.upsertProductionData(req, res, next);
});
router.delete('/production-data/:pdId', ctrl.deleteProductionData);

router.get('/reports/day-wise', ctrl.dayWiseReport);
router.get('/reports/shift-wise', ctrl.shiftWiseReport);

router.get('/dashboard', ctrl.getDashboard);

router.get('/oee/explain/status', oeeExplainCtrl.status);
router.post('/oee/explain', oeeExplainCtrl.explain);

module.exports = router;
