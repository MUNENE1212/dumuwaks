const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param, query } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const Booking = require('../models/Booking');
const { getBookingRole } = require('../utils/bookingHelpers');
const manual = require('../services/payments/manual.service');
const stk = require('../services/payments/stk.service');

/** M-Pesa by hand. Customers give a code; support or admin confirms it; only an admin sends money. */
const router = express.Router();
router.use(protect);
const staff = authorize('support', 'admin');
const admin = authorize('admin'); // the middleware also requires two-step login for admins

const submits = rateLimit({
  windowMs: 60 * 60 * 1000, max: 20, keyGenerator: (req) => `mpesa-${req.user._id}`, standardHeaders: true, legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'Too many tries. Wait an hour, or message us on WhatsApp.' },
});

const run = (fn) => async (req, res) => {
  try {
    const { data, message = 'OK' } = await fn(req);
    res.json({ success: true, message, data });
  } catch (e) {
    if (e instanceof manual.ManualPaymentError) return res.status(e.status).json({ success: false, code: e.code, message: e.message });
    console.error(`[manual payments] ${e.name}: ${e.message}`);
    return res.status(500).json({ success: false, message: 'That did not work. Reload the page and check before trying again.' });
  }
  return undefined;
};

async function roleOn(req) {
  const booking = await Booking.findById(req.params.id).select('customer technician paymentProvider').lean();
  const refuse = () => new manual.ManualPaymentError(404, 'NOT_FOUND', 'No such booking.');
  if (!booking || booking.paymentProvider !== manual.PROVIDER) throw refuse();
  const { authorized, role } = getBookingRole(booking, req.user.id, req.user.role);
  if (!authorized) throw refuse();
  return ['customer', 'technician'].includes(role) ? role : 'staff';
}

const amount = (field) => body(field).isInt({ min: 0, max: 5000000 }).withMessage('Enter the amount in whole shillings').toInt();
const code = body('code').isString().isLength({ min: 10, max: 14 }).withMessage('Enter the M-Pesa code');
const mongoId = param('id').isMongoId();

/**
 * @swagger
 * /api/v1/manual-payments/bookings/{id}:
 *   get: { summary: "What is paid, due and owed on a booking (its customer, technician, staff)", tags: [Manual M-Pesa], responses: { 200: { description: OK } } }
 * /api/v1/manual-payments/bookings/{id}/code:
 *   post: { summary: "Customer gives the M-Pesa code of what they paid. A claim until staff confirm it.", tags: [Manual M-Pesa], responses: { 200: { description: Saved }, 409: { description: Code used or nothing due } } }
 * /api/v1/manual-payments/bookings/{id}/stk:
 *   post: { summary: "Customer asks for the M-Pesa PIN prompt for what is due (Daraja STK; off unless switched on)", tags: [Manual M-Pesa], responses: { 200: { description: Sent }, 409: { description: Nothing due or a prompt is live }, 503: { description: Off } } }
 * /api/v1/manual-payments/stk-review:
 *   get: { summary: "STK prompts that need a person (support, admin)", tags: [Manual M-Pesa], responses: { 200: { description: OK } } }
 * /api/v1/manual-payments/stk/{id}/close:
 *   post: { summary: "Close a reviewed STK prompt with a note (support, admin)", tags: [Manual M-Pesa], responses: { 200: { description: Closed } } }
 * /api/v1/manual-payments/queue:
 *   get: { summary: "To confirm, to send, and disputes (support, admin)", tags: [Manual M-Pesa], responses: { 200: { description: OK } } }
 * /api/v1/manual-payments/daily:
 *   get: { summary: "One day's codes in and out (support, admin)", tags: [Manual M-Pesa], responses: { 200: { description: OK } } }
 * /api/v1/manual-payments/{id}/confirm:
 *   post: { summary: "The money is on the statement (support, admin)", tags: [Manual M-Pesa], responses: { 200: { description: Saved }, 409: { description: Decided, changed, or the amount differs } } }
 * /api/v1/manual-payments/{id}/reject:
 *   post: { summary: "Not on the statement, with a reason the customer reads (support, admin)", tags: [Manual M-Pesa], responses: { 200: { description: Saved } } }
 * /api/v1/manual-payments/{id}/sent:
 *   post: { summary: "Record a payout or refund that was sent (admin)", tags: [Manual M-Pesa], responses: { 200: { description: Saved } } }
 * /api/v1/manual-payments/bookings/{id}/resolve:
 *   post: { summary: "End a dispute by choosing the refund (admin)", tags: [Manual M-Pesa], responses: { 200: { description: Saved } } }
 */
router.get('/bookings/:id', [mongoId, validate], run(async (req) => {
  const role = await roleOn(req);
  return { data: { ...(await manual.view(req.params.id, role)), stk: await stk.forBooking(req.params.id, role) } };
}));
// Daraja STK: the PIN prompt on the customer's phone. Off unless config/daraja.js says on.
const prompts = rateLimit({
  windowMs: 10 * 60 * 1000, max: 10, keyGenerator: (req) => `stk-${req.user._id}`, standardHeaders: true, legacyHeaders: false,
  message: { success: false, code: 'TOO_MANY', message: 'Too many payment requests. Wait 10 minutes, or pay to the number shown and enter the code.' },
});
router.post('/bookings/:id/stk', prompts, [mongoId, body('phone').optional().isString().isLength({ max: 20 }), validate], run(async (req) => {
  if ((await roleOn(req)) !== 'customer') throw new manual.ManualPaymentError(403, 'CUSTOMER_ONLY', 'Only the customer pays for a booking.');
  await stk.push(req.params.id, req.user, req.body.phone);
  return { message: 'Check your phone and enter your M-Pesa PIN.', data: await stk.forBooking(req.params.id, 'customer') };
}));
router.post('/bookings/:id/code', submits, [mongoId, code, validate], run(async (req) => {
  if ((await roleOn(req)) !== 'customer') throw new manual.ManualPaymentError(403, 'CUSTOMER_ONLY', 'Only the customer pays for a booking.');
  await manual.submit(req.params.id, req.user._id, req.body.code);
  return { message: 'Thank you. We will check it and tell you.', data: await manual.view(req.params.id, 'customer') };
}));

router.get('/queue', staff, run(async () => ({ data: await manual.queue() })));
router.get('/stk-review', staff, run(async () => ({ data: await stk.reviewList() })));
router.post('/stk/:id/close', staff, [mongoId, body('note').isString().trim().isLength({ min: 5, max: 300 }).withMessage('Say what you found on the statement and what you did'), validate], run(async (req) => {
  await stk.close(req.params.id, req.body.note, req.user._id);
  return { message: 'Closed.' };
}));
router.get('/daily', staff, [query('date').matches(/^\d{4}-\d{2}-\d{2}$/).isISO8601({ strict: true }).withMessage('Choose a day'), validate], run(async (req) => ({ data: await manual.daily(req.query.date) })));
router.post('/:id/confirm', staff, [mongoId, code, amount('amount').custom((v) => v > 0), body('acceptDifference').optional().isBoolean({ strict: true }), validate], run(async (req) => {
  await manual.confirm(req.params.id, req.body, req.user._id);
  return { message: 'Payment confirmed.' };
}));
router.post('/:id/reject', staff, [mongoId, code, body('reason').isString().trim().isLength({ min: 3, max: 300 }).withMessage('Say why, so the customer knows what to do'), validate], run(async (req) => {
  await manual.reject(req.params.id, req.body, req.user._id);
  return { message: 'Sent back to the customer.' };
}));
router.post('/:id/sent', admin, [mongoId, code, amount('amount').custom((v) => v > 0), validate], run(async (req) => {
  await manual.recordSent(req.params.id, req.body, req.user._id);
  return { message: 'Recorded. They have been told.' };
}));
router.post('/bookings/:id/resolve', admin, [mongoId, amount('refund'), body('notes').isString().trim().isLength({ min: 5, max: 500 }).withMessage('Say what was decided. Both people read this.'), validate], run(async (req) => {
  await manual.resolve(req.params.id, req.body, req.user._id);
  return { message: 'Closed. Both people have been told.' };
}));

module.exports = router;
