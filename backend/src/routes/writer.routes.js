const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const writer = require('../services/ai/emailWriter');
const zai = require('../services/ai/zai');
const AdminAudit = require('../models/AdminAudit');
const logger = require('../utils/logger');

/**
 * /api/v1/mail/write: writing help for support and admin, in the DumuWaks
 * voice (services/ai/emailWriter.js). It returns text; staff send it.
 */
const router = express.Router();

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 40,
  keyGenerator: (req) => `write-${req.user ? req.user._id : req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'That is 40 requests in 10 minutes. Wait a few minutes and try again.' },
});

router.use(protect, authorize('support', 'admin'));
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/status', (req, res) => res.json({ success: true, data: { enabled: zai.configured() } }));

const str = (f, max) => body(f).optional({ values: 'falsy' }).isString().isLength({ max });

router.post(
  '/',
  limiter,
  [
    body('action').isIn(writer.ACTIONS),
    body('tone').optional({ values: 'falsy' }).isIn(['official', 'warm', 'firm', 'apology']),
    body('audience').optional({ values: 'falsy' }).isIn(writer.AUDIENCES),
    str('purpose', 600),
    str('notes', 4000),
    str('subject', 200),
    str('text', 20000),
    str('recipientName', 60),
    str('providerTitle', 40),
    validate,
  ],
  async (req, res, next) => {
    const b = req.body;
    try {
      const data = await writer.write(
        {
          action: b.action,
          tone: b.tone,
          audience: b.audience,
          purpose: b.purpose,
          notes: b.notes,
          subject: b.subject,
          text: b.text,
          recipientName: b.recipientName,
          providerTitle: b.providerTitle,
        },
        req.user.firstName
      );
      // What was asked and how long, never the words
      AdminAudit.create({
        actor: req.user._id,
        action: 'mail.write',
        detail: { action: b.action, tone: b.tone || 'official', chars: String(b.text || '').length + String(b.notes || '').length, model: data.model },
        result: 'ok',
        ip: String(req.ip || '').slice(0, 64),
      }).catch((e) => logger.error(`write audit failed: ${e.message}`));
      res.json({ success: true, data: { subject: data.subject, body: data.body, checks: data.checks } });
    } catch (e) {
      if (e instanceof zai.AiError) return res.status(e.status).json({ success: false, code: e.code, message: e.message });
      return next(e);
    }
  }
);

module.exports = router;
