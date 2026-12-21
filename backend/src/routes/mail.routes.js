const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const EmailLog = require('../models/EmailLog');
const ctrl = require('../controllers/mailOps.controller');
const mailboxes = require('../controllers/mailboxes.controller');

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

// ===== Mailboxes and aliases (admin) =====
// Same rule as the helper, checked first so a typo never reaches root.
const LOCAL = /^[a-z0-9](?:[a-z0-9_-]|\.(?!\.)){0,62}[a-z0-9]$|^[a-z0-9]$/;
const changeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: staffKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'Twenty mailbox changes in an hour is the limit. Try again later.' },
});
const totp = body('totp').isString().matches(/^\d{6}$/).withMessage('Enter the 6-digit code from your authenticator');
const local = body('local').isString().trim().toLowerCase().matches(LOCAL).withMessage('Use lower-case letters, digits, ".", "_" or "-"');

router.get('/mailboxes', deskLimiter, authorize('admin'), mailboxes.list);
router.get('/mailboxes/audit', deskLimiter, authorize('admin'), mailboxes.audit);
router.post('/mailboxes', changeLimiter, authorize('admin'), [local, totp, validate], mailboxes.addMailbox);
router.post('/mailboxes/password', changeLimiter, authorize('admin'), [local, totp, validate], mailboxes.setPassword);
router.post('/mailboxes/disable', changeLimiter, authorize('admin'), [local, totp, validate], mailboxes.disable);
router.post('/mailboxes/enable', changeLimiter, authorize('admin'), [local, totp, validate], mailboxes.enable);
router.post(
  '/aliases',
  changeLimiter,
  authorize('admin'),
  [local, body('targets').isArray({ min: 1, max: 10 }), body('targets.*').isString().trim().toLowerCase().matches(LOCAL), totp, validate],
  mailboxes.addAlias
);
router.post('/aliases/remove', changeLimiter, authorize('admin'), [local, totp, validate], mailboxes.removeAlias);

module.exports = router;
