const express = require('express');
const multer = require('multer');
const router = express.Router();
const { protect } = require('../middlewares/authMiddleware');
const { requireOrg004WhatsAppShare } = require('../middlewares/org004WhatsAppShare');
const whatsappController = require('../controllers/whatsappController');

const MAX_SHARE_BYTES = Number(process.env.WHATSAPP_DOCUMENT_MAX_BYTES || 16 * 1024 * 1024);

const shareUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SHARE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const name = String(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    const okExt = name.endsWith('.pdf') || name.endsWith('.xlsx') || name.endsWith('.xls');
    const okMime =
      mime === 'application/pdf' ||
      mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      mime === 'application/vnd.ms-excel' ||
      mime === 'application/octet-stream';
    if (okExt && okMime) return cb(null, true);
    return cb(new Error('Only PDF and Excel files are allowed'));
  },
});

router.use(protect);

router.get('/status', whatsappController.getStatus);
router.put('/profile', whatsappController.updateProfile);
router.post('/test', whatsappController.sendTest);
router.get('/messages', whatsappController.listMessages);

// Document sharing is restricted to ORG004 only.
router.post(
  '/share-document',
  requireOrg004WhatsAppShare,
  (req, res, next) => {
    shareUpload.single('file')(req, res, (err) => {
      if (!err) return next();
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? `Document exceeds the maximum size of ${Math.floor(MAX_SHARE_BYTES / (1024 * 1024))} MB.`
        : err.message || 'Invalid upload';
      return res.status(400).json({ success: false, message });
    });
  },
  whatsappController.shareDocument,
);

module.exports = router;
