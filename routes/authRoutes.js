const express = require('express');
const authController = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email || '').toLowerCase()}`,
  message: 'Too many authentication attempts. Please wait a few minutes and try again.'
});

const otpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email || '').toLowerCase()}`,
  message: 'Too many verification requests. Please wait a few minutes before trying again.'
});

router.post('/register', otpLimiter, authController.register);
router.post('/verify-email-otp', otpLimiter, authController.verifyRegistrationOtp);
router.post('/resend-otp', otpLimiter, authController.resendOtp);
router.post('/login', authLimiter, authController.login);
router.post('/forgot-password', otpLimiter, authController.forgotPassword);
router.post('/verify-reset-otp', otpLimiter, authController.verifyResetOtp);
router.post('/reset-password', otpLimiter, authController.resetPassword);
router.post('/logout', authController.logout);
router.get('/me', requireAuth, authController.me);

module.exports = router;
