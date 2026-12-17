const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/supplierController');
const { protect } = require('../middlewares/authMiddleware');

router.use(protect);

router.get('/', ctrl.list);
router.get('/by-item/:itemsId', ctrl.listForItem);
router.put('/by-item/:itemsId', ctrl.setForItem);
router.get('/:id', ctrl.getById);
router.post('/', ctrl.create);
router.put('/:id', ctrl.update);
router.delete('/:id', ctrl.remove);
router.get('/:id/items', ctrl.listItems);
router.put('/:id/items', ctrl.setItems);

module.exports = router;
