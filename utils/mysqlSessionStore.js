const session = require('express-session');

/**
 * Lightweight MySQL-backed express-session store so login sessions
 * survive server restarts and can be cleaned up cleanly.
 */
class MySQLSessionStore extends session.Store {
  constructor(pool, options = {}) {
    super();
    this.pool = pool;
    this.ttlMs = options.ttlMs || 24 * 60 * 60 * 1000;
  }

  async get(sid, callback) {
    try {
      const now = Date.now();
      const [rows] = await this.pool.query(
        'SELECT data, expires FROM user_sessions WHERE session_id = ?',
        [sid]
      );
      if (rows.length === 0) {
        return callback(null, null);
      }
      if (Number(rows[0].expires) < now) {
        await this.pool.query('DELETE FROM user_sessions WHERE session_id = ?', [sid]);
        return callback(null, null);
      }
      const parsed = rows[0].data ? JSON.parse(rows[0].data) : null;
      return callback(null, parsed);
    } catch (err) {
      return callback(err);
    }
  }

  async set(sid, sessionData, callback) {
    try {
      const maxAge = sessionData?.cookie?.maxAge;
      const expires = Date.now() + (typeof maxAge === 'number' ? maxAge : this.ttlMs);
      const data = JSON.stringify(sessionData);

      await this.pool.query(
        `INSERT INTO user_sessions (session_id, expires, data)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE expires = VALUES(expires), data = VALUES(data)`,
        [sid, expires, data]
      );
      return callback && callback(null);
    } catch (err) {
      return callback && callback(err);
    }
  }

  async destroy(sid, callback) {
    try {
      await this.pool.query('DELETE FROM user_sessions WHERE session_id = ?', [sid]);
      return callback && callback(null);
    } catch (err) {
      return callback && callback(err);
    }
  }

  async touch(sid, sessionData, callback) {
    try {
      const maxAge = sessionData?.cookie?.maxAge;
      const expires = Date.now() + (typeof maxAge === 'number' ? maxAge : this.ttlMs);
      await this.pool.query('UPDATE user_sessions SET expires = ? WHERE session_id = ?', [
        expires,
        sid
      ]);
      return callback && callback(null);
    } catch (err) {
      return callback && callback(err);
    }
  }

  async purgeExpired() {
    await this.pool.query('DELETE FROM user_sessions WHERE expires < ?', [Date.now()]);
  }
}

module.exports = MySQLSessionStore;
