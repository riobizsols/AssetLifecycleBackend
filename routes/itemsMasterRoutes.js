const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/itemsMasterController');
const { protect } = require('../middlewares/authMiddleware');

router.use(protect);

router.get('/meta/types', ctrl.listTypes);
router.post('/meta/types', ctrl.createType);
router.get('/meta/uoms', ctrl.listUoms);
router.post('/meta/uoms', ctrl.createUom);
router.get('/meta/manufacturers', ctrl.listManufacturers);
router.post('/meta/manufacturers', ctrl.createManufacturer);
router.get('/meta/models', ctrl.listModels);
router.post('/meta/models', ctrl.createModel);

router.get('/', ctrl.list);
router.get('/:id', ctrl.getById);
router.post('/', ctrl.create);
router.put('/:id', ctrl.update);
router.delete('/:id', ctrl.remove);

module.exports = router;
