const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const staff = require('../services/staff.service');
const ctrl = require('../controllers/staff.controller');

const router = express.Router();
router.use(protect, authorize('admin'));

const changes = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyGenerator: (req) => `staff-${req.user._id}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'Too many staff changes in one hour. Try again later.' },
});

const totp = body('totp').isString().matches(/^\d{6}$/).withMessage('Enter the 6 digits from your authenticator app');
const reason = body('reason').optional().isString().trim().isLength({ max: 500 });
const names = (required) => ['firstName', 'lastName'].map((f) => {
  const rule = body(f);
  return (required ? rule : rule.if(param('action').equals('handover'))).isString().trim().isLength({ min: 2, max: 60 }).withMessage('Enter the first and last name');
});
const phone = (required) => {
  const rule = body('phoneNumber');
  return (required ? rule : rule.if(param('action').equals('handover'))).customSanitizer((v) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v)).isString().matches(/^\+?\d{7,15}$/).withMessage('Enter a valid phone number');
};

/**
 * @swagger
 * /api/v1/admin/staff:
 *   get: { summary: Staff accounts and recent changes (admin), tags: [Staff], responses: { 200: { description: OK } } }
 *   post:
 *     summary: Invite an admin or support person. Emails them a link to set a password.
 *     tags: [Staff]
 *     responses: { 201: { description: Created }, 403: { description: Wrong authenticator code }, 409: { description: Email or phone in use } }
 * /api/v1/admin/staff/{id}/{action}:
 *   post:
 *     summary: reset-password | handover | reset-2fa | role | deactivate | activate
 *     tags: [Staff]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }, { in: path, name: action, required: true, schema: { type: string } }]
 *     responses: { 200: { description: Done }, 403: { description: Wrong authenticator code }, 409: { description: Refused, with a code } }
 */
router.get('/', ctrl.list);
router.post('/', changes, [
  totp, reason, ...names(true), phone(true),
  body('email').isString().trim().isEmail().withMessage('Enter a valid email address'),
  body('role').isIn(staff.STAFF_ROLES).withMessage('Choose admin or support'),
  validate,
], ctrl.change);
router.post('/:id/:action', changes, [
  param('id').isMongoId(), param('action').isIn(staff.ACTION_NAMES), totp, reason, ...names(false), phone(false),
  body('email').optional({ values: 'falsy' }).isString().trim().isEmail().withMessage('Enter a valid email address'),
  body('role').optional().isString(),
  validate,
], ctrl.change);

module.exports = router;
