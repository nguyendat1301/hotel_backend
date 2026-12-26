const express = require("express");
const router = express.Router();
const bookingController = require("../controllers/bookingController");
const verifyToken = require("../middleware/auth");
const requireRole = require("../middleware/requireRole");

router.get("/available-rooms", bookingController.getAvailableRooms);
router.get("/dashboard/report", verifyToken, requireRole(['admin']), bookingController.getDashboardReport);
router.get("/my-bookings", verifyToken, bookingController.getMyBookings);
router.post("/", verifyToken, bookingController.createBooking);
router.get("/", verifyToken, requireRole(['admin']), bookingController.getBookings);
router.get("/:id/payment-instructions", verifyToken, bookingController.getPaymentInstructions);
router.put("/:id/status", verifyToken, bookingController.updateBookingStatus);
router.post("/:id/pay-full", verifyToken, requireRole(['admin']), bookingController.payFullRemaining);
router.post("/:id/payments/:paymentId/confirm", verifyToken, requireRole(['admin']), bookingController.confirmPayment);
router.post("/:id/payments/:paymentId/reject", verifyToken, requireRole(['admin']), bookingController.rejectPayment);
router.delete("/:id", verifyToken, requireRole(['admin']), bookingController.deleteBooking);

module.exports = router;
