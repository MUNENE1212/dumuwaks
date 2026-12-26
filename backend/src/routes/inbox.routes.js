const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param, query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const inbox = require('../services/mail/inbox');

/**
 * /api/v1/mail/inbox: the @dumuwaks.co.ke mailboxes inside the staff
 * dashboard (support and admin, one login). services/mail/inbox.js decides
 * who opens which mailbox.
 */
const router = express.Router();

const staffKey = (req) => `inbox-${req.user ? req.user._id : req.ip}`;
const readLimiter = rateLimit({ windowMs: 60 * 1000, max: 180, keyGenerator: staffKey, standardHeaders: true, legacyHeaders: false });
const sendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  keyGenerator: staffKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'You have sent 60 emails in the last hour. Try again later.' },
});

router.use(protect, authorize('support', 'admin'));
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store'); // mail content stays out of caches
  next();
});

const fail = (res, next) => (e) => {
  if (e instanceof inbox.InboxError) return res.status(e.status).json({ success: false, code: e.code, message: e.message });
  return next(e);
};

const where = [
  param('local').isString().isLength({ min: 1, max: 64 }),
  param('folder').isIn(inbox.FOLDERS),
];
const one = [...where, param('uid').matches(/^[1-9][0-9]{0,9}$/)];
const addrList = (field) => [
  body(field).optional().isArray({ max: 20 }),
  body(`${field}.*`).isEmail({ allow_display_name: false }).isLength({ max: 254 }),
];

router.get('/', readLimiter, (req, res, next) =>
  inbox.overview(req.user).then((mailboxes) => res.json({ success: true, data: { mailboxes } }), fail(res, next))
);

router.get('/unread', readLimiter, (req, res, next) =>
  inbox.unread(req.user).then((unread) => res.json({ success: true, data: { unread } }), fail(res, next))
);

router.get('/:local/:folder', readLimiter, [...where, query('page').optional().isInt({ min: 1, max: 99999 }), validate], (req, res, next) =>
  inbox.list(req.user, req.params.local, req.params.folder, req.query.page).then((data) => res.json({ success: true, data }), fail(res, next))
);

router.get('/:local/:folder/:uid', readLimiter, [...one, validate], (req, res, next) =>
  inbox.read(req.user, req.params.local, req.params.folder, req.params.uid).then((data) => res.json({ success: true, data }), fail(res, next))
);

router.get('/:local/:folder/:uid/attachments/:n', readLimiter, [...one, param('n').matches(/^[0-9]{1,3}$/), validate], (req, res, next) =>
  inbox.attachment(req.user, req.params.local, req.params.folder, req.params.uid, req.params.n).then((a) => {
    // Always a download, never shown in the page: mail attachments are not ours.
    const safe = String(a.name).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'attachment';
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(a.name).slice(0, 400)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(a.data);
  }, fail(res, next))
);

router.post('/:local/:folder/:uid/flag', readLimiter, [...one, body('flag').isIn(['seen', 'unseen', 'flagged', 'unflagged']), validate], (req, res, next) =>
  inbox.flag(req.user, req.params.local, req.params.folder, req.params.uid, req.body.flag).then(() => res.json({ success: true, message: 'Done' }), fail(res, next))
);

router.post('/:local/:folder/:uid/move', readLimiter, [...one, body('to').isIn(inbox.MOVE_TO), validate], (req, res, next) =>
  inbox
    .move(req.user, req.params.local, req.params.folder, req.params.uid, req.body.to, req.ip)
    .then(() => res.json({ success: true, message: req.body.to === 'Trash' ? 'Moved to Trash' : `Moved to ${req.body.to === 'INBOX' ? 'Inbox' : req.body.to === 'Archives' ? 'Archive' : req.body.to}` }), fail(res, next))
);

router.post('/:local/:folder/:uid/ticket', sendLimiter, [...one, validate], (req, res, next) =>
  inbox.makeTicket(req.user, req.params.local, req.params.folder, req.params.uid, req.ip).then(
    (r) => res.status(r.existed ? 200 : 201).json({ success: true, message: r.existed ? `Already ticket ${r.ticket.ticketNumber}` : `Ticket ${r.ticket.ticketNumber} made`, data: r.ticket }),
    fail(res, next)
  )
);

router.post(
  '/:local/send',
  sendLimiter,
  [
    param('local').isString().isLength({ min: 1, max: 64 }),
    body('to').isArray({ min: 1, max: 20 }).withMessage('Who is it to?'),
    ...addrList('to'),
    ...addrList('cc'),
    body('subject').isString().trim().isLength({ min: 1, max: 200 }).not().matches(/[\r\n]/).withMessage('A one-line subject, up to 200 characters'),
    body('text').isString().trim().isLength({ min: 1, max: 50000 }).withMessage('Write a message'),
    body('inReplyTo').optional({ values: 'null' }).isString().matches(/^<[^<>\s]{1,250}>$/),
    body('references').optional().isArray({ max: 20 }),
    body('references.*').isString().matches(/^<[^<>\s]{1,250}>$/),
    body('replyTo').optional().isObject(),
    body('replyTo.folder').optional().isIn(inbox.FOLDERS),
    body('replyTo.uid').optional().isInt({ min: 1 }).toInt(),
    validate,
  ],
  (req, res, next) =>
    inbox.send(req.user, req.params.local, req.body, req.ip).then(
      (r) => res.status(201).json({ success: true, message: r.savedToSent ? 'Sent' : 'Sent (the copy in Sent could not be saved)', data: r }),
      fail(res, next)
    )
);

module.exports = router;
