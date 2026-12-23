const express = require('express');
const router = express.Router();
const { protect } = require('../middlewares/authMiddleware');
const voiceAssistantController = require('../controllers/voiceAssistantController');

// Available to all authenticated RIO tenants (not ORG004-only)
router.post('/intent', protect, voiceAssistantController.detectIntent);
router.post('/ask', protect, voiceAssistantController.ask);
router.post('/cm/draft', protect, voiceAssistantController.draftCm);
router.post('/cm/confirm', protect, voiceAssistantController.confirmCm);
router.get('/assets/search', protect, voiceAssistantController.searchAssets);

module.exports = router;
