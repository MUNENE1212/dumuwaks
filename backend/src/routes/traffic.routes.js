const express = require('express');
const rateLimit = require('express-rate-limit');
const { query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const traffic = require('../services/traffic.service');

/**
 *   POST /api/v1/public/hit       a page reports a view or a WhatsApp tap (no login)
 *   GET  /api/v1/admin/traffic    the admin's traffic view
 */

const hit = express.Router();
const hitLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: false, legacyHeaders: false });

// sendBeacon posts text/plain, so read the body as text and parse it here. 2 kB is plenty.
hit.post('/hit', hitLimiter, express.text({ type: '*/*', limit: '2kb' }), async (req, res) => {
  let b = req.body;
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      return res.status(204).end();
    }
  }
  if (!b || typeof b !== 'object') return res.status(204).end();
  try {
    await traffic.record({
      kind: b.k === 'wa' ? 'wa' : 'page',
      path: typeof b.p === 'string' ? b.p : '',
      ref: typeof b.r === 'string' ? b.r.slice(0, 300) : '',
      utm: typeof b.u === 'string' ? b.u : '',
      waRef: typeof b.w === 'string' ? b.w : '',
      ip: req.ip,
      ua: req.get('user-agent'),
    });
  } catch (e) {
    console.error(`[traffic] ${e.message}`);
  }
  // Always 204: a page never waits on this or learns anything from it.
  res.status(204).end();
});

const admin = express.Router();
admin.use(protect);
admin.use(authorize('admin'));
admin.get('/', [query('days').optional().isInt({ min: 1, max: 90 }), validate], async (req, res) => {
  try {
    res.json({ success: true, data: await traffic.report({ days: req.query.days }) });
  } catch (e) {
    console.error(`[traffic] report: ${e.message}`);
    res.status(500).json({ success: false, message: 'Could not build the traffic report' });
  }
});

module.exports = { hit, admin };
