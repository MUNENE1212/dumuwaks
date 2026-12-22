const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param, query } = require('express-validator');
const { validate } = require('../middleware/validation');
const bot = require('../services/bot.service');

/**
 * /api/v1/bot: for the WhatsApp assistant only. Every route needs X-Bot-Key,
 * compared in constant time with BOT_API_KEY; with no key set, everything
 * here is 404. Mounted before CORS on purpose: no browser may call it.
 * docs/WHATSAPP.md
 */
const router = express.Router();
const notHere = (res) => res.status(404).json({ success: false, message: 'Not found' });

router.use((req, res, next) => {
  const key = process.env.BOT_API_KEY;
  if (!key || key.length < 32) return notHere(res);
  // Equal lengths first (timingSafeEqual needs them); only the length of a long random key can leak
  const given = Buffer.from(String(req.get('X-Bot-Key') || ''));
  const want = Buffer.from(key);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    return res.status(401).json({ success: false, message: 'Wrong or missing X-Bot-Key' });
  }
  res.set('Cache-Control', 'no-store');
  return next();
});

const limitMsg = { success: false, code: 'TOO_MANY', message: 'Too many requests. Wait a minute.' };
router.use(rateLimit({ windowMs: 60 * 1000, max: 60, keyGenerator: () => 'bot', standardHeaders: true, legacyHeaders: false, message: limitMsg }));
// 5 tries an hour per booking number, right or wrong: a booking cannot be probed with many phone numbers
const lookups = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => `bot-booking-${String(req.params.bookingNumber || '').toUpperCase().slice(0, 30)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'Too many tries for this booking. Try again in an hour.' },
});

const run = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof bot.BotError) return res.status(e.status).json({ success: false, code: e.code, message: e.message, ...e.extra });
    console.error('[bot] request failed', e.name); // never the request: it carries phone numbers
    return res.status(500).json({ success: false, message: 'Something went wrong' });
  }
  return undefined;
};

/**
 * @swagger
 * /api/v1/bot/technicians:
 *   get: { summary: "Up to 3 ID-checked, available technicians for a trade near an area (X-Bot-Key)", tags: [Bot], responses: { 200: { description: "List, or empty with reason none_in_area | none_in_trade" }, 400: { description: Unknown trade or area, with the accepted values } } }
 * /api/v1/bot/bookings/{bookingNumber}:
 *   get: { summary: "A booking's status in plain words, only for the customer's or technician's phone (X-Bot-Key)", tags: [Bot], responses: { 200: { description: OK }, 404: { description: Unknown booking or wrong phone (the same answer) } } }
 * /api/v1/bot/problems:
 *   post: { summary: "File a problem as a support ticket; the same idempotencyKey makes one ticket (X-Bot-Key)", tags: [Bot], responses: { 201: { description: Filed }, 200: { description: Already filed } } }
 */
router.get('/technicians', [
  query('category').isString().isLength({ max: 60 }),
  query('area').optional().isString().isLength({ max: 60 }),
  query('lat').optional().isFloat(),
  query('lng').optional().isFloat(),
  validate,
], run(async (req, res) => {
  if (!req.query.area && (req.query.lat === undefined || req.query.lng === undefined)) {
    throw new bot.BotError(400, 'UNKNOWN_AREA', 'Give area, or lat and lng', { accepted: { area: bot.TOWNS.map((t) => t.name) } });
  }
  const data = await bot.technicians(req.query);
  res.json({ success: true, message: data.technicians.length ? 'Technicians' : 'Nobody found', data });
}));

router.get('/bookings/:bookingNumber', lookups, [
  param('bookingNumber').isString().isLength({ max: 30 }),
  query('phone').isString().isLength({ max: 20 }),
  validate,
], run(async (req, res) => {
  const data = await bot.bookingStatus(req.params.bookingNumber, req.query.phone);
  res.json({ success: true, message: 'Booking', data });
}));

router.post('/problems', [
  body('phone').isString().isLength({ max: 20 }),
  body('bookingNumber').optional({ values: 'falsy' }).isString().isLength({ max: 30 }),
  body('description').isString().trim().isLength({ min: 20, max: 2000 }).withMessage('20 to 2000 characters'),
  body('category').isIn(bot.PROBLEM_KINDS),
  body('idempotencyKey').isString().trim().isLength({ min: 8, max: 100 }).matches(/^[A-Za-z0-9_.:-]+$/),
  validate,
], run(async (req, res) => {
  const { ticket, created } = await bot.fileProblem(req.body);
  res.status(created ? 201 : 200).json({
    success: true,
    message: created ? 'Filed' : 'Already filed',
    data: { ticketNumber: ticket.ticketNumber, status: ticket.status },
  });
}));

/**
 * @swagger
 * /api/v1/bot/requests:
 *   post: { summary: "A request from the Emen line for DumuWaks staff: a fundi, a join, or a person (X-Bot-Key). The same idempotencyKey is one request", tags: [Bot], responses: { 201: { description: Filed }, 200: { description: Already filed } } }
 * /api/v1/bot/people:
 *   get: { summary: "Is this phone a DumuWaks user? Role and ID check only (X-Bot-Key)", tags: [Bot], responses: { 200: { description: "{ known, id?, role?, idChecked? }" } } }
 */
router.post('/requests', [
  body('phone').isString().isLength({ max: 20 }),
  body('kind').isIn(bot.REQUEST_KINDS),
  body('name').optional({ values: 'falsy' }).isString().isLength({ max: 80 }),
  body('trade').optional({ values: 'falsy' }).isString().isLength({ max: 60 }),
  body('area').optional({ values: 'falsy' }).isString().isLength({ max: 80 }),
  body('description').optional({ values: 'falsy' }).isString().trim().isLength({ max: 1000 }),
  body('preferredDate').optional({ values: 'falsy' }).isString().isLength({ max: 80 }),
  body('ref').optional({ values: 'falsy' }).isString().isLength({ max: 40 }),
  body('page').optional({ values: 'falsy' }).isString().isLength({ max: 60 }),
  body('idempotencyKey').isString().trim().isLength({ min: 8, max: 100 }).matches(/^[A-Za-z0-9_.:-]+$/),
  validate,
], run(async (req, res) => {
  const { request, created } = await bot.createRequest(req.body);
  res.status(created ? 201 : 200).json({
    success: true,
    message: created ? 'Filed' : 'Already filed',
    data: { reference: request.reference, status: request.status },
  });
}));

const peopleLookups = rateLimit({
  windowMs: 60 * 1000, max: 30, keyGenerator: () => 'bot-people', standardHeaders: true, legacyHeaders: false, message: limitMsg,
});
router.get('/people', peopleLookups, [query('phone').isString().isLength({ max: 20 }), validate], run(async (req, res) => {
  res.json({ success: true, message: 'Person', data: await bot.person(req.query.phone) });
}));

module.exports = router;
