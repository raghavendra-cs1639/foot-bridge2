const bcrypt = require('bcryptjs');
const { pool } = require('../db');
require('dotenv').config();

async function createAdmin() {
  const fullName = process.env.ADMIN_NAME || 'FoodBridge Admin';
  const email = (process.env.ADMIN_EMAIL || 'admin@foodbridge.org').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'ChangeMeAdmin@2026';

  if (password.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters long.');
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const [existing] = await pool.query('SELECT id, role FROM users WHERE email = ?', [email]);
  if (existing.length > 0) {
    console.log(`Admin account already exists for ${email} (id=${existing[0].id}).`);
    return;
  }

  const [result] = await pool.query(
    `INSERT INTO users (
      full_name, email, password_hash, role, phone, organization_name,
      city, district, state, pin_code, is_active, email_verified
    ) VALUES (?, ?, ?, 'admin', ?, ?, ?, ?, ?, ?, 1, 1)`,
    [
      fullName,
      email,
      passwordHash,
      '9999999999',
      'FoodBridge Administration',
      'Bengaluru',
      'Bengaluru Urban',
      'Karnataka',
      '560001'
    ]
  );

  console.log(`Admin account created successfully (id=${result.insertId}, email=${email}).`);
}

createAdmin()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error('Failed to create admin:', err.message);
    await pool.end().catch(() => {});
    process.exit(1);
  });
