const express = require('express');
const requestController = require('../controllers/requestController');
const { requireRole } = require('../middleware/auth');

const router = express.Router();

// NGO routes
router.post('/', requireRole('ngo'), requestController.createRequest);
router.get('/ngo', requireRole('ngo'), requestController.getNgoRequests);
router.post('/:id/report-issue', requireRole('ngo'), requestController.reportPickupIssue);

// Donor routes
router.get('/donor', requireRole('donor'), requestController.getDonorRequests);
router.patch('/:id/accept', requireRole('donor'), requestController.acceptRequest);
router.patch('/:id/reject', requireRole('donor'), requestController.rejectRequest);
router.patch('/:id/pickup-instructions', requireRole('donor'), requestController.updatePickupInstructions);

// Shared routes (ownership strictly verified inside controller)
router.get('/:id', requireRole('donor', 'ngo', 'admin'), requestController.getRequestDetails);
router.patch('/:id/status', requireRole('donor', 'ngo'), requestController.updateRequestStatus);
router.get('/:id/messages', requireRole('donor', 'ngo', 'admin'), requestController.getRequestMessages);
router.post('/:id/messages', requireRole('donor', 'ngo'), requestController.postRequestMessage);

module.exports = router;
