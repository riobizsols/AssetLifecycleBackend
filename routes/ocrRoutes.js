const express = require('express');
const multer = require('multer');
const { protect } = require('../middlewares/authMiddleware');
const ctrl = require('../controllers/ocrController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const router = express.Router();
router.use(protect);
router.get('/status', ctrl.status);
router.post('/sticker', upload.single('file'), ctrl.extract);

module.exports = router;
