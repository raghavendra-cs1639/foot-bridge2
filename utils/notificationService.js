const { pool } = require('../db');

async function createNotification(
  db = pool,
  { userId, type, title, message, donationId = null, requestId = null }
) {
  if (!userId) return null;
  const [result] = await db.query(
    `INSERT INTO notifications (user_id, type, title, message, donation_id, request_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, type, String(title).slice(0, 160), String(message), donationId || null, requestId || null]
  );
  return result.insertId;
}

async function invalidateUserSessions(db = pool, userId, exceptSessionId = null) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;
  const p1 = `%"userId":${uid},%`;
  const p2 = `%"userId":${uid}}%`;
  if (exceptSessionId) {
    await db.query(
      'DELETE FROM user_sessions WHERE (data LIKE ? OR data LIKE ?) AND session_id <> ?',
      [p1, p2, exceptSessionId]
    );
  } else {
    await db.query('DELETE FROM user_sessions WHERE data LIKE ? OR data LIKE ?', [p1, p2]);
  }
}

module.exports = {
  createNotification,
  invalidateUserSessions
};
