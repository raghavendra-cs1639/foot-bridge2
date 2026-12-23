const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const OTP_EXPIRY_MINUTES = 5;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_OTP_ATTEMPTS = 5;

function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

async function issueEmailOtp(db, { userId = null, email, purpose }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();

  // Check active cooldown on latest OTP for this email & purpose
  const [recentRows] = await db.query(
    `SELECT id, TIMESTAMPDIFF(SECOND, NOW(), resend_available_at) AS cooldown_left
     FROM email_otps
     WHERE email = ? AND purpose = ? AND used_at IS NULL
     ORDER BY id DESC
     LIMIT 1`,
    [normalizedEmail, purpose]
  );

  if (recentRows.length > 0 && Number(recentRows[0].cooldown_left) > 0) {
    return {
      cooldownSeconds: Number(recentRows[0].cooldown_left)
    };
  }

  // Invalidate any prior unused OTPs for same email & purpose
  await db.query(
    `UPDATE email_otps
     SET used_at = NOW()
     WHERE email = ? AND purpose = ? AND used_at IS NULL`,
    [normalizedEmail, purpose]
  );

  const otp = generateOtp();
  const otpHash = await bcrypt.hash(otp, 10);

  const [result] = await db.query(
    `INSERT INTO email_otps (
       user_id, email, purpose, otp_hash, expires_at, resend_available_at, attempts, max_attempts
     ) VALUES (
       ?, ?, ?, ?,
       DATE_ADD(NOW(), INTERVAL ? MINUTE),
       DATE_ADD(NOW(), INTERVAL ? SECOND),
       0, ?
     )`,
    [userId, normalizedEmail, purpose, otpHash, OTP_EXPIRY_MINUTES, RESEND_COOLDOWN_SECONDS, MAX_OTP_ATTEMPTS]
  );

  return {
    otpId: result.insertId,
    otp,
    expiresInMinutes: OTP_EXPIRY_MINUTES,
    resendCooldownSeconds: RESEND_COOLDOWN_SECONDS
  };
}

async function verifyEmailOtp(db, { email, purpose, otp }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const cleanOtp = String(otp || '').trim();

  if (!/^\d{6}$/.test(cleanOtp)) {
    return { ok: false, reason: 'FORMAT' };
  }

  const [rows] = await db.query(
    `SELECT *,
            (expires_at <= NOW()) AS is_expired
     FROM email_otps
     WHERE email = ? AND purpose = ? AND used_at IS NULL
     ORDER BY id DESC
     LIMIT 1
     FOR UPDATE`,
    [normalizedEmail, purpose]
  );

  if (rows.length === 0) {
    return { ok: false, reason: 'NOT_FOUND' };
  }

  const row = rows[0];
  if (row.is_expired) {
    await db.query('UPDATE email_otps SET used_at = NOW() WHERE id = ?', [row.id]);
    return { ok: false, reason: 'EXPIRED' };
  }

  if (Number(row.attempts) >= Number(row.max_attempts)) {
    await db.query('UPDATE email_otps SET used_at = NOW() WHERE id = ?', [row.id]);
    return { ok: false, reason: 'MAX_ATTEMPTS' };
  }

  const matches = await bcrypt.compare(cleanOtp, row.otp_hash);
  if (!matches) {
    const nextAttempts = Number(row.attempts) + 1;
    const exhausted = nextAttempts >= Number(row.max_attempts);
    await db.query(
      `UPDATE email_otps
       SET attempts = ?, used_at = ${exhausted ? 'NOW()' : 'NULL'}
       WHERE id = ?`,
      [nextAttempts, row.id]
    );
    return {
      ok: false,
      reason: exhausted ? 'MAX_ATTEMPTS' : 'INVALID',
      remainingAttempts: Math.max(0, Number(row.max_attempts) - nextAttempts)
    };
  }

  await db.query('UPDATE email_otps SET used_at = NOW() WHERE id = ?', [row.id]);
  return { ok: true, otpRow: row };
}

module.exports = {
  OTP_EXPIRY_MINUTES,
  RESEND_COOLDOWN_SECONDS,
  MAX_OTP_ATTEMPTS,
  issueEmailOtp,
  verifyEmailOtp
};
