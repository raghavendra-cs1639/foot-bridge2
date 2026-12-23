const { pool } = require('../db');
const { syncExpiredDonations, syncDonationStatus } = require('../utils/expiryService');
const { createNotification } = require('../utils/notificationService');
const { cleanText, parsePositiveDecimal, parsePositiveInt } = require('../middleware/validation');

// Strict single source of truth state machine
const TRANSITION_RULES = {
  REQUESTED: {
    CANCELLED: ['ngo']
  },
  ACCEPTED: {
    READY_FOR_PICKUP: ['donor'],
    CANCELLED: ['donor', 'ngo']
  },
  READY_FOR_PICKUP: {
    COMPLETED: ['ngo']
  }
};

async function recordStatusHistory(db, { requestId, fromStatus, toStatus, userId, role, note = null }) {
  await db.query(
    `INSERT INTO request_status_history (
       request_id, from_status, to_status, changed_by_user_id, changed_by_role, note
     ) VALUES (?, ?, ?, ?, ?, ?)`,
    [requestId, fromStatus || null, toStatus, userId || null, role || null, note ? String(note).slice(0, 255) : null]
  );
}

async function createRequest(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const donationId = Number(req.body.donation_id);
    const requestedQuantity = parsePositiveDecimal(req.body.requested_quantity);
    const beneficiariesCount = parsePositiveInt(req.body.beneficiaries_count);
    const pickupPlan = cleanText(req.body.pickup_plan, 255) || null;
    const ngoContactName = cleanText(req.body.ngo_contact_name, 120) || req.user.full_name;
    const ngoContactPhone = cleanText(req.body.ngo_contact_phone, 20) || req.user.phone;
    const message = cleanText(req.body.message, 800) || null;

    if (!Number.isInteger(donationId) || donationId <= 0) {
      return res.status(400).json({ success: false, message: 'Valid donation ID is required.' });
    }
    if (!requestedQuantity) {
      return res.status(400).json({ success: false, message: 'Requested quantity must be a positive number.' });
    }

    await connection.beginTransaction();
    await syncExpiredDonations(connection);

    const [donationRows] = await connection.query(
      `SELECT d.*, u.is_active AS donor_active
       FROM donations d
       INNER JOIN users u ON u.id = d.donor_id
       WHERE d.id = ?
       FOR UPDATE`,
      [donationId]
    );

    if (donationRows.length === 0 || !donationRows[0].donor_active) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Donation not found or unavailable.' });
    }

    const donation = donationRows[0];
    if (
      ['Completed', 'Expired', 'Cancelled'].includes(donation.status) ||
      new Date(donation.expires_at) <= new Date() ||
      Number(donation.quantity_available) <= 0
    ) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'This donation is no longer available for requests.'
      });
    }

    if (requestedQuantity > Number(donation.quantity_available)) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: `Requested quantity (${requestedQuantity}) exceeds available quantity (${Number(
          donation.quantity_available
        )} ${donation.quantity_unit}).`
      });
    }

    const [existingReq] = await connection.query(
      'SELECT id, status FROM donation_requests WHERE donation_id = ? AND ngo_id = ?',
      [donationId, req.user.id]
    );
    if (existingReq.length > 0) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: 'You have already submitted a request for this donation.'
      });
    }

    const [insertResult] = await connection.query(
      `INSERT INTO donation_requests (
         donation_id, ngo_id, requested_quantity, beneficiaries_count,
         pickup_plan, ngo_contact_name, ngo_contact_phone,
         message, latest_update, latest_update_at, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Food request submitted by NGO.', NOW(), 'REQUESTED')`,
      [
        donationId,
        req.user.id,
        requestedQuantity,
        beneficiariesCount,
        pickupPlan,
        ngoContactName,
        ngoContactPhone,
        message
      ]
    );

    const requestId = insertResult.insertId;

    await recordStatusHistory(connection, {
      requestId,
      fromStatus: null,
      toStatus: 'REQUESTED',
      userId: req.user.id,
      role: 'ngo',
      note: message || 'Food request submitted by NGO.'
    });

    if (donation.status === 'Available') {
      await connection.query("UPDATE donations SET status = 'Requested' WHERE id = ?", [donationId]);
    }

    const ngoDisplay = req.user.organization_name || req.user.full_name;
    await createNotification(connection, {
      userId: donation.donor_id,
      type: 'NEW_REQUEST',
      title: 'New Food Request Received',
      message: `${ngoDisplay} requested ${requestedQuantity} ${donation.quantity_unit} of "${donation.food_name}".`,
      donationId,
      requestId
    });

    await connection.commit();

    return res.status(201).json({
      success: true,
      message: 'Food request sent to donor successfully.',
      data: { requestId }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        success: false,
        message: 'You have already submitted a request for this donation.'
      });
    }
    return next(err);
  } finally {
    connection.release();
  }
}

async function getNgoRequests(req, res, next) {
  try {
    await syncExpiredDonations();

    const [requests] = await pool.query(
      `SELECT dr.*,
              d.food_name, d.category, d.description AS food_description,
              d.quantity_unit, d.quantity_total, d.quantity_available,
              d.prepared_at, d.expires_at, d.pickup_address, d.city, d.village_town,
              d.district, d.state, d.pin_code, d.contact_name, d.contact_phone, d.image_path,
              d.status AS donation_status,
              COALESCE(NULLIF(donor.organization_name, ''), donor.full_name) AS donor_name,
              donor.donor_type,
              donor.phone AS donor_phone,
              donor.email AS donor_email,
              pd.pickup_person_name, pd.pickup_person_phone, pd.scheduled_pickup_time,
              pd.ready_at, pd.picked_up_at, pd.completed_at, pd.notes AS pickup_notes,
              COALESCE(dr.pickup_instructions, pd.pickup_instructions) AS pickup_instructions,
              pd.pickup_issue_note,
              (SELECT COUNT(*) FROM request_messages rm WHERE rm.request_id = dr.id) AS message_count
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       INNER JOIN users donor ON donor.id = d.donor_id
       LEFT JOIN pickup_details pd ON pd.request_id = dr.id
       WHERE dr.ngo_id = ?
       ORDER BY COALESCE(dr.latest_update_at, dr.updated_at, dr.created_at) DESC`,
      [req.user.id]
    );

    const [availRows] = await pool.query(
      `SELECT COUNT(*) AS available_count
       FROM donations d
       INNER JOIN users u ON u.id = d.donor_id
       WHERE d.quantity_available > 0
         AND d.status NOT IN ('Completed', 'Expired', 'Cancelled')
         AND d.expires_at > NOW()
         AND u.is_active = 1`
    );

    const stats = {
      totalAvailableFood: Number(availRows[0].available_count || 0),
      totalRequests: requests.length,
      awaitingResponse: requests.filter((r) => r.status === 'REQUESTED').length,
      acceptedRequests: requests.filter((r) => r.status === 'ACCEPTED').length,
      readyForPickup: requests.filter((r) => r.status === 'READY_FOR_PICKUP').length,
      activeRequests: requests.filter((r) => ['ACCEPTED', 'READY_FOR_PICKUP'].includes(r.status)).length,
      completedPickups: requests.filter((r) => r.status === 'COMPLETED').length,
      rejectedOrCancelled: requests.filter((r) => ['REJECTED', 'CANCELLED'].includes(r.status)).length
    };

    const normalized = requests.map((r) => ({
      ...r,
      requested_quantity: Number(r.requested_quantity),
      quantity_total: Number(r.quantity_total),
      quantity_available: Number(r.quantity_available),
      message_count: Number(r.message_count || 0)
    }));

    return res.status(200).json({
      success: true,
      data: { requests: normalized, stats }
    });
  } catch (err) {
    return next(err);
  }
}

async function getDonorRequests(req, res, next) {
  try {
    await syncExpiredDonations();

    const [requests] = await pool.query(
      `SELECT dr.*,
              d.food_name, d.category, d.quantity_unit, d.quantity_total, d.quantity_available,
              d.pickup_address, d.city, d.village_town, d.district, d.state, d.pin_code,
              d.contact_name, d.contact_phone, d.expires_at, d.status AS donation_status,
              ngo.full_name AS ngo_full_name,
              COALESCE(NULLIF(ngo.organization_name, ''), ngo.full_name) AS ngo_name,
              COALESCE(NULLIF(dr.ngo_contact_name, ''), ngo.full_name) AS ngo_contact_name,
              COALESCE(NULLIF(dr.ngo_contact_phone, ''), ngo.phone) AS ngo_phone,
              ngo.email AS ngo_email,
              ngo.ngo_registration_no,
              ngo.city AS ngo_city,
              ngo.district AS ngo_district,
              ngo.state AS ngo_state,
              pd.pickup_person_name, pd.pickup_person_phone, pd.scheduled_pickup_time,
              pd.ready_at, pd.picked_up_at, pd.completed_at, pd.notes AS pickup_notes,
              COALESCE(dr.pickup_instructions, pd.pickup_instructions) AS pickup_instructions,
              pd.pickup_issue_note,
              (SELECT COUNT(*) FROM request_messages rm WHERE rm.request_id = dr.id) AS message_count
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       INNER JOIN users ngo ON ngo.id = dr.ngo_id
       LEFT JOIN pickup_details pd ON pd.request_id = dr.id
       WHERE d.donor_id = ?
       ORDER BY COALESCE(dr.latest_update_at, dr.updated_at, dr.created_at) DESC`,
      [req.user.id]
    );

    const stats = {
      totalRequests: requests.length,
      newRequests: requests.filter((r) => r.status === 'REQUESTED').length,
      acceptedRequests: requests.filter((r) => r.status === 'ACCEPTED').length,
      readyForPickup: requests.filter((r) => r.status === 'READY_FOR_PICKUP').length,
      completedRequests: requests.filter((r) => r.status === 'COMPLETED').length,
      rejectedOrCancelled: requests.filter((r) => ['REJECTED', 'CANCELLED'].includes(r.status)).length
    };

    const normalized = requests.map((r) => ({
      ...r,
      requested_quantity: Number(r.requested_quantity),
      quantity_total: Number(r.quantity_total),
      quantity_available: Number(r.quantity_available),
      message_count: Number(r.message_count || 0)
    }));

    return res.status(200).json({
      success: true,
      data: { requests: normalized, stats }
    });
  } catch (err) {
    return next(err);
  }
}

async function getRequestDetails(req, res, next) {
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }

    const [rows] = await pool.query(
      `SELECT dr.*,
              d.donor_id, d.food_name, d.category, d.description AS food_description,
              d.quantity_unit, d.quantity_total, d.quantity_available,
              d.prepared_at, d.expires_at, d.pickup_address, d.city, d.village_town,
              d.district, d.state, d.pin_code, d.contact_name, d.contact_phone, d.image_path,
              d.status AS donation_status,
              COALESCE(NULLIF(donor.organization_name, ''), donor.full_name) AS donor_name,
              donor.phone AS donor_phone,
              donor.donor_type,
              COALESCE(NULLIF(ngo.organization_name, ''), ngo.full_name) AS ngo_name,
              COALESCE(NULLIF(dr.ngo_contact_name, ''), ngo.full_name) AS ngo_contact_name,
              COALESCE(NULLIF(dr.ngo_contact_phone, ''), ngo.phone) AS ngo_phone,
              ngo.ngo_registration_no,
              ngo.city AS ngo_city, ngo.district AS ngo_district, ngo.state AS ngo_state,
              pd.pickup_person_name, pd.pickup_person_phone, pd.scheduled_pickup_time,
              pd.ready_at, pd.picked_up_at, pd.completed_at, pd.notes AS pickup_notes,
              COALESCE(dr.pickup_instructions, pd.pickup_instructions) AS pickup_instructions,
              pd.pickup_issue_note
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       INNER JOIN users donor ON donor.id = d.donor_id
       INNER JOIN users ngo ON ngo.id = dr.ngo_id
       LEFT JOIN pickup_details pd ON pd.request_id = dr.id
       WHERE dr.id = ?`,
      [requestId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const row = rows[0];
    const isAllowed =
      req.user.role === 'admin' ||
      (req.user.role === 'donor' && row.donor_id === req.user.id) ||
      (req.user.role === 'ngo' && row.ngo_id === req.user.id);

    if (!isAllowed) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const [messages] = await pool.query(
      `SELECT rm.*,
              COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS sender_name
       FROM request_messages rm
       INNER JOIN users u ON u.id = rm.sender_id
       WHERE rm.request_id = ?
       ORDER BY rm.created_at ASC, rm.id ASC`,
      [requestId]
    );

    const [history] = await pool.query(
      `SELECT rsh.*,
              COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS changed_by_name
       FROM request_status_history rsh
       LEFT JOIN users u ON u.id = rsh.changed_by_user_id
       WHERE rsh.request_id = ?
       ORDER BY rsh.created_at ASC, rsh.id ASC`,
      [requestId]
    );

    return res.status(200).json({
      success: true,
      data: {
        request: {
          ...row,
          requested_quantity: Number(row.requested_quantity),
          quantity_total: Number(row.quantity_total),
          quantity_available: Number(row.quantity_available)
        },
        messages,
        history
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function acceptRequest(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }

    const donorNote = cleanText(req.body.donor_response_note, 500) || 'Your food request has been accepted.';
    const pickupInstructions = cleanText(req.body.pickup_instructions, 600) || null;
    const scheduledPickupTime = req.body.scheduled_pickup_time
      ? new Date(req.body.scheduled_pickup_time)
      : null;
    if (scheduledPickupTime && Number.isNaN(scheduledPickupTime.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid scheduled pickup date/time.' });
    }

    await connection.beginTransaction();
    await syncExpiredDonations(connection);

    const [reqRows] = await connection.query(
      `SELECT dr.*, d.donor_id, d.food_name, d.quantity_available, d.quantity_unit, d.status AS donation_status, d.expires_at
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       WHERE dr.id = ?
       FOR UPDATE`,
      [requestId]
    );

    if (reqRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const reqRow = reqRows[0];
    if (reqRow.donor_id !== req.user.id) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (reqRow.status !== 'REQUESTED') {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: `Cannot accept request in '${reqRow.status}' status.`
      });
    }

    const [donationRows] = await connection.query(
      'SELECT * FROM donations WHERE id = ? FOR UPDATE',
      [reqRow.donation_id]
    );
    const donation = donationRows[0];

    if (
      ['Expired', 'Cancelled', 'Completed'].includes(donation.status) ||
      new Date(donation.expires_at) <= new Date()
    ) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Cannot accept a request for an expired, cancelled, or completed donation.'
      });
    }

    const qtyAvail = Number(donation.quantity_available);
    const reqQty = Number(reqRow.requested_quantity);

    if (reqQty > qtyAvail) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: `Insufficient available quantity (${qtyAvail} ${donation.quantity_unit} left, NGO requested ${reqQty}).`
      });
    }

    const newAvailable = Math.round((qtyAvail - reqQty) * 100) / 100;

    await connection.query(
      `UPDATE donation_requests
       SET status = 'ACCEPTED',
           donor_response_note = ?,
           pickup_instructions = ?,
           latest_update = 'Your food request has been accepted.',
           latest_update_at = NOW()
       WHERE id = ?`,
      [donorNote, pickupInstructions, requestId]
    );

    await connection.query(
      `INSERT INTO pickup_details (request_id, scheduled_pickup_time, pickup_instructions, notes)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         scheduled_pickup_time = COALESCE(VALUES(scheduled_pickup_time), scheduled_pickup_time),
         pickup_instructions = COALESCE(VALUES(pickup_instructions), pickup_instructions),
         notes = COALESCE(VALUES(notes), notes)`,
      [requestId, scheduledPickupTime || null, pickupInstructions, donorNote]
    );

    await recordStatusHistory(connection, {
      requestId,
      fromStatus: 'REQUESTED',
      toStatus: 'ACCEPTED',
      userId: req.user.id,
      role: 'donor',
      note: donorNote
    });

    await connection.query('UPDATE donations SET quantity_available = ? WHERE id = ?', [
      newAvailable,
      donation.id
    ]);

    const donorDisplay = req.user.organization_name || req.user.full_name;
    await createNotification(connection, {
      userId: reqRow.ngo_id,
      type: 'REQUEST_ACCEPTED',
      title: 'Food Request Accepted',
      message: `Your food request for ${reqQty} ${donation.quantity_unit} of "${donation.food_name}" has been accepted by ${donorDisplay}.`,
      donationId: donation.id,
      requestId
    });

    // Auto-reject competing pending requests that can no longer be fulfilled
    let autoRejectedRows = [];
    let autoRejectReason = '';
    if (newAvailable <= 0) {
      const [rowsToReject] = await connection.query(
        `SELECT id, ngo_id FROM donation_requests
         WHERE donation_id = ? AND id <> ? AND status = 'REQUESTED'`,
        [donation.id, requestId]
      );
      autoRejectedRows = rowsToReject;
      autoRejectReason = 'All remaining food quantity was allocated to another NGO.';
    } else {
      const [rowsToReject] = await connection.query(
        `SELECT id, ngo_id FROM donation_requests
         WHERE donation_id = ? AND id <> ? AND status = 'REQUESTED' AND requested_quantity > ?`,
        [donation.id, requestId, newAvailable]
      );
      autoRejectedRows = rowsToReject;
      autoRejectReason = `Remaining available quantity (${newAvailable} ${donation.quantity_unit}) is less than your requested quantity.`;
    }

    if (autoRejectedRows.length > 0) {
      const rejectIds = autoRejectedRows.map((r) => r.id);
      await connection.query(
        `UPDATE donation_requests
         SET status = 'REJECTED',
             donor_response_note = ?,
             latest_update = 'Request could not be fulfilled because available quantity changed.',
             latest_update_at = NOW()
         WHERE id IN (?)`,
        [autoRejectReason, rejectIds]
      );

      for (const rr of autoRejectedRows) {
        await recordStatusHistory(connection, {
          requestId: rr.id,
          fromStatus: 'REQUESTED',
          toStatus: 'REJECTED',
          userId: req.user.id,
          role: 'system',
          note: autoRejectReason
        });
        await createNotification(connection, {
          userId: rr.ngo_id,
          type: 'REQUEST_REJECTED',
          title: 'Food Request Not Fulfilled',
          message: `Your request for "${donation.food_name}" was rejected: ${autoRejectReason}`,
          donationId: donation.id,
          requestId: rr.id
        });
      }
    }

    await syncDonationStatus(connection, donation.id);
    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Request accepted and quantity allocated successfully.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function rejectRequest(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }

    const donorNote = cleanText(req.body.donor_response_note, 500);
    if (donorNote.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a brief rejection reason (at least 3 characters).'
      });
    }

    await connection.beginTransaction();

    const [reqRows] = await connection.query(
      `SELECT dr.*, d.donor_id, d.food_name
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       WHERE dr.id = ?
       FOR UPDATE`,
      [requestId]
    );

    if (reqRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const reqRow = reqRows[0];
    if (reqRow.donor_id !== req.user.id) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (reqRow.status !== 'REQUESTED') {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: `Cannot reject request in '${reqRow.status}' status.`
      });
    }

    await connection.query(
      `UPDATE donation_requests
       SET status = 'REJECTED',
           donor_response_note = ?,
           latest_update = 'Request rejected by donor.',
           latest_update_at = NOW()
       WHERE id = ?`,
      [donorNote, requestId]
    );

    await recordStatusHistory(connection, {
      requestId,
      fromStatus: 'REQUESTED',
      toStatus: 'REJECTED',
      userId: req.user.id,
      role: 'donor',
      note: donorNote
    });

    await createNotification(connection, {
      userId: reqRow.ngo_id,
      type: 'REQUEST_REJECTED',
      title: 'Food Request Rejected',
      message: `Your request for "${reqRow.food_name}" was rejected. Reason: ${donorNote}`,
      donationId: reqRow.donation_id,
      requestId
    });

    await syncDonationStatus(connection, reqRow.donation_id);
    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Request rejected.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function updatePickupInstructions(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }

    const pickupInstructions = cleanText(req.body.pickup_instructions, 600);
    const scheduledPickupTime = req.body.scheduled_pickup_time
      ? new Date(req.body.scheduled_pickup_time)
      : null;

    if (!pickupInstructions && !scheduledPickupTime) {
      return res.status(400).json({
        success: false,
        message: 'Please provide pickup instructions or a scheduled pickup time.'
      });
    }
    if (scheduledPickupTime && Number.isNaN(scheduledPickupTime.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid scheduled pickup date/time.' });
    }

    await connection.beginTransaction();

    const [reqRows] = await connection.query(
      `SELECT dr.*, d.donor_id, d.food_name
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       WHERE dr.id = ?
       FOR UPDATE`,
      [requestId]
    );

    if (reqRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const reqRow = reqRows[0];
    if (reqRow.donor_id !== req.user.id) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    if (!['ACCEPTED', 'READY_FOR_PICKUP'].includes(reqRow.status)) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Pickup instructions can only be updated for accepted or ready requests.'
      });
    }

    await connection.query(
      `UPDATE donation_requests
       SET pickup_instructions = COALESCE(?, pickup_instructions),
           latest_update = 'Pickup instructions updated by donor.',
           latest_update_at = NOW()
       WHERE id = ?`,
      [pickupInstructions || null, requestId]
    );

    await connection.query(
      `INSERT INTO pickup_details (request_id, scheduled_pickup_time, pickup_instructions)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         scheduled_pickup_time = COALESCE(VALUES(scheduled_pickup_time), scheduled_pickup_time),
         pickup_instructions = COALESCE(VALUES(pickup_instructions), pickup_instructions)`,
      [requestId, scheduledPickupTime || null, pickupInstructions || null]
    );

    await createNotification(connection, {
      userId: reqRow.ngo_id,
      type: 'PICKUP_INSTRUCTIONS_UPDATED',
      title: 'Pickup Instructions Updated',
      message: `Donor updated pickup details for "${reqRow.food_name}": ${pickupInstructions || 'Scheduled pickup time updated.'}`,
      donationId: reqRow.donation_id,
      requestId
    });

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Pickup instructions updated and NGO notified.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function updateRequestStatus(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const requestId = Number(req.params.id);
    const nextStatus = cleanText(req.body.status, 40).toUpperCase();
    const pickupPersonName = cleanText(req.body.pickup_person_name, 120) || null;
    const pickupPersonPhone = cleanText(req.body.pickup_person_phone, 20) || null;
    const pickupInstructions = cleanText(req.body.pickup_instructions, 600) || null;
    const notes = cleanText(req.body.notes, 255) || null;
    const cancelReason = cleanText(req.body.reason, 400) || null;

    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }

    await connection.beginTransaction();

    const [reqRows] = await connection.query(
      `SELECT dr.*, d.donor_id, d.food_name, d.pickup_address, d.city, d.contact_name, d.contact_phone,
              d.quantity_available, d.quantity_total, d.quantity_unit
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       WHERE dr.id = ?
       FOR UPDATE`,
      [requestId]
    );

    if (reqRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const reqRow = reqRows[0];
    const isDonorOwner = req.user.role === 'donor' && reqRow.donor_id === req.user.id;
    const isNgoOwner = req.user.role === 'ngo' && reqRow.ngo_id === req.user.id;

    if (!isDonorOwner && !isNgoOwner) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const allowedNext = TRANSITION_RULES[reqRow.status];
    if (!allowedNext || !allowedNext[nextStatus]) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: `Invalid status transition from '${reqRow.status}' to '${nextStatus}'.`
      });
    }

    if (!allowedNext[nextStatus].includes(req.user.role)) {
      await connection.rollback();
      return res.status(403).json({
        success: false,
        message: `Your role (${req.user.role}) is not permitted to transition from '${reqRow.status}' to '${nextStatus}'.`
      });
    }

    let latestUpdateText = 'Status updated.';
    let updatedResponseNote = reqRow.donor_response_note;

    if (nextStatus === 'READY_FOR_PICKUP') {
      latestUpdateText = 'Food is ready for pickup.';
    } else if (nextStatus === 'COMPLETED') {
      latestUpdateText = 'Food received and pickup completed.';
    } else if (nextStatus === 'CANCELLED') {
      const actorLabel = req.user.role === 'donor' ? 'donor' : 'NGO';
      latestUpdateText = cancelReason
        ? `Request cancelled by ${actorLabel}: ${cancelReason}`
        : `Request cancelled by ${actorLabel}.`;
      if (req.user.role === 'donor' && cancelReason) {
        updatedResponseNote = cancelReason;
      }
      // Restore reserved quantity if request had already been ACCEPTED
      if (reqRow.status === 'ACCEPTED') {
        await connection.query(
          'UPDATE donations SET quantity_available = LEAST(quantity_total, quantity_available + ?) WHERE id = ?',
          [reqRow.requested_quantity, reqRow.donation_id]
        );
      }
    }

    await connection.query(
      `UPDATE donation_requests
       SET status = ?,
           donor_response_note = ?,
           pickup_instructions = COALESCE(?, pickup_instructions),
           latest_update = ?,
           latest_update_at = NOW()
       WHERE id = ?`,
      [nextStatus, updatedResponseNote, pickupInstructions, latestUpdateText.slice(0, 255), requestId]
    );

    if (['READY_FOR_PICKUP', 'COMPLETED'].includes(nextStatus)) {
      const readyAt = nextStatus === 'READY_FOR_PICKUP' ? new Date() : null;
      const pickedUpAt = nextStatus === 'COMPLETED' ? new Date() : null;
      const completedAt = nextStatus === 'COMPLETED' ? new Date() : null;

      await connection.query(
        `INSERT INTO pickup_details (
          request_id, pickup_person_name, pickup_person_phone,
          ready_at, picked_up_at, completed_at, notes, pickup_instructions
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          pickup_person_name = COALESCE(VALUES(pickup_person_name), pickup_person_name),
          pickup_person_phone = COALESCE(VALUES(pickup_person_phone), pickup_person_phone),
          ready_at = COALESCE(VALUES(ready_at), ready_at),
          picked_up_at = COALESCE(VALUES(picked_up_at), picked_up_at),
          completed_at = COALESCE(VALUES(completed_at), completed_at),
          notes = COALESCE(VALUES(notes), notes),
          pickup_instructions = COALESCE(VALUES(pickup_instructions), pickup_instructions)`,
        [
          requestId,
          pickupPersonName,
          pickupPersonPhone,
          readyAt,
          pickedUpAt,
          completedAt,
          notes,
          pickupInstructions
        ]
      );
    }

    await recordStatusHistory(connection, {
      requestId,
      fromStatus: reqRow.status,
      toStatus: nextStatus,
      userId: req.user.id,
      role: req.user.role,
      note: cancelReason || notes || pickupInstructions || latestUpdateText
    });

    // Send notifications to the other party
    if (nextStatus === 'READY_FOR_PICKUP') {
      await createNotification(connection, {
        userId: reqRow.ngo_id,
        type: 'READY_FOR_PICKUP',
        title: 'Food Ready for Pickup',
        message: `"${reqRow.food_name}" (${reqRow.requested_quantity} ${reqRow.quantity_unit}) is ready for collection at ${reqRow.pickup_address}, ${reqRow.city}. Contact: ${reqRow.contact_name} (${reqRow.contact_phone}).`,
        donationId: reqRow.donation_id,
        requestId
      });
    } else if (nextStatus === 'COMPLETED') {
      const ngoDisplay = req.user.organization_name || req.user.full_name;
      await createNotification(connection, {
        userId: reqRow.donor_id,
        type: 'REQUEST_COMPLETED',
        title: 'Pickup Confirmed & Completed',
        message: `${ngoDisplay} confirmed receiving ${reqRow.requested_quantity} ${reqRow.quantity_unit} of "${reqRow.food_name}". Thank you for preventing food waste!`,
        donationId: reqRow.donation_id,
        requestId
      });
    } else if (nextStatus === 'CANCELLED') {
      const targetUserId = req.user.role === 'donor' ? reqRow.ngo_id : reqRow.donor_id;
      const actorDisplay = req.user.organization_name || req.user.full_name;
      await createNotification(connection, {
        userId: targetUserId,
        type: 'REQUEST_CANCELLED',
        title: 'Food Request Cancelled',
        message: `${actorDisplay} cancelled the request for "${reqRow.food_name}".${cancelReason ? ` Reason: ${cancelReason}` : ''}`,
        donationId: reqRow.donation_id,
        requestId
      });
    }

    await syncDonationStatus(connection, reqRow.donation_id);
    await connection.commit();

    return res.status(200).json({
      success: true,
      message: latestUpdateText
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function getRequestMessages(req, res, next) {
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }

    const [reqRows] = await pool.query(
      `SELECT dr.ngo_id, d.donor_id
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       WHERE dr.id = ?`,
      [requestId]
    );

    if (reqRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const row = reqRows[0];
    const isOwner =
      (req.user.role === 'donor' && row.donor_id === req.user.id) ||
      (req.user.role === 'ngo' && row.ngo_id === req.user.id) ||
      req.user.role === 'admin';

    if (!isOwner) {
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const [messages] = await pool.query(
      `SELECT rm.*,
              COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS sender_name
       FROM request_messages rm
       INNER JOIN users u ON u.id = rm.sender_id
       WHERE rm.request_id = ?
       ORDER BY rm.created_at ASC, rm.id ASC`,
      [requestId]
    );

    return res.status(200).json({
      success: true,
      data: { messages }
    });
  } catch (err) {
    return next(err);
  }
}

async function postRequestMessage(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const requestId = Number(req.params.id);
    const message = cleanText(req.body.message, 1000);

    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }
    if (message.length < 2) {
      return res.status(400).json({ success: false, message: 'Please enter a message.' });
    }

    await connection.beginTransaction();

    const [reqRows] = await connection.query(
      `SELECT dr.id, dr.donation_id, dr.ngo_id, d.donor_id, d.food_name
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       WHERE dr.id = ?
       FOR UPDATE`,
      [requestId]
    );

    if (reqRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const row = reqRows[0];
    const isDonorOwner = req.user.role === 'donor' && row.donor_id === req.user.id;
    const isNgoOwner = req.user.role === 'ngo' && row.ngo_id === req.user.id;

    if (!isDonorOwner && !isNgoOwner) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }

    const [insertRes] = await connection.query(
      `INSERT INTO request_messages (request_id, sender_id, sender_role, message)
       VALUES (?, ?, ?, ?)`,
      [requestId, req.user.id, req.user.role, message]
    );

    const recipientUserId = isDonorOwner ? row.ngo_id : row.donor_id;
    const senderDisplay = req.user.organization_name || req.user.full_name;
    await createNotification(connection, {
      userId: recipientUserId,
      type: 'NEW_MESSAGE',
      title: `New Message from ${senderDisplay}`,
      message: `Regarding "${row.food_name}": ${message}`,
      donationId: row.donation_id,
      requestId
    });

    await connection.commit();

    const [msgRows] = await pool.query(
      `SELECT rm.*,
              COALESCE(NULLIF(u.organization_name, ''), u.full_name) AS sender_name
       FROM request_messages rm
       INNER JOIN users u ON u.id = rm.sender_id
       WHERE rm.id = ?`,
      [insertRes.insertId]
    );

    return res.status(201).json({
      success: true,
      message: 'Message sent successfully.',
      data: { message: msgRows[0] }
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

async function reportPickupIssue(req, res, next) {
  const connection = await pool.getConnection();
  try {
    const requestId = Number(req.params.id);
    const issueNote = cleanText(req.body.issue, 600);

    if (!Number.isInteger(requestId) || requestId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }
    if (issueNote.length < 5) {
      return res.status(400).json({
        success: false,
        message: 'Please describe the pickup issue (at least 5 characters).'
      });
    }

    await connection.beginTransaction();

    const [reqRows] = await connection.query(
      `SELECT dr.*, d.donor_id, d.food_name
       FROM donation_requests dr
       INNER JOIN donations d ON d.id = dr.donation_id
       WHERE dr.id = ?
       FOR UPDATE`,
      [requestId]
    );

    if (reqRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Request not found.' });
    }

    const row = reqRows[0];
    if (row.ngo_id !== req.user.id) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Access denied.' });
    }
    if (!['ACCEPTED', 'READY_FOR_PICKUP'].includes(row.status)) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Pickup issues can only be reported for active accepted or ready pickups.'
      });
    }

    await connection.query(
      `INSERT INTO pickup_details (request_id, pickup_issue_note)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE pickup_issue_note = VALUES(pickup_issue_note)`,
      [requestId, issueNote]
    );

    await connection.query(
      `INSERT INTO request_messages (request_id, sender_id, sender_role, message)
       VALUES (?, ?, 'ngo', ?)`,
      [requestId, req.user.id, `[Pickup Issue] ${issueNote}`]
    );

    const ngoDisplay = req.user.organization_name || req.user.full_name;
    await createNotification(connection, {
      userId: row.donor_id,
      type: 'PICKUP_ISSUE',
      title: 'Pickup Issue Reported',
      message: `${ngoDisplay} reported an issue for "${row.food_name}": ${issueNote}`,
      donationId: row.donation_id,
      requestId
    });

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: 'Pickup issue reported to the donor.'
    });
  } catch (err) {
    await connection.rollback().catch(() => {});
    return next(err);
  } finally {
    connection.release();
  }
}

module.exports = {
  createRequest,
  getNgoRequests,
  getDonorRequests,
  getRequestDetails,
  acceptRequest,
  rejectRequest,
  updatePickupInstructions,
  updateRequestStatus,
  getRequestMessages,
  postRequestMessage,
  reportPickupIssue
};
