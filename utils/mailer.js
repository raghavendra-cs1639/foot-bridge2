const nodemailer = require('nodemailer');

function isSmtpConfigured() {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  if (!host || !user || !pass) return false;
  if (user === 'your_email@gmail.com' || pass === 'your_app_password') return false;
  return true;
}

function createTransporter() {
  const port = Number(process.env.SMTP_PORT || 587);
  const secure =
    String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
}

async function sendOtpEmail({ to, fullName, otp, purpose }) {
  if (!isSmtpConfigured()) {
    const err = new Error(
      'Email delivery service is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS in .env.'
    );
    err.statusCode = 503;
    throw err;
  }

  const transporter = createTransporter();
  const from = process.env.SMTP_FROM || `"FoodBridge" <${process.env.SMTP_USER}>`;
  const isReset = purpose === 'password_reset';
  const subject = isReset
    ? 'FoodBridge Password Reset Verification Code (OTP)'
    : 'Verify Your Email Address – FoodBridge';
  const safeName = fullName || 'User';
  const actionText = isReset
    ? 'reset your FoodBridge account password'
    : 'verify your email address and activate your FoodBridge account';

  const text = [
    `Hello ${safeName},`,
    '',
    `Use the 6-digit verification code below to ${actionText}:`,
    '',
    `OTP Code: ${otp}`,
    '',
    'This code will expire in 5 minutes.',
    'If you did not request this, you can safely ignore this email.',
    'Note: FoodBridge will never ask for your personal email account password.',
    '',
    'Regards,',
    'FoodBridge Team'
  ].join('\n');

  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;color:#0f172a;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">
        <span style="display:inline-block;background:#15803d;color:#ffffff;font-weight:800;padding:6px 12px;border-radius:8px;font-size:15px;">FoodBridge</span>
      </div>
      <h2 style="margin:0 0 10px;font-size:20px;color:#0f172a;">${
        isReset ? 'Password Reset Verification' : 'Verify Your Email Address'
      }</h2>
      <p style="margin:0 0 16px;color:#475569;font-size:14px;line-height:1.5;">
        Hello ${safeName.replace(/</g, '&lt;')},<br/>
        Use the 6-digit verification code below to ${actionText}:
      </p>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:18px;text-align:center;margin:18px 0;">
        <div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#166534;">${otp}</div>
        <div style="font-size:12px;color:#475569;margin-top:6px;">Valid for 5 minutes</div>
      </div>
      <p style="margin:0 0 8px;color:#64748b;font-size:12px;line-height:1.5;">
        If you did not request this code, please ignore this email. Never share your OTP with anyone. FoodBridge will never ask for your email provider password.
      </p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from,
      to,
      subject,
      text,
      html
    });
  } catch (mailErr) {
    const err = new Error(
      'Could not send verification email. Please verify SMTP settings and try again.'
    );
    err.statusCode = 502;
    err.cause = mailErr;
    throw err;
  }
}

module.exports = {
  isSmtpConfigured,
  sendOtpEmail
};
