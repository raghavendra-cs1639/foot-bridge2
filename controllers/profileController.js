const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { sanitizeUser } = require('./authController');
const {
  SUPPORTED_LANGUAGES,
  cleanText,
  validatePasswordStrength,
  validateProfileUpdatePayload
} = require('../middleware/validation');
const { invalidateUserSessions } = require('../utils/notificationService');

async function getProfile(req, res) {
  return res.status(200).json({
    success: true,
    data: { user: sanitizeUser(req.user) }
  });
}

async function updateProfile(req, res, next) {
  try {
    const { error, data } = validateProfileUpdatePayload(req.body, req.user.role);
    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const nextLang = data.preferred_language || req.user.preferred_language || 'en';

    await pool.query(
      `UPDATE users SET
         full_name = ?, phone = ?, organization_name = ?, donor_type = ?,
         ngo_registration_no = ?, address = ?, city = ?, village_town = ?,
         district = ?, state = ?, pin_code = ?, preferred_language = ?
       WHERE id = ?`,
      [
        data.full_name,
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
        nextLang,
        req.user.id
      ]
    );

    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully.',
      data: { user: sanitizeUser(rows[0]) }
    });
  } catch (err) {
    return next(err);
  }
}

async function updateLanguage(req, res, next) {
  try {
    const lang = cleanText(req.body.language, 10).toLowerCase();
    if (!SUPPORTED_LANGUAGES.includes(lang)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported language selection.'
      });
    }

    await pool.query('UPDATE users SET preferred_language = ? WHERE id = ?', [lang, req.user.id]);

    return res.status(200).json({
      success: true,
      message: 'Language preference updated.',
      data: { preferred_language: lang }
    });
  } catch (err) {
    return next(err);
  }
}

async function changePassword(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const currentPassword = typeof req.body.current_password === 'string' ? req.body.current_password : '';
    const newPassword = typeof req.body.new_password === 'string' ? req.body.new_password : '';
    const confirmPassword = typeof req.body.confirm_password === 'string' ? req.body.confirm_password : '';

    if (!currentPassword) {
      return res.status(400).json({ success: false, message: 'Current password is required.' });
    }

    const strengthErr = validatePasswordStrength(newPassword);
    if (strengthErr) {
      return res.status(400).json({ success: false, message: strengthErr });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'New passwords do not match.' });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from your current password.'
      });
    }

    await connection.beginTransaction();

    const [rows] = await connection.query('SELECT password_hash FROM users WHERE id = ? FOR UPDATE', [
      req.user.id
    ]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const matches = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!matches) {
      await connection.rollback();
      return res.status(401).json({ success: false, message: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    await connection.query(
      'UPDATE users SET password_hash = ?, password_changed_at = NOW() WHERE id = ?',
      [newHash, req.user.id]
    );

    // Invalidate any other sessions for this user
    await invalidateUserSessions(connection, req.user.id, req.sessionID || null);
    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Password changed successfully.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

module.exports = {
  getProfile,
  updateProfile,
  updateLanguage,
  changePassword
};
