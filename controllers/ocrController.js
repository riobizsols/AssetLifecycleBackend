const ocrService = require('../services/ocrService');

exports.status = async (req, res) => {
  try {
    const data = await ocrService.getOcrStatus();
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message || 'Failed to read OCR status' });
  }
};

exports.extract = async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, error: 'Image file is required' });
    }
    const data = await ocrService.extractFromImageBuffer(req.file.buffer, req.file.originalname);
    res.json({ success: true, data });
  } catch (err) {
    const status = err.status || 500;
    console.error('[ocr]', err.message);
    res.status(status).json({ success: false, error: err.message || 'OCR failed' });
  }
};
