const express = require('express');
const router = express.Router();
const { protect } = require('../middlewares/authMiddleware');
const ctrl = require('../controllers/inventorySubCategoryController');

router.use(protect);

router.get('/', ctrl.listSubCategories);
router.get('/:subcatId', ctrl.getSubCategory);
router.post('/', ctrl.createSubCategory);
router.put('/:subcatId', ctrl.updateSubCategory);
router.delete('/:subcatId', ctrl.deleteSubCategory);

module.exports = router;
