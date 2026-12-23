const express = require('express');
const adminController = require('../controllers/adminController');
const { requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(requireRole('admin'));

router.get('/stats', adminController.getStats);
router.get('/users', adminController.getUsers);
router.patch('/users/:id/status', adminController.updateUserStatus);
router.get('/donations', adminController.getAllDonations);
router.patch('/donations/:id/cancel', adminController.cancelDonationByAdmin);
router.get('/requests', adminController.getAllRequests);
router.get('/logs', adminController.getActivityLogs);

module.exports = router;
