require('dotenv').config();

// SECURITY: Validate required secrets before starting
// This will throw an error and prevent startup if secrets are missing in production
const { validateSecurityConfig } = require('./config/securityValidation');
validateSecurityConfig();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const mongoSanitize = require('express-mongo-sanitize');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const swaggerSpec = require('./config/swagger');
const { connectDB, createIndexes } = require('./config/db');
const http = require('http');
const mongoose = require('mongoose');
const { initializeSocket, getIO } = require('./config/socket');

// Initialize Express app
const app = express();

// Trust proxy - Required for rate limiting behind nginx/load balancer
// This fixes the ERR_ERL_UNEXPECTED_X_FORWARDED_FOR warning
app.set('trust proxy', 1);

// Connect to MongoDB
// Payments: refuse sandbox keys in production (and live keys elsewhere) before serving anything
require('./config/payments').assertSafe();
require('./config/manualPayments').assertSafe();

// Email links: a wrong CLIENT_WEB_URL breaks verification quietly, so say so at boot.
require('./config/clientUrl').warnIfClientUrlWrong();
// Mail: verify the SMTP login at boot and every 30 minutes; /health reports the state.
const { startMailMonitor, stopMailMonitor } = require('./services/email.service');
const lifecycle = require('./config/lifecycle');
if (process.env.NODE_ENV !== 'test') startMailMonitor();
// Outreach: emails an admin started are sent a few a minute, 08:00-18:00, at most 40 a day.
if (process.env.NODE_ENV !== 'test') require('./services/outreachRunner').start();

// The server listens only once this is done (see SERVER below)
const dbReady = connectDB().then(() => {
  // Create indexes after connection
  createIndexes();
  // Escrow jobs: STK/payout polling, auto-release/refund, daily reconciliation
  if (process.env.NODE_ENV !== 'test') require('./jobs/payments.jobs').start();
  if (process.env.NODE_ENV !== 'test') require('./jobs/stk.jobs').start();
  // ID photos are deleted 30 days after the decision
  if (process.env.NODE_ENV !== 'test') require('./jobs/idFiles.job').start();
});

// ===== MIDDLEWARE =====

// Security Headers
app.use(helmet({
  contentSecurityPolicy: process.env.NODE_ENV === 'production',
  crossOriginEmbedderPolicy: false
}));

// CORS Configuration
const corsOptions = {
  origin: function (origin, callback) {
    const whitelist = [
      process.env.CLIENT_WEB_URL,
      process.env.CORS_ORIGIN,
      'https://dumuwaks.co.ke',
      'https://www.dumuwaks.co.ke',
      'https://dumuwaks.ementech.co.ke',
      'https://api.ementech.co.ke',
      'https://munene1212.github.io', // founder portfolio reads /api/v1/public/traction
      'http://localhost:3000',
      'http://localhost:3001',
      'http://localhost:5000', // Backend server (for Swagger UI)
      'http://localhost:5173', // Vite default
      'http://localhost:5174', // Vite alternative
      'http://127.0.0.1:3000',
      'http://127.0.0.1:5000',
      'http://127.0.0.1:5173',
    ].filter(Boolean); // Remove undefined values

    // In development, allow requests with no origin (like Postman, Swagger UI, mobile apps)
    if (process.env.NODE_ENV === 'development') {
      // Always allow in development
      callback(null, true);
      if (origin && whitelist.indexOf(origin) === -1) {
        console.warn(`⚠️  Non-whitelisted origin allowed in dev: ${origin}`);
      }
    } else {
      // In production, be strict
      if (!origin || whitelist.indexOf(origin) !== -1) {
        callback(null, true);
      } else {
        console.error(`❌ CORS blocked origin: ${origin}`);
        callback(new Error('Not allowed by CORS'));
      }
    }
  },
  credentials: true,
  optionsSuccessStatus: 200,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
};

// The WhatsApp assistant's API: server to server, behind a key, and deliberately without CORS
app.use('/api/v1/bot', express.json({ limit: '20kb' }), require('./routes/bot.routes'));

app.use(cors(corsOptions));

// Body Parser
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Compression
app.use(compression());

// Logging
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined'));
}

// MongoDB Injection Prevention
app.use(mongoSanitize());

// Rate Limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 500, // Increased from 100 to 500
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    // Skip rate limiting for health check and status endpoints
    // Evolution API posts WhatsApp events in bursts from one IP; the route
    // authenticates with its own secret.
    return (
      req.path === '/api/health' ||
      req.path === '/api/status' ||
      req.originalUrl.startsWith('/api/v1/whatsapp/webhook') ||
      req.originalUrl.startsWith('/api/v1/payments/intasend/webhook')
    );
  }
});

app.use('/api/', limiter);

// ===== ROUTES =====

// Health Check (both /health and /api/v1/health for Render compatibility)
// REVISION is written next to backend/ by the release packer (scripts/deploy)
const RELEASE = (() => {
  try {
    return require('fs').readFileSync(require('path').join(__dirname, '../../REVISION'), 'utf8').trim().slice(0, 12);
  } catch {
    return 'dev';
  }
})();
const healthCheckHandler = require('./controllers/health.controller').createHealthHandler(RELEASE);

app.get('/health', healthCheckHandler);
app.get('/api/v1/health', healthCheckHandler);

// API Info
app.get('/', (req, res) => {
  res.json({
    name: 'Dumu Waks API',
    version: process.env.API_VERSION || 'v1',
    description: 'AI-Powered Technician & Community Platform',
    documentation: '/api-docs',
    health: '/health',
    status: 'running'
  });
});

// Swagger Documentation
app.use('/api-docs', swaggerUi.serve);
app.get('/api-docs', swaggerUi.setup(swaggerSpec, {
  explorer: true,
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Dumu Waks API Documentation'
}));

// Swagger JSON endpoint
app.get('/api-docs.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.send(swaggerSpec);
});

// API Routes
// WhatsApp tap pings. Stateless: the 204 is the whole job. nginx logs the
// POST with its Referer, so the access log says which page sent a visitor to
// WhatsApp -- which a wa.me link, leaving the site, can never tell us.
app.post('/api/v1/track/wa', (req, res) => res.sendStatus(204));
app.use('/api/v1/auth', require('./routes/auth.routes'));
app.use('/api/v1/users', require('./routes/user.routes'));
app.use('/api/v1/bookings', require('./routes/booking.routes'));
app.use('/api/v1/transactions', require('./routes/transaction.routes'));
app.use('/api/v1/posts', require('./routes/post.routes'));
app.use('/api/v1/reviews', require('./routes/review.routes'));
app.use('/api/v1/conversations', require('./routes/conversation.routes'));
app.use('/api/v1/messages', require('./routes/message.routes'));
app.use('/api/v1/notifications', require('./routes/notification.routes'));
app.use('/api/v1/support', require('./routes/support.routes'));
app.use('/api/v1/manual-payments', require('./routes/manualPayments.routes'));
app.use('/api/v1/kyc', require('./routes/kyc.routes'));
app.use('/api/v1/reports', require('./routes/reports.routes'));
app.use('/api/v1/admin', require('./routes/launch.routes'));
app.use('/api/v1/people', require('./routes/people.routes'));
app.use('/api/v1/admin/staff', require('./routes/staff.routes'));
app.use('/api/v1/admin/categories', require('./routes/adminCategory.routes'));
app.use('/api/v1/admin/outreach', require('./routes/outreach.routes'));
app.use('/api/v1/admin/traffic', require('./routes/traffic.routes').admin);
app.use('/api/v1/public', require('./routes/traffic.routes').hit);
app.use('/api/v1/admin', require('./routes/admin.routes'));
app.use('/api/v1/admin/analytics', require('./routes/analytics.routes'));
app.use('/api/v1/public', require('./routes/traction.routes'));
// The public provider directory, reviews and counts (no login)
app.use('/api/v1/public', require('./routes/public.routes'));
app.use('/api/v1/admin/fee-config', require('./routes/feeConfig.routes'));
app.use('/api/v1/matching', require('./routes/matching.routes'));
app.use('/api/v1/media', require('./routes/media.routes'));
app.use('/api/v1/upload', require('./routes/upload.routes'));
app.use('/api/v1/work-gallery', require('./routes/workGallery.routes'));
app.use('/api/v1/payments/mpesa', require('./routes/mpesa.routes'));
app.use('/api/v1/mpesa/webhooks', require('./routes/mpesaWebhook.routes'));
app.use('/api/v1/payments/payouts', require('./routes/payout.routes'));
app.use('/api/v1/pricing', require('./routes/pricing.routes'));
app.use('/api/v1/services', require('./routes/service.routes'));
app.use('/api/v1/technician-services', require('./routes/technicianService.routes'));
app.use('/api/v1/profile/completeness', require('./routes/profileCompleteness.routes'));
app.use('/api/v1/escrow', require('./routes/escrow.routes'));
app.use('/api/v1/payment-plans', require('./routes/paymentPlan.routes'));
app.use('/api/v1/whatsapp', require('./routes/whatsapp.routes'));
// Daraja STK callback (public, secret path; off unless config/daraja.js says on). Before /payments: that router signs people in.
app.use('/api/v1/payments/daraja', require('./routes/daraja.routes'));
app.use('/api/v1/payments', require('./routes/payments.routes'));
app.use('/api/v1/mail/inbox', require('./routes/inbox.routes'));
app.use('/api/v1/mail/write', require('./routes/writer.routes'));
app.use('/api/v1/mail', require('./routes/mail.routes'));
app.use('/api/v1/email', require('./routes/emailPreferences.routes'));

// 404 Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
    path: req.originalUrl
  });
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Error:', err);

  // Mongoose Validation Error
  if (err.name === 'ValidationError') {
    const errors = Object.values(err.errors).map(e => e.message);
    return res.status(400).json({
      success: false,
      message: 'Validation Error',
      errors
    });
  }

  // Mongoose Duplicate Key Error
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern)[0];
    return res.status(400).json({
      success: false,
      message: `${field} already exists`
    });
  }

  // JWT Error
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      message: 'Invalid token'
    });
  }

  // JWT Expired Error
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      message: 'Token expired'
    });
  }

  // Default Error
  res.status(err.statusCode || 500).json({
    success: false,
    message: err.message || 'Internal Server Error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
});

// ===== SERVER =====
const PORT = process.env.PORT || 5000;

const server = http.createServer(app);
initializeSocket(server);

// Listen only once the database is connected, then tell PM2 we are ready. On a
// deploy PM2 (cluster mode, wait_ready) starts the new process and stops the
// old one only after this message, so nobody meets a closed port or a server
// that cannot reach its database. connectDB exits the process if it fails.
dbReady.then(() => {
  server.listen(PORT, () => {
    console.log(`
╔═══════════════════════════════════════╗
║     🚀 Dumu Waks Server Started      ║
╠═══════════════════════════════════════╣
║  Environment: ${process.env.NODE_ENV?.padEnd(23) || 'development'.padEnd(23)} ║
║  Port: ${PORT.toString().padEnd(30)} ║
║  URL: http://localhost:${PORT}${' '.repeat(17 - PORT.toString().length)} ║
╚═══════════════════════════════════════╝
  `);
    if (process.send) process.send('ready');
  });
});

// Graceful shutdown. Order matters: nothing new starts, then connections
// close and in-flight requests finish, and only then the database closes.
// Closing it first made every deploy log a burst of MongoClientClosedError.
const SHUTDOWN_MS = 10 * 1000; // PM2's kill_timeout (ecosystem.config.js) is longer
let stopping = false;
const gracefulShutdown = async (signal) => {
  if (stopping) return;
  stopping = true;
  console.log(`\n${signal} received — starting graceful shutdown...`);
  setTimeout(() => {
    console.error('Graceful shutdown timed out — forcing exit');
    process.exit(1);
  }, SHUTDOWN_MS).unref();

  // 1. Timers, scheduled jobs and the outreach sender stop
  lifecycle.beginShutdown();
  require('node-cron').getTasks().forEach((task) => task.stop());
  stopMailMonitor();
  require('./services/outreachRunner').stop();

  // 2. No new connections; socket connections drop at the transport, which
  // clients retry at once and so reach the new process (a socket.io
  // disconnect would tell them not to come back); running requests finish
  await new Promise((resolve) => {
    server.close(() => resolve());
    getIO().engine.close();
    server.closeIdleConnections();
  });
  console.log('HTTP server closed — in-flight requests finished');

  // 3. Work those requests started gets a moment, then the database closes
  await new Promise((r) => setTimeout(r, 500));
  try {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.close();
      console.log('MongoDB connection closed');
    }
  } catch (_) {}
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Handle unhandled promise rejections
process.on('unhandledRejection', (err) => {
  console.error('Unhandled Rejection:', err);
  server.close(() => process.exit(1));
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  process.exit(1);
});

module.exports = app;
