const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { ROLE_DASHBOARD_MAP } = require('../middleware/auth');
const {
  cleanText,
  isValidEmail,
  validatePasswordStrength,
  validateRegistrationPayload
} = require('../middleware/validation');
const { isSmtpConfigured, sendOtpEmail } = require('../utils/mailer');
const { issueEmailOtp, verifyEmailOtp } = require('../utils/otpService');
const { invalidateUserSessions } = require('../utils/notificationService');

// Uniform resend cooldown tracker (prevents leaking account existence on password reset resend)
const resendCooldownMap = new Map();
const UNIFORM_RESEND_COOLDOWN_MS = 60 * 1000;

function checkUniformCooldown(key) {
  const until = resendCooldownMap.get(key) || 0;
  const remainingMs = until - Date.now();
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}

function setUniformCooldown(key) {
  resendCooldownMap.set(key, Date.now() + UNIFORM_RESEND_COOLDOWN_MS);
}

function sanitizeUser(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    phone: row.phone,
    organization_name: row.organization_name,
    donor_type: row.donor_type,
    ngo_registration_no: row.ngo_registration_no,
    address: row.address,
    city: row.city,
    village_town: row.village_town,
    district: row.district,
    state: row.state,
    pin_code: row.pin_code,
    is_active: Boolean(row.is_active),
    email_verified: Boolean(row.email_verified),
    is_demo: Boolean(row.is_demo),
    preferred_language: row.preferred_language || 'en',
    created_at: row.created_at
  };
}

function saveSession(req, userId, role) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((regenErr) => {
      if (regenErr) return reject(regenErr);
      req.session.userId = userId;
      req.session.role = role;
      req.session.save((saveErr) => {
        if (saveErr) return reject(saveErr);
        return resolve();
      });
    });
  });
}

function mapOtpFailure(result) {
  switch (result.reason) {
    case 'FORMAT':
      return { status: 400, code: 'OTP_INVALID_FORMAT', message: 'Please enter a valid 6-digit numeric OTP.' };
    case 'EXPIRED':
      return { status: 400, code: 'OTP_EXPIRED', message: 'This OTP has expired. Please request a new verification code.' };
    case 'MAX_ATTEMPTS':
      return {
        status: 400,
        code: 'OTP_MAX_ATTEMPTS',
        message: 'Too many incorrect OTP attempts. Please request a new verification code.'
      };
    case 'INVALID':
      return {
        status: 400,
        code: 'OTP_INCORRECT',
        message: `Incorrect OTP. ${result.remainingAttempts} attempt(s) remaining.`
      };
    default:
      return {
        status: 400,
        code: 'OTP_NOT_FOUND',
        message: 'No active verification code found. Please request a new OTP.'
      };
  }
}

async function register(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const { error, data } = validateRegistrationPayload(req.body);
    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    if (!isSmtpConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'Email verification service is not configured on the server. Please configure SMTP settings in .env.'
      });
    }

    await connection.beginTransaction();

    const [existing] = await connection.query(
      'SELECT id, email_verified FROM users WHERE email = ? FOR UPDATE',
      [data.email]
    );
    if (existing.length > 0 && existing[0].email_verified) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists.'
      });
    }

    const passwordHash = await bcrypt.hash(data.password, 12);
    let userId;

    if (existing.length > 0) {
      userId = existing[0].id;
      await connection.query(
        `UPDATE users SET
           full_name = ?, password_hash = ?, role = ?, phone = ?, organization_name = ?,
           donor_type = ?, ngo_registration_no = ?, address = ?, city = ?, village_town = ?,
           district = ?, state = ?, pin_code = ?, preferred_language = ?, is_active = 1, is_demo = 0
         WHERE id = ?`,
        [
          data.full_name,
          passwordHash,
          data.role,
          data.phone,
          data.organization_name,
          data.donor_type,
          data.ngo_registration_no,
          data.address,
          data.city,
          data.village_town,
          data.district,
          data.state,
          data.pin_code,
          data.preferred_language,
          userId
        ]
      );
    } else {
      const [result] = await connection.query(
        `INSERT INTO users (
          full_name, email, password_hash, role, phone, organization_name,
          donor_type, ngo_registration_no, address, city, village_town,
          district, state, pin_code, is_active, email_verified, is_demo, preferred_language
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?)`,
        [
          data.full_name,
          data.email,
          passwordHash,
          data.role,
          data.phone,
          data.organization_name,
          data.donor_type,
          data.ngo_registration_no,
          data.address,
          data.city,
          data.village_town,
          data.district,
          data.state,
          data.pin_code,
          data.preferred_language
        ]
      );
      userId = result.insertId;
    }

    const otpResult = await issueEmailOtp(connection, {
      userId,
      email: data.email,
      purpose: 'register'
    });

    if (otpResult.cooldownSeconds) {
      await connection.rollback();
      return res.status(429).json({
        success: false,
        message: `Please wait ${otpResult.cooldownSeconds} seconds before requesting another OTP.`,
        retryAfterSeconds: otpResult.cooldownSeconds
      });
    }

    await sendOtpEmail({
      to: data.email,
      fullName: data.full_name,
      otp: otpResult.otp,
      purpose: 'register'
    });

    await connection.commit();
    setUniformCooldown(`register:${data.email}`);

    return res.status(201).json({
      success: true,
      message: 'Verification OTP sent to your email. Please enter the 6-digit code within 5 minutes to activate your account.',
      data: {
        requiresVerification: true,
        email: data.email,
        expiresInMinutes: otpResult.expiresInMinutes,
        resendCooldownSeconds: otpResult.resendCooldownSeconds
      }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists.'
      });
    }
    return next(err);
  } finally {
    connection.release();
  }
}

async function verifyRegistrationOtp(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const email = cleanText(req.body.email, 160).toLowerCase();
    const otp = cleanText(req.body.otp, 12);

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    await connection.beginTransaction();

    const [users] = await connection.query('SELECT * FROM users WHERE email = ? FOR UPDATE', [email]);
    if (users.length === 0) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Invalid or expired verification code.' });
    }

    const userRow = users[0];
    if (userRow.email_verified) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'This email is already verified. Please log in.'
      });
    }

    const verifyResult = await verifyEmailOtp(connection, {
      email,
      purpose: 'register',
      otp
    });

    if (!verifyResult.ok) {
      await connection.commit();
      const mapped = mapOtpFailure(verifyResult);
      return res.status(mapped.status).json({
        success: false,
        code: mapped.code,
        message: mapped.message
      });
    }

    await connection.query('UPDATE users SET email_verified = 1 WHERE id = ?', [userRow.id]);
    const [updatedRows] = await connection.query('SELECT * FROM users WHERE id = ?', [userRow.id]);
    await connection.commit();

    const user = sanitizeUser(updatedRows[0]);
    await saveSession(req, user.id, user.role);

    return res.status(200).json({
      success: true,
      message: 'Email verified successfully! Welcome to FoodBridge.',
      data: {
        user,
        redirectTo: ROLE_DASHBOARD_MAP[user.role] || '/'
      }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function resendOtp(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const email = cleanText(req.body.email, 160).toLowerCase();
    const purpose = cleanText(req.body.purpose, 30) || 'register';

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }
    if (!['register', 'password_reset'].includes(purpose)) {
      return res.status(400).json({ success: false, message: 'Invalid OTP purpose.' });
    }
    if (!isSmtpConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'Email delivery service is not configured on the server.'
      });
    }

    const cooldownKey = `${purpose}:${email}`;
    const uniformCooldownLeft = checkUniformCooldown(cooldownKey);
    if (uniformCooldownLeft > 0) {
      return res.status(429).json({
        success: false,
        message: `Please wait ${uniformCooldownLeft} seconds before requesting another OTP.`,
        retryAfterSeconds: uniformCooldownLeft
      });
    }

    await connection.beginTransaction();

    if (purpose === 'register') {
      const [users] = await connection.query('SELECT id, full_name, email_verified FROM users WHERE email = ? FOR UPDATE', [
        email
      ]);
      if (users.length === 0) {
        await connection.rollback();
        return res.status(404).json({
          success: false,
          message: 'No pending registration found for this email address.'
        });
      }
      if (users[0].email_verified) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: 'This email is already verified. Please log in.'
        });
      }

      const otpResult = await issueEmailOtp(connection, {
        userId: users[0].id,
        email,
        purpose: 'register'
      });
      if (otpResult.cooldownSeconds) {
        await connection.rollback();
        return res.status(429).json({
          success: false,
          message: `Please wait ${otpResult.cooldownSeconds} seconds before requesting another OTP.`,
          retryAfterSeconds: otpResult.cooldownSeconds
        });
      }

      await sendOtpEmail({
        to: email,
        fullName: users[0].full_name,
        otp: otpResult.otp,
        purpose: 'register'
      });
      await connection.commit();
      setUniformCooldown(cooldownKey);

      return res.status(200).json({
        success: true,
        message: 'A new verification OTP has been sent to your email.',
        data: {
          expiresInMinutes: otpResult.expiresInMinutes,
          resendCooldownSeconds: otpResult.resendCooldownSeconds
        }
      });
    }

    // password_reset: never reveal whether email exists
    const [users] = await connection.query(
      'SELECT id, full_name FROM users WHERE email = ? AND email_verified = 1 AND is_active = 1 FOR UPDATE',
      [email]
    );
    if (users.length > 0) {
      const otpResult = await issueEmailOtp(connection, {
        userId: users[0].id,
        email,
        purpose: 'password_reset'
      });
      if (!otpResult.cooldownSeconds) {
        await sendOtpEmail({
          to: email,
          fullName: users[0].full_name,
          otp: otpResult.otp,
          purpose: 'password_reset'
        });
      }
    }

    await connection.commit();
    setUniformCooldown(cooldownKey);

    return res.status(200).json({
      success: true,
      message: 'If an account is registered with this email, a new OTP has been sent.',
      data: {
        expiresInMinutes: 5,
        resendCooldownSeconds: 60
      }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function login(req, res, next) {
  try {
    const email = cleanText(req.body.email, 160).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address and password.'
      });
    }

    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const userRow = rows[0];
    const passwordMatches = await bcrypt.compare(password, userRow.password_hash);
    if (!passwordMatches) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    if (!userRow.is_active) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated by an administrator. Please contact support.'
      });
    }

    if (!userRow.email_verified) {
      return res.status(403).json({
        success: false,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Please verify your email address with the OTP sent to your email before logging in.',
        data: { email: userRow.email }
      });
    }

    const user = sanitizeUser(userRow);
    await saveSession(req, user.id, user.role);

    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      data: {
        user,
        redirectTo: ROLE_DASHBOARD_MAP[user.role] || '/'
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function forgotPassword(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const email = cleanText(req.body.email, 160).toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }
    if (!isSmtpConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'Email delivery service is not configured on the server.'
      });
    }

    const cooldownKey = `password_reset:${email}`;
    const cooldownLeft = checkUniformCooldown(cooldownKey);
    if (cooldownLeft > 0) {
      return res.status(429).json({
        success: false,
        message: `Please wait ${cooldownLeft} seconds before requesting another password reset OTP.`,
        retryAfterSeconds: cooldownLeft
      });
    }

    await connection.beginTransaction();

    const [users] = await connection.query(
      'SELECT id, full_name FROM users WHERE email = ? AND email_verified = 1 AND is_active = 1 FOR UPDATE',
      [email]
    );

    if (users.length > 0) {
      const otpResult = await issueEmailOtp(connection, {
        userId: users[0].id,
        email,
        purpose: 'password_reset'
      });
      if (!otpResult.cooldownSeconds) {
        await sendOtpEmail({
          to: email,
          fullName: users[0].full_name,
          otp: otpResult.otp,
          purpose: 'password_reset'
        });
      }
    }

    await connection.commit();
    setUniformCooldown(cooldownKey);

    return res.status(200).json({
      success: true,
      message: 'If an account is registered with this email, a 6-digit verification OTP has been sent.',
      data: {
        expiresInMinutes: 5,
        resendCooldownSeconds: 60
      }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function verifyResetOtp(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const email = cleanText(req.body.email, 160).toLowerCase();
    const otp = cleanText(req.body.otp, 12);

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    await connection.beginTransaction();

    const [users] = await connection.query(
      'SELECT id FROM users WHERE email = ? AND email_verified = 1 AND is_active = 1 FOR UPDATE',
      [email]
    );

    if (users.length === 0) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired verification code.'
      });
    }

    const verifyResult = await verifyEmailOtp(connection, {
      email,
      purpose: 'password_reset',
      otp
    });

    if (!verifyResult.ok) {
      await connection.commit();
      const mapped = mapOtpFailure(verifyResult);
      return res.status(mapped.status).json({
        success: false,
        code: mapped.code,
        message: mapped.message
      });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');

    await connection.query(
      'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL',
      [users[0].id]
    );
    await connection.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))`,
      [users[0].id, tokenHash]
    );

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'OTP verified. Please enter your new password.',
      data: { resetToken }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function resetPassword(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const email = cleanText(req.body.email, 160).toLowerCase();
    const resetToken = cleanText(req.body.resetToken, 128);
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword = typeof req.body.confirmPassword === 'string' ? req.body.confirmPassword : '';

    if (!isValidEmail(email) || !resetToken) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset session.'
      });
    }

    const strengthErr = validatePasswordStrength(newPassword);
    if (strengthErr) {
      return res.status(400).json({ success: false, message: strengthErr });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match. Please confirm your new password.'
      });
    }

    const tokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');

    await connection.beginTransaction();

    const [tokenRows] = await connection.query(
      `SELECT prt.id, prt.user_id
       FROM password_reset_tokens prt
       INNER JOIN users u ON u.id = prt.user_id
       WHERE prt.token_hash = ?
         AND u.email = ?
         AND u.is_active = 1
         AND prt.used_at IS NULL
         AND prt.expires_at > NOW()
       FOR UPDATE`,
      [tokenHash, email]
    );

    if (tokenRows.length === 0) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset token. Please restart the Forgot Password process.'
      });
    }

    const userId = tokenRows[0].user_id;
    const passwordHash = await bcrypt.hash(newPassword, 12);

    await connection.query(
      'UPDATE users SET password_hash = ?, password_changed_at = NOW() WHERE id = ?',
      [passwordHash, userId]
    );
    await connection.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = ?', [
      tokenRows[0].id
    ]);
    await connection.query(
      'UPDATE email_otps SET used_at = NOW() WHERE email = ? AND used_at IS NULL',
      [email]
    );

    await invalidateUserSessions(connection, userId);

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Your password has been reset successfully. Please log in with your new password.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function logout(req, res, next) {
  try {
    if (!req.session) {
      res.clearCookie('foodbridge.sid');
      return res.status(200).json({ success: true, message: 'Logged out successfully.' });
    }

    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('foodbridge.sid');
      return res.status(200).json({ success: true, message: 'Logged out successfully.' });
    });
  } catch (err) {
    return next(err);
  }
}

async function me(req, res) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: 'Not authenticated.'
    });
  }
  return res.status(200).json({
    success: true,
    data: {
      user: sanitizeUser(req.user),
      redirectTo: ROLE_DASHBOARD_MAP[req.user.role] || '/'
    }
  });
}

module.exports = {
  sanitizeUser,
  register,
  verifyRegistrationOtp,
  resendOtp,
  login,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  logout,
  me
};
