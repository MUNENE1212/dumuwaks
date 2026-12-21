const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { body, param, query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const Report = require('../models/Report');
const reports = require('../services/reports.service');

/** Misconduct reports. docs/REPORTS.md */
const router = express.Router();
router.use(protect);

const staff = authorize('support', 'admin');
const limit = (name, max, minutes) =>
  rateLimit({
    windowMs: minutes * 60 * 1000,
    max,
    keyGenerator: (req) => `${name}-${req.user._id}`,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, code: 'TOO_MANY', message: 'Too many reports for now. If someone is in danger, call 999 or 112. Otherwise message us on WhatsApp.' },
  });
const filing = limit('report', 10, 24 * 60);
const photosLimit = limit('report-photo', 30, 60);
const photo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
  fileFilter: (req, f, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(f.mimetype)),
}).single('file');

const run = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof reports.ReportError) return res.status(e.status).json({ success: false, code: e.code, message: e.message });
    console.error('[reports] request failed', e.name); // never the body: it describes people
    return res.status(500).json({ success: false, message: 'That did not work. Please try again.' });
  }
  return undefined;
};
const mongoId = (where, name) => where(name).isMongoId().withMessage('Not a valid id');

/**
 * @swagger
 * /api/v1/reports:
 *   post: { summary: "Report someone (customer, technician or corporate). A repeat of an open report returns it with 200", tags: [Reports], responses: { 201: { description: Filed }, 200: { description: Already open }, 400: { description: Self, bad booking or chat, or evidence not ours } } }
 *   get: { summary: "The staff queue, filtered by status and category, paginated (support, admin)", tags: [Reports], responses: { 200: { description: OK } } }
 * /api/v1/reports/evidence:
 *   post: { summary: "Upload one photo (jpeg, png, webp, 5 MB) for a report; returns its link", tags: [Reports], responses: { 201: { description: Uploaded } } }
 * /api/v1/reports/mine:
 *   get: { summary: "Reports I filed and what came of them. No staff names or notes", tags: [Reports], responses: { 200: { description: OK } } }
 * /api/v1/reports/{id}:
 *   patch: { summary: "open → reviewing → actioned or dismissed; closing needs a note; actioned may suspend (support, admin) or ban (admin)", tags: [Reports], responses: { 200: { description: Saved, with the person's open bookings to reassign }, 403: { description: Not allowed }, 409: { description: Wrong move or changed } } }
 */
router.post('/', authorize('customer', 'technician', 'corporate'), filing, [
  mongoId(body, 'targetUser'),
  body('category').isIn(Report.CATEGORIES).withMessage('Choose what kind of problem it is'),
  body('description').isString().trim().isLength({ min: 20, max: 2000 }).withMessage('Describe what happened in 20 to 2000 characters'),
  body('booking').optional().isMongoId(),
  body('conversation').optional().isMongoId(),
  body('evidenceUrls').optional().isArray({ max: 5 }).withMessage('Add at most 5 photos'),
  body('evidenceUrls.*').optional().isString(),
  validate,
], run(async (req, res) => {
  const { report, created } = await reports.file(req.user, req.body);
  res.status(created ? 201 : 200).json({
    success: true,
    message: created ? 'Thank you. Our team will look at it.' : 'You already reported this. Our team is on it.',
    data: { _id: report._id, status: report.status, outcome: reports.OUTCOME[report.status] },
  });
}));

router.post('/evidence', authorize('customer', 'technician', 'corporate'), photosLimit, (req, res, next) =>
  photo(req, res, (err) => (err ? res.status(400).json({ success: false, message: 'Add a photo under 5 MB (jpg, png or webp).' }) : next())),
run(async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'Add a photo under 5 MB (jpg, png or webp).' });
  const up = await require('../services/cloudinary.service').uploadFile(
    { buffer: req.file.buffer, originalname: 'evidence', mimetype: req.file.mimetype },
    `reports/${req.user._id}`
  );
  return res.status(201).json({ success: true, message: 'Photo added', data: { url: up.url } });
}));

router.get('/mine', run(async (req, res) => {
  const data = await reports.mine(req.user);
  res.json({ success: true, message: 'Your reports', data, count: data.length });
}));

router.get('/', staff, [
  query('status').optional().isIn(Report.STATUSES),
  query('category').optional().isIn(Report.CATEGORIES),
  query('page').optional().isInt({ min: 1, max: 1000 }).toInt(),
  validate,
], run(async (req, res) => {
  const { rows, total, page, pages } = await reports.list(req.query);
  res.json({ success: true, message: 'Reports', data: rows, count: rows.length, total, page, pages });
}));

router.patch('/:id', staff, [
  mongoId(param, 'id'),
  body('status').isIn(['reviewing', 'actioned', 'dismissed']),
  body('note').optional().isString().isLength({ max: 1000 }),
  body('enforce').optional().isIn(['none', 'suspended', 'banned']),
  validate,
], run(async (req, res) => {
  const { report, openBookings } = await reports.handle(req.user, req.params.id, req.body, req.ip);
  res.json({ success: true, message: 'Saved', data: { report, openBookings } });
}));

module.exports = router;
