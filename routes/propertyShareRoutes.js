const express = require("express");
const router = express.Router();
const { protect } = require("../middlewares/authMiddleware");
const {
  createPropertyShare,
  exportSelectedProperties,
  getSharedPropertyView,
} = require("../controllers/propertyShareController");

router.post("/export", protect, exportSelectedProperties);
router.get("/:token", getSharedPropertyView);
router.post("/", protect, createPropertyShare);

module.exports = router;
