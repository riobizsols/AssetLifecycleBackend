const express = require('express');
const { protect } = require('../middlewares/authMiddleware');
const rioAssistantController = require('../controllers/rioAssistantController');

const router = express.Router();

router.use(protect);

router.post('/chat', rioAssistantController.chat);
router.get('/suggestions', rioAssistantController.suggestions);

module.exports = router;
