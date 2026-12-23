const { pool } = require('../db');
const { createNotification } = require('./notificationService');

/**
 * Marks unallocated donations whose expiry timestamp has passed as 'Expired',
 * cancels any still-pending 'REQUESTED' requests on them, and notifies those NGOs.
 */
async function syncExpiredDonations(db = pool) {
  const [expiredPendingRequests] = await db.query(
    `SELECT dr.id AS request_id, dr.donation_id, dr.ngo_id, d.food_name
     FROM donation_requests dr
     INNER JOIN donations d ON d.id = dr.donation_id
     WHERE d.expires_at <= NOW()
       AND d.status IN ('Available', 'Requested')
       AND dr.status = 'REQUESTED'`
  );

  if (expiredPendingRequests.length > 0) {
    const reqIds = expiredPendingRequests.map((r) => r.request_id);
    await db.query(
      `UPDATE donation_requests
       SET status = 'CANCELLED',
           donor_response_note = COALESCE(NULLIF(donor_response_note, ''), 'Donation expired before confirmation.'),
           latest_update = 'Request cancelled because the food listing expired.',
           latest_update_at = NOW()
       WHERE id IN (?)`,
      [reqIds]
    );

    for (const row of expiredPendingRequests) {
      await db.query(
        `INSERT INTO request_status_history (request_id, from_status, to_status, changed_by_role, note)
         VALUES (?, 'REQUESTED', 'CANCELLED', 'system', 'Donation expired before confirmation.')`,
        [row.request_id]
      );
      await createNotification(db, {
        userId: row.ngo_id,
        type: 'REQUEST_CANCELLED',
        title: 'Request Cancelled (Listing Expired)',
        message: `Your request for "${row.food_name}" was cancelled because the food listing expired before confirmation.`,
        donationId: row.donation_id,
        requestId: row.request_id
      });
    }
  }

  await db.query(
    `UPDATE donations d
     SET d.status = 'Expired'
     WHERE d.expires_at <= NOW()
       AND d.status IN ('Available', 'Requested')
       AND NOT EXISTS (
         SELECT 1 FROM donation_requests dr
         WHERE dr.donation_id = d.id
           AND dr.status IN ('ACCEPTED', 'READY_FOR_PICKUP')
       )`
  );
}

/**
 * Derives the effective donation status from donation availability/expiry and
 * request status counts, ensuring partial completions never hide remaining available food.
 */
function computeEffectiveDonationStatus(donation, counts) {
  const pending = Number(counts.pending || 0);
  const accepted = Number(counts.accepted || 0);
  const ready = Number(counts.ready || 0);
  const completed = Number(counts.completed || 0);
  const inProgressCount = accepted + ready;

  if (
    donation.status === 'Cancelled' ||
    (donation.status === 'Expired' && inProgressCount === 0 && pending === 0)
  ) {
    return donation.status;
  }

  const qtyAvailable = Number(donation.quantity_available);

  if (qtyAvailable <= 0) {
    if (inProgressCount === 0 && pending === 0 && completed > 0) {
      return 'Completed';
    }
    if (ready > 0 && accepted === 0) return 'Ready for Pickup';
    if (inProgressCount > 0) return 'Accepted';
  }

  if (inProgressCount > 0) {
    if (ready > 0 && accepted === 0 && pending === 0) return 'Ready for Pickup';
    return 'Accepted';
  }

  if (pending > 0) {
    return 'Requested';
  }

  if (new Date(donation.expires_at) <= new Date()) {
    if (completed > 0 && qtyAvailable <= 0) return 'Completed';
    return 'Expired';
  }

  return 'Available';
}

/**
 * Recomputes a donation's overall status from its available quantity and requests.
 */
async function syncDonationStatus(connection, donationId) {
  const [donationRows] = await connection.query(
    'SELECT id, quantity_available, status, expires_at FROM donations WHERE id = ? FOR UPDATE',
    [donationId]
  );
  if (donationRows.length === 0) return;

  const donation = donationRows[0];
  if (donation.status === 'Cancelled' || donation.status === 'Expired') {
    return;
  }

  const [requests] = await connection.query(
    'SELECT status FROM donation_requests WHERE donation_id = ?',
    [donationId]
  );

  const counts = requests.reduce(
    (acc, row) => {
      if (row.status === 'REQUESTED') acc.pending += 1;
      else if (row.status === 'ACCEPTED') acc.accepted += 1;
      else if (row.status === 'READY_FOR_PICKUP') acc.ready += 1;
      else if (row.status === 'COMPLETED') acc.completed += 1;
      return acc;
    },
    { pending: 0, accepted: 0, ready: 0, completed: 0 }
  );

  const nextStatus = computeEffectiveDonationStatus(donation, counts);

  if (nextStatus !== donation.status) {
    await connection.query('UPDATE donations SET status = ? WHERE id = ?', [nextStatus, donationId]);
  }
}

module.exports = {
  syncExpiredDonations,
  syncDonationStatus,
  computeEffectiveDonationStatus
};
