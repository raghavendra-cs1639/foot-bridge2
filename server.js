const path = require('path');
const express = require('express');
const session = require('express-session');
require('dotenv').config();

const { pool, testConnection } = require('./db');
const MySQLSessionStore = require('./utils/mysqlSessionStore');
const { attachCurrentUser, requireAuth, requireRole } = require('./middleware/auth');
const { syncExpiredDonations } = require('./utils/expiryService');

const authRoutes = require('./routes/authRoutes');
const donationRoutes = require('./routes/donationRoutes');
const requestRoutes = require('./routes/requestRoutes');
const adminRoutes = require('./routes/adminRoutes');
const publicRoutes = require('./routes/publicRoutes');
const profileRoutes = require('./routes/profileRoutes');
const notificationRoutes = require('./routes/notificationRoutes');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const sessionStore = new MySQLSessionStore(pool);

if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Basic security headers without external dependencies
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

app.use(
  session({
    name: 'foodbridge.sid',
    secret: process.env.SESSION_SECRET || 'foodbridge_dev_secret_change_me',
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    }
  })
);

app.use(attachCurrentUser);

// Health check
app.get('/api/health', async (req, res) => {
  try {
    await testConnection();
    return res.status(200).json({ success: true, message: 'FoodBridge server and MySQL are healthy.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Database connection error.' });
  }
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/donations', donationRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/notifications', notificationRoutes);

// Protected dashboard pages (stored outside /public so direct URL access is strictly enforced)
app.get('/donor-dashboard.html', requireAuth, requireRole('donor'), (req, res) => {
  res.sendFile(path.join(__dirname, 'protected_pages', 'donor-dashboard.html'));
});

app.get('/ngo-dashboard.html', requireAuth, requireRole('ngo'), (req, res) => {
  res.sendFile(path.join(__dirname, 'protected_pages', 'ngo-dashboard.html'));
});

app.get('/admin-dashboard.html', requireAuth, requireRole('admin'), (req, res) => {
  res.sendFile(path.join(__dirname, 'protected_pages', 'admin-dashboard.html'));
});

// Static assets & uploaded food images
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));

// API 404 handler
app.use('/api/*', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found.'
  });
});

// Page 404 fallback
app.use((req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'An unexpected server error occurred.'
    });
  }
  return res.status(500).send('Internal server error.');
});

async function startServer() {
  try {
    await testConnection();
    await syncExpiredDonations();
    await sessionStore.purgeExpired();

    // Background housekeeping every 5 minutes
    const housekeepingTimer = setInterval(async () => {
      try {
        await syncExpiredDonations();
        await sessionStore.purgeExpired();
      } catch (err) {
        console.error('Housekeeping warning:', err.message);
      }
    }, 5 * 60 * 1000);
    housekeepingTimer.unref();

    app.listen(PORT, () => {
      console.log(`FoodBridge server running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Could not start FoodBridge server because MySQL connection failed:', err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
