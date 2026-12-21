const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { body, param, query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const User = require('../models/User');
const idChecks = require('../services/kyc/idCheck.service');
const { SIDES } = require('../services/kyc/idFiles');
const { steps } = require('../services/launch.service');

/** ID checks: technicians send photos, staff decide. Photos go to staff only. */
const router = express.Router();
router.use(protect);
// Nothing here may be kept by a browser or a proxy
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const staff = authorize('support', 'admin');
const uploads = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `kyc-${req.user._id}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'Too many tries. Wait an hour, or message us on WhatsApp.' },
});
const photos = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 3, fields: 0 } }).fields(SIDES.map((name) => ({ name, maxCount: 1 })));
const receive = (req, res, next) =>
  photos(req, res, (err) => {
    if (!err) return next();
    const big = err.code === 'LIMIT_FILE_SIZE';
    return res.status(big ? 413 : 400).json({ success: false, code: big ? 'TOO_BIG' : 'BAD_UPLOAD', message: big ? 'That photo is too big. Take it again.' : 'The photos did not arrive. Please try again.' });
  });

const run = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof idChecks.IdCheckError) return res.status(e.status).json({ success: false, code: e.code, message: e.message });
    console.error(`[kyc] ${e.name}`); // never the request: it carries ID photos
    return res.status(500).json({ success: false, message: 'That did not work. Please try again.' });
  }
  return undefined;
};

/**
 * @swagger
 * /api/v1/kyc/me:
 *   get: { summary: "What the technician has left to do, and where their ID check stands", tags: [ID checks], responses: { 200: { description: OK } } }
 * /api/v1/kyc:
 *   post: { summary: "Technician sends front, back and selfie (multipart)", tags: [ID checks], responses: { 201: { description: Received }, 409: { description: Already waiting or checked } } }
 *   get: { summary: "The queue, oldest first, or the last 50 decided (support, admin)", tags: [ID checks], responses: { 200: { description: OK } } }
 * /api/v1/kyc/{id}/file/{side}:
 *   get: { summary: "One photo, by a five-minute link made for this staff member", tags: [ID checks], responses: { 200: { description: The image }, 403: { description: Expired or not theirs } } }
 * /api/v1/kyc/{id}/decision:
 *   post: { summary: "Approve, or reject with a reason the technician reads", tags: [ID checks], responses: { 200: { description: Saved }, 409: { description: Already decided } } }
 */
router.get('/me', authorize('technician'), run(async (req, res) => {
  const user = await User.findById(req.user._id).select('isEmailVerified skills location kyc payoutDestination').lean();
  const id = await idChecks.stateOf(user);
  res.json({ success: true, message: 'Your progress', data: { steps: steps(user, id.state), id } });
}));

router.post('/', authorize('technician'), uploads, receive, run(async (req, res) => {
  const buffers = Object.fromEntries(SIDES.map((s) => [s, req.files?.[s]?.[0]?.buffer]));
  await idChecks.submit(req.user, buffers);
  res.status(201).json({ success: true, message: 'We have your photos. We will tell you when they are checked.' });
}));

router.get('/', staff, [query('status').optional().isIn(['pending', 'decided']), validate], run(async (req, res) => {
  const data = await idChecks.list(req.query.status || 'pending', req.user._id);
  res.json({ success: true, message: 'ID checks', data, count: data.length });
}));

router.get('/:id/file/:side', staff, [param('id').isMongoId(), param('side').isIn(SIDES), validate], run(async (req, res) => {
  const { buffer, type } = await idChecks.open(req.params.id, req.params.side, req.query.t, req.user._id);
  res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' }).send(buffer);
}));

router.post('/:id/decision', staff, [
  param('id').isMongoId(),
  body('approve').isBoolean({ strict: true }),
  body('reason').optional({ values: 'falsy' }).isString().trim().isLength({ max: 300 }).withMessage('Keep the reason under 300 characters'),
  validate,
], run(async (req, res) => {
  const check = await idChecks.decide(req.params.id, req.body, req.user._id);
  res.json({ success: true, message: check.status === 'approved' ? 'Approved. Their profile now says “ID checked”.' : 'Sent back. They can read your reason and try again.' });
}));

module.exports = router;
