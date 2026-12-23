const express = require('express');
const profileController = require('../controllers/profileController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth);

router.get('/', profileController.getProfile);
router.patch('/', profileController.updateProfile);
router.patch('/language', profileController.updateLanguage);
router.post('/change-password', profileController.changePassword);

module.exports = router;
