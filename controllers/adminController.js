const { pool } = require('../db');
const { syncExpiredDonations } = require('../utils/expiryService');
const { createNotification, invalidateUserSessions } = require('../utils/notificationService');
const { cleanText } = require('../middleware/validation');

async function logAdminAction(db, adminId, action, targetType, targetId, details) {
  await db.query(
    `INSERT INTO admin_logs (admin_id, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?)`,
    [adminId, action, targetType, targetId || null, details || null]
  );
}

async function getStats(req, res, next) {
  try {
    await syncExpiredDonations();

    const [[userStats]] = await pool.query(
      `SELECT
         COUNT(*) AS total_users,
         SUM(CASE WHEN role = 'donor' THEN 1 ELSE 0 END) AS total_donors,
         SUM(CASE WHEN role = 'ngo' THEN 1 ELSE 0 END) AS total_ngos,
         SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_users
       FROM users
       WHERE role IN ('donor', 'ngo')`
    );

    const [[donationStats]] = await pool.query(
      `SELECT
         COUNT(*) AS total_donations,
         SUM(CASE WHEN status IN ('Available', 'Requested', 'Accepted', 'Ready for Pickup') THEN 1 ELSE 0 END) AS pending_donations,
         SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed_donations,
         SUM(CASE WHEN status = 'Expired' THEN 1 ELSE 0 END) AS expired_donations,
         SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled_donations
       FROM donations`
    );

    const [[redistributedStats]] = await pool.query(
      `SELECT
         COALESCE(SUM(dr.requested_quantity), 0) AS total_food_redistributed,
         COUNT(dr.id) AS completed_requests
       FROM donation_requests dr
       WHERE dr.status = 'COMPLETED'`,
    );

    const [[requestStats]] = await pool.query(
      'SELECT COUNT(*) AS total_requests FROM donation_requests'
    );

    return res.status(200).json({
      success: true,
      data: {
        stats: {
          totalUsers: Number(userStats.total_users || 0),
          totalDonors: Number(userStats.total_donors || 0),
          totalNgos: Number(userStats.total_ngos || 0),
          activeUsers: Number(userStats.active_users || 0),
          totalDonations: Number(donationStats.total_donations || 0),
          pendingDonations: Number(donationStats.pending_donations || 0),
          completedDonations: Number(donationStats.completed_donations || 0),
          expiredDonations: Number(donationStats.expired_donations || 0),
          cancelledDonations: Number(donationStats.cancelled_donations || 0),
          totalRequests: Number(requestStats.total_requests || 0),
          completedRequests: Number(redistributedStats.completed_requests || 0),
          totalFoodRedistributed: Number(redistributedStats.total_food_redistributed || 0)
        }
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function getUsers(req, res, next) {
  try {
    const role = cleanText(req.query.role, 20).toLowerCase();
    const search = cleanText(req.query.search, 120).toLowerCase();

    const conditions = ['1=1'];
    const params = [];

    if (['donor', 'ngo', 'admin'].includes(role)) {
      conditions.push('role = ?');
      params.push(role);
    }
    if (search) {
      conditions.push(
        `(LOWER(full_name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(COALESCE(organization_name, '')) LIKE ? OR LOWER(city) LIKE ? OR LOWER(district) LIKE ? OR LOWER(state) LIKE ?)`
      );
      params.push(
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`,
        `%${search}%`
      );
    }

    const [users] = await pool.query(
      `SELECT id, full_name, email, role, phone, organization_name, donor_type,
              ngo_registration_no, city, village_town, district, state, pin_code,
              is_active, email_verified, is_demo, created_at
       FROM users
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC`,
      params
    );

    return res.status(200).json({
      success: true,
      data: {
        users: users.map((u) => ({
          ...u,
          is_active: Boolean(u.is_active),
          email_verified: Boolean(u.email_verified),
          is_demo: Boolean(u.is_demo)
        }))
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function updateUserStatus(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const targetUserId = Number(req.params.id);
    const isActive = req.body.is_active === true || req.body.is_active === 1 || req.body.is_active === '1';

    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }

    if (targetUserId === req.user.id) {
      return res.status(400).json({
        success: false,
        message: 'You cannot deactivate your own admin account.'
      });
    }

    await connection.beginTransaction();

    const [rows] = await connection.query('SELECT id, full_name, email, role, is_active FROM users WHERE id = ? FOR UPDATE', [
      targetUserId
    ]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (rows[0].role === 'admin') {
      await connection.rollback();
      return res.status(403).json({
        success: false,
        message: 'Cannot modify another administrator account status from the dashboard.'
      });
    }

    await connection.query('UPDATE users SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, targetUserId]);

    if (!isActive) {
      await invalidateUserSessions(connection, targetUserId);
    }

    await logAdminAction(
      connection,
      req.user.id,
      isActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
      'user',
      targetUserId,
      `${isActive ? 'Activated' : 'Deactivated'} ${rows[0].role} account (${rows[0].email})`
    );

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: `User account ${isActive ? 'activated' : 'deactivated'} successfully.`
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function getAllDonations(req, res, next) {
  try {
    await syncExpiredDonations();

    const status = cleanText(req.query.status, 30);
    const search = cleanText(req.query.search, 120).toLowerCase();

    const conditions = ['1=1'];
    const params = [];

    if (status) {
      conditions.push('d.status = ?');
      params.push(status);
    }
    if (search) {
      conditions.push(
        `(LOWER(d.food_name) LIKE ? OR LOWER(d.city) LIKE ? OR LOWER(d.district) LIKE ? OR LOWER(d.state) LIKE ? OR LOWER(COALESCE(u.organization_name, u.full_name)) LIKE ?)`
      );
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }

    const [donations] = await pool.query(
      `SELECT d.*,
              COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS donor_name,
              u.email AS donor_email,
              u.is_active AS donor_active,
              COUNT(dr.id) AS request_count
       FROM donations d
       INNER JOIN users u ON u.id = d.donor_id
       LEFT JOIN donation_requests dr ON dr.donation_id = d.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY d.id
       ORDER BY d.created_at DESC`,
      params
    );

    return res.status(200).json({
      success: true,
      data: {
        donations: donations.map((d) => ({
          ...d,
          quantity_total: Number(d.quantity_total),
          quantity_available: Number(d.quantity_available),
          request_count: Number(d.request_count || 0)
        }))
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function cancelDonationByAdmin(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const donationId = Number(req.params.id);
    const reason = cleanText(req.body.reason, 255) || 'Removed by administrator after review.';

    if (!Number.isInteger(donationId) || donationId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid donation ID.' });
    }

    await connection.beginTransaction();

    const [rows] = await connection.query('SELECT * FROM donations WHERE id = ? FOR UPDATE', [donationId]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Donation not found.' });
    }

    const donation = rows[0];
    if (['Completed', 'Cancelled'].includes(donation.status)) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: `Donation is already ${donation.status}.`
      });
    }

    const [activeReqs] = await connection.query(
      `SELECT id, ngo_id, status
       FROM donation_requests
       WHERE donation_id = ? AND status IN ('REQUESTED', 'ACCEPTED', 'READY_FOR_PICKUP')`,
      [donationId]
    );

    await connection.query("UPDATE donations SET status = 'Cancelled', quantity_available = 0 WHERE id = ?", [
      donationId
    ]);
    await connection.query(
      `UPDATE donation_requests
       SET status = 'CANCELLED',
           donor_response_note = ?,
           latest_update = 'Listing cancelled by administrator.',
           latest_update_at = NOW()
       WHERE donation_id = ? AND status IN ('REQUESTED', 'ACCEPTED', 'READY_FOR_PICKUP')`,
      [`Listing removed by admin: ${reason}`, donationId]
    );

    for (const ar of activeReqs) {
      await connection.query(
        `INSERT INTO request_status_history (request_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
         VALUES (?, ?, 'CANCELLED', ?, 'admin', ?)`,
        [ar.id, ar.status, req.user.id, `Listing removed by admin: ${reason}`]
      );
      await createNotification(connection, {
        userId: ar.ngo_id,
        type: 'REQUEST_CANCELLED',
        title: 'Request Cancelled by Admin',
        message: `Your request for "${donation.food_name}" was cancelled because the listing was removed by an administrator: ${reason}`,
        donationId,
        requestId: ar.id
      });
    }

    await logAdminAction(
      connection,
      req.user.id,
      'REMOVE_LISTING',
      'donation',
      donationId,
      `Cancelled donation "${donation.food_name}" (#${donationId}): ${reason}`
    );

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Donation listing cancelled by administrator.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function getAllRequests(req, res, next) {
  try {
    const [requests] = await pool.query(
      `SELECT dr.*,
              d.food_name, d.quantity_unit, d.city, d.district, d.state,
              COALESCE(NULLIF(donor.organization_name, ''), donor.full_name) AS donor_name,
              COALESCE(NULLIF(ngo.organization_name, ''), ngo.full_name) AS ngo_name
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       INNER JOIN users donor ON donor.id = d.donor_id
       INNER JOIN users ngo ON ngo.id = dr.ngo_id
       ORDER BY dr.created_at DESC`
    );

    return res.status(200).json({
      success: true,
      data: {
        requests: requests.map((r) => ({
          ...r,
          requested_quantity: Number(r.requested_quantity)
        }))
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function getActivityLogs(req, res, next) {
  try {
    const [logs] = await pool.query(
      `SELECT al.*, u.full_name AS admin_name, u.email AS admin_email
       FROM admin_logs al
       LEFT JOIN users u ON u.id = al.admin_id
       ORDER BY al.created_at DESC
       LIMIT 100`
    );

    const [messages] = await pool.query(
      'SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 50'
    );

    return res.status(200).json({
      success: true,
      data: { logs, messages }
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getStats,
  getUsers,
  updateUserStatus,
  getAllDonations,
  cancelDonationByAdmin,
  getAllRequests,
  getActivityLogs
};
