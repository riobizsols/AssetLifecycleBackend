const express = require('express');
const router = express.Router();
const { protect } = require('../middlewares/authMiddleware');
const ctrl = require('../controllers/inventoryCategoryController');

router.use(protect);

router.get('/', ctrl.listCategories);
router.get('/:catId', ctrl.getCategory);
router.post('/', ctrl.createCategory);
router.put('/:catId', ctrl.updateCategory);
router.delete('/:catId', ctrl.deleteCategory);

module.exports = router;
