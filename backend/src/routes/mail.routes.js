const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const EmailLog = require('../models/EmailLog');
const ctrl = require('../controllers/mailOps.controller');

const router = express.Router();

// Per staff member, not per IP: the desk shares an office connection.
const staffKey = (req) => `mail-staff-${req.user ? req.user._id : req.ip}`;
const deskLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, keyGenerator: staffKey, standardHeaders: true, legacyHeaders: false });
const resendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyGenerator: staffKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'You have sent 30 links in the last hour. Try again later.' },
});
const testLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, keyGenerator: staffKey, standardHeaders: true, legacyHeaders: false });

router.use(protect);

// Customer care and admin
router.get(
  '/log',
  deskLimiter,
  authorize('support', 'admin'),
  [
    query('q').optional().isString().isLength({ max: 254 }),
    query('user').optional().isMongoId(),
    query('status').optional().isIn(['sent', 'failed']),
    query('kind').optional().isIn(EmailLog.KINDS),
    query('page').optional().isInt({ min: 1, max: 10000 }),
    validate,
  ],
  ctrl.listLog
);
router.post(
  '/resend',
  resendLimiter,
  authorize('support', 'admin'),
  [body('userId').isMongoId(), body('kind').isIn(['verification', 'password_reset']), validate],
  ctrl.resend
);

// Admin only
router.get('/health', deskLimiter, authorize('admin'), ctrl.health);
router.post('/check', testLimiter, authorize('admin'), ctrl.recheck);
router.post('/test', testLimiter, authorize('admin'), ctrl.sendTest);

module.exports = router;
