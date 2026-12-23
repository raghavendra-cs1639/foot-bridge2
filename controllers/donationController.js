const fs = require('fs');
const path = require('path');
const { pool } = require('../db');
const { syncExpiredDonations, computeEffectiveDonationStatus } = require('../utils/expiryService');
const { createNotification } = require('../utils/notificationService');
const { cleanText, validateDonationPayload } = require('../middleware/validation');

function removeUploadedFile(imagePath) {
  if (!imagePath || !imagePath.startsWith('/uploads/')) return;
  const fullPath = path.join(__dirname, '..', imagePath.replace(/^\//, ''));
  fs.unlink(fullPath, () => {});
}

function formatDonationForViewer(row, viewer) {
  const canViewContact = Boolean(
    viewer &&
      (viewer.role === 'ngo' ||
        viewer.role === 'admin' ||
        (viewer.role === 'donor' && viewer.id === row.donor_id))
  );
  const registeredPhone = row.donor_phone || row.contact_phone || null;

  return {
    id: row.id,
    donor_id: row.donor_id,
    food_name: row.food_name,
    category: row.category,
    description: row.description,
    quantity_total: Number(row.quantity_total),
    quantity_available: Number(row.quantity_available),
    quantity_unit: row.quantity_unit,
    prepared_at: row.prepared_at,
    expires_at: row.expires_at,
    pickup_address: canViewContact ? row.pickup_address : 'Log in as an NGO to view full pickup address',
    city: row.city,
    village_town: row.village_town,
    district: row.district,
    state: row.state,
    pin_code: row.pin_code,
    contact_name: canViewContact ? row.contact_name : row.donor_display_name,
    contact_phone: canViewContact ? (row.contact_phone || registeredPhone) : 'Available after login',
    donor_phone: canViewContact ? registeredPhone : null,
    can_view_contact: canViewContact,
    image_path: row.image_path,
    status: row.status,
    created_at: row.created_at,
    donor_name: row.donor_display_name,
    donor_type: row.donor_type,
    already_requested: Boolean(row.already_requested),
    my_request_status: row.my_request_status || null
  };
}

async function getAvailableDonations(req, res, next) {
  try {
    await syncExpiredDonations();

    const search = cleanText(req.query.search, 120).toLowerCase();
    const category = cleanText(req.query.category, 60);
    const city = cleanText(req.query.city, 100).toLowerCase();
    const villageTown = cleanText(req.query.village_town, 100).toLowerCase();
    const district = cleanText(req.query.district, 100).toLowerCase();
    const state = cleanText(req.query.state, 100).toLowerCase();
    const pinCode = cleanText(req.query.pin_code, 10);
    const location = cleanText(req.query.location, 120).toLowerCase();

    const params = [];
    const conditions = [
      'd.quantity_available > 0',
      "d.status NOT IN ('Completed', 'Expired', 'Cancelled')",
      'd.expires_at > NOW()',
      'u.is_active = 1'
    ];

    if (search) {
      conditions.push("(LOWER(d.food_name) LIKE ? OR LOWER(COALESCE(d.description, '')) LIKE ?)");
      params.push(`%${search}%`, `%${search}%`);
    }
    if (category) {
      conditions.push('d.category = ?');
      params.push(category);
    }
    if (city) {
      conditions.push(
        "(LOWER(TRIM(d.city)) LIKE ? OR LOWER(TRIM(COALESCE(d.village_town, ''))) LIKE ?)"
      );
      params.push(`%${city}%`, `%${city}%`);
    }
    if (villageTown) {
      conditions.push("LOWER(TRIM(COALESCE(d.village_town, ''))) LIKE ?");
      params.push(`%${villageTown}%`);
    }
    if (district) {
      conditions.push('LOWER(TRIM(d.district)) LIKE ?');
      params.push(`%${district}%`);
    }
    if (state) {
      conditions.push('LOWER(TRIM(d.state)) LIKE ?');
      params.push(`%${state}%`);
    }
    if (pinCode) {
      conditions.push('TRIM(d.pin_code) LIKE ?');
      params.push(`${pinCode}%`);
    }
    if (location) {
      conditions.push(
        `(LOWER(TRIM(d.city)) LIKE ?
          OR LOWER(TRIM(COALESCE(d.village_town, ''))) LIKE ?
          OR LOWER(TRIM(d.district)) LIKE ?
          OR LOWER(TRIM(d.state)) LIKE ?
          OR TRIM(d.pin_code) LIKE ?)`
      );
      params.push(`%${location}%`, `%${location}%`, `%${location}%`, `%${location}%`, `${location}%`);
    }

    const ngoId = req.user && req.user.role === 'ngo' ? req.user.id : 0;
    const sql = `
      SELECT d.*,
             COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS donor_display_name,
             u.donor_type,
             u.phone AS donor_phone,
             my_req.id IS NOT NULL AS already_requested,
             my_req.status AS my_request_status
      FROM donations d
      INNER JOIN users u ON u.id = d.donor_id
      LEFT JOIN donation_requests my_req
        ON my_req.donation_id = d.id AND my_req.ngo_id = ?
      WHERE ${conditions.join(' AND ')}
      ORDER BY d.created_at DESC
    `;

    const [rows] = await pool.query(sql, [ngoId, ...params]);
    const donations = rows.map((row) => formatDonationForViewer(row, req.user));

    return res.status(200).json({
      success: true,
      data: { donations }
    });
  } catch (err) {
    return next(err);
  }
}

async function getDonationById(req, res, next) {
  try {
    await syncExpiredDonations();
    const donationId = Number(req.params.id);
    if (!Number.isInteger(donationId) || donationId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid donation ID.' });
    }

    const ngoId = req.user && req.user.role === 'ngo' ? req.user.id : 0;
    const [rows] = await pool.query(
      `SELECT d.*,
              COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS donor_display_name,
              u.donor_type,
              u.phone AS donor_phone,
              my_req.id IS NOT NULL AS already_requested,
              my_req.status AS my_request_status
       FROM donations d
       INNER JOIN users u ON u.id = d.donor_id
       LEFT JOIN donation_requests my_req
         ON my_req.donation_id = d.id AND my_req.ngo_id = ?
       WHERE d.id = ?`,
      [ngoId, donationId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Donation not found.' });
    }

    return res.status(200).json({
      success: true,
      data: { donation: formatDonationForViewer(rows[0], req.user) }
    });
  } catch (err) {
    return next(err);
  }
}

function deriveDonationActionStatus(donationStatus, counts) {
  if (counts.ready > 0) return 'READY_FOR_PICKUP';
  if (counts.accepted > 0) return 'ACCEPTED';
  if (counts.pending > 0) return 'REQUESTED';
  if (counts.completed > 0 && donationStatus === 'Completed') return 'COMPLETED';
  if (counts.cancelled > 0 && counts.rejected === 0 && counts.completed === 0) return 'CANCELLED';
  if (counts.rejected > 0 && counts.cancelled === 0 && counts.completed === 0) return 'REJECTED';
  return null;
}

async function getDonorDonations(req, res, next) {
  try {
    await syncExpiredDonations();

    const [donations] = await pool.query(
      `SELECT d.*,
              COUNT(dr.id) AS total_requests,
              COALESCE(SUM(CASE WHEN dr.status = 'REQUESTED' THEN 1 ELSE 0 END), 0) AS pending_requests,
              COALESCE(SUM(CASE WHEN dr.status = 'ACCEPTED' THEN 1 ELSE 0 END), 0) AS accepted_requests,
              COALESCE(SUM(CASE WHEN dr.status = 'READY_FOR_PICKUP' THEN 1 ELSE 0 END), 0) AS ready_requests,
              COALESCE(SUM(CASE WHEN dr.status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed_requests,
              COALESCE(SUM(CASE WHEN dr.status = 'REJECTED' THEN 1 ELSE 0 END), 0) AS rejected_requests,
              COALESCE(SUM(CASE WHEN dr.status = 'CANCELLED' THEN 1 ELSE 0 END), 0) AS cancelled_requests,
              COALESCE(SUM(CASE WHEN dr.status = 'COMPLETED' THEN dr.requested_quantity ELSE 0 END), 0) AS completed_quantity,
              COALESCE(SUM(CASE WHEN dr.status IN ('ACCEPTED', 'READY_FOR_PICKUP', 'COMPLETED') THEN 1 ELSE 0 END), 0) AS active_or_completed_requests
       FROM donations d
       LEFT JOIN donation_requests dr ON dr.donation_id = d.id
       WHERE d.donor_id = ?
       GROUP BY d.id
       ORDER BY d.created_at DESC`,
      [req.user.id]
    );

    const stats = {
      total: donations.length,
      available: 0,
      requested: 0,
      accepted: 0,
      completed: 0,
      expired: 0,
      cancelled: 0
    };

    const enriched = donations.map((d) => {
      const requestCounts = {
        total: Number(d.total_requests || 0),
        pending: Number(d.pending_requests || 0),
        accepted: Number(d.accepted_requests || 0),
        ready: Number(d.ready_requests || 0),
        completed: Number(d.completed_requests || 0),
        rejected: Number(d.rejected_requests || 0),
        cancelled: Number(d.cancelled_requests || 0)
      };

      const effectiveStatus = computeEffectiveDonationStatus(d, requestCounts);

      if (effectiveStatus === 'Available') stats.available += 1;
      else if (effectiveStatus === 'Requested') stats.requested += 1;
      else if (['Accepted', 'Ready for Pickup'].includes(effectiveStatus)) stats.accepted += 1;
      else if (effectiveStatus === 'Completed') stats.completed += 1;
      else if (effectiveStatus === 'Expired') stats.expired += 1;
      else if (effectiveStatus === 'Cancelled') stats.cancelled += 1;

      const activeCount = Number(d.active_or_completed_requests || 0);
      const canEdit =
        ['Available', 'Requested'].includes(effectiveStatus) &&
        Number(d.quantity_available) === Number(d.quantity_total) &&
        activeCount === 0;
      const canDelete =
        ['Available', 'Requested', 'Expired', 'Cancelled'].includes(effectiveStatus) && activeCount === 0;

      const actionStatus = deriveDonationActionStatus(effectiveStatus, requestCounts);

      return {
        ...d,
        status: effectiveStatus,
        effective_status: effectiveStatus,
        quantity_total: Number(d.quantity_total),
        quantity_available: Number(d.quantity_available),
        completed_quantity: Number(d.completed_quantity || 0),
        total_requests: requestCounts.total,
        pending_requests: requestCounts.pending,
        accepted_requests: requestCounts.accepted,
        ready_requests: requestCounts.ready,
        completed_requests: requestCounts.completed,
        rejected_requests: requestCounts.rejected,
        cancelled_requests: requestCounts.cancelled,
        request_counts: requestCounts,
        action_status: actionStatus,
        can_edit: canEdit,
        can_delete: canDelete
      };
    });

    return res.status(200).json({
      success: true,
      data: { donations: enriched, stats }
    });
  } catch (err) {
    return next(err);
  }
}

async function createDonation(req, res, next) {
  try {
    const { error, data } = validateDonationPayload(req.body);
    if (error) {
      if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
      return res.status(400).json({ success: false, message: error });
    }

    const imagePath = req.file ? `/uploads/${req.file.filename}` : null;

    const [result] = await pool.query(
      `INSERT INTO donations (
        donor_id, food_name, category, description, quantity_total,
        quantity_available, quantity_unit, prepared_at, expires_at,
        pickup_address, city, village_town, district, state, pin_code,
        contact_name, contact_phone, image_path, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Available')`,
      [
        req.user.id,
        data.food_name,
        data.category,
        data.description,
        data.quantity_total,
        data.quantity_total,
        data.quantity_unit,
        data.prepared_at,
        data.expires_at,
        data.pickup_address,
        data.city,
        data.village_town,
        data.district,
        data.state,
        data.pin_code,
        data.contact_name,
        data.contact_phone,
        imagePath
      ]
    );

    const [rows] = await pool.query('SELECT * FROM donations WHERE id = ?', [result.insertId]);
    return res.status(201).json({
      success: true,
      message: 'Food donation posted successfully!',
      data: { donation: rows[0] }
    });
  } catch (err) {
    if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
    return next(err);
  }
}

async function updateDonation(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const donationId = Number(req.params.id);
    if (!Number.isInteger(donationId) || donationId <= 0) {
      if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
      return res.status(400).json({ success: false, message: 'Invalid donation ID.' });
    }

    const { error, data } = validateDonationPayload(req.body);
    if (error) {
      if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
      return res.status(400).json({ success: false, message: error });
    }

    await connection.beginTransaction();

    const [rows] = await connection.query(
      'SELECT * FROM donations WHERE id = ? AND donor_id = ? FOR UPDATE',
      [donationId, req.user.id]
    );
    if (rows.length === 0) {
      await connection.rollback();
      if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
      return res.status(404).json({ success: false, message: 'Donation not found.' });
    }

    const donation = rows[0];
    const [reqCounts] = await connection.query(
      `SELECT
         SUM(CASE WHEN status IN ('ACCEPTED', 'READY_FOR_PICKUP', 'COMPLETED') THEN 1 ELSE 0 END) AS active_count,
         MAX(CASE WHEN status = 'REQUESTED' THEN requested_quantity ELSE 0 END) AS max_pending_qty
       FROM donation_requests
       WHERE donation_id = ?`,
      [donationId]
    );

    const activeCount = Number(reqCounts[0].active_count || 0);
    const maxPendingQty = Number(reqCounts[0].max_pending_qty || 0);

    if (
      !['Available', 'Requested'].includes(donation.status) ||
      Number(donation.quantity_available) !== Number(donation.quantity_total) ||
      activeCount > 0
    ) {
      await connection.rollback();
      if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
      return res.status(400).json({
        success: false,
        message: 'Only unaccepted Available or Requested donations can be edited.'
      });
    }

    if (data.quantity_total < maxPendingQty) {
      await connection.rollback();
      if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
      return res.status(400).json({
        success: false,
        message: `Cannot reduce quantity below an existing pending NGO request (${maxPendingQty} ${donation.quantity_unit}).`
      });
    }

    const nextImagePath = req.file ? `/uploads/${req.file.filename}` : donation.image_path;

    await connection.query(
      `UPDATE donations
       SET food_name = ?, category = ?, description = ?, quantity_total = ?,
           quantity_available = ?, quantity_unit = ?, prepared_at = ?, expires_at = ?,
           pickup_address = ?, city = ?, village_town = ?, district = ?, state = ?,
           pin_code = ?, contact_name = ?, contact_phone = ?, image_path = ?
       WHERE id = ?`,
      [
        data.food_name,
        data.category,
        data.description,
        data.quantity_total,
        data.quantity_total,
        data.quantity_unit,
        data.prepared_at,
        data.expires_at,
        data.pickup_address,
        data.city,
        data.village_town,
        data.district,
        data.state,
        data.pin_code,
        data.contact_name,
        data.contact_phone,
        nextImagePath,
        donationId
      ]
    );

    await connection.commit();

    if (req.file && donation.image_path) {
      removeUploadedFile(donation.image_path);
    }

    const [updatedRows] = await pool.query('SELECT * FROM donations WHERE id = ?', [donationId]);
    return res.status(200).json({
      success: true,
      message: 'Donation updated successfully.',
      data: { donation: updatedRows[0] }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    if (req.file) removeUploadedFile(`/uploads/${req.file.filename}`);
    return next(err);
  } finally {
    connection.release();
  }
}

async function deleteDonation(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const donationId = Number(req.params.id);
    if (!Number.isInteger(donationId) || donationId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid donation ID.' });
    }

    await connection.beginTransaction();

    const [rows] = await connection.query(
      'SELECT * FROM donations WHERE id = ? AND donor_id = ? FOR UPDATE',
      [donationId, req.user.id]
    );
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Donation not found.' });
    }

    const donation = rows[0];
    const [activeRows] = await connection.query(
      `SELECT COUNT(*) AS active_count
       FROM donation_requests
       WHERE donation_id = ?
         AND status IN ('ACCEPTED', 'READY_FOR_PICKUP', 'COMPLETED')`,
      [donationId]
    );

    if (
      !['Available', 'Requested', 'Expired', 'Cancelled'].includes(donation.status) ||
      Number(activeRows[0].active_count) > 0
    ) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Cannot delete a donation that has accepted, ready, or completed pickups.'
      });
    }

    await connection.query('DELETE FROM donations WHERE id = ?', [donationId]);
    await connection.commit();

    if (donation.image_path) {
      removeUploadedFile(donation.image_path);
    }

    return res.status(200).json({
      success: true,
      message: 'Donation deleted successfully.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function cancelDonation(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const donationId = Number(req.params.id);
    if (!Number.isInteger(donationId) || donationId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid donation ID.' });
    }

    await connection.beginTransaction();

    const [rows] = await connection.query(
      'SELECT * FROM donations WHERE id = ? AND donor_id = ? FOR UPDATE',
      [donationId, req.user.id]
    );
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Donation not found.' });
    }

    const donation = rows[0];
    const [activeRows] = await connection.query(
      `SELECT COUNT(*) AS active_count
       FROM donation_requests
       WHERE donation_id = ?
         AND status IN ('ACCEPTED', 'READY_FOR_PICKUP', 'COMPLETED')`,
      [donationId]
    );

    if (Number(activeRows[0].active_count) > 0) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Cannot cancel a donation with accepted or completed NGO pickups. Cancel the individual request first if needed.'
      });
    }

    if (['Completed', 'Expired', 'Cancelled'].includes(donation.status)) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: `Donation is already ${donation.status}.`
      });
    }

    const [pendingReqs] = await connection.query(
      "SELECT id, ngo_id FROM donation_requests WHERE donation_id = ? AND status = 'REQUESTED'",
      [donationId]
    );

    await connection.query("UPDATE donations SET status = 'Cancelled', quantity_available = 0 WHERE id = ?", [
      donationId
    ]);
    await connection.query(
      `UPDATE donation_requests
       SET status = 'CANCELLED',
           donor_response_note = 'Donation was cancelled by the donor.',
           latest_update = 'Donation listing was cancelled by the donor.',
           latest_update_at = NOW()
       WHERE donation_id = ? AND status = 'REQUESTED'`,
      [donationId]
    );

    for (const pr of pendingReqs) {
      await connection.query(
        `INSERT INTO request_status_history (request_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
         VALUES (?, 'REQUESTED', 'CANCELLED', ?, 'donor', 'Donation was cancelled by the donor.')`,
        [pr.id, req.user.id]
      );
      await createNotification(connection, {
        userId: pr.ngo_id,
        type: 'REQUEST_CANCELLED',
        title: 'Request Cancelled',
        message: `Your request for "${donation.food_name}" was cancelled because the donor cancelled the listing.`,
        donationId,
        requestId: pr.id
      });
    }

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Donation cancelled successfully.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

module.exports = {
  getAvailableDonations,
  getDonationById,
  getDonorDonations,
  createDonation,
  updateDonation,
  deleteDonation,
  cancelDonation
};
