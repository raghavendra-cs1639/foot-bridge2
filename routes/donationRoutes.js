const express = require('express');
const donationController = require('../controllers/donationController');
const { requireRole } = require('../middleware/auth');
const { handleFoodImageUpload } = require('../middleware/upload');

const router = express.Router();

// Donor's own donations (must come before /:id)
router.get('/my', requireRole('donor'), donationController.getDonorDonations);

// Public & NGO browsable available donations
router.get('/', donationController.getAvailableDonations);
router.get('/:id', donationController.getDonationById);

// Donor CRUD routes
router.post('/', requireRole('donor'), handleFoodImageUpload, donationController.createDonation);
router.put('/:id', requireRole('donor'), handleFoodImageUpload, donationController.updateDonation);
router.patch('/:id/cancel', requireRole('donor'), donationController.cancelDonation);
router.delete('/:id', requireRole('donor'), donationController.deleteDonation);

module.exports = router;
