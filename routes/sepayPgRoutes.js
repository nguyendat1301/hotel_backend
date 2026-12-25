const express = require("express");
const router = express.Router();

const verifyToken = require("../middleware/auth");
const { sepayCreateLimiter, sepayIpnLimiter } = require("../middleware/rateLimiter");
const sepayPgController = require("../controllers/sepayPgController");

router.post("/create", verifyToken, sepayCreateLimiter, sepayPgController.createCheckout);
router.post("/ipn", sepayIpnLimiter, sepayPgController.handleIpn);
router.get("/result", sepayPgController.getPaymentResult);

module.exports = router;
