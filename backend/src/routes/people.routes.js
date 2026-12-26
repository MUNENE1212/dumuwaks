const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param, query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const people = require('../services/people.service');
const { sendDirect, DirectEmailRefused } = require('../services/email/direct');
const AdminAudit = require('../models/AdminAudit');

/**
 * The people desk (support and admin): customers and providers.
 *
 *   GET   /api/v1/people               search by name, email or phone
 *   POST  /api/v1/people               make an account for someone; they get a link to choose a password
 *   GET   /api/v1/people/:id           everything about one person
 *   PATCH /api/v1/people/:id           fix their details
 *   POST  /api/v1/people/:id/notes     a staff note
 *   POST  /api/v1/people/:id/email     one email from staff to them
 *
 * Suspending, banning and the ID-checked badge stay with admin (/admin/users).
 */
const router = express.Router();
router.use(protect, authorize('support', 'admin'));
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const staffKey = (req) => `people-${req.user._id}`;
const limiter = (max, windowMs, message) =>
  rateLimit({ windowMs, max, keyGenerator: staffKey, standardHeaders: true, legacyHeaders: false, message: { success: false, code: 'TOO_MANY', message } });
const reads = limiter(240, 60 * 1000, 'Too many look-ups in a minute. Wait a moment.');
const changes = limiter(120, 60 * 60 * 1000, 'That is a lot of changes in an hour. Try again later.');
const creates = limiter(30, 60 * 60 * 1000, 'Thirty new accounts in an hour is the limit.');
const emails = limiter(30, 60 * 60 * 1000, 'Thirty emails to single people an hour is the limit.');

const answer = (res, e, what) => {
  if (e instanceof people.PeopleError || e instanceof DirectEmailRefused) {
    return res.status(e.status).json({ success: false, code: e.code, message: e.message, ...(e.existing && { existing: e.existing }) });
  }
  if (e.mailState) return res.status(502).json({ success: false, code: 'MAIL_FAILED', message: `The mail server did not take it (${e.mailState}).` });
  console.error(`[people] ${what}: ${e.name}: ${e.message}`);
  return res.status(500).json({ success: false, message: 'Something went wrong. Nothing was changed.' });
};
const byId = param('id').isMongoId().withMessage('No such person');

router.get(
  '/',
  reads,
  [
    query('q').optional().isString().isLength({ max: 100 }),
    query('role').optional().isIn(['customer', 'technician', 'corporate']),
    query('status').optional().isIn(['active', 'suspended', 'banned', 'deleted']),
    query('page').optional().isInt({ min: 1, max: 400 }),
    validate,
  ],
  async (req, res) => {
    try {
      res.json({ success: true, data: await people.search(req.query) });
    } catch (e) {
      answer(res, e, 'search');
    }
  }
);

router.post('/', creates, async (req, res) => {
  try {
    const made = await people.create(req.body || {}, { actor: req.user._id, ip: req.ip });
    res.status(201).json({
      success: true,
      message: made.emailed ? 'Account made. We emailed them a link to choose a password.' : 'Account made, but the email did not go. Send the link again from their page.',
      data: made,
    });
  } catch (e) {
    answer(res, e, 'create');
  }
});

router.get('/:id', reads, [byId, validate], async (req, res) => {
  try {
    res.json({ success: true, data: await people.view(req.params.id) });
  } catch (e) {
    answer(res, e, 'view');
  }
});

router.patch('/:id', changes, [byId, validate], async (req, res) => {
  try {
    const out = await people.update(req.params.id, req.body || {}, { actor: req.user._id, ip: req.ip, actorRole: req.user.role });
    const msg = !out.changed.length
      ? 'Nothing to change.'
      : out.verificationSent === false
        ? 'Saved. The confirmation email to the new address did not go: send it again from Mail.'
        : out.verificationSent
          ? 'Saved. We emailed the new address a link to confirm it.'
          : 'Saved.';
    res.json({ success: true, message: msg, data: out });
  } catch (e) {
    answer(res, e, 'update');
  }
});

router.post('/:id/notes', changes, [byId, body('text').isString().trim().isLength({ min: 1, max: 2000 }).withMessage('Write a note of up to 2000 characters'), validate], async (req, res) => {
  try {
    res.status(201).json({ success: true, data: await people.addNote(req.params.id, req.body.text, { actor: req.user._id, ip: req.ip }) });
  } catch (e) {
    answer(res, e, 'note');
  }
});

router.post(
  '/:id/email',
  emails,
  [byId, body('subject').isString().trim().isLength({ min: 1, max: 120 }), body('message').isString().trim().isLength({ min: 1, max: 5000 }), validate],
  async (req, res) => {
    try {
      // Staff accounts are written to from the mailbox, not from here
      await people.view(req.params.id);
      const user = await sendDirect({ userId: req.params.id, subject: req.body.subject, message: req.body.message, by: req.user._id });
      await AdminAudit.create({ actor: req.user._id, action: 'email.direct', target: user._id, detail: { subject: req.body.subject.slice(0, 120) }, ip: String(req.ip || '').slice(0, 64) }).catch(() => {});
      res.json({ success: true, message: `Sent to ${user.firstName || 'them'}.` });
    } catch (e) {
      answer(res, e, 'email');
    }
  }
);

module.exports = router;
