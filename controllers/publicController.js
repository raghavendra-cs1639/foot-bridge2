const { pool } = require('../db');
const { syncExpiredDonations } = require('../utils/expiryService');
const { cleanText, isValidEmail } = require('../middleware/validation');

async function getPublicStats(req, res, next) {
  try {
    await syncExpiredDonations();

    const [[counts]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM donations) AS total_donations,
         (SELECT COUNT(*) FROM donations WHERE quantity_available > 0 AND status NOT IN ('Completed', 'Expired', 'Cancelled') AND expires_at > NOW()) AS available_donations,
         (SELECT COUNT(*) FROM donations WHERE status = 'Completed') AS completed_donations,
         (SELECT COUNT(*) FROM users WHERE role = 'donor' AND is_active = 1 AND email_verified = 1) AS total_donors,
         (SELECT COUNT(*) FROM users WHERE role = 'ngo' AND is_active = 1 AND email_verified = 1) AS total_ngos,
         (SELECT COALESCE(SUM(requested_quantity), 0) FROM donation_requests WHERE status = 'COMPLETED') AS total_food_redistributed,
         (SELECT COUNT(DISTINCT LOWER(TRIM(city))) FROM donations) AS cities_covered`
    );

    return res.status(200).json({
      success: true,
      data: {
        stats: {
          totalDonations: Number(counts.total_donations || 0),
          availableDonations: Number(counts.available_donations || 0),
          completedDonations: Number(counts.completed_donations || 0),
          totalDonors: Number(counts.total_donors || 0),
          totalNgos: Number(counts.total_ngos || 0),
          totalFoodRedistributed: Number(counts.total_food_redistributed || 0),
          citiesCovered: Number(counts.cities_covered || 0)
        }
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function getFeaturedDonations(req, res, next) {
  try {
    await syncExpiredDonations();

    const [rows] = await pool.query(
      `SELECT d.id, d.food_name, d.category, d.description, d.quantity_total,
              d.quantity_available, d.quantity_unit, d.prepared_at, d.expires_at,
              d.city, d.village_town, d.district, d.state, d.pin_code,
              d.image_path, d.status, d.created_at,
              COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS donor_name,
              u.donor_type
       FROM donations d
       INNER JOIN users u ON u.id = d.donor_id
       WHERE d.quantity_available > 0
         AND d.status NOT IN ('Completed', 'Expired', 'Cancelled')
         AND d.expires_at > NOW()
         AND u.is_active = 1
       ORDER BY d.created_at DESC
       LIMIT 6`
    );

    return res.status(200).json({
      success: true,
      data: {
        donations: rows.map((row) => ({
          ...row,
          quantity_total: Number(row.quantity_total),
          quantity_available: Number(row.quantity_available)
        }))
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function submitContactMessage(req, res, next) {
  try {
    const name = cleanText(req.body.name, 120);
    const email = cleanText(req.body.email, 160).toLowerCase();
    const subject = cleanText(req.body.subject, 180);
    const message = cleanText(req.body.message, 2000);

    if (name.length < 2) {
      return res.status(400).json({ success: false, message: 'Please enter your name.' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }
    if (subject.length < 3) {
      return res.status(400).json({ success: false, message: 'Please enter a subject.' });
    }
    if (message.length < 10) {
      return res.status(400).json({
        success: false,
        message: 'Message must be at least 10 characters long.'
      });
    }

    await pool.query(
      'INSERT INTO contact_messages (name, email, subject, message) VALUES (?, ?, ?, ?)',
      [name, email, subject, message]
    );

    return res.status(201).json({
      success: true,
      message: 'Thank you for contacting FoodBridge! Your message has been received.'
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getPublicStats,
  getFeaturedDonations,
  submitContactMessage
};
