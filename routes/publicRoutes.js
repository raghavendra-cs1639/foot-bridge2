const express = require('express');
const publicController = require('../controllers/publicController');

const router = express.Router();

router.get('/stats', publicController.getPublicStats);
router.get('/featured-donations', publicController.getFeaturedDonations);
router.post('/contact', publicController.submitContactMessage);

module.exports = router;
