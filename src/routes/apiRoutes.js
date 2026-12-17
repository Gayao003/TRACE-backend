const express = require("express");
const { requireAuth } = require("../middleware/authMiddleware");
const healthController = require("../controllers/healthController");
const stationController = require("../controllers/stationController");
const transactionController = require("../controllers/transactionController");

const router = express.Router();

// Public health check (no database data exposed)
router.get("/health", healthController.getHealth);

// Authenticated read-only VeloxHQ endpoints
router.get("/velox-health", requireAuth, healthController.getVeloxHealth);
router.get("/test-connection", requireAuth, healthController.testConnection);
router.get("/stations", requireAuth, stationController.listStations);
router.post("/cash-transactions", requireAuth, transactionController.generateCashTransactions);
router.post("/cashless-transactions", requireAuth, transactionController.generateCashlessTransactions);
router.post("/credit-transactions", requireAuth, transactionController.generateCreditTransactions);
router.post("/meter-reading", requireAuth, transactionController.generateMeterReading);

module.exports = router;
