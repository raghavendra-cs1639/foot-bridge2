const { pool } = require('../db');

const ROLE_DASHBOARD_MAP = {
  donor: '/donor-dashboard.html',
  ngo: '/ngo-dashboard.html',
  admin: '/admin-dashboard.html'
};

/**
 * Loads the current authenticated user from MySQL using req.session.userId.
 * Clears stale, unverified, or deactivated sessions immediately.
 */
async function attachCurrentUser(req, res, next) {
  try {
    if (!req.session || !req.session.userId) {
      req.user = null;
      return next();
    }

    const [rows] = await pool.query(
      `SELECT id, full_name, email, role, phone, organization_name, donor_type,
              ngo_registration_no, address, city, village_town, district, state,
              pin_code, is_active, email_verified, is_demo, preferred_language,
              password_changed_at, created_at
       FROM users
       WHERE id = ?`,
      [req.session.userId]
    );

    if (rows.length === 0 || !rows[0].is_active || !rows[0].email_verified) {
      req.user = null;
      req.session.destroy(() => {});
      return next();
    }

    req.user = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

function isApiRequest(req) {
  return req.originalUrl.startsWith('/api/');
}

function requireAuth(req, res, next) {
  if (!req.user) {
    if (isApiRequest(req)) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please log in to continue.'
      });
    }
    return res.redirect('/login.html');
  }
  return next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      if (isApiRequest(req)) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required. Please log in to continue.'
        });
      }
      return res.redirect('/login.html');
    }

    if (!allowedRoles.includes(req.user.role)) {
      if (isApiRequest(req)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. You do not have permission to perform this action.'
        });
      }
      const fallback = ROLE_DASHBOARD_MAP[req.user.role] || '/';
      return res.status(403).redirect(`${fallback}?error=unauthorized`);
    }

    return next();
  };
}

module.exports = {
  ROLE_DASHBOARD_MAP,
  attachCurrentUser,
  requireAuth,
  requireRole
};
