const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/auth');
const controller = require('../controllers/aiBookingDraftController');

router.use(verifyToken);
router.post('/booking-drafts', controller.create);
router.get('/booking-drafts/:id', controller.getOne);
router.post('/booking-drafts/:id/confirm', controller.confirm);
router.post('/booking-drafts/:id/cancel', controller.cancel);
router.post('/booking-proposals/:id/confirm', controller.confirmProposal);

module.exports = router;
